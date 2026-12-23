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
  expect(statuses).toBe(2);
  expect(writes).toBe(1);
});
