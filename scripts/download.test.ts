import { afterEach, expect, it, vi } from "vitest";
import { download } from "./download";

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
