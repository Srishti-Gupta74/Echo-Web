import { z } from "zod";
import { fieldNames } from "./schedule";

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

const concepts = ["time", ...fieldNames, "everything"] as const;
type Concept = (typeof concepts)[number];
export const conceptSchema = { ...fieldSchema, items: { type: "string", enum: concepts } };
export const interpretedFields = z
  .array(z.enum(concepts))
  .min(1)
  .max(fieldNames.length)
  .refine((items) => new Set(items).size === items.length)
  .transform((items) =>
    items.includes("everything") && items.length > 1
      ? null
      : fieldNames.filter(
          (name) =>
            items.includes("everything") ||
            items.includes(name) ||
            (items.includes("time") && (name === "start" || name === "end")),
        ),
  );

const glossary: Record<Concept, string> = {
  title: "names, heading, called",
  time: "when, dates, hours, timing, time slot",
  start: "beginning, opening",
  end: "finish, closing",
  location: "where, room, place, address, venue, building, building name",
  status: "cancellation, cancelled, confirmed, confirmation",
  everything: "full, complete, fields, details, unrestricted, whole",
};

function terms(text: string) {
  return (
    " " +
    (text.toLowerCase().match(/[a-z]{3,}|\d+/g) ?? [])
      .map((word) => word.replace(/(?<![su])s$/, ""))
      .join(" ") +
    " "
  );
}

export function withGlossary(
  goal: string,
  entries: Record<string, string> = glossary,
  heading = "Relevant concepts",
) {
  const query = terms(goal);
  const matches = Object.entries(entries)
    .flatMap(([name, description]) =>
      [name, ...description.split(", ")].map((term) => ({ name, phrase: terms(term) })),
    )
    .filter(({ phrase }) => phrase.trim() && query.includes(phrase));
  const hints = new Set(
    matches
      .filter(
        ({ phrase }) =>
          !matches.some((other) => other.phrase !== phrase && other.phrase.includes(phrase)),
      )
      .map((match) => match.name),
  );
  return hints.size ? goal + "\n" + heading + ": " + [...hints].join(", ") : goal;
}

const examples: [string, Concept[]][] = [
  ["Check all pages for the address", ["location"]],
  ["Check the date of every event", ["time"]],
  ["Did the spreadsheet show a cancellation", ["status"]],
  ["Check the whole calendar", ["everything"]],
  ["Compare dates and venues", ["time", "location"]],
  ["Review the names, times and rooms", ["title", "time", "location"]],
  ["Check just the start time", ["start"]],
  ["Is every detail correct apart from cancellations?", ["title", "time", "location"]],
  ["Verify only the end time", ["end"]],
  ["Compare the whole record apart from times", ["title", "location", "status"]],
  ["Do the room and name agree?", ["location", "title"]],
  ["Look for discrepancies across every event", ["everything"]],
];
export const fieldPrompt = [
  "Return the exact fields the user wants compared. A search over the glossary may suggest concepts. Ignore irrelevant concepts. Exclude anything the user says to skip.",
  ...Object.entries(glossary).map(([name, description]) => name + " = " + description),
  "Examples:",
  ...examples.map(([goal, fields]) => goal + " -> " + JSON.stringify({ fields })),
].join("\n");

export const individualSchema = { ...fieldSchema, items: { type: "string", enum: fieldNames } };
export const repairPrompt = `A proposal mixed full and partial coverage. Resolve the user's scope. List individual event fields to INCLUDE. For "except" or "skip" remove those fields from the set: title, start, end, location, status.
Use title for name, start and end for time, location for venue, status for cancellation.
All but session name -> {"fields":["start","end","location","status"]}
Omit cancellations from the comparison -> {"fields":["title","start","end","location"]}
Check each detail apart from the room -> {"fields":["title","start","end","status"]}
Leave out dates from the full audit -> {"fields":["title","location","status"]}
Verify only the room -> {"fields":["location"]}`;
