import ICAL from "ical.js";
import { type Edition, event } from "../publication";

// Reserve one octet for the leading space on continuation lines.
ICAL.foldLength = 74;

export function serialize(
  release: Edition,
  workshop = event,
  product = "-//Northbridge//Computing Forum//EN",
) {
  const calendar = new ICAL.Component("vcalendar");
  calendar.addPropertyWithValue("version", "2.0");
  calendar.addPropertyWithValue("prodid", product);
  const entry = new ICAL.Component("vevent");
  calendar.addSubcomponent(entry);
  entry.addPropertyWithValue("uid", workshop.uid);
  entry.addPropertyWithValue("sequence", release.version);
  for (const [key, time] of [
    ["dtstamp", release.published],
    ["dtstart", workshop.startUtc],
    ["dtend", workshop.endUtc],
  ] as const) {
    entry.addPropertyWithValue(key, ICAL.Time.fromJSDate(new Date(time), true));
  }
  entry.addPropertyWithValue("summary", workshop.title);
  entry.addPropertyWithValue("location", release.room);
  entry.addPropertyWithValue("description", workshop.description);
  return `${calendar.toString()}\r\n`;
}
