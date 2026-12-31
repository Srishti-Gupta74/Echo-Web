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

async function setup(
  overrides: Record<string, unknown> = {},
  rows?: string[][],
  extraEvents: Record<string, unknown>[] = [],
) {
  vi.stubEnv("ECHO_GOOGLE_CLIENT", "fixture");
  const session = crypto.randomUUID();
  const signal = new AbortController().signal;
  const run = (body: object) => google({ session, ...body }, signal);
  const calendar = "team@calendar.example";
  const event = {
    id: "event001",
    etag: '"v1"',
    summary: "Walk",
    iCalUID: "one",
    start: { date: "2029-01-01" },
    end: { date: "2029-01-02" },
    status: "confirmed",
    eventType: "default",
    organizer: { self: true },
    location: "East",
    ...overrides,
  };
  const state = {
    scope: "",
    role: "owner",
    values: rows ?? [
      ["title", "location"],
      ["Walk", "West"],
    ],
    items: [event, ...extraEvents.map((extra) => ({ ...event, ...extra }))],
    replies: new Map<string, number>(),
    unreadable: new Set<string>(),
    lost: new Set<string>(),
    afterWrite: (_id: string) => {},
    status: 200,
    lose: false,
    marker: true,
    observed: {} as Record<string, unknown>,
    unavailable: false,
    writes: [] as RequestInit[],
    checks: 0,
    reads: 0,
  };
  const send = vi.fn(async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({
        scope: state.scope,
        access_token: state.scope.split(".").at(-1),
        expires_in: 600,
      });
    if (url.hostname === "sheets.googleapis.com") {
      state.reads++;
      return Response.json({ values: state.values });
    }
    if (url.pathname.endsWith("/events"))
      return Response.json({ items: state.items, accessRole: state.role });
    const target = state.items.find(
      (item) =>
        url.pathname ===
        "/calendar/v3/calendars/" + encodeURIComponent(calendar) + "/events/" + item.id,
    );
    if (!target) throw Error();
    if (init.method === "PATCH") {
      state.writes.push(init);
      if (headers.get("If-Match") !== target.etag) return new Response(null, { status: 412 });
      const status = state.replies.get(target.id) ?? state.status;
      if (status !== 200) return new Response(null, { status });
      const body = JSON.parse(String(init.body));
      Object.assign(target, {
        ...body,
        etag: '"v2"',
        extendedProperties: state.marker ? body.extendedProperties : undefined,
      });
      state.afterWrite(target.id);
      if (state.lose || state.lost.has(target.id)) throw Error();
      return Response.json({ id: target.id });
    }
    if (headers.get("Authorization") !== "Bearer readonly") throw Error();
    state.checks++;
    return state.unavailable || state.unreadable.has(target.id)
      ? new Response(null, { status: 503 })
      : Response.json({ ...target, ...state.observed });
  });
  vi.stubGlobal("fetch", send);
  async function signIn(auth: unknown, scope?: string) {
    if (!auth || typeof auth !== "object" || !("url" in auth)) throw Error();
    const params = new URL(String(auth.url)).searchParams;
    state.scope = scope ?? params.get("scope") ?? "";
    return callback(
      new URL("http://127.0.0.1:5176/callback?code=test&state=" + params.get("state")),
    );
  }
  for (const service of ["sheet", "calendar"])
    expect(await signIn(await run({ action: "connect", service }))).toBe(true);
  const sheet = await run({
    action: "read",
    service: "sheet",
    id: "sheet",
    range: "Sessions!A1:B9",
  });
  const published = await run({ action: "read", service: "calendar", id: calendar });
  async function batch(selections: { index: number; fields: string[] }[]) {
    if (!("proof" in sheet) || !("proof" in published)) throw Error();
    const auth = await run({
      action: "review",
      selections,
      sheet: sheet.proof.id,
      calendar: published.proof.id,
    });
    if (!("operation" in auth) || !("events" in auth) || !Array.isArray(auth.events))
      throw Error();
    const act = (action: string, extra: object = {}) =>
      run({ action, operation: auth.operation, ...extra });
    return { auth, act, enable: () => signIn(auth) };
  }
  async function review(fields = ["location"]) {
    const plan = await batch([{ index: 0, fields }]);
    const act = async (action: string, extra: object = {}) => {
      const reply = await plan.act(action, extra);
      if (!("results" in reply)) return reply;
      expect(reply.results).toHaveLength(1);
      return reply.results[0];
    };
    return { ...plan, act };
  }
  return { review, batch, state, run, signIn, event, published };
}
it("only one of two simultaneous tab approvals can commit the same event version", async () => {
  const first = await setup();
  const left = await first.review();
  expect(await left.enable()).toBe(true);
  const second = await setup();
  const right = await second.review();
  expect(await right.enable()).toBe(true);
  const results = await Promise.all([left.act("approve"), right.act("approve")]);
  expect(results).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: "verified" }),
      expect.objectContaining({ status: "stale" }),
    ]),
  );
  expect(second.state.writes).toHaveLength(2);
});
it("keeps a shared calendar readable and blocks an edit after access changes", async () => {
  const { review, run, state } = await setup();
  const { act, enable } = await review();
  await enable();
  state.role = "reader";
  const shared = await run({ action: "read", service: "calendar", id: "shared" });
  expect(shared).toHaveProperty("rows");
  expect(shared).not.toHaveProperty("proof");
  expect(await act("approve")).toMatchObject({ status: "blocked" });
  expect(state.writes).toHaveLength(0);
});
it("requires a separate grant and explicit approval, then verifies through the reader", async () => {
  const { review, state } = await setup();
  const { act, auth, enable } = await review();
  expect(auth.events).toMatchObject([
    {
      title: "Walk",
      changes: [{ name: "location", from: "East", to: "West" }],
      row: "Row 2",
    },
  ]);
  await expect(act("approve")).rejects.toThrow();
  expect(await enable()).toBe(true);
  expect(state.scope).toBe("https://www.googleapis.com/auth/calendar.events.owned");
  expect(await act("ready")).toEqual({ ready: true });
  await expect(act("approve", { session: crypto.randomUUID() })).rejects.toThrow();
  await expect(act("approve", { location: "South" })).rejects.toThrow();
  expect(state.writes).toHaveLength(0);
  const approval = act("approve");
  await expect(act("approve")).rejects.toThrow();
  expect(await approval).toMatchObject({
    status: "verified",
    observations: [{ name: "location", value: "West" }],
    acknowledged: true,
  });
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]?.headers).toMatchObject({
    "If-Match": '"v1"',
    Authorization: "Bearer owned",
  });
  expect(JSON.parse(String(state.writes[0]?.body))).toEqual({
    location: "West",
    extendedProperties: { private: { echoCalendarOperation: auth.operation } },
  });
  expect(state.checks).toBe(1);
  expect(state.reads).toBe(3);
  expect(await act("ready")).toEqual({ ready: false });
});
it.each([
  { endTimeUnspecified: true },
  { attendees: [{}] },
  { attendeesOmitted: true },
  { locked: true },
  { recurringEventId: "parent" },
  { organizer: { self: false } },
  { eventType: "birthday" },
  { status: "cancelled" },
  { etag: "*" },
])("keeps unsafe targets read-only %o", async (override) => {
  const { published } = await setup(override);
  expect(published).not.toHaveProperty("proof");
});
it.each(["sheet", "version", "ambiguous", "guest"])(
  "stops when the %s changes during review",
  async (kind) => {
    const { review, state, event } = await setup();
    const { act, enable } = await review();
    await enable();
    if (kind === "sheet") state.values[1] = ["Walk", "South"];
    if (kind === "version") event.etag = '"v2"';
    if (kind === "ambiguous") state.items.push({ ...event, id: "second", iCalUID: "two" });
    if (kind === "guest") Object.assign(event, { attendees: [{}] });
    expect(await act("approve")).toMatchObject({ status: "blocked" });
    expect(state.writes).toHaveLength(0);
  },
);
it("invalidates reviews on cancel, missing scope, expiry and disconnect", async () => {
  const { review, run, signIn, state } = await setup();
  const cancelled = await review();
  await cancelled.act("cancel");
  expect(await cancelled.enable()).toBe(false);
  const limited = await review();
  expect(await signIn(limited.auth, "readonly")).toBe(false);
  await expect(limited.act("approve")).rejects.toThrow();
  const expired = await review();
  await expired.enable();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 181000);
  try {
    await expect(expired.act("approve")).rejects.toThrow();
  } finally {
    clock.mockRestore();
  }
  const current = await review();
  await current.enable();
  await run({ action: "forget", service: "sheet" });
  await expect(current.act("approve")).rejects.toThrow();
  expect(state.writes).toHaveLength(0);
});
it.each([
  [412, "stale"],
  [403, "denied"],
  [503, "different"],
] as const)("never repeats a patch after HTTP %i", async (status, expected) => {
  const { review, state } = await setup();
  const { act, enable } = await review();
  await enable();
  state.status = status;
  expect(await act("approve")).toMatchObject({ status: expected });
  await expect(act("approve")).rejects.toThrow();
  expect(state.writes).toHaveLength(1);
});
it.each([true, false])(
  "reconciles a lost reply with marker %s without sending a second write",
  async (marker) => {
    const { review, state } = await setup();
    const { act, enable } = await review();
    await enable();
    state.marker = marker;
    state.lose = true;
    state.unavailable = true;
    expect(await act("approve")).toMatchObject({ status: "unknown", acknowledged: false });
    state.unavailable = false;
    expect(await act("verify")).toMatchObject({
      status: marker ? "verified" : "observed",
      acknowledged: false,
    });
    expect(state.writes).toHaveLength(1);
  },
);
it("does not infer verification from a successful write response", async () => {
  const { review, state } = await setup();
  const { act, enable } = await review();
  await enable();
  state.unavailable = true;
  expect(await act("approve")).toMatchObject({ status: "unknown", acknowledged: true });
  state.unavailable = false;
  state.values[1] = ["Walk", "Another place"];
  expect(await act("verify")).toMatchObject({ status: "unknown", acknowledged: true });
  expect(state.writes).toHaveLength(1);
});

