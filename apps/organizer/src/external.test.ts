import { expect, it } from "vitest";
import { extract } from "./external";
import { compareSchedules } from "./schedule";

it("reads structured event data without rendering scripts", () => {
  const data = {
    "@graph": [
      {
        "@type": "MusicEvent",
        name: "Symphony",
        startDate: "2028-06-01T10:30:00+01:00",
        location: { name: "Town Hall" },
        eventStatus: "https://schema.org/EventCancelled",
      },
    ],
  };
  const output = extract(
    "web",
    '<script type="application/ld+json">' + JSON.stringify(data) + "</script>",
  );
  expect(output.rows[0]).toMatchObject({
    title: "Symphony",
    start: "2028-06-01T09:30:00.000Z",
    location: "Town Hall",
    status: "cancelled",
  });
});
it("binds a time and venue to their containing event", () => {
  const html =
    '<article><h2>Colloquium</h2><time datetime="2029-04-19"></time><span class="event-location">Lake &amp; Park</span></article>';
  expect(extract("web", html).rows[0]?.location).toBe("Lake & Park");
  expect(() => extract("web", html.replace("<article>", "<article hidden>"))).toThrow();
});
it("retains a supported single event while flagging recurring data", () => {
  const item =
    "BEGIN:VEVENT\r\nUID:id\r\nSUMMARY:Workshop\r\nDTSTART:20270705T123400Z\r\nEND:VEVENT\r\n";
  const data = extract(
    "calendar",
    "BEGIN:VCALENDAR\r\n" +
      item +
      item.replace("UID:id", "UID:multi\r\nRRULE:FREQ=DAILY") +
      "END:VCALENDAR\r\n",
  );
  expect(data.skipped).toBe(1);
  expect(data.rows[0]?.start).toBe("2027-07-05T12:34:00.000Z");
});

function listing(date: string, zone = "America/New_York") {
  return extract(
    "calendar",
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:session",
      "URL:https://events.example/talk/session/",
      "SUMMARY:Workshop - presenter",
      "LOCATION:Studio",
      `DTSTART;TZID=${zone}:${date}`,
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n"),
  );
}
it("matches a conference export across title variants and time zones", () => {
  const event = {
    title: "Workshop",
    date: "2028-07-09T16:00:00+02:00",
    url: "https://events.example/talk/session/",
  };
  const raw = JSON.stringify({
    schedule: {
      conference: { days: [{ rooms: { Studio: [event, { ...event, room: "Other" }] } }] },
    },
  });
  const ref = extract("conference", raw);
  expect(ref.skipped).toBe(1);
  const observed = listing("20280709T100000").rows;
  expect(
    compareSchedules(ref.rows, observed, ["start", "location", "title"])[0]?.fields.map(
      (f) => f.result,
    ),
  ).toEqual(["match", "match", "conflict"]);
  expect(listing("20280109T100000").rows[0]?.start).toBe("2028-01-09T15:00:00.000Z");
  expect(listing("20280109T100000", "Asia/Kathmandu").rows[0]?.start).toBe(
    "2028-01-09T04:15:00.000Z",
  );
});
it("rejects skipped and repeated wall times and unsupported zones", () => {
  expect(() => listing("20280312T023000")).toThrow();
  expect(() => listing("20281105T013000")).toThrow();
  expect(() => listing("20280101T010000", "Unknown/Zone")).toThrow();
});
