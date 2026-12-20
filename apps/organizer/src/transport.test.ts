import { afterEach, expect, it, vi } from "vitest";
import { loadNetwork, peer, venue } from "./networks";
import { readText } from "./transport";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "https://other.example/venue_calendar",
  `${venue}/wrong`,
  `${peer}?extra`,
  `${peer}/`,
])("refuses %s without discovery", async (url) => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("location", { origin: "http://127.0.0.1:5173" });
  await expect(loadNetwork(url, new AbortController().signal)).rejects.toThrow("not allowed");
  expect(request).not.toHaveBeenCalled();
});

it("stops an oversized response even without a length header", async () => {
  vi.stubGlobal(
    "fetch",
    () => new Response("x".repeat(65537), { headers: { "content-type": "text/calendar" } }),
  );
  await expect(readText("file", new AbortController().signal, "text/calendar")).rejects.toThrow(
    "64 KB",
  );
});

it("rejects an unexpected media type", async () => {
  vi.stubGlobal("fetch", () => new Response("<p>unavailable</p>"));
  await expect(readText("file", new AbortController().signal, "text/calendar")).rejects.toThrow(
    "unavailable",
  );
});
