import { expect, it } from "vitest";
import { permission } from "../../correction";
import { type Channel, calendarUrl, event, rooms } from "../../publication";
import { venueCatalog } from "../../venue/rooms";
import { type Evidence, evaluate, propose, type Reading } from "./decision";

const goal = { ...event, status: "approved" as const };
const policy = { catalog: venueCatalog(rooms), page: null, calendar: null };
function read(channel: Channel, room = goal.room, at = 1000): Reading {
  return {
    channel,
    url: channel,
    at,
    comparison: {
      result: "matches",
      event: { ...goal, room, version: 9, published: "2026-12-20T00:00:00Z" },
    },
  };
}
const page = read("page");
const calendar = read("calendar");
const base: Evidence = {
  scope: "both",
  goal,
  latest: goal,
  policy,
  started: 1000,
  completed: 1100,
  readings: [page, calendar],
};
const check = (changes: Partial<Evidence>, now = 1100) =>
  evaluate({ ...base, ...changes }, now);

it("requires both distinct, recent observations and the same approval", () => {
  expect(check({}).result).toBe("matches");
  for (const readings of [
    [],
    [calendar],
    [page, page, calendar],
    [page, read("calendar", "B204")],
  ])
    expect(check({ readings }).result).not.toBe("matches");
  expect(check({ latest: null }).result).toBe("unknown");
  expect(check({ latest: { ...goal, revision: 13 } }).result).toBe("superseded");
  expect(check({ policy: null }).result).toBe("unknown");
  expect(check({}, 30999).result).toBe("matches");
  expect(check({}, 31000).result).toBe("unknown");
  expect(evaluate(base, 1200, 200).result).toBe("unknown");
});
it("keeps a confirmed difference alongside an ambiguous label or a failed read", () => {
  const stale = read("calendar", "C-301");
  const ambiguous = read("page", "East Wing");
  const failed: Reading = { ...page, comparison: { result: "unknown", reason: "Unavailable" } };
  for (const p of [ambiguous, failed]) {
    const verdict = check({ readings: [p, stale] });
    expect(verdict.result).toBe("partial");
    expect(verdict.rows.map((r) => r.result)).toEqual(["unknown", "differs"]);
  }
  expect(check({ readings: [read("page", "Upper Auditorium"), calendar] }).result).toBe(
    "matches",
  );
});
it("time alone cannot establish delivery", () => {
  const delayed = { ...policy, calendar: new Date(11000).toISOString() };
  const readings = [page, read("calendar", "A-101")];
  const row = (now: number) => check({ policy: delayed, readings }, now).rows[1];
  expect(row(10999)).toMatchObject({ result: "pending", event: { room: "A-101" } });
  expect(row(11000)?.result).toBe("unknown");
  const next = { started: 11000, completed: 11001 };
  const fresh = read("page", goal.room, 11000);
  for (const room of ["B-204", "C-301"]) {
    expect(
      check({ ...next, readings: [fresh, read("calendar", room, 11000)] }, 11001).result,
    ).toBe(room === goal.room ? "matches" : "differs");
  }
});

it("offers review only for a fresh scoped calendar mismatch with explicit permission", () => {
  const demo = "b".repeat(64);
  const file = { ...read("calendar", "A-101"), url: calendarUrl(demo) };
  const e = { ...base, readings: [page, file], policy: { ...policy, review: permission } };
  expect(propose(e, demo, 1200)).toMatchObject({ version: 9, before: "A-101", after: "B-204" });
  for (const delta of [
    { policy },
    { latest: null },
    { readings: [page, calendar] },
    { readings: [page, { ...read("calendar", "East Wing"), url: file.url }] },
  ])
    expect(propose({ ...e, ...delta }, demo, 1200)).toBeNull();
  expect(propose(e, demo, 32000)).toBeNull();
  expect(propose(e, "c".repeat(64), 1200)).toBeNull();
});
