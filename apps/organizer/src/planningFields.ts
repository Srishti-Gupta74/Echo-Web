import { z } from "zod";
import { type Field, fieldNames } from "./schedule";

const choices = [...fieldNames, "all"] as const;
export const fieldSchema = {
  type: "array",
  items: { type: "string", enum: choices },
  minItems: 1,
  maxItems: fieldNames.length,
};
export const fieldSet = z
  .array(z.enum(fieldNames))
  .min(1)
  .max(fieldNames.length)
  .refine((fields) => new Set(fields).size === fields.length);
export const requestedFields = z
  .union([fieldSet, z.tuple([z.literal("all")])])
  .transform((fields) =>
    fieldNames.filter((name) => fields[0] === "all" || fields.some((f) => f === name)),
  );

export const fieldInstructions =
  "Identify exactly which event attributes the user wants compared. Include every requested attribute and omit exclusions. Ignore the choice or number of sources, how many events, and whether to draft edits. title = name of an event or session. start = start date/time. end = finish date/time. Dates, schedule times, when, timing and hours mean both start and end unless a specific boundary is requested. location = where, venue, room, address, building or meeting point. status = cancellation or confirmation. Use [all] only for full audits. Never include status for a list of event details unless the user actually asked about status, cancellation or confirmation. All events does not mean all fields.";

const examples: [string, Field[] | ["all"]][] = [
  ["Check all pages for the address", ["location"]],
  ["Find changes to the date on each calendar", ["start", "end"]],
  ["For the spreadsheet check cancellation", ["status"]],
  ["Check every detail on the calendar", ["all"]],
  ["Do the starting times and names agree?", ["start", "title"]],
  ["Verify session names at all venues", ["title"]],
  ["Compare all file downloads for dates and rooms", ["start", "end", "location"]],
  ["Check everything except times", ["title", "location", "status"]],
  ["Is the venue and session name correct?", ["location", "title"]],
  [
    "Does the site have correct names, dates and venues for all events?",
    ["title", "start", "end", "location"],
  ],
  ["Confirm the closing time across sources", ["end"]],
];
export const fieldPrompt = [
  `Extract the user's comparison criteria. Focus on what to compare, ignoring the choice of publication. Return the exact set of fields. Exclude unwanted fields.
title = event name, session heading
start = start or beginning only
end = end or finish only
start and end = date, time, when, hours, timing, duration, time slot
location = where, room, place, address, venue, building name
status = cancellation or confirmation
all = everything, full audit, no specific criteria
Examples:`,
  ...examples.map(([goal, fields]) => goal + " -> " + JSON.stringify({ fields })),
].join("\n");
