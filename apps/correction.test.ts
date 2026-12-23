import { expect, it } from "vitest";
import { effect, permission, record, sameReview } from "./correction";
import { event } from "./publication";

const { uid, startUtc, endUtc } = event;
const change = {
  demo: "a".repeat(64),
  uid,
  startUtc,
  endUtc,
  revision: 12,
  version: 7,
  catalog: 3,
  policy: permission,
  before: "A-101",
  after: "B-204",
};
const review = { id: crypto.randomUUID(), change, expires: 120000 };
it("binds each review to one exact calendar effect and deadline", () => {
  expect(
    sameReview(review, { ...review, change: { ...effect.parse(change), after: "B-204" } }),
  ).toBe(true);
  for (const diff of [
    { after: "C-301" },
    { revision: 13 },
    { version: 8 },
    { catalog: 4 },
    { demo: "b".repeat(64) },
  ])
    expect(sameReview(review, { ...review, change: { ...change, ...diff } })).toBe(false);
  expect(sameReview(review, { ...review, expires: 120001 })).toBe(false);
  for (const diff of [
    { before: "B-204" },
    { uid: "other" },
    { policy: { ...permission, path: "/" } },
    { role: "editor" },
  ])
    expect(effect.safeParse({ ...change, ...diff }).success).toBe(false);
});
it("requires a matching edition on a commit receipt", () => {
  const receipt = { review, status: "committed", at: 500, edition: 8 };
  expect(record.safeParse(receipt).success).toBe(true);
  expect(record.safeParse({ ...receipt, edition: 10 }).success).toBe(false);
});
