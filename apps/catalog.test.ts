import { expect, it } from "vitest";
import { catalogSchema, resolveRoom } from "./catalog";
import { event, sites } from "./publication";

const mapping = {
  name: "Upper Auditorium",
  room: "B-204",
  from: event.startUtc,
  until: event.endUtc,
};
const catalog = catalogSchema.parse({
  origin: sites.venue,
  version: 3,
  rooms: ["A-101", "B-204"],
  aliases: [mapping],
});
it("uses declared aliases only for the full sitting", () => {
  expect(resolveRoom(catalog, mapping.name, event)).toEqual({ kind: "known", room: "B-204" });
  for (const name of ["B204", "B 204", "Upper auditorium", " B-204"])
    expect(resolveRoom(catalog, name, event).kind).toBe("unlisted");
  expect(
    resolveRoom(catalog, mapping.name, { ...event, endUtc: "2027-01-08T10:01:00Z" }).kind,
  ).toBe("unlisted");
});
it("rejects even a partial overlap with another room", () => {
  const other = {
    ...mapping,
    room: "A-101",
    from: "2027-01-08T09:59:00Z",
    until: "2027-01-08T11:00:00Z",
  };
  const lookup = (from: string) =>
    resolveRoom({ ...catalog, aliases: [mapping, { ...other, from }] }, mapping.name, event);
  expect(lookup(other.from).kind).toBe("ambiguous");
  expect(lookup(event.endUtc).kind).toBe("known");
});
it("refuses shadowed room codes, foreign origins and unbound labels", () => {
  for (const changes of [
    { origin: sites.organizer },
    { rooms: ["A-101"] },
    { aliases: [{ ...mapping, name: "A-101" }] },
    { aliases: [{ ...mapping, until: mapping.from }] },
  ])
    expect(catalogSchema.safeParse({ ...catalog, ...changes }).success).toBe(false);
});
