import assert from "node:assert/strict";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { unstable_dev } from "wrangler";
import { approval, calendarUrl, scoped, sites, venueState } from "../apps/publication.ts";

process.env.WRANGLER_SEND_METRICS = "false";
const state = await mkdtempDisposable(join(tmpdir(), "publisher-check-"));
const origin = sites.organizer;
const headers = { Origin: origin, "Content-Type": "application/json" };
const start = async (site: "organizer" | "venue") => {
  const directory = resolve("apps", site);
  return unstable_dev(join(directory, "worker.ts"), {
    config: join(directory, "wrangler.json"),
    local: true,
    ip: "127.0.0.1",
    port: Number(new URL(sites[site]).port),
    persist: true,
    persistTo: join(state.path, site),
    inspect: false,
    logLevel: "error",
    experimental: {
      disableExperimentalWarning: true,
      disableDevRegistry: true,
      watch: false,
      showInteractiveDevSession: false,
    },
  });
};
async function post(url: string, body: object, auth: Record<string, string> = {}) {
  return fetch(url, {
    method: "POST",
    headers: { ...headers, ...auth },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}
async function open() {
  const response = await post(`${origin}/manage/start`, {});
  assert.equal(response.status, 200);
  const owner = approval.parse(await response.json());
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Missing session");
  const authorized = { Cookie: cookie };
  const manage = (name: string) => scoped(`${origin}/manage/${name}`, owner.id);
  const access = await post(manage("access"), {}, authorized);
  const credential = { Authorization: `Bearer ${(await access.json()).key}` };
  const update = async (room: string) =>
    post(manage("save"), { operation: "approve", revision: owner.revision, room }, authorized);
  const refresh = () => post(`${origin}/manage/start`, {}, authorized);
  return { owner, update, credential, refresh };
}
let organizer: Awaited<ReturnType<typeof start>> | undefined;
let venue: typeof organizer;
try {
  organizer = await start("organizer");
  venue = await start("venue");
  const { owner, update, credential, refresh } = await open();
  // Readers on a shared address must not exhaust the publication write budget.
  for (let i = 0; i < 13; i++) {
    const reads = await Promise.all(Array.from({ length: 10 }, refresh));
    for (const response of reads) {
      assert.equal(response.status, 200);
      assert.equal(approval.parse(await response.json()).revision, owner.revision);
    }
  }
  const url = (path: string) => scoped(sites.venue + path, owner.id);
  const current = venueState.parse(
    await (await post(url("/editor/status"), {}, credential)).json(),
  );
  for (const channel of ["page", "calendar"] as const) {
    const result = await post(
      url("/editor/release"),
      {
        operation: "release",
        channel,
        room: channel === "page" ? "C-301" : "D-402",
        version: current[channel].version,
        available: true,
      },
      credential,
    );
    assert.equal(result.status, 200);
  }
  const file = await (await fetch(calendarUrl(owner.id))).text();
  assert.match(file, /LOCATION:D-402/);

  const recovery = await open();
  const demo = recovery.owner.id;
  const id = crypto.randomUUID();
  const path = (action: string) =>
    `${scoped(`${sites.venue}/review/${action}`, demo)}&id=${id}`;
  const actor = { ...recovery.credential, Origin: sites.venue };
  const catalog = await (await fetch(scoped(`${sites.venue}/rooms.json`, demo))).json();
  const { uid, startUtc, endUtc } = recovery.owner.session;
  const change = {
    demo,
    uid,
    startUtc,
    endUtc,
    policy: catalog.review,
    catalog: catalog.catalog.version,
    revision: recovery.owner.revision,
    version: 7,
    before: "A-101",
    after: recovery.owner.room,
  };
  const prepared = await post(path("prepare"), change, actor);
  assert.equal(prepared.status, 200);
  const { review } = await prepared.json();
  const sent = await post(path("decide"), { review, choice: "approve" }, actor);
  assert.equal(sent.status, 200);
  await sent.body?.cancel();
  await venue.stop();
  venue = undefined;
  let now = performance.now();
  const race = await Promise.all(Array.from({ length: 12 }, () => update("C-301")));
  assert.equal(race.filter((r) => r.status === 200).length, 1);
  assert.equal(race.filter((r) => r.status === 409).length, 11);
  console.log("12 competing writes (ms)", Math.round(performance.now() - now));
  const distinct = await Promise.all(Array.from({ length: 10 }, open));
  assert.equal(new Set(distinct.map((d) => d.owner.id)).size, 10);
  now = performance.now();
  const saved = await Promise.all(distinct.map((d) => d.update("E-105")));
  assert(saved.every((s) => s.status === 200));
  console.log("10 independent writes (ms)", Math.round(performance.now() - now));
  await organizer.stop();
  organizer = undefined;
  venue = await start("venue");
  const status = await fetch(path("status"), {
    headers: { ...recovery.credential, Origin: origin },
  });
  assert.equal(status.status, 200);
  const receipt = await status.json();
  assert.equal(receipt.review.id, id);
  assert.equal(receipt.status, "committed");
  assert.equal(receipt.edition, 8);
  const recovered = await (await fetch(calendarUrl(demo))).text();
  assert.match(recovered, /LOCATION:B-204/);
  assert.match(recovered, /SEQUENCE:8/);
  console.log("Recovered one calendar release after venue restart with organizer offline");
  assert.equal(await (await fetch(calendarUrl(owner.id))).text(), file);
  assert.equal((await (await fetch(url("/publication.json"))).json()).room, "C-301");
  organizer = await start("organizer");
  const latest = await (await fetch(scoped(`${origin}/session.json`, owner.id))).json();
  assert.equal(latest.room, "C-301");
  assert.equal(latest.revision, owner.revision + 1);
  console.log("Both publishers survived independent restarts");
} finally {
  await Promise.all([organizer?.stop(), venue?.stop()]);
  await state.remove();
}
