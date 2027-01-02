import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { type MonitorPlan, monitorView } from "../apps/organizer/src/background";
import { AccessExpired, callback } from "./google";
import { MonitorService } from "./monitor";
import { monitorStore, type RecordData, type Store } from "./monitorStore";
import { toastXml, windowsNotification } from "./windowsNotifications";

vi.mock("node:fs/promises", () => ({
  readFile: async () =>
    JSON.stringify({
      installed: { client_id: "trial.apps.googleusercontent.com", client_secret: randomUUID() },
    }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const plan: MonitorPlan = {
  sheet: "schedule",
  range: "Sessions!A1:F91",
  calendar: "events@calendar.example",
  fields: ["title", "location"],
  minutes: 5,
};
const key = randomUUID();
const owner = createHash("sha256").update(key).digest("hex");
const event = { title: "Opening", uid: "key", evidence: "Row 2", location: "South" };
const sheet = { rows: [event], skipped: 0 };
const refresh = async (value: string) => ({ token: randomUUID(), refresh: value });
function seed(): RecordData {
  return {
    owner,
    refresh: randomUUID(),
    state: {
      plan,
      paused: false,
      reconnect: false,
      next: Date.now(),
      failures: 0,
      history: [],
    },
  };
}
function memory(item: RecordData | undefined): Store {
  return {
    load: () => (item ? [structuredClone(item)] : []),
    save: (record) => {
      item = structuredClone(record);
    },
    remove: () => {
      item = undefined;
    },
  };
}
async function status(service: MonitorService) {
  return monitorView.parse(await service.handle({ key, action: "status" }));
}
async function login(service: MonitorService) {
  vi.stubEnv("ECHO_GOOGLE_CLIENT", "fixture");
  const response = await service.handle({ key, action: "connect" });
  if (!("url" in response)) throw Error();
  const params = new URL(response.url).searchParams;
  expect(params.get("access_type")).toBe("offline");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("prompt")).toBe("consent");
  const scope = params.get("scope") ?? "";
  expect(scope.split(" ").sort()).toEqual([
    "https://www.googleapis.com/auth/calendar.events.readonly",
    "https://www.googleapis.com/auth/spreadsheets.readonly",
  ]);
  const url = new URL("http://127.0.0.1:5176/callback");
  url.searchParams.set("state", params.get("state") ?? "");
  url.searchParams.set("code", randomUUID());
  return { scope, url };
}
it.each(["partial", "missing", "extra", "cancelled"])(
  "rejects %s offline consent",
  async (mode) => {
    const service = new MonitorService(memory(undefined));
    const { scope, url } = await login(service);
    if (mode === "cancelled") await service.handle({ key, action: "remove" });
    vi.stubGlobal("fetch", async () =>
      Response.json({
        access_token: randomUUID(),
        expires_in: 90,
        refresh_token: mode === "missing" ? undefined : randomUUID(),
        scope:
          mode === "partial"
            ? scope.split(" ")[0]
            : mode === "extra"
              ? scope + " https://www.googleapis.com/auth/calendar.events.owned"
              : scope,
      }),
    );
    expect(await callback(url)).toBe(false);
    await expect(service.handle({ key, action: "start", plan })).rejects.toThrow();
  },
);
it("refreshes scoped access and rereads the sheet around each complete calendar read", async () => {
  const store = memory(undefined);
  const service = new MonitorService(store);
  const { scope, url } = await login(service);
  const first = randomUUID(),
    rotated = randomUUID(),
    access = randomUUID();
  const row = {
    summary: "Previous",
    iCalUID: event.uid,
    location: "North",
    status: "confirmed",
    start: { date: "2029-03-21" },
    end: { date: "2029-03-22" },
  };
  const values = [
    ["title", "uid", "location"],
    [event.title, event.uid, event.location],
  ];
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        access_token: randomUUID(),
        expires_in: 3600,
        scope,
        refresh_token: first,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ access_token: access, scope, refresh_token: rotated }),
    )
    .mockResolvedValueOnce(Response.json({ values }))
    .mockResolvedValueOnce(Response.json({ items: [], nextPageToken: randomUUID() }))
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(Response.json({ values }));
  vi.stubGlobal("fetch", send);
  expect(await callback(url)).toBe(true);
  expect(await callback(url)).toBe(false);
  expect(store.load()).toEqual([]);
  await expect(service.handle({ key: randomUUID(), action: "start", plan })).rejects.toThrow();
  await expect(
    service.handle({ key, action: "start", plan: { ...plan, calendar: "primary" } }),
  ).rejects.toThrow();
  await expect(
    service.handle({ key, action: "start", plan: { ...plan, fields: [] } }),
  ).rejects.toThrow();
  expect(await service.handle({ key, action: "start", plan })).toMatchObject({
    running: true,
    connected: false,
  });
  await vi.waitFor(() => expect(store.load()[0]?.state.latest?.conflicts).toBe(2));
  expect(send.mock.calls[1]?.[1].body.get("refresh_token")).toBe(first);
  expect(store.load()[0]?.refresh).toBe(rotated);
  expect(send.mock.calls.slice(2).map(([url]) => url.hostname)).toEqual([
    "sheets.googleapis.com",
    "www.googleapis.com",
    "www.googleapis.com",
    "sheets.googleapis.com",
  ]);
  for (const [, init] of send.mock.calls.slice(2)) {
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer " + access);
  }
  const view = await status(service);
  expect(view.state?.latest?.differences.every((d) => d.suggested)).toBe(true);
  for (const value of [first, rotated, access])
    expect(JSON.stringify(view)).not.toContain(value);
  expect(await service.handle({ key: randomUUID(), action: "status" })).toMatchObject({
    state: undefined,
  });
  await expect(service.handle({ key, action: "approve" })).rejects.toThrow();
  send.mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }));
  await service.handle({ key, action: "run" });
  await vi.waitFor(() => expect(store.load()[0]?.state.reconnect).toBe(true));
  expect(store.load()[0]?.state.latest?.conflicts).toBe(2);
  await expect(service.handle({ key, action: "run" })).rejects.toThrow();
  const again = await login(service);
  send
    .mockResolvedValueOnce(
      Response.json({ access_token: access, scope, expires_in: 300, refresh_token: rotated }),
    )
    .mockResolvedValueOnce(Response.json({ access_token: access, scope }))
    .mockResolvedValueOnce(Response.json({ values }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json({ values }));
  expect(await callback(again.url)).toBe(true);
  await service.handle({ key, action: "reconnect" });
  await vi.waitFor(() => expect(store.load()[0]?.state.latest?.unknown).toBe(2));
  expect(store.load()[0]?.state.reconnect).toBe(false);
});
it("restores overdue checks once, reports changes and bounds history without a browser", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  let location = "North";
  const read = vi.fn(async ({ service }: { service: string }) =>
    service === "calendar" ? { rows: [{ ...event, location }], skipped: 0 } : sheet,
  );
  const first = new MonitorService(store, read, refresh);
  await Promise.all([first.tick(), first.tick(), first.handle({ key, action: "run" })]);
  expect(read).toHaveBeenCalledTimes(3);
  const restored = new MonitorService(store, read, refresh);
  await restored.tick();
  expect(read).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(3600000);
  location = "South";
  await restored.tick();
  expect(read).toHaveBeenCalledTimes(6);
  expect((await status(restored)).state?.history).toMatchObject([
    { kind: "changed", conflicts: 0 },
    { kind: "initial", conflicts: 1 },
  ]);
  for (let i = 0; i < 22; i++) {
    vi.advanceTimersByTime(300000);
    await restored.tick();
  }
  const state = (await status(restored)).state;
  expect(state?.history).toHaveLength(20);
  expect(state?.history[0]?.kind).toBe("unchanged");
});
it("does not overwrite the last good report on unstable reads or transient failures", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  const read = vi.fn().mockResolvedValue(sheet);
  const service = new MonitorService(store, read, refresh);
  await service.tick();
  const at = Date.now();
  vi.advanceTimersByTime(300000);
  read
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce({ rows: [], skipped: 0 });
  await service.tick();
  expect(store.load()[0]?.state.history[0]?.kind).toBe("unstable");
  vi.advanceTimersByTime(300000);
  read.mockRejectedValueOnce(Error("private"));
  await service.tick();
  expect(store.load()[0]?.state).toMatchObject({
    failures: 2,
    latest: { at },
    next: Date.now() + 600000,
  });
  expect(JSON.stringify(await status(service))).not.toContain("private");
  vi.advanceTimersByTime(600000);
  await service.tick();
  expect(store.load()[0]?.state.history[0]?.kind).toBe("restored");
});
it.each(["pause", "remove"])(
  "cancels ongoing reads on %s and prevents late writes",
  async (action) => {
    const store = memory(seed());
    let release!: (v: typeof sheet) => void;
    const hold = new Promise<typeof sheet>((resolve) => {
      release = resolve;
    });
    const read = vi.fn().mockReturnValueOnce(hold).mockResolvedValue(sheet);
    const service = new MonitorService(store, read, refresh);
    const running = service.tick();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    await service.handle({ key, action });
    expect(read.mock.calls[0]?.[1].aborted).toBe(true);
    release(sheet);
    await running;
    const restored = new MonitorService(store, read, refresh);
    await restored.tick();
    expect(read).toHaveBeenCalledOnce();
    if (action === "remove") expect(store.load()).toEqual([]);
    else {
      expect(store.load()[0]?.state).toMatchObject({ paused: true, history: [] });
      await restored.handle({ key, action: "resume" });
      await vi.waitFor(() => expect(store.load()[0]?.state.latest?.events).toBe(1));
    }
  },
);
it("suspends revoked grants without repeated Google traffic", async () => {
  const renew = vi.fn().mockRejectedValue(new AccessExpired());
  const store = memory(seed());
  await new MonitorService(store, async () => sheet, renew).tick();
  const saved = store.load()[0];
  if (!saved) throw Error();
  saved.state.next = 0;
  await new MonitorService(memory(saved), async () => sheet, renew).tick();
  expect(renew).toHaveBeenCalledOnce();
});
it("sends only new differences, including changed values and recurrences after recovery", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  const notify = vi.fn().mockResolvedValue("sent");
  let published = { ...event };
  let second = { ...event, uid: "second", title: "Closing", evidence: "Row 3" };
  const read = async ({ service }: { service: string }) => ({
    rows: service === "sheet" ? [event, second] : [{ ...second, location: "South" }, published],
    skipped: 0,
  });
  const check = async () => {
    vi.advanceTimersByTime(300000);
    const service = new MonitorService(store, read, refresh, notify);
    await Promise.all([service.tick(), service.tick()]);
    return (await status(service)).state;
  };
  await check();
  expect(notify).not.toHaveBeenCalled();
  published = { ...event, location: "North", title: "New name" };
  expect((await check())?.lastAlert).toMatchObject({ count: 2, delivery: "sent" });
  await check();
  second = { ...second, title: "Farewell" };
  await check();
  published.title = event.title;
  await check();
  expect(notify).toHaveBeenCalledTimes(1);
  published.location = "East";
  await check();
  second.location = "West";
  await check();
  await check();
  second.location = event.location;
  published.location = event.location;
  expect((await check())?.latest?.conflicts).toBe(0);
  published.location = "East";
  await check();
  expect(notify.mock.calls.map(([count]) => count)).toEqual([2, 1, 1, 1]);
  expect(store.load()[0]?.notified).toHaveLength(1);
  expect(JSON.stringify(await status(new MonitorService(store)))).not.toContain("notified");
});

