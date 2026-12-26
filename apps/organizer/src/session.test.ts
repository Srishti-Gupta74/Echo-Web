import { describe, expect, it } from "vitest";
import { readApprovedSession } from "./session";
import workshop from "./workshop.json";

describe("approved session", () => {
  it("reads the room and revision from the supplied release", () => {
    const changed = { ...workshop, revision: 13, room: "C-301" };
    expect(readApprovedSession(changed)).toEqual(changed);
    expect(readApprovedSession(workshop)).toEqual(workshop);
  });

  it.each([
    { status: "draft" },
    { uid: "" },
    { title: " " },
    { room: undefined },
    { room: "B-\u202e402" },
    { room: "B-\u200b204" },
    { title: "Workshop\u0000cancelled" },
    { room: "B-204\nC-301" },
    { revision: 0 },
    { revision: 1.5 },
    { startUtc: "2027-01-08T09:00:00" },
    { endUtc: "2027-02-29T10:00:00Z" },
    { endUtc: workshop.startUtc },
    { startUtc: "2027-01-08T11:00:00Z" },
  ])("rejects an invalid release with %j", (change) => {
    expect(readApprovedSession({ ...workshop, ...change })).toBeNull();
  });

  it("withholds the goal when the source is missing", () => {
    expect(readApprovedSession(null)).toBeNull();
  });
});
