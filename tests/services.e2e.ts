import { type APIRequestContext, expect, test } from "@playwright/test";
import { approval, calendarUrl, scoped, sites, venueState } from "../apps/publication";

const headers = { Origin: sites.organizer };
async function session(client: APIRequestContext) {
  const start = await client.post("/manage/start", { headers, data: {} });
  expect(start.status()).toBe(200);
  const owner = approval.parse(await start.json());
  const path = (url: string) => scoped(url, owner.id);
  const response = await client.post(path("/manage/access"), { headers, data: {} });
  expect(response.status()).toBe(200);
  const venueHeaders = { ...headers, Authorization: `Bearer ${(await response.json()).key}` };
  return {
    owner,
    path,
    venueHeaders,
    save: (data: unknown) => client.post(path("/manage/save"), { headers, data }),
    publish: (data: unknown) =>
      client.post(path(`${sites.venue}/editor/release`), { headers: venueHeaders, data }),
    status: async () =>
      venueState.parse(
        await (
          await client.post(path(`${sites.venue}/editor/status`), {
            headers: venueHeaders,
            data: {},
          })
        ).json(),
      ),
  };
}
test("only one concurrent approval commits and invalid edits leave it intact", async ({
  request,
}) => {
  const { owner, save, path } = await session(request);
  const data = { operation: "approve", revision: owner.revision, room: owner.room };
  expect(approval.parse(await (await save(data)).json())).toEqual(owner);
  expect((await save({ ...data, room: "X-999" })).status()).toBe(422);
  expect((await save({ ...data, role: "owner" })).status()).toBe(400);
  expect((await save({ ...data, room: "a".repeat(2500) })).status()).toBe(413);
  const race = await Promise.all(["C-301", "D-402"].map((room) => save({ ...data, room })));
  expect(race.map((r) => r.status()).sort()).toEqual([200, 409]);
  const fresh = approval.parse(
    await (await request.post("/manage/start", { headers, data: {} })).json(),
  );
  expect(fresh.revision).toBe(owner.revision + 1);
  expect(fresh.previous).toBe(owner.room);
  expect((await (await request.get(path("/session.json"))).json()).room).toBe(fresh.room);
  expect((await save({ ...data, revision: fresh.revision, room: "E-105" })).status()).toBe(200);
});
test("read links cannot authorize edits or cross between sessions", async ({
  request,
  playwright,
}) => {
  const a = await session(request);
  const stranger = await playwright.request.newContext({ baseURL: sites.organizer });
  try {
    const url = a.path(`${sites.venue}/editor/status`);
    expect((await stranger.post(url, { headers, data: { role: "editor" } })).status()).toBe(
      403,
    );
    expect(
      (await stranger.post(a.path("/manage/access"), { headers, data: {} })).status(),
    ).toBe(403);
    const b = await session(stranger);
    expect(b.owner.id).not.toBe(a.owner.id);
    expect((await stranger.post(url, { headers: b.venueHeaders, data: {} })).status()).toBe(
      403,
    );
    expect((await stranger.post(a.path("/manage/save"), { headers, data: {} })).status()).toBe(
      403,
    );
    expect(
      (
        await request.post(url, {
          headers: { ...a.venueHeaders, Origin: sites.venue },
          data: {},
        })
      ).status(),
    ).toBe(403);
    expect((await request.get(`${sites.venue}/workshop.ics?demo=bad`)).status()).toBe(400);
    expect((await a.publish({ operation: "restore", revision: 12 })).status()).toBe(403);
    expect((await a.save({ operation: "reset", page: 4, calendar: 7 })).status()).toBe(403);
  } finally {
    await stranger.dispose();
  }
});
test("page, calendar and availability advance separately and reset atomically at the venue", async ({
  request,
}) => {
  const { owner, publish, status, path } = await session(request);
  const initial = await status();
  const url = calendarUrl(owner.id);
  const raw = await (await request.get(url)).text();
  const release = {
    operation: "release",
    channel: "page",
    version: initial.page.version,
    room: "C-301",
    available: true,
  };
  expect((await publish(release)).status()).toBe(200);
  expect((await publish(release)).status()).toBe(409);
  expect(await (await request.get(url)).text()).toBe(raw);
  expect((await (await request.get(path(`${sites.venue}/publication.json`))).json()).room).toBe(
    "C-301",
  );
  expect(
    (await publish({ ...release, version: initial.page.version + 1, available: false })).ok(),
  ).toBe(true);
  expect((await request.get(path(`${sites.venue}/publication.json`))).status()).toBe(503);
  expect((await request.get(url)).status()).toBe(200);
  const calendar = { ...release, channel: "calendar", version: initial.calendar.version };
  const race = await Promise.all([publish(calendar), publish(calendar)]);
  expect(race.map((r) => r.status()).sort()).toEqual([200, 409]);
  const file = await (await request.get(url)).text();
  expect(file).toContain("LOCATION:C-301");
  expect(file).toContain(`SEQUENCE:${initial.calendar.version + 1}`);
  const state = await status();
  const reset = {
    operation: "reset",
    page: state.page.version,
    calendar: initial.calendar.version,
  };
  expect((await publish(reset)).status()).toBe(409);
  expect(await status()).toEqual(state);
  expect((await publish({ ...reset, calendar: state.calendar.version })).ok()).toBe(true);
  expect((await status()).calendar.room).toBe(initial.calendar.room);
});

