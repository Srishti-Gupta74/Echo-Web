import { catalogSchema } from "../catalog";
import { sites } from "../publication";

export function venueCatalog(rooms: string[]) {
  const mapping = (name: string, room: string) => ({
    name,
    room,
    from: "2027-01-01T00:00:00Z",
    until: "2027-02-01T00:00:00Z",
  });
  return catalogSchema.parse({
    version: 3,
    origin: sites.venue,
    rooms,
    aliases: [
      mapping("Upper Auditorium", "B-204"),
      mapping("Seminar Hall", "C-301"),
      mapping("East Wing", "A-101"),
      mapping("East Wing", "E-105"),
    ],
  });
}

export function publicationNames(rooms: string[]) {
  return [...new Set([...rooms, ...venueCatalog(rooms).aliases.map((a) => a.name)])];
}
