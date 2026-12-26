import { afterEach, expect, it, vi } from "vitest";
import { loadNetwork, peer, venue } from "./networks";
import { readText, responseJson } from "./transport";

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

it("limits and strictly decodes management and review responses", async () => {
  const headers = { "Content-Type": "Application/JSON; charset=utf-8" };
  await expect(responseJson(new Response("{}", { headers }))).resolves.toEqual({});
  await expect(responseJson(new Response("{}", {}))).rejects.toThrow();
  await expect(
    responseJson(new Response(Uint8Array.of(34, 255, 34), { headers })),
  ).rejects.toThrow();
  await expect(responseJson(Response.json({ value: "x".repeat(65536) }))).rejects.toThrow(
    "64 KB",
  );
});
