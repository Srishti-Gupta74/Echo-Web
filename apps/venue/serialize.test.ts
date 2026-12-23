import ICAL from "ical.js";
import { expect, it } from "vitest";
import { event } from "../publication";
import { serialize } from "./serialize";

const edition = {
  version: 7,
  published: "2026-12-20T08:30:00.000Z",
  room: "A-101",
  available: true,
};
it("preserves identity and escapes folded calendar text", () => {
  const title = `Échos, notes; \\ labs\n${"Réunion ".repeat(24)}`;
  const bytes = serialize(edition, { ...event, title });
  expect(bytes.endsWith("END:VCALENDAR\r\n")).toBe(true);
  expect(bytes).toContain("\r\n ");
  for (const line of bytes.split("\r\n"))
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  const item = ICAL.Component.fromString(bytes).getFirstSubcomponent("vevent");
  expect(item?.getFirstPropertyValue("summary")).toBe(title);
  expect(item?.getFirstPropertyValue("uid")).toBe(event.uid);
  expect(item?.getFirstPropertyValue("sequence")).toBe(7);
  expect(item?.getFirstPropertyValue("dtstamp")?.toString()).toBe("2026-12-20T08:30:00Z");
});

it("can identify the publisher while preserving session identity", () => {
  const file = serialize(
    { version: 1, room: "West Hall", published: new Date(0).toISOString(), available: true },
    undefined,
    "-//Forum//EN",
  );
  expect(file).toContain("PRODID:-//Forum//EN");
  expect(file).toContain("UID:workshop-42@festival.example");
});
