import { expect, it } from "vitest";
import { compareSchedules, entry, readCsv, sheetRows } from "./schedule";

const source = entry.parse({
  uid: "one",
  title: "Lab",
  location: "Portico",
  start: "2028-03-07T04:30:00Z",
  evidence: "Event",
});
it("normalizes offsets and detects distinct fields on a renamed event", () => {
  const ref = sheetRows([
    ["title", "location", "start", "uid"],
    ["Math", "Hall", "2028-03-07T10:00:00+05:30", "one"],
  ]);
  expect(
    compareSchedules(ref, [source], ["title", "location", "start", "end"])[0]?.fields.map(
      (f) => f.result,
    ),
  ).toEqual(["conflict", "conflict", "match", "unknown"]);
});
it("withholds ambiguous, missing and date-only comparisons", () => {
  for (const rows of [[], [source, source], [{ ...source, start: "2028-03-07" }]])
    expect(compareSchedules([source], rows, ["start"])[0]?.fields[0]?.result).toBe("unknown");
});
it("preserves quoted cells and validates the entire schedule", () => {
  expect(readCsv('title,location\r\n"Lab, A","Room ""2"""\r\nLab B,Field')[0]?.location).toBe(
    'Room "2"',
  );
  for (const csv of [
    'title\n"A',
    "title,start\nB,2028-02-30",
    "title,start\nB,2028-02-10T10:00",
    "title,title\nA,B",
  ])
    expect(() => readCsv(csv)).toThrow();
});
it("requires unique identities and never reuses a renamed event by title", () => {
  const renamed = { ...source, title: "Workshop" };
  const other = { ...source, uid: "two" };
  const anonymous = { ...source, uid: undefined };
  for (const [ref, rows] of [
    [[source], [other]],
    [[source, renamed], [source]],
    [[anonymous], [source, renamed]],
    [[source, anonymous], [anonymous]],
  ] as const) {
    const result = compareSchedules([...ref], [...rows], ["location"]);
    expect(result.every((f) => !f.observed && f.fields[0]?.result === "unknown")).toBe(true);
  }
  const result = compareSchedules([renamed, anonymous], [source], ["title"]);
  expect(result.map((f) => f.fields[0]?.result)).toEqual(["conflict", "unknown"]);
  expect(compareSchedules([anonymous], [source], ["location"])[0]?.observed).toBe(source);
});
it("reports invalid timestamps through schema validation", () => {
  expect(entry.safeParse({ ...source, start: "tomorrow" }).success).toBe(false);
});
it("does not merge duplicate event links, reuse linked events or override different IDs", () => {
  const ref = { ...source, uid: undefined, eventUrl: "https://events.example/talk/" };
  const renamed = { ...ref, title: "Seminar" };
  const anonymous = { ...ref, eventUrl: undefined };
  expect(compareSchedules([ref], [ref, renamed], ["start"])[0]?.observed).toBeUndefined();
  expect(compareSchedules([ref, renamed], [ref], ["start"]).every((f) => !f.observed)).toBe(
    true,
  );
  expect(
    compareSchedules([renamed, anonymous], [ref], ["start"]).map((f) => !!f.observed),
  ).toEqual([true, false]);
  expect(
    compareSchedules([{ ...ref, uid: "a" }], [{ ...ref, uid: "b" }], ["start"])[0]?.observed,
  ).toBeUndefined();
});