it("does not announce unknown events, incomplete reads or unstable reference data", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  const notify = vi.fn().mockResolvedValue("sent");
  const conflict = { rows: [{ ...event, location: "East" }], skipped: 0 };
  const read = vi
    .fn()
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce({ rows: [], skipped: 0 })
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce(conflict)
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(sheet)
    .mockResolvedValueOnce(conflict)
    .mockResolvedValueOnce(conflict);
  const service = new MonitorService(store, read, refresh, notify);
  for (let i = 0; i < 3; i++) {
    await service.tick();
    vi.advanceTimersByTime(600000);
  }
  expect(store.load()[0]?.state.history.map((h) => h.kind)).toEqual([
    "unstable",
    "failed",
    "initial",
  ]);
  expect(notify).not.toHaveBeenCalled();
});

it("keeps checks independent of Windows and retries failed alerts on a fresh check", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  const notify = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce("blocked")
    .mockResolvedValueOnce("sent");
  const read = async ({ service }: { service: string }) =>
    service === "sheet" ? sheet : { rows: [{ ...event, location: "North" }], skipped: 0 };
  for (const delivery of ["failed", "blocked", "sent", "sent"]) {
    const service = new MonitorService(store, read, refresh, notify);
    await service.tick();
    expect((await status(service)).state).toMatchObject({
      failures: 0,
      paused: false,
      lastAlert: { delivery, count: 1 },
      latest: { conflicts: 1 },
    });
    vi.advanceTimersByTime(300000);
  }
  expect(notify).toHaveBeenCalledTimes(3);
});

