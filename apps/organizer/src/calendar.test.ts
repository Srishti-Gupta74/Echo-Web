import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compareCalendar } from "./calendar";
import { readApprovedSession } from "./session";
import workshop from "./workshop.json";

const file = readFileSync(
  new URL("../../../tests/workshop.ics", import.meta.url),
  "utf8",
).replaceAll("\r\n", "\n");
const goal = readApprovedSession(workshop);
if (!goal) throw new Error("Invalid workshop");
const changed = (value: string) => file.replace("LOCATION:A-101", value);

it("compares the observed room to the supplied release", () => {
  expect(compareCalendar(file, goal)).toMatchObject({
    result: "differs",
    event: { room: "A-101" },
  });
  expect(compareCalendar(changed("LOCATION:B-204"), goal).result).toBe("matches");
  expect(compareCalendar(file, { ...goal, room: "A-101" }).result).toBe("matches");
});

it("decodes folded lines and escaped text", () => {
  expect(compareCalendar(changed("LOCATION:East\\, Hall\\;\r\n  Upper"), goal)).toMatchObject({
    event: { room: "East, Hall; Upper" },
  });
});

it.each([
  "invalid",
  file.replace("END:VEVENT", "END:VTODO"),
  file.replace("090000Z", "090000ZX"),
  file.replace("DTSTART:20270108T090000Z", "DTSTART:20270108T086000Z"),
  file.replace("DTSTAMP:20261220", "DTSTAMP:20260229"),
  "<html>Unavailable</html>",
  file.replace("workshop-42", "other"),
  file.replace("090000Z", "090001Z"),
  file.replace("100000Z", "100000"),
  file.replace("DTSTART:", "DTSTART;TZID=Europe/London:"),
  file.replace("DTEND", "X-END"),
  file.replace("END:VCALENDAR", ""),
  file.replace(/BEGIN:VEVENT.*END:VEVENT/s, "$&\n$&"),
  ...[
    "",
    "LOCATION:",
    "LOCATION:   ",
    "LOCATION:B-\u2066204",
    "LOCATION:X\nLOCATION:Y",
    "STATUS:CANCELLED",
    "RRULE:FREQ=WEEKLY",
    "RECURRENCE-ID:20270108T090000Z",
    "UID:other",
  ].map((field) =>
    changed(field.startsWith("LOCATION") || !field ? field : `LOCATION:B-204\n${field}`),
  ),
])("withholds comparison for unsupported evidence %#", (sample) => {
  expect(compareCalendar(sample, goal).result).toBe("unknown");
});

it("keeps the calendar sequence and stamp independent of the organizer revision", () => {
  expect(compareCalendar(file, goal)).toMatchObject({
    event: { version: 7, published: "2026-12-20T08:30:00Z" },
  });
  expect(compareCalendar(file.replace("SEQUENCE:7\n", ""), goal)).toMatchObject({
    event: { version: 0 },
  });
});

it.each(["7\nSEQUENCE:8", "7x", "-1", "2147483648"])(
  "rejects invalid calendar sequence %s",
  (value) => {
    expect(compareCalendar(file.replace("SEQUENCE:7", `SEQUENCE:${value}`), goal).result).toBe(
      "unknown",
    );
  },
);
