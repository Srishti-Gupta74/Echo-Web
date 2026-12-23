import { type APIRequestContext, expect, test } from "@playwright/test";
import { permission, record } from "../apps/correction";
import { approval, calendarUrl, scoped, sites } from "../apps/publication";

async function setup(request: APIRequestContext) {
  const headers = { Origin: sites.organizer };
  const owner = approval.parse(
    await (await request.post("/manage/start", { headers, data: {} })).json(),
  );
  const demo = owner.id;
  const { key } = await (
    await request.post(scoped("/manage/access", demo), { headers, data: {} })
  ).json();
  const { uid, startUtc, endUtc } = owner.session;
  const change = {
    uid,
    startUtc,
    endUtc,
    demo,
    revision: owner.revision,
    policy: permission,
    catalog: 3,
    version: 7,
    before: "A-101",
    after: owner.room,
  };
  const id = crypto.randomUUID();
  const url = (path: string) => `${scoped(`${sites.venue}/review/${path}`, demo)}&id=${id}`;
  const auth = { Authorization: `Bearer ${key}`, Origin: sites.venue };
  const post = (path: string, data: unknown, origin: string = sites.venue) =>
    request.post(url(path), { data, headers: { ...auth, Origin: origin } });
  const prepare = async () => {
    const res = await post("prepare", change);
    expect(res.status()).toBe(200);
    return record.parse(await res.json()).review;
  };
  const file = async () => (await request.get(calendarUrl(demo))).text();
  return { prepare, post, change, url, auth, file };
}
test("only the scoped venue editor can decide a bound request", async ({ request }) => {
  const { prepare, post, change, url, auth, file } = await setup(request);
  expect((await post("prepare", change, sites.organizer)).status()).toBe(403);
  expect(
    (
      await request.post(url("prepare"), { headers: { Origin: sites.venue }, data: change })
    ).status(),
  ).toBe(403);
  const review = await prepare();
  const body = { review, choice: "approve" };
  expect((await post("decide", body, sites.organizer)).status()).toBe(403);
  expect(
    (
      await post("decide", {
        ...body,
        review: { ...review, change: { ...change, after: "C-301" } },
      })
    ).status(),
  ).toBe(409);
  expect(await file()).toContain("LOCATION:A-101");
  const receipts = await Promise.all([post("decide", body), post("decide", body)]);
  for (const r of receipts) expect(record.parse(await r.json()).edition).toBe(8);
  const status = await request.get(url("status"), {
    headers: { ...auth, Origin: sites.organizer },
  });
  expect(record.parse(await status.json()).status).toBe("committed");
  expect(await file()).toContain("SEQUENCE:8");
  expect(await file()).toContain("LOCATION:B-204");
});

test("a refusal leaves the same bytes and cannot become an approval", async ({ request }) => {
  const { prepare, post, file } = await setup(request);
  const before = await file();
  const review = await prepare();
  expect(
    record.parse(await (await post("decide", { review, choice: "decline" })).json()).status,
  ).toBe("declined");
  expect((await post("decide", { review, choice: "approve" })).status()).toBe(409);
  expect(await file()).toBe(before);
});
for (const side of ["organizer", "venue"]) {
  test(`blocks an intervening edit at the ${side}`, async ({ request }) => {
    const { prepare, post, file, change, auth } = await setup(request);
    const review = await prepare();
    const owner = side === "organizer";
    const result = await request.post(
      scoped(owner ? "/manage/save" : `${sites.venue}/editor/release`, change.demo),
      {
        headers: { ...(!owner ? auth : {}), Origin: sites.organizer },
        data: owner
          ? { operation: "approve", revision: change.revision, room: "D-402" }
          : {
              operation: "release",
              channel: "calendar",
              room: "C-301",
              version: change.version,
              available: true,
            },
      },
    );
    expect(result.ok()).toBe(true);
    const before = await file();
    expect(
      record.parse(await (await post("decide", { review, choice: "approve" })).json()).status,
    ).toBe("stale");
    expect(await file()).toBe(before);
  });
}