it("keeps alert preferences local to the monitor and rate limits explicit tests", async () => {
  vi.useFakeTimers();
  const store = memory(seed());
  const notify = vi.fn().mockResolvedValue("unconfirmed");
  const read = vi.fn(async ({ service }: { service: string }) =>
    service === "sheet" ? sheet : { rows: [{ ...event, location: "North" }], skipped: 0 },
  );
  const service = new MonitorService(store, read, refresh, notify);
  for (const action of ["alerts-on", "alerts-off", "test-alert"])
    await expect(service.handle({ key: randomUUID(), action })).rejects.toThrow();
  await expect(
    service.handle({ key, action: "test-alert", message: "other" }),
  ).rejects.toThrow();
  await service.handle({ key, action: "alerts-off" });
  const restored = new MonitorService(store, read, refresh, notify);
  await restored.tick();
  expect(notify).not.toHaveBeenCalled();
  expect(store.load()[0]?.state.latest?.conflicts).toBe(1);
  expect(await restored.handle({ key, action: "test-alert" })).toMatchObject({
    testDelivery: "unconfirmed",
  });
  await expect(restored.handle({ key, action: "test-alert" })).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(3);
  await restored.handle({ key, action: "alerts-on" });
  for (let i = 0; i < 2; i++) {
    vi.advanceTimersByTime(300000);
    await restored.tick();
  }
  expect(notify.mock.calls.map(([count]) => count)).toEqual(["test", 1]);
});

