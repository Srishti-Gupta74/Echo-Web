import { expect, type Page, test } from "@playwright/test";
import { sites } from "../apps/publication";

async function review(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await page.getByRole("button", { name: "Review correction" }).click();
  const popup = page.waitForEvent("popup");
  await page.getByText("Continue as venue editor").click();
  const editor = await popup;
  await expect(editor.locator("#rooms")).toHaveText("A-101 → B-204", { timeout: 12000 });
  expect(new URL(editor.url()).origin).toBe(sites.venue);
  return editor;
}
test("the venue editor approves one calendar and Echo independently verifies the release", async ({
  page,
}) => {
  const editor = await review(page);
  await editor.getByText("Approve and publish").click();
  await expect(page.getByText("Venue committed", { exact: false })).toBeVisible();
  await expect(page.locator("h1")).toHaveText("Both publications match B-204.");
  await expect(page.getByText(/public calendar matches the venue receipt/)).toBeVisible();
});
test("the editor can leave both public editions unchanged", async ({ page }) => {
  const editor = await review(page);
  await editor.getByText("Decline", { exact: true }).click();
  await expect(page.getByText(/Editor declined/)).toBeVisible();
  await expect(page.locator("h1")).toHaveText("One publication still lists A-101.");
});

test("recover a lost response using only status and publication reads after reload", async ({
  page,
  context,
}) => {
  let writes = 0;
  let version = 0;
  let statuses = 0;
  await context.route("**/review/decide?*", async (route) => {
    writes++;
    const committed = await route.fetch();
    version = (await committed.json()).edition;
    await route.abort();
  });
  const editor = await review(page);
  await editor.getByText("Approve and publish").click();
  await expect(editor.getByRole("status")).toContainText("unknown");
  await expect(page.locator("h1")).toHaveText("Both publications match B-204.");
  await expect(page.getByText("Attribution unresolved.")).toBeVisible();
  expect(version).toBe(8);
  await page.reload();
  await page.route("**/review/status?*", async (r) => {
    statuses++;
    if (statuses === 1) await r.abort();
    else await r.continue();
  });
  const recover = page.getByText("Check status and publications", { exact: true });
  await recover.click();
  await expect(page.getByText(/Status unavailable/)).toBeVisible();
  await expect(page.locator("h1")).toHaveText("Both publications match B-204.");
  await expect(page.getByText("Attribution unresolved.")).toBeVisible();
  await recover.click();
  await expect(page.getByText(/public calendar matches the venue receipt/)).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("button", { name: "Replay check" }).first()).toBeVisible();
  await context.setOffline(true);
  await page.getByText("Replay check").first().click();
  await expect(page.getByRole("status")).toContainText("Replay agrees");
  await expect(page.getByRole("status")).toContainText("Reply unconfirmed · Lookup committed");
  expect(statuses).toBe(2);
  expect(writes).toBe(1);
});

