import { z } from "zod";
import { registered } from "./partners";

const name = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 -]*$/)
  .refine((s) => s.trim() === s);
const stamp = z.iso.datetime();
export const catalogSchema = z
  .strictObject({
    origin: z.string().refine(registered),
    version: z.int().positive(),
    rooms: z.array(name).min(1).max(100),
    aliases: z.array(z.strictObject({ name, room: name, from: stamp, until: stamp })).max(200),
  })
  .refine(
    ({ rooms, aliases }) =>
      new Set(rooms).size === rooms.length &&
      aliases.every(
        (a) =>
          rooms.includes(a.room) &&
          !rooms.includes(a.name) &&
          Date.parse(a.from) < Date.parse(a.until),
      ),
  );
export type Catalog = z.infer<typeof catalogSchema>;
type Interval = { startUtc: string; endUtc: string };

export function resolveRoom(catalog: Catalog, raw: string, session: Interval) {
  if (catalog.rooms.includes(raw)) return { kind: "known", room: raw } as const;
  const start = Date.parse(session.startUtc);
  const end = Date.parse(session.endUtc);
  const possible = catalog.aliases.filter(
    (a) => a.name === raw && Date.parse(a.from) < end && Date.parse(a.until) > start,
  );
  if (new Set(possible.map((a) => a.room)).size > 1) return { kind: "ambiguous" } as const;
  const exact = possible.find((a) => Date.parse(a.from) <= start && Date.parse(a.until) >= end);
  return exact
    ? ({ kind: "known", room: exact.room } as const)
    : ({ kind: "unlisted" } as const);
}