it.each(["pause", "remove"])(
  "does not undo %s when notification delivery finishes late",
  async (action) => {
    const store = memory(seed());
    let release!: () => void;
    const pending = new Promise<"sent">((resolve) => {
      release = () => resolve("sent");
    });
    const notify = vi.fn((_count: number | "test", _signal: AbortSignal) => pending);
    const service = new MonitorService(
      store,
      async ({ service }) =>
        service === "sheet" ? sheet : { rows: [{ ...event, location: "West" }], skipped: 0 },
      refresh,
      notify,
    );
    const checking = service.tick();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
    expect(store.load()[0]?.state.latest?.conflicts).toBe(1);
    await service.handle({ key, action });
    expect(notify.mock.calls[0]?.[1].aborted).toBe(true);
    release();
    await checking;
    if (action === "remove") expect(store.load()).toEqual([]);
    else expect(store.load()[0]?.state.paused).toBe(true);
  },
);

it("limits Windows content to counts and the local review address", async () => {
  expect(toastXml(2)).toContain("2 new schedule differences");
  expect(toastXml(1)).toContain('launch="http://127.0.0.1:5173/#investigate"');
  expect(toastXml("test")).toContain("Notification test");
  for (const count of [0, -1, 1.5, NaN, Infinity]) expect(() => toastXml(count)).toThrow();
  expect(await windowsNotification(1, AbortSignal.abort())).toBe("failed");
});

it.runIf(process.platform === "win32")(
  "protects persisted settings and credentials for this Windows user",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "echo-monitor-"));
    const store = monitorStore(directory);
    const data = seed();
    try {
      store.save(data);
      const bytes = readFileSync(join(directory, owner + ".watch"));
      for (const value of [data.refresh, plan.calendar, plan.sheet])
        expect(bytes.includes(value)).toBe(false);
      const restored = new MonitorService(monitorStore(directory), async () => sheet, refresh);
      await restored.tick();
      expect(store.load()[0]?.state.latest?.events).toBe(1);
      await restored.handle({ key, action: "remove" });
      expect(store.load()).toEqual([]);
    } finally {
      store.remove(owner);
      rmdirSync(directory);
    }
  },
  30000,
);