test("a receipt cannot prove delivery of a stale calendar", async ({ page }) => {
  const editor = await review(page);
  const link = await page.getByRole("link", { name: /Download .ics/ }).getAttribute("href");
  if (!link) throw Error();
  const stale = await (await page.request.get(link)).text();
  await page.route("**/workshop.ics?*", (r) =>
    r.fulfill({
      body: stale,
      contentType: "text/calendar",
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await editor.getByText("Approve and publish").click();
  await expect(page.getByText(/Venue committed/)).toBeVisible();
  await expect(page.locator("h1")).toHaveText("One publication still lists A-101.");
  await expect(page.getByText(/cannot be linked/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Review correction" })).toHaveCount(0);
  expect(await (await page.request.get(link)).text()).toContain("SEQUENCE:8");
});
test("a second tab can reconcile a pending review but cannot start another one", async ({
  page,
  context,
}) => {
  const editor = await review(page);
  const other = await context.newPage();
  await other.goto("/");
  await other.getByText("Check status and publications").click();
  await expect(other.getByText(/Awaiting decision/)).toBeVisible();
  await expect(other.getByRole("heading", { level: 1 })).toHaveText(
    "One publication still lists A-101.",
  );
  await expect(other.getByRole("button", { name: "Review correction" })).toHaveCount(0);
  await editor.getByText("Approve and publish").click({ clickCount: 2 });
  await expect(page.getByText(/Venue committed/)).toBeVisible();
  await other.reload();
  await expect(other.getByText(/Venue committed/)).toBeVisible();
});

test("blocked popups never dispatch an editor request", async ({ page, context }) => {
  let writes = 0;
  context.on("request", (req) => {
    if (req.url().includes("/review/")) writes++;
  });
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await page.getByRole("button", { name: "Review correction" }).click();
  await page.getByText("Continue as venue editor").click();
  await expect(page.getByText(/Allow pop-ups/)).toBeVisible();
  expect(writes).toBe(0);
});
test("failure before dispatch leaves the calendar unchanged and prevents automatic retry", async ({
  page,
  context,
}) => {
  let attempts = 0;
  await context.route("**/review/decide?*", (r) => {
    attempts++;
    return r.abort();
  });
  const editor = await review(page);
  await editor.getByText("Approve and publish").click();
  await expect(page.getByText(/Decision unknown/)).toBeVisible();
  await page.getByText("Check status and publications").click();
  await expect(page.getByText(/Awaiting decision/)).toBeVisible();
  await expect(page.locator("h1")).toHaveText("One publication still lists A-101.");
  expect(attempts).toBe(1);
});

test("leaving a pending recovery before access arrives stops venue contact", async ({
  page,
  context,
}) => {
  const editor = await review(page);
  const other = await context.newPage();
  await other.goto("/");
  let release = () => {};
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  await other.route("**/manage/access?*", async (route) => {
    await slow;
    await route.continue();
  });
  const statuses: string[] = [];
  other.on("request", (r) => {
    if (r.url().includes("/review/status")) statuses.push(r.method());
  });
  const pending = other.waitForRequest("**/manage/access?*");
  await other.getByText("Check status and publications").click();
  await pending;
  await other.getByRole("link", { name: "History" }).click();
  await expect(other.locator("h1")).toHaveText("Check history");
  const received = other.waitForResponse("**/manage/access?*");
  release();
  await received;
  await editor.getByText("Decline", { exact: true }).click();
  await expect(page.getByText(/Editor declined/)).toBeVisible();
  expect(statuses).toEqual([]);
});

test("a corrected download is visible in a separate clean browser", async ({
  page,
  browser,
}) => {
  const editor = await review(page);
  const link = await page.getByRole("link", { name: "Open page" }).getAttribute("href");
  if (!link) throw Error();
  const visitor = await browser.newContext({ javaScriptEnabled: false });
  try {
    const reader = await visitor.newPage();
    await reader.goto(link);
    const path = await reader.locator("#file").getAttribute("href");
    if (!path) throw Error();
    const file = async () => (await visitor.request.get(path)).text();
    expect(await file()).toContain("LOCATION:A-101");
    await editor.getByText("Approve and publish").click();
    await expect(page.locator("h1")).toHaveText("Both publications match B-204.");
    await reader.reload();
    await expect(reader.locator("#room")).toHaveText("B-204");
    const current = await file();
    expect(current).toContain("LOCATION:B-204");
    expect(current).toContain("SEQUENCE:8");
    expect(await visitor.cookies()).toEqual([]);
  } finally {
    await visitor.close();
  }
});

test("an older editor reply respects a newer refusal to contact the venue", async ({
  page,
}) => {
  const editor = await review(page);
  await page.getByRole("button", { name: "Check again" }).click();
  await page.getByRole("button", { name: "Decline" }).click();
  const heading = page.locator("h1");
  await expect(heading).toHaveText("The venue was not contacted.");
  const requests: string[] = [];
  page.on("request", (req) => {
    if (req.url().startsWith(sites.venue) || req.url().includes("/session.json"))
      requests.push(new URL(req.url()).pathname);
  });
  await editor.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText(/Editor declined/)).toBeVisible();
  await expect(heading).toHaveText("The venue was not contacted.");
  expect(requests).toEqual([]);
});
