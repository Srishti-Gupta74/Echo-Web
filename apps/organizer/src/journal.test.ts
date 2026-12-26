import { expect, it } from "vitest";
import { permission } from "../../correction";
import { event } from "../../publication";
import { journal, pending } from "./journal";

const { uid, startUtc, endUtc, revision } = event;
const change = {
  demo: "c".repeat(64),
  uid,
  startUtc,
  endUtc,
  revision,
  version: 7,
  before: "A-101",
  after: "B-204",
  policy: permission,
  catalog: 3,
};
it("restores unconfirmed operations without storing credentials or accepting a different receipt", () => {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    key: (n: number) => [...map.keys()][n],
    getItem: (k: string) => map.get(k),
    setItem: (k: string, v: string) => map.set(k, v),
  } as unknown as Storage;
  const first = journal(change.demo, storage);
  const review = { change, id: crypto.randomUUID(), expires: 123456 };
  first.save(review, "reply", null);
  const second = journal(change.demo, storage);
  expect(second.read().some(pending)).toBe(true);
  expect(() => second.save({ ...review, id: crypto.randomUUID() }, "reply", null)).toThrow();
  const result = { review, at: 123000, status: "committed" as const, edition: 8 };
  expect(() =>
    second.save(review, "lookup", { ...result, review: { ...review, expires: 100 } }),
  ).toThrow();
  second.save(review, "lookup", result);
  expect(() =>
    second.save(review, "reply", { review, at: 123000, status: "declined", edition: null }),
  ).toThrow();
  expect(first.read().some(pending)).toBe(false);
  expect(first.read()[0]?.reply).toBeNull();
  expect(journal("a".repeat(64), storage).read()).toEqual([]);
});

it("keeps a final reply when another tab previously saw an open review", () => {
  const review = { change, id: crypto.randomUUID(), expires: 123456 };
  const at = 123;
  expect(
    pending({
      review,
      reply: { review, status: "committed", edition: 8, at },
      lookup: { review, status: "review", edition: null, at },
    }),
  ).toBe(false);
});

it("retains pending decisions and the latest twelve finished reviews per demo", () => {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i],
    getItem: (key: string) => map.get(key),
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  } as unknown as Storage;
  const log = journal(change.demo, storage);
  for (let i = 0; i < 14; i++) {
    const review = { id: crypto.randomUUID(), change, expires: 1000 + i };
    log.save(review, "reply", { review, status: "declined", at: 10, edition: null });
  }
  log.save({ change, expires: 1100, id: crypto.randomUUID() }, "reply", null);
  const rows = log.read();
  expect(rows).toHaveLength(13);
  expect(rows.filter(pending)).toHaveLength(1);
  expect(rows.at(-1)?.review.expires).toBe(1002);
});
