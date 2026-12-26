import { afterEach, expect, it, vi } from "vitest";
import { permission } from "../../correction";
import { event, sites } from "../../publication";
import { openReview } from "./review";

vi.mock("./publishing", () => ({ editorKey: async () => "a".repeat(64) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("does not disclose access if the venue cancels while the key is pending", async () => {
  const peer = { closed: false, postMessage: vi.fn() };
  const target = new EventTarget();
  const open = vi.fn((_url: string) => peer);
  vi.stubGlobal("window", Object.assign(target, { open }));
  const { uid, startUtc, endUtc, revision } = event;
  const change = {
    demo: "b".repeat(64),
    uid,
    startUtc,
    endUtc,
    revision,
    version: 7,
    before: "A-101",
    after: "B-204",
    catalog: 3,
    policy: permission,
  };
  const result = openReview(change, vi.fn(), new AbortController().signal);
  const address = vi.mocked(open).mock.calls[0]?.[0];
  if (!address) throw Error();
  const id = new URL(address).hash.slice(1);
  for (const type of ["ready", "failed"]) {
    target.dispatchEvent(
      Object.assign(new Event("message"), {
        source: peer,
        origin: sites.venue,
        data: { type, id },
      }),
    );
  }
  expect(await result).toBe(false);
  expect(peer.postMessage).not.toHaveBeenCalled();
});
