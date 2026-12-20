import { expect, type Page, test } from "@playwright/test";
import { sites } from "../apps/publication";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function check(page: Page, direct: boolean) {
  if (direct) {
    if (!(await page.locator("details").evaluate((el) => el.hasAttribute("open"))))
      await page.locator("summary").click();
    await button(page, "Run direct check").click();
  } else await button(page, "Check publications").click();
  await expect(page.getByRole("dialog")).toContainText("venue page and calendar");
  await button(page, "Allow once").click();
  await expect(page.locator("tbody a")).toHaveCount(2);
  const values = await page.locator('td[data-label="Result"]').allTextContents();
  return values;
}
test("direct and delegated clients agree on real independent editions", async ({ page }) => {
  test.setTimeout(90000);
  let models = 0;
  const reads: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith("/chat/completions")) models++;
    if (url.origin === sites.venue && req.method() === "GET") reads.push(url.pathname);
  });
  await page.goto("/");
  async function edit(channel: "page" | "calendar", room: string) {
    await page.getByRole("link", { name: "Publishers" }).click();
    await button(page, "Open venue editor").click();
    await button(page, `Edit ${channel}`).click();
    await page.getByLabel("Publish room").selectOption(room);
    await button(page, "Publish now").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: "Workspace", exact: true }).click();
  }
  async function compare(a: string, b: string) {
    models = 0;
    reads.length = 0;
    expect(await check(page, false)).toEqual([a, b]);
    expect(models).toBeGreaterThan(0);
    const peerReads = reads.splice(0);
    models = 0;
    expect(await check(page, true)).toEqual([a, b]);
    expect(reads.sort()).toEqual(peerReads.sort());
    expect(models).toBe(0);
  }
  await compare("Matches", "Differs");
  await edit("calendar", "Upper Auditorium");
  await compare("Matches", "Matches");
  await edit("page", "D-402");
  await compare("Differs", "Matches");
  await edit("calendar", "C-301");
  await compare("Differs", "Differs");
  await edit("page", "East Wing");
  await compare("Unknown", "Differs");
  await expect(page.getByRole("alert")).toContainText("multiple rooms");
});
