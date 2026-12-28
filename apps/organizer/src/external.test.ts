import { expect, it } from "vitest";
import { extract } from "./external";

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
