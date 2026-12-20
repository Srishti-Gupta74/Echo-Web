import { afterEach, expect, it, vi } from "vitest";
import { event, rooms, sites } from "../../publication";
import { venueCatalog } from "../../venue/rooms";
import { serialize } from "../../venue/serialize";
import { evaluate } from "./decision";
import { collect, confirm } from "./sources";

const goal = {
  uid: event.uid,
  room: event.room,
  startUtc: event.startUtc,
  endUtc: event.endUtc,
  status: "approved" as const,
  title: event.title,
  revision: event.revision,
};
const id = "e".repeat(64);
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
it("keeps the file when the page times out, with the same public selector and no cookies", async () => {
  const paths: string[] = [];
  const file = serialize({
    room: "A-101",
    published: "2026-11-01T00:00:00Z",
    version: 5,
    available: true,
  });
  const fetch = vi.fn(async (url: string) => {
    paths.push(url);
    if (url.includes("rooms.json"))
      return Response.json({ catalog: venueCatalog(rooms), page: null, calendar: null });
    if (url.includes(".ics"))
      return new Response(file, { headers: { "Content-Type": "text/calendar" } });
    if (url.startsWith("/session"))
      return Response.json({
        uid: event.uid,
        room: event.room,
        startUtc: event.startUtc,
        endUtc: event.endUtc,
        status: "approved",
        title: event.title,
        revision: event.revision,
      });
    throw new DOMException("timeout", "TimeoutError");
  });
  vi.stubGlobal("fetch", fetch);
  const result = await confirm(await collect("both", goal, signal, id), signal, id);
  expect(paths).toEqual(
    [
      `${sites.venue}/rooms.json`,
      `${sites.venue}/`,
      `${sites.venue}/workshop.ics`,
      "/session.json",
    ].map((path) => `${path}?demo=${id}`),
  );
  expect(fetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ credentials: "omit", redirect: "error", cache: "no-store" }),
  );
  expect(evaluate(result, Date.now()).rows.map((r) => r.result)).toEqual([
    "unknown",
    "differs",
  ]);
});
it("calendar scope does not request a page and never follows a catalog URL", async () => {
  const fetch = vi.fn(async () => Response.json({ url: "https://other.example" }));
  vi.stubGlobal("fetch", fetch);
  const sample = await collect("calendar", goal, signal);
  expect(sample.policy).toBeNull();
  expect(sample.readings).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});