const timed = {
  start: { dateTime: "2029-02-01T10:00:00+05:30", timeZone: "Asia/Kolkata" },
  end: { dateTime: "2029-02-01T11:00:00+05:30", timeZone: "Asia/Kolkata" },
};
const schedule = [
  ["title", "uid", "location", "start", "end"],
  ["Hike", "one", "Lake", "2029-02-03T11:30:00+05:30", "2029-02-03T13:00:00+05:30"],
];
it("patches a UID-bound rename, interval and location together and verifies equivalent offsets", async () => {
  const { review, state } = await setup(timed, schedule);
  const { auth, act, enable } = await review(["location", "start", "end", "title"]);
  expect(auth.events).toMatchObject([
    {
      uid: "one",
      changes: [
        { name: "title", from: "Walk", to: "Hike" },
        { name: "start", from: "2029-02-01T04:30:00.000Z", to: "2029-02-03T06:00:00.000Z" },
        { name: "end", from: "2029-02-01T05:30:00.000Z", to: "2029-02-03T07:30:00.000Z" },
        { name: "location", from: "East", to: "Lake" },
      ],
    },
  ]);
  await enable();
  state.observed = { start: { dateTime: "2029-02-03T11:30:00+05:30" } };
  expect(await act("approve")).toMatchObject({ status: "verified" });
  expect(state.writes).toHaveLength(1);
  expect(JSON.parse(String(state.writes[0]?.body))).toEqual({
    summary: "Hike",
    location: "Lake",
    start: { dateTime: "2029-02-03T06:00:00.000Z", timeZone: "Asia/Kolkata" },
    end: { dateTime: "2029-02-03T07:30:00.000Z", timeZone: "Asia/Kolkata" },
    extendedProperties: { private: { echoCalendarOperation: auth.operation } },
  });
  state.observed = { summary: "Wrong" };
  expect(await act("verify")).toMatchObject({ status: "different" });
  state.observed = { end: timed.end };
  expect(await act("verify")).toMatchObject({ status: "unknown" });
  state.observed = { end: { dateTime: "2029-02-03T09:00:00Z" } };
  expect(await act("verify")).toMatchObject({ status: "different" });
  expect(state.writes).toHaveLength(1);
});
it("only changes the reviewed title even when other fields conflict", async () => {
  const { review, state } = await setup({ ...timed, location: undefined }, schedule);
  const { auth, act, enable } = await review(["title"]);
  await enable();
  await expect(act("approve", { fields: ["title", "start", "end"] })).rejects.toThrow();
  expect(await act("approve")).toMatchObject({ status: "verified" });
  expect(JSON.parse(String(state.writes[0]?.body))).toEqual({
    summary: "Hike",
    extendedProperties: { private: { echoCalendarOperation: auth.operation } },
  });
});
it("moves a unique all-day event with exclusive dates and no location", async () => {
  const { review, state } = await setup({ location: undefined }, [
    ["title", "start", "end"],
    ["Walk", "2029-02-02", "2029-02-04"],
  ]);
  const { act, enable } = await review(["start", "end"]);
  await enable();
  expect(await act("approve")).toMatchObject({ status: "verified" });
  expect(JSON.parse(String(state.writes[0]?.body))).toMatchObject({
    start: { date: "2029-02-02" },
    end: { date: "2029-02-04" },
  });
});
it("verifies the unchanged endpoint of a duration change", async () => {
  const { review, state } = await setup(timed, [
    ["title", "start", "end"],
    ["Walk", "2029-02-01T04:30:00Z", "2029-02-01T06:30:00Z"],
  ]);
  const { act, enable } = await review(["start", "end"]);
  await enable();
  state.observed = { start: { dateTime: "2029-02-01T05:00:00Z" } };
  expect(await act("approve")).toMatchObject({ status: "different" });
});
it.each([
  { fields: ["title"], values: [["title"], ["Hike"]] },
  {
    fields: ["title"],
    values: [
      ["uid", "title"],
      ["two", "Hike"],
    ],
  },
  {
    fields: ["title"],
    values: [
      ["uid", "title"],
      ["one", "Hike"],
      ["one", "Camp"],
    ],
  },
  {
    fields: ["start", "end"],
    values: [
      ["title", "start"],
      ["Walk", "2029-02-01"],
    ],
  },
  { fields: ["start", "end"], values: schedule },
  {
    fields: ["start"],
    values: [
      ["title", "start", "end"],
      ["Walk", "2029-02-01", "2029-02-03"],
    ],
  },
  { fields: ["status"], values: schedule },
  { fields: ["location", "location"], values: schedule },
  {
    fields: ["location"],
    values: [
      ["title", "start", "location"],
      ["Walk", "2029-02-02", "Park"],
    ],
  },
])("refuses unbound, incomplete or unsafe changes %o", async ({ fields, values }) => {
  const { review, state } = await setup({}, values);
  await expect(review(fields)).rejects.toThrow();
  expect(state.writes).toHaveLength(0);
});

