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
  title: "names, heading, called, naming, renamed",
  time: "when, dates, days, hours, timing, time slot, timeslot, timestamp",
  start: "beginning, opening, begin, kickoff",
  end: "finish, finishes, closing, final time",
  location:
    "where, room, place, address, addresses, venue, building, meeting point, space, room name, building name, venue name",
  status: "statuses, cancellation, cancelled, canceled, confirmed, confirmation, called off",
  everything: "full, complete, fields, details, unrestricted, whole, entire, attributes",
};

function terms(text: string) {
  return (text.toLowerCase().match(/[a-z]{3,}|\d+/g) ?? []).map((word) =>
    word.replace(/(?<![su])s$/, ""),
  );
}

function boundaryTerms(field: "start" | "end") {
  const forms = [field + "ing", ...glossary[field].split(", ")];
  return [
    ...forms,
    ...[field, ...forms].flatMap((name) =>
      ["time", "timestamp", "date"].map((unit) => name + " " + unit),
    ),
  ].join(", ");
}

const fieldIndex = {
  ...glossary,
  start: boundaryTerms("start"),
  end: boundaryTerms("end"),
};

const auditTerms = {
  everything: glossary.everything
    .split(", ")
    .filter((term) => term !== "whole" && term !== "entire")
    .join(", "),
};

export function mentions(goal: string, entries: Record<string, string> = fieldIndex) {
  const query = terms(goal);
  const matches: { name: string; start: number; end: number }[] = [];
  for (const [name, description] of Object.entries(entries)) {
    for (const term of [name, ...description.split(", ")]) {
      const phrase = terms(term);
      if (!phrase.length) continue;
      for (let start = 0; start + phrase.length <= query.length; start++) {
        if (phrase.every((word, i) => query[start + i] === word))
          matches.push({ name, start, end: start + phrase.length });
      }
    }
  }
  const hints = new Set<string>();
  for (const { name, start, end } of matches) {
    const covered = matches.some(
      (other) =>
        other.start <= start && other.end >= end && other.end - other.start > end - start,
    );
    if (!covered) hints.add(name);
  }
  return hints;
}

export function withGlossary(
  goal: string,
  entries: Record<string, string> = fieldIndex,
  heading = "Relevant concepts",
  fallback = "unspecified. Consider a full comparison if no criteria are requested.",
) {
  const hints = mentions(goal, entries);
  // A quantity can describe the publications while the requested attributes remain narrow.
  if (
    entries === fieldIndex &&
    hints.size > 1 &&
    hints.has("everything") &&
    !mentions(goal, auditTerms).size
  )
    hints.delete("everything");
  const hint = hints.size ? [...hints].join(", ") : fallback;
  return hint ? goal + "\n" + heading + ": " + hint : goal;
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
