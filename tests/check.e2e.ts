import { expect, type Page, type Request, test } from "@playwright/test";

const origin = "http://127.0.0.1:5174";
const calendar = `${origin}/workshop.ics`;
const manifest = `${origin}/agent-manifest.json`;
const network = `${origin}/venue_calendar.json`;

async function ask(page: Page) {
  await page.goto("/");
  const box = page.getByRole("textbox", { name: "Ask Echo about this check" });
  await box.fill("Is the workshop calendar up to date?");
  await box.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(origin);
}

function observe(page: Page) {
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(origin)) requests.push(request);
  });
  return requests;
}

test("declining blocks all discovery and file traffic", async ({ page }) => {
  const requests = observe(page);
  await ask(page);
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "Decline" }).press("Enter");
  await expect(page.getByRole("heading")).toHaveText("The venue was not contacted.");
  expect(requests).toHaveLength(0);
  await expect(page.getByRole("textbox", { name: /Ask Echo/ })).toBeFocused();
  await expect(page.getByRole("link", { name: /Download/ })).toHaveCount(0);
});

test("allows one named peer read and exposes its evidence", async ({ page, context }) => {
  const requests = observe(page);
  await context.addCookies([{ name: "visitor", value: "demo", url: origin }]);
  await ask(page);
  expect(requests).toHaveLength(0);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("heading")).toHaveText("The calendar still lists A-101.");
  expect(requests.map((request) => request.url())).toEqual([
    manifest,
    network,
    expect.stringMatching(/^http:\/\/127\.0\.0\.1:5174\/rooms\.json\?demo=[0-9a-f]{64}$/),
    expect.stringMatching(/^http:\/\/127\.0\.0\.1:5174\/workshop\.ics\?demo=[0-9a-f]{64}$/),
  ]);
  for (const request of requests) {
    expect(request.method()).toBe("GET");
    const headers = await request.allHeaders();
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers.referer).toBeUndefined();
  }
  await page.getByText("Inspect evidence").click();
  await expect(page.getByText("coordinator → schedule → calendar_reader")).toBeVisible();
  await expect(page.getByRole("link", { name: /Download/ })).toHaveAttribute(
    "href",
    requests[3]?.url() ?? "",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await page.getByText("Check again").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading")).toHaveText("The venue was not contacted.");
  expect(requests).toHaveLength(4);
});

test("follows changed organizer and downloaded bytes", async ({ page }) => {
  await page.route("**/session.json*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), room: "C-301", revision: 13 },
    });
  });
  await page.route(`${calendar}*`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace("A-101", "C-301") });
  });
  await ask(page);
  await expect(page.getByRole("dialog")).toContainText("C-301");
  await page.getByText("Allow once").click();
  await expect(page.getByRole("heading")).toHaveText("The calendar matches C-301.");
  await expect(page.getByText("Revision 13")).toBeVisible();
});

test("a wrong peer name never falls back to the first network", async ({ page }) => {
  const requests = observe(page);
  await page.route(manifest, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.networks[0].name = "unrelated";
    await route.fulfill({ response, json: data });
  });
  await ask(page);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("requested network");
  expect(requests.map((request) => request.url())).toEqual([manifest]);
});

test("rejects an unregistered action before the file read", async ({ page }) => {
  const requests = observe(page);
  await page.route(network, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replaceAll("website_read_calendar", "website_release"),
    });
  });
  await ask(page);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("unsupported action");
  expect(requests.map((request) => request.url())).toEqual([manifest, network]);
});

test("an unavailable calendar cannot produce a mismatch", async ({ page }) => {
  await page.route(`${calendar}*`, (route) => route.fulfill({ status: 503 }));
  await ask(page);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("calendar is unavailable");
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
});

test("a changed release supersedes a completed download", async ({ page }) => {
  let revision = 12;
  await page.route("**/session.json*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), revision: revision++ },
    });
  });
  await ask(page);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("organizer changed");
});

test("a superseded request cannot replace the latest decision", async ({ page }) => {
  let resume = () => {};
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(`${calendar}*`, async (route) => {
    await wait;
    await route.continue();
  });
  await ask(page);
  const pending = page.waitForRequest((req) => req.url().startsWith(`${calendar}?demo=`));
  await page.getByText("Allow once").click();
  await pending;
  const aborted = page.waitForEvent("requestfailed", {
    predicate: (request) => request.url().startsWith(`${calendar}?demo=`),
  });
  await page.getByText("Check again").click();
  resume();
  await aborted;
  await page.getByText("Decline").click();
  await expect(page.getByRole("heading")).toHaveText("The venue was not contacted.");
});

test("selects the exact peer name in a multi-network manifest and refuses duplicates", async ({
  page,
}) => {
  const requests = observe(page);
  let duplicate = false;
  await page.route(manifest, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.networks.unshift({
      ...data.networks[0],
      name: duplicate ? "venue_calendar" : "other",
      hocon: "other.json",
    });
    await route.fulfill({ response, json: data });
  });
  await ask(page);
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toHaveText("The calendar still lists A-101.");
  expect(requests.map((r) => r.url()).slice(0, 2)).toEqual([manifest, network]);
  duplicate = true;
  requests.length = 0;
  await page.getByText("Check again").click();
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("requested network");
  expect(requests.map((r) => r.url())).toEqual([manifest]);
});
