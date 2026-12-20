import ICAL from "ical.js";
import { type ApprovedSession, label } from "./session";

export type EventFields = Pick<ApprovedSession, "uid" | "startUtc" | "endUtc" | "room"> & {
  version: number;
  published: string;
};
export type Comparison =
  { result: "matches" | "differs"; event: EventFields } | { result: "unknown"; reason: string };

function textField(event: ICAL.Component, name: string) {
  const fields = event.getAllProperties(name);
  if (fields.length !== 1 || fields[0]?.type !== "text") return null;
  return label.safeParse(fields[0].getFirstValue()).data ?? null;
}

function instant(event: ICAL.Component, name: string) {
  const fields = event.getAllProperties(name);
  const value = fields[0]?.getFirstValue();
  if (
    fields.length !== 1 ||
    !(value instanceof ICAL.Time) ||
    value.isDate ||
    fields[0]?.getParameter("tzid") ||
    value.zone !== ICAL.Timezone.utcTimezone
  )
    return null;
  return value.toString();
}

// ical.js can normalize malformed dates and mismatched component endings.
function supportedEnvelope(bytes: string) {
  const lines = bytes
    .replace(/\r?\n[ \t]/g, "")
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);
  if (
    lines.shift()?.toUpperCase() !== "BEGIN:VCALENDAR" ||
    lines.pop()?.toUpperCase() !== "END:VCALENDAR"
  )
    return false;
  let inEvent = false;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT" && !inEvent) {
      inEvent = true;
      continue;
    }
    if (upper === "END:VEVENT" && inEvent) {
      inEvent = false;
      continue;
    }
    if (!/^[\w-]+[:;]/.test(line) || /^(BEGIN|END)[:;]/i.test(line)) return false;
    if (/^SEQUENCE[:;]/i.test(line) && (!inEvent || !/^SEQUENCE:\d{1,10}$/i.test(line)))
      return false;
    if (/^(DTSTAMP|DTSTART|DTEND)[:;]/i.test(line)) {
      const parts =
        /^(?:DTSTAMP|DTSTART|DTEND)(?:;VALUE=DATE-TIME)?:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(
          line,
        );
      if (!inEvent || !parts) return false;
      const [, year, month, day, hour, minute, second] = parts;
      const timestamp = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
      if (new Date(timestamp).toISOString() !== timestamp) return false;
    }
  }
  return !inEvent;
}

export function compareCalendar(bytes: string, goal: ApprovedSession): Comparison {
  const invalid: Comparison = {
    result: "unknown",
    reason: "The file isn’t a supported iCalendar document.",
  };
  try {
    if (!supportedEnvelope(bytes)) return invalid;
    const calendar = ICAL.Component.fromString(bytes);
    if (
      calendar.name !== "vcalendar" ||
      textField(calendar, "version") !== "2.0" ||
      !textField(calendar, "prodid") ||
      calendar.hasProperty("method")
    )
      return invalid;
    const events = calendar.getAllSubcomponents("vevent");
    const candidates = events.filter((event) => textField(event, "uid") === goal.uid);
    if (events.some((event) => !textField(event, "uid")) || candidates.length !== 1) {
      return {
        result: "unknown",
        reason: "The file must identify exactly one event for this workshop.",
      };
    }
    const event = candidates[0];
    if (!event || event.hasProperty("duration")) return invalid;
    const published = instant(event, "dtstamp");
    const sequences = event.getAllProperties("sequence");
    const version = sequences.length ? sequences[0]?.getFirstValue() : 0;
    if (
      !published ||
      sequences.length > 1 ||
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 0 ||
      version > 2147483647
    )
      return invalid;
    if (
      ["rrule", "rdate", "exdate", "exrule", "recurrence-id"].some((name) =>
        event.hasProperty(name),
      )
    ) {
      return { result: "unknown", reason: "Recurring workshops aren’t supported." };
    }
    if (
      event.hasProperty("status") &&
      textField(event, "status")?.toUpperCase() !== "CONFIRMED"
    ) {
      return { result: "unknown", reason: "The event is cancelled or unconfirmed." };
    }
    const startUtc = instant(event, "dtstart");
    const endUtc = instant(event, "dtend");
    if (startUtc !== goal.startUtc || endUtc !== goal.endUtc) {
      return { result: "unknown", reason: "The workshop’s UTC times could not be confirmed." };
    }
    const room = textField(event, "location");
    if (!room)
      return { result: "unknown", reason: "The workshop needs one unambiguous location." };
    return {
      result: room === goal.room ? "matches" : "differs",
      event: { uid: goal.uid, startUtc, endUtc, room, version, published },
    };
  } catch {
    return invalid;
  }
}
