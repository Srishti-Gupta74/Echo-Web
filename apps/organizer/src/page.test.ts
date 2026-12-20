import { expect, it, vi } from "vitest";
import { calendarUrl, event } from "../../publication";
import { comparePage } from "./page";

const goal = { ...event, status: "approved" as const };
const href = calendarUrl();
const html = `<!doctype html><html lang="en"><body><article data-session-uid="${goal.uid}" data-edition="4" data-published="2026-12-20T12:00:00Z">
<a download href="${href}">Download</a>
<section aria-label="Workshop details"><strong id="room">B-204</strong></section>
<p id="date">Friday, 8 January 2027</p>
<p id="time"><time id="start" datetime="${goal.startUtc}">09:00</time> – <time id="end" datetime="${goal.endUtc}">10:00</time> UTC</p>
</article></body></html>`;
it("reads ordinary text without loading scripts or resources", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  try {
    expect(
      comparePage(
        html.replace("<body>", '<body><script>fetch("/")</script><img src="/pixel">'),
        goal,
        href,
      ),
    ).toMatchObject({ result: "matches", event: { version: 4, room: "B-204" } });
    expect(comparePage(html.replace("B-204", "A-101"), goal, href).result).toBe("differs");
    expect(request).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each([
  ['id="room"', 'id="room" aria-label="A-101"'],
  ['id="room"', 'hidden id="room"'],
  ["<article ", '<article style="display:none" '],
  ["B-204", "<span hidden>B-204</span>A-101"],
  ["B-204", ""],
  ["09:00</time>", "12:00</time>"],
  ["Friday", "Sunday"],
  ["09:00:00Z", "10:00:00Z"],
  [goal.uid, "another"],
  [href, "https://other.example/fake.ics"],
  ["</article>", '</article><strong id="room">A-101</strong>'],
  ["</article>", "</article><article></article>"],
  ["data-edition", "other"],
  ["<body>", "<body><base href='/test'>"],
])("withholds a verdict on unsupported page %#", (from, to) => {
  expect(comparePage(html.replace(from, to), goal, href).result).toBe("unknown");
});
