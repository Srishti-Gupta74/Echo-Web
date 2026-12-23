import { DatabaseSync } from "node:sqlite";
import type { DurableObjectState } from "@cloudflare/workers-types";
import { expect, it, vi } from "vitest";
import { permission } from "./correction";
import { event } from "./publication";
import { Ledger } from "./storage";

const { uid, startUtc, endUtc, revision } = event;
const change = {
  uid,
  startUtc,
  endUtc,
  revision,
  policy: permission,
  demo: "a".repeat(64),
  catalog: 3,
  version: 7,
  before: "A-101",
  after: "B-204",
};
function fixture() {
  const db = new DatabaseSync(":memory:");
  const state = {
    storage: {
      sql: {
        exec: (q: string, ...values: string[]) => {
          const rows = db.prepare(q).all(...values);
          return { toArray: () => rows };
        },
      },
      transactionSync: (fn: () => unknown) => {
        db.exec("BEGIN");
        try {
          const res = fn();
          db.exec("COMMIT");
          return res;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      },
    },
  } as unknown as DurableObjectState;
  const restart = () => new Ledger(state, "venue");
  const venue = restart();
  const { review } = venue.prepare(crypto.randomUUID(), change);
  return { db, venue, restart, review };
}
it("links an edition to one decision across restarts", () => {
  const { venue, review, restart } = fixture();
  const other = venue.prepare(crypto.randomUUID(), change);
  const answer = { review, choice: "approve" as const };
  const saved = venue.decide(answer, true);
  expect(saved.edition).toBe(8);
  expect(restart().decide(answer, false)).toEqual(saved);
  expect(restart().lookup(review.id)).toEqual(saved);
  expect(venue.decide({ review: other.review, choice: "approve" }, true).status).toBe("stale");
  expect(() => venue.prepare(review.id, { ...change, after: "C-301" })).toThrow();
  expect(() => venue.decide({ review, choice: "decline" }, true)).toThrow();
  expect(venue.latest("calendar").version).toBe(8);
});
it("rolls back a calendar release if storing its receipt fails", () => {
  const { db, venue, review } = fixture();
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON operations BEGIN SELECT RAISE(ABORT,'unavailable'); END",
  );
  expect(() => venue.decide({ review, choice: "approve" }, true)).toThrow();
  expect(venue.latest("calendar").version).toBe(7);
  expect(venue.lookup(review.id)?.status).toBe("review");
});
it("checks expiry on the venue clock even if a review window remains open", () => {
  const { venue, review } = fixture();
  const now = vi.spyOn(Date, "now").mockReturnValue(review.expires);
  try {
    expect(venue.decide({ review, choice: "approve" }, true).status).toBe("expired");
    expect(venue.latest("calendar").version).toBe(7);
  } finally {
    now.mockRestore();
  }
});