test("the venue can publish local names without expanding organizer permissions", async ({
  request,
}) => {
  const { owner, save, publish, status, path } = await session(request);
  const room = "Upper Auditorium";
  expect((await save({ operation: "approve", revision: owner.revision, room })).status()).toBe(
    422,
  );
  const current = await status();
  expect(current.rooms).toContain(room);
  const release = {
    operation: "release",
    channel: "page",
    version: current.page.version,
    room,
    available: true,
  };
  expect((await publish({ ...release, room: "B204" })).status()).toBe(422);
  expect((await publish(release)).ok()).toBe(true);
  const html = await (await request.get(path(`${sites.venue}/`))).text();
  expect(html).toContain('id="room">Upper Auditorium</strong>');
  const catalog = await (await request.get(path(`${sites.venue}/rooms.json`))).json();
  expect(catalog.catalog.aliases).toContainEqual(
    expect.objectContaining({ name: room, room: "B-204" }),
  );
});

test("a scheduled release keeps serving the previous edition until its deadline", async ({
  request,
}) => {
  const { owner, status, publish, path } = await session(request);
  const before = await status();
  const release = {
    operation: "release",
    channel: "calendar",
    version: before.calendar.version,
    room: "C-301",
    available: true,
    delay: 15,
  };
  const url = calendarUrl(owner.id);
  const previous = await (await request.get(url)).text();
  expect((await publish(release)).status()).toBe(200);
  const recorded = await status();
  expect(recorded.calendar.room).toBe("C-301");
  expect(await (await request.get(url)).text()).toBe(previous);
  expect((await (await request.get(path(`${sites.venue}/rooms.json`))).json()).calendar).toBe(
    recorded.calendar.published,
  );
  expect(
    (await publish({ ...release, version: recorded.calendar.version, room: "D-402" })).status(),
  ).toBe(409);
  await expect
    .poll(async () => (await request.get(url)).text(), {
      timeout: 22000,
      intervals: [13000, 1000],
    })
    .toContain("LOCATION:C-301");
  expect(
    (await (await request.get(path(`${sites.venue}/rooms.json`))).json()).calendar,
  ).toBeNull();
});

test("a management request with ambiguous demo scope cannot edit either site", async ({
  request,
}) => {
  const { path, owner, venueHeaders, status } = await session(request);
  const before = await status();
  const extra = "&demo=" + "f".repeat(64);
  const save = await request.post(path("/manage/save") + extra, {
    headers,
    data: { operation: "approve", revision: owner.revision, room: "E-105" },
  });
  expect(save.status()).toBe(400);
  const publish = await request.post(path(sites.venue + "/editor/release") + extra, {
    headers: venueHeaders,
    data: {
      operation: "release",
      channel: "page",
      version: before.page.version,
      room: "E-105",
      available: true,
    },
  });
  expect(publish.status()).toBe(400);
  expect(await status()).toEqual(before);
  expect((await (await request.get(path("/session.json"))).json()).revision).toBe(
    owner.revision,
  );
});

test("invalid UTF-8 cannot reach the command interpreter", async ({ request }) => {
  const res = await request.post("/manage/start", {
    headers: { ...headers, "Content-Type": "application/json" },
    data: Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125]),
  });
  expect(res.status()).toBe(400);
  expect(res.headers()["set-cookie"]).toBeUndefined();
});
