import ICAL from "ical.js";
import { type ApprovedSession, label } from "./session";

type EventFields = Pick<ApprovedSession, "uid" | "startUtc" | "endUtc" | "room">;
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

export function compareCalendar(bytes: string, goal: ApprovedSession): Comparison {
  const invalid: Comparison = {
    result: "unknown",
    reason: "The file isn’t a supported iCalendar document.",
  };
  try {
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
    if (!event || !instant(event, "dtstamp") || event.hasProperty("duration")) return invalid;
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
      event: { uid: goal.uid, startUtc, endUtc, room },
    };
  } catch {
    return invalid;
  }
}
