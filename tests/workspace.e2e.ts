import { expect, test } from "@playwright/test";

test("shows the organizer release without claiming a public read", async ({
  page,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== baseURL) external.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("The publications haven’t been checked.");
  await expect(page.getByText("Revision 12")).toBeVisible();
  const calendar = page.getByRole("row", { name: /Calendar file/ });
  await expect(calendar).toContainText("B-204");
  await expect(calendar).toContainText("Unchecked");
  await expect(calendar.getByRole("link")).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Workspace" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Investigate" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Publishers" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "History" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Developers" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Change room" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Check publications" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Check calendar" })).toBeFocused();
  await page.keyboard.press("Tab");
  const summary = page.locator("summary");
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(page.getByText("workshop-42@festival.example")).toBeVisible();
  await expect(page.getByText(/09:00.*10:00 UTC/)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(external).toEqual([]);
});

test("updates title, landmark focus and navigation on browser back", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByText("History").click();
  await expect(page).toHaveTitle("History · Echo");
  await expect(page.getByRole("main")).toBeFocused();
  await page.goBack();
  await expect(page).toHaveTitle("Workspace · Echo");
  await expect(nav.locator("[aria-current]")).toHaveText("Workspace");
});
