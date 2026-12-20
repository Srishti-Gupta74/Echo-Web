import { afterEach, expect, it, vi } from "vitest";
import { rooms, sites } from "../../publication";
import manifest from "../../venue/agent-manifest.json";
import { venueCatalog } from "../../venue/rooms";
import { serialize } from "../../venue/serialize";
import network from "../../venue/venue_calendar.json";
import { evaluate } from "./decision";
import { directCheck } from "./direct";
import workshop from "./workshop.json";

afterEach(() => vi.unstubAllGlobals());
it("checks the same public files without model calls and honors refusal", async () => {
  vi.stubGlobal("location", { origin: sites.organizer });
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    if (url === "/session.json") return Response.json(workshop);
    if (url.endsWith("/agent-manifest.json")) return Response.json(manifest);
    if (url.endsWith("/venue_calendar.json")) return Response.json(network);
    if (url.endsWith("/rooms.json"))
      return Response.json({ catalog: venueCatalog(rooms), page: null, calendar: null });
    if (url.endsWith(".ics"))
      return new Response(
        serialize({
          version: 5,
          room: "Upper Auditorium",
          published: "2026-12-20T00:00:00Z",
          available: true,
        }),
        { headers: { "Content-Type": "text/calendar" } },
      );
    return new Response(null, { status: 503 });
  });
  const run = (allow: boolean) =>
    directCheck("both", async () => allow, new AbortController().signal);
  expect((await run(false)).kind).toBe("declined");
  expect(urls).toEqual(["/session.json"]);
  urls.length = 0;
  const result = await run(true);
  if (result.kind !== "observed") throw new Error();
  expect(evaluate(result.evidence, Date.now()).rows.map((r) => r.result)).toEqual([
    "unknown",
    "matches",
  ]);
  expect(urls).toHaveLength(7);
  expect(urls.some((url) => url.includes("/api/"))).toBe(false);
});
