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
    const read = { ...input, action: "read", id: "test", range: "A1:F40" };
    await expect(google({ ...read, session: crypto.randomUUID() }, signal)).rejects.toThrow();
    expect(await google(read, signal)).toMatchObject({ rows: [{ title: "Walk" }] });
    expect(send.mock.calls[1]?.[0].hostname).toBe(
      service === "sheet" ? "sheets.googleapis.com" : "www.googleapis.com",
    );
    expect(send.mock.calls[1]?.[1].headers.Authorization).toBe("Bearer " + token);
    await google({ ...input, action: "forget" }, signal);
    await expect(google(read, signal)).rejects.toThrow();
  },
);
