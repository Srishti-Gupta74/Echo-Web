import { expect, it } from "vitest";
import { permission } from "../correction";
import { event, rooms } from "../publication";
import { sourceMatches, targetMatches } from "./preconditions";

const { uid, startUtc, endUtc, title, revision, room, status } = event;
const change = {
  demo: "f".repeat(64),
  uid,
  startUtc,
  endUtc,
  revision,
  version: 7,
  catalog: 3,
  policy: permission,
  before: "A-101",
  after: room,
};
const current = {
  room: "A-101",
  version: 7,
  published: new Date(0).toISOString(),
  available: true,
};
it("requires an approved current revision for the exact session", () => {
  const source = { uid, startUtc, endUtc, title, revision, room, status };
  expect(sourceMatches(change, source)).toBe(true);
  for (const patch of [
    { uid: "other" },
    { revision: 13 },
    { room: "C-301" },
    { status: "draft" },
    { endUtc: startUtc },
  ])
    expect(sourceMatches(change, { ...source, ...patch })).toBe(false);
});
it("blocks pending, ambiguous, equivalent and outdated releases", () => {
  expect(targetMatches(change, current, rooms, 10)).toBe(true);
  for (const patch of [
    { version: 8 },
    { available: false },
    { published: new Date(20).toISOString() },
    { room: "C-301" },
  ])
    expect(targetMatches(change, { ...current, ...patch }, rooms, 10)).toBe(false);
  for (const before of ["East Wing", "Upper Auditorium", "Annex"])
    expect(targetMatches({ ...change, before }, { ...current, room: before }, rooms, 10)).toBe(
      false,
    );
});
