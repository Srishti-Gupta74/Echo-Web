import { expect, test } from "@playwright/test";
import { sites } from "../apps/publication";

test("the live room question checks both outputs strictly after consent", async ({ page }) => {
  const paths: string[] = [];
  page.on("request", (req) => {
    if (req.url().startsWith(sites.venue)) paths.push(new URL(req.url()).pathname);
  });
  await page.goto("/");
  const question = page.getByLabel("Ask Echo about this check");
  await question.fill("Is the new workshop room live?");
  await question.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("venue page and calendar");
  expect(paths).toEqual([]);
  await page.getByText("Allow once").click();
  await expect(page.getByRole("heading")).toHaveText("One publication still lists A-101.");
  expect(paths).toEqual([
    "/agent-manifest.json",
    "/venue_calendar.json",
    "/rooms.json",
    "/",
    "/workshop.ics",
  ]);
  await expect(page.getByRole("row", { name: /Venue page/ })).toContainText("Matches");
  await expect(page.getByRole("row", { name: /Calendar file/ })).toContainText("Differs");
});

test("a broken page cannot hide a stale download or start a subrequest", async ({ page }) => {
  let contacted = false;
  await page.route("**/pixel", (r) => {
    contacted = true;
    return r.abort();
  });
  await page.route(`${sites.venue}/?demo=*`, async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      body: (await response.text()).replace(
        '<strong id="room">B-204</strong>',
        '<strong id="room" hidden>B-204</strong>A-101<img src="/pixel">',
      ),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await expect(page.getByRole("row", { name: /Venue page/ })).toContainText("Unknown");
  await expect(page.getByRole("row", { name: /Calendar file/ })).toContainText("Differs");
  await expect(page.getByRole("heading")).toHaveText("One differs. One is unverified.");
  expect(contacted).toBe(false);
});
test("a stale source supersedes both readings even if both would match", async ({ page }) => {
  let revision = 12;
  await page.route("**/session.json*", async (r) => {
    const response = await r.fetch();
    await r.fulfill({ response, json: { ...(await response.json()), revision: revision++ } });
  });
  await page.route("**/workshop.ics*", async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      body: (await response.text()).replace("LOCATION:A-101", "LOCATION:B-204"),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Superseded", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Matches", { exact: true })).toHaveCount(0);
});
test("a pending release requires another observed download after the deadline", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  const until = await page.evaluate(() => new Date(Date.now() + 12000).toISOString());
  let files = 0;
  await page.route(
    "**/rooms.json*",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), calendar: until } });
    },
    { times: 1 },
  );
  await page.route("**/workshop.ics*", async (route) => {
    files++;
    await route.continue();
  });
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Calendar file/ })).toContainText("A-101");
  expect(files).toBe(1);
  await page.clock.fastForward(13000);
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
  expect(files).toBe(1);
  await page.getByText("Check again").click();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Differs", { exact: true })).toBeVisible();
  expect(files).toBe(2);
  await page.clock.fastForward(31000);
  await expect(page.getByText("Unknown", { exact: true })).toHaveCount(2);
  expect(files).toBe(2);
});

test("the manual release link opens local management without granting editor access", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(sites.venue) && r.method() !== "GET") writes.push(r.method());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).press("Enter");
  await page.getByText("Allow once").press("Enter");
  await page.getByRole("link", { name: "Manage releases" }).press("Enter");
  await expect(page.getByRole("button", { name: "Open venue editor" })).toBeVisible();
  expect(writes).toEqual([]);
});
