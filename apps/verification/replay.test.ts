import { expect, it, vi } from "vitest";
import { permission } from "../correction";
import workshop from "../organizer/src/workshop.json";
import { calendarUrl, event, rooms } from "../publication";
import { venueCatalog } from "../venue/rooms";
import { describeGoal, type Evidence } from "./index";
import { receipt, replay } from "./replay";

const goal = describeGoal(workshop);
if (!goal) throw Error();
const demo = "b".repeat(64);
const { uid, startUtc, endUtc } = event;
const data: Evidence = {
  scope: "calendar",
  goal,
  latest: goal,
  policy: { catalog: venueCatalog(rooms), page: null, calendar: null },
  started: 1,
  completed: 3,
  readings: [
    {
      channel: "calendar",
      url: calendarUrl(demo),
      at: 2,
      comparison: {
        result: "differs",
        event: {
          uid,
          startUtc,
          endUtc,
          room: "A-101",
          version: 7,
          published: "2026-01-01T00:00:00Z",
        },
      },
    },
  ],
};
it("recomputes the recorded verdict without location queries or network", () => {
  const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error());
  try {
    const item = receipt(data, "direct");
    const bytes = JSON.stringify(item);
    expect(bytes).not.toContain(demo);
    expect(replay(JSON.parse(bytes)).agrees).toBe(true);
    expect(item.decision.result).toBe("differs");
    expect(replay({ ...item, decision: { ...item.decision, result: "matches" } }).agrees).toBe(
      false,
    );
    expect(() => replay({ ...item, schema: 2 })).toThrow();
    expect(() => replay({ ...item, credentials: "unwanted" })).toThrow();
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("keeps the reviewed effect and lookup while removing full identifiers", () => {
  const review = {
    id: crypto.randomUUID(),
    expires: 50,
    change: {
      demo,
      uid,
      startUtc,
      endUtc,
      revision: 12,
      version: 7,
      before: "A-101",
      after: "B-204",
      catalog: 3,
      policy: permission,
    },
  };
  const item = receipt(data, "direct", crypto.randomUUID(), [
    { review, reply: null, lookup: { review, status: "committed", edition: 8, at: 20 } },
  ]);
  expect(item.history[0]?.lookup?.edition).toBe(8);
  expect(JSON.stringify(item)).not.toContain(review.id);
  expect(JSON.stringify(item)).not.toContain(demo);
  expect(replay(item).agrees).toBe(true);
  const row = item.history[0];
  if (!row?.lookup) throw Error();
  for (const lookup of [
    { ...row.lookup, edition: 19 },
    { ...row.lookup, status: "expired", edition: null },
  ]) {
    expect(() =>
      replay({ ...item, history: [{ ...row, reply: row.lookup, lookup }] }),
    ).toThrow();
  }
});

it("rejects substituted sources and private query strings on import", () => {
  const item = receipt(data, "direct");
  const reading = item.data.readings[0];
  if (!reading) throw Error();
  for (const url of [
    calendarUrl(demo),
    reading.url + "#other",
    new URL(reading.url).origin + "/",
    "https://other.example/event.ics",
  ]) {
    expect(() =>
      replay({ ...item, data: { ...item.data, readings: [{ ...reading, url }] } }),
    ).toThrow();
  }
});

it("requires one publisher, one reading per target and a representable clock", () => {
  const item = receipt(data, "direct");
  const first = item.data.readings[0];
  if (!first) throw Error();
  for (const changes of [
    { completed: Number.MAX_SAFE_INTEGER },
    { scope: "both" },
    { readings: [first, first] },
    { readings: [{ ...first, at: 4 }] },
    { readings: [{ ...first, url: first.url.replace(":5174", ":5175") }] },
  ]) {
    expect(() => replay({ ...item, data: { ...item.data, ...changes } })).toThrow();
  }
});