const selections = [
  { index: 0, fields: ["location"] },
  { index: 1, fields: ["title", "start", "end"] },
];
function multiple(id = "event002") {
  return setup(
    {},
    [
      ["title", "uid", "location", "start", "end"],
      ["Walk", "one", "West"],
      ["Night tour", "two", "North", "2029-02-10", "2029-02-12"],
      ["Talk", "three", "Stage"],
    ],
    [
      { id, summary: "Tour", iCalUID: "two", location: "North", etag: '"b1"' },
      { id: "event003", summary: "Talk", iCalUID: "three", location: "Lab" },
    ],
  );
}
it("consumes one approval for the exact selected events and independently verifies each", async () => {
  const { batch, state } = await multiple();
  const { auth, act, enable } = await batch(selections);
  expect(auth.events).toMatchObject([
    { row: "Row 2", event: "event001" },
    { row: "Row 3", event: "event002" },
  ]);
  expect(await enable()).toBe(true);
  expect(state.writes).toHaveLength(0);
  await expect(act("approve", { selections })).rejects.toThrow();
  const applying = act("approve");
  await expect(act("approve")).rejects.toThrow();
  await expect(act("verify")).rejects.toThrow();
  expect(await applying).toMatchObject({
    results: [
      { event: "event001", status: "verified" },
      { event: "event002", status: "verified" },
    ],
  });
  expect(state.writes).toHaveLength(2);
  expect(state.writes.map((w) => new Headers(w.headers).get("If-Match"))).toEqual([
    '"v1"',
    '"b1"',
  ]);
  expect(state.checks).toBe(2);
  expect(state.items[0]?.location).toBe("West");
  expect(state.items[1]).toMatchObject({
    summary: "Night tour",
    start: { date: "2029-02-10" },
    end: { date: "2029-02-12" },
    location: "North",
  });
  expect(state.items[2]?.location).toBe("Lab");
  await expect(act("approve")).rejects.toThrow();
});
it("rejects duplicate rows, duplicate event IDs, oversized and malformed batches", async () => {
  const { batch, state } = await multiple();
  for (const rows of [
    [],
    [...selections, ...selections],
    Array.from({ length: 11 }, (_, index) => ({ index, fields: ["location"] })),
    [...selections, { index: 2, fields: ["status"] }],
  ])
    await expect(batch(rows)).rejects.toThrow();
  const duplicate = await multiple("event001");
  await expect(duplicate.batch(selections)).rejects.toThrow();
  expect(state.writes).toHaveLength(0);
});
it("checks every event at the review limit even if a read in the first group fails", async () => {
  const extra = Array.from({ length: 9 }, (_, i) => ({
    id: "extra" + i,
    iCalUID: "uid" + i,
    summary: "Talk " + i,
  }));
  const rows = [
    ["title", "location"],
    ["Walk", "West"],
    ...extra.map((item) => [item.summary, "Main room"]),
  ];
  const { batch, state } = await setup({}, rows, extra);
  const { act, enable } = await batch(
    rows.slice(1).map((_, index) => ({ index, fields: ["location"] })),
  );
  await enable();
  state.unreadable.add("extra0");
  const result = await act("approve");
  expect(result).toMatchObject({
    results: state.items.map((item) => ({
      event: item.id,
      status: item.id === "extra0" ? "unknown" : "verified",
    })),
  });
  expect(state.writes).toHaveLength(10);
  expect(state.checks).toBe(10);
});
it("does not dispatch another edit after the first reply is lost", async () => {
  const { batch, state } = await multiple();
  const { act, enable } = await batch(selections);
  await enable();
  state.lost.add("event001");
  expect(await act("approve")).toMatchObject({
    results: [{ status: "verified", acknowledged: false }, { status: "blocked" }],
  });
  expect(state.writes).toHaveLength(1);
});
it("checks the last event before sending even the first edit", async () => {
  const { batch, state } = await multiple();
  const { act, enable } = await batch(selections);
  await enable();
  Object.assign(state.items[1] ?? {}, { etag: '"new"' });
  expect(await act("approve")).toMatchObject({
    results: [{ status: "blocked" }, { status: "blocked" }],
  });
  expect(state.writes).toHaveLength(0);
});
it("stops subsequent edits if the Sheet changes between writes", async () => {
  const { batch, state } = await multiple();
  const { act, enable } = await batch(selections);
  await enable();
  state.afterWrite = () => {
    state.values[2] = ["Another tour", "two", "North", "2029-02-10", "2029-02-12"];
  };
  expect(await act("approve")).toMatchObject({
    results: [{ status: "verified" }, { status: "blocked" }],
  });
  expect(state.writes).toHaveLength(1);
});
it("isolates failed readbacks and reconciles only by reading after a lost reply", async () => {
  const { batch, state } = await multiple();
  const { act, enable } = await batch(selections);
  await enable();
  state.unreadable.add("event001");
  state.lost.add("event002");
  expect(await act("approve")).toMatchObject({
    results: [
      { status: "unknown", acknowledged: true },
      { status: "verified", acknowledged: false },
    ],
  });
  state.unreadable.clear();
  expect(await act("verify")).toMatchObject({
    results: [{ status: "verified" }, { status: "verified" }],
  });
  expect(state.writes).toHaveLength(2);
  expect(state.checks).toBe(4);
});
it.each([
  [412, "stale", "verified"],
  [403, "denied", "blocked"],
  [429, "limited", "blocked"],
] as const)("reports each result after a %i rejection", async (code, first, second) => {
  const { batch, state } = await multiple();
  const { act, enable } = await batch(selections);
  await enable();
  state.replies.set("event001", code);
  for (const action of ["approve", "verify"])
    expect(await act(action)).toMatchObject({
      results: [{ status: first }, { status: second }],
    });
  expect(state.writes).toHaveLength(code === 412 ? 2 : 1);
});
