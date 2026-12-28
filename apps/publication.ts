import { z } from "zod";
import workshop from "./organizer/src/workshop.json" with { type: "json" };

export const sites = {
  organizer: "http://127.0.0.1:5173",
  venue: "http://127.0.0.1:5174",
  network: "venue_calendar",
  reader: "calendar_reader",
  action: "read_calendar",
  calendar: "/workshop.ics",
} as const;
export const event = {
  name: "Northbridge Computing Forum",
  venue: "Northbridge University · Engineering Centre",
  description:
    "A practical workshop on replication, consensus and designing services that recover from failure. Bring a laptop for the small-group exercises.",
  ...workshop,
};
export const rooms = ["A-101", "B-204", "C-301", "D-402", "E-105"];
export const demoId = z.string().regex(/^[0-9a-f]{64}$/);
export const slotId = z.uuidv4();
export const sessionDraft = z
  .strictObject({
    title: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => s === s.trim() && !/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)),
    startUtc: z.iso.datetime({ precision: 0 }),
    endUtc: z.iso.datetime({ precision: 0 }),
    room: z.enum(rooms),
  })
  .refine((s) => s.startUtc < s.endUtc && s.startUtc >= "1970");
export type SessionDraft = z.infer<typeof sessionDraft>;
export function customSession(id: string, draft: SessionDraft) {
  return {
    ...event,
    ...draft,
    uid: demoId.parse(id) + "@echo.example",
    revision: 1,
    name: "Echo events",
    description: "Organizer-created demo event.",
  };
}
export const channel = z.enum(["page", "calendar"]);
export type Channel = z.infer<typeof channel>;
const assignment = z.string().min(1).max(40);
const version = z.int().positive();
const stamp = z.iso.datetime();
export const edition = z.strictObject({
  version,
  room: assignment,
  available: z.boolean(),
  published: stamp,
});
export type Edition = z.infer<typeof edition>;
export const venueState = z.strictObject({
  page: edition,
  calendar: edition,
  rooms: z.array(assignment),
});
export type VenueState = z.infer<typeof venueState>;
export const approval = z.strictObject({
  session: z.strictObject({
    title: z.string().min(1),
    uid: z.string().min(1),
    startUtc: stamp,
    endUtc: stamp,
  }),
  target: z.strictObject({
    venue: z.literal(sites.venue),
    network: z.literal(sites.network),
    calendar: z.literal(sites.calendar),
    action: z.literal(sites.action),
    reader: z.literal(sites.reader),
  }),
  revision: version,
  room: assignment,
  previous: assignment.nullable(),
  updated: stamp,
  rooms: z.array(assignment),
  id: demoId,
});
export type Approval = z.infer<typeof approval>;
export const edit = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("approve"), revision: version, room: assignment }),
  z.strictObject({
    operation: z.literal("release"),
    channel,
    delay: z.literal(15).optional(),
    version,
    room: assignment,
    available: z.boolean(),
  }),
  z.strictObject({ operation: z.literal("reset"), page: version, calendar: version }),
  z.strictObject({ operation: z.literal("restore"), revision: version }),
]);
export type Edit = z.infer<typeof edit>;
export function scoped(path: string, id?: string) {
  return id ? `${path}?demo=${demoId.parse(id)}` : path;
}
export function calendarUrl(id?: string) {
  return sites.venue + scoped(sites.calendar, id);
}
