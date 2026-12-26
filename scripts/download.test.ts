import { afterEach, expect, it, vi } from "vitest";
import { digest, download, verified } from "./download";

const url = new URL("https://runtime.example/module");
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("recovers from temporary download failures within three attempts", async () => {
  vi.useFakeTimers();
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(Error())
    .mockResolvedValue(new Response("module"));
  vi.stubGlobal("fetch", request);
  const pending = download(url);
  await vi.runAllTimersAsync();
  expect((await pending).toString()).toBe("module");
  expect(request).toHaveBeenCalledTimes(3);
});
it.each([302, 404, 503])("bounds retries for HTTP %i", async (status) => {
  vi.useFakeTimers();
  const request = vi.fn().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal("fetch", request);
  const check = expect(download(url)).rejects.toThrow(String(status));
  await vi.runAllTimersAsync();
  await check;
  expect(request).toHaveBeenCalledTimes(status === 503 ? 3 : 1);
});

it("only reuses verified cached files and rejects corrupt replacements", async () => {
  const request = vi.fn().mockResolvedValue(new Response("unexpected"));
  vi.stubGlobal("fetch", request);
  const cached = Buffer.from("module");
  const expected = digest(cached);
  expect(await verified(url, expected, cached)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await expect(verified(url, expected, Buffer.from("damaged"))).rejects.toThrow(
    "integrity mismatch",
  );
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps the same digest when the final attempt uses a second upstream endpoint", async () => {
  vi.useFakeTimers();
  const backup = new URL("https://mirror.example/module");
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response("different"));
  vi.stubGlobal("fetch", request);
  const check = expect(
    verified(url, digest(Buffer.from("module")), null, backup),
  ).rejects.toThrow("integrity mismatch");
  await vi.runAllTimersAsync();
  await check;
  expect(request.mock.calls.map((call) => call[0])).toEqual([url, url, backup]);
});
