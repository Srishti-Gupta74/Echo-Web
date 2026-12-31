import { afterEach, expect, it, vi } from "vitest";
import { callback, google, googleEvents } from "./google";

vi.mock("node:fs/promises", () => ({
  readFile: async () =>
    JSON.stringify({
      installed: {
        client_id: "trial.apps.googleusercontent.com",
        client_secret: crypto.randomUUID(),
      },
    }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("requires complete calendar pages and skips inaccessible events", () => {
  const data = {
    items: [
      {},
      {
        summary: "Walk",
        iCalUID: "uid",
        status: "confirmed",
        start: { date: "2029-01-01" },
        end: { date: "2029-01-02" },
      },
    ],
  };
  expect(googleEvents(data)).toMatchObject({ skipped: 1, rows: [{ title: "Walk" }] });
  expect(() => googleEvents({ ...data, nextPageToken: "more" })).toThrow();
});
it.each(["sheet", "calendar"])(
  "binds %s access to the requesting tab and discards it on disconnect",
  async (service) => {
    vi.stubEnv("ECHO_GOOGLE_CLIENT", "fixture");
    const input = { session: crypto.randomUUID(), service };
    const signal = new AbortController().signal;
    const result = await google({ ...input, action: "connect" }, signal);
    if (!("url" in result)) throw Error();
    const params = new URL(result.url).searchParams;
    expect(params.get("scope")).toContain("readonly");
    expect(params.get("code_challenge_method")).toBe("S256");
    const url = new URL(
      "http://127.0.0.1:5176/callback?code=sample&state=" + params.get("state"),
    );
    const token = crypto.randomUUID();
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: token, expires_in: 60 }))
      .mockResolvedValueOnce(
        Response.json(
          service === "sheet"
            ? { values: [["title"], ["Walk"]] }
            : {
                items: [
                  {
                    summary: "Walk",
                    iCalUID: "id",
                    start: { date: "2029-01-01" },
                    end: { date: "2029-01-02" },
                    status: "confirmed",
                  },
                ],
              },
        ),
      );
    vi.stubGlobal("fetch", send);
    expect(await callback(url)).toBe(true);
    expect(await callback(url)).toBe(false);
    const read = { ...input, action: "read", id: "test", range: "Sessions!B7:F40" };
    await expect(google({ ...read, session: crypto.randomUUID() }, signal)).rejects.toThrow();
    expect(await google(read, signal)).toMatchObject({
      rows: [{ title: "Walk", evidence: service === "sheet" ? "Row 8" : "Calendar event 1" }],
    });
    expect(send.mock.calls[1]?.[0].hostname).toBe(
      service === "sheet" ? "sheets.googleapis.com" : "www.googleapis.com",
    );
    expect(send.mock.calls[1]?.[1].headers.Authorization).toBe("Bearer " + token);
    await google({ ...input, action: "forget" }, signal);
    await expect(google(read, signal)).rejects.toThrow();
  },
);

it("reads a complete window across pages, rejects token loops and clears expired access", async () => {
  vi.stubEnv("ECHO_GOOGLE_CLIENT", "fixture");
  const input = { session: crypto.randomUUID(), service: "calendar" };
  const signal = new AbortController().signal;
  const auth = await google({ ...input, action: "connect" }, signal);
  if (!("url" in auth)) throw Error();
  const state = new URL(auth.url).searchParams.get("state");
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ access_token: crypto.randomUUID(), expires_in: 60 }),
    );
  vi.stubGlobal("fetch", send);
  expect(
    await callback(new URL("http://127.0.0.1:5176/callback?code=sample&state=" + state)),
  ).toBe(true);
  const request = { ...input, action: "read", id: "primary" };
  const event = {
    summary: "Walk",
    iCalUID: "one",
    start: { date: "2029-01-01" },
    end: { date: "2029-01-02" },
    status: "confirmed",
  };
  const cursor = crypto.randomUUID() + " & next";
  const first = () => Response.json({ items: [event], nextPageToken: cursor });
  send
    .mockResolvedValueOnce(first())
    .mockResolvedValueOnce(Response.json({ items: [{ ...event, iCalUID: "two" }] }));
  const data = await google(request, signal);
  expect(data).toMatchObject({ skipped: 0, rows: [{ uid: "one" }, { uid: "two" }] });
  const before = send.mock.calls[1]?.[0] as URL;
  const after = send.mock.calls[2]?.[0] as URL;
  expect(after.searchParams.get("pageToken")).toBe(cursor);
  after.searchParams.delete("pageToken");
  expect(after.href).toBe(before.href);
  send.mockResolvedValueOnce(first()).mockResolvedValueOnce(first());
  await expect(google(request, signal)).rejects.toThrow();
  send.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(google(request, signal)).rejects.toThrow();
  expect(await google({ ...input, action: "status" }, signal)).toMatchObject({
    connected: false,
  });
});
