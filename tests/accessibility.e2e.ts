import { expect, type Page, test } from "@playwright/test";
import axe from "axe-core";

async function audit(page: Page) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const engine = (window as Window & { axe?: typeof axe }).axe;
    if (!engine) throw Error("Accessibility engine unavailable");
    const results = await engine.run({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    });
    return results.violations.map((v) => ({ rule: v.id, nodes: v.nodes.map((n) => n.target) }));
  });
  expect.soft(violations).toEqual([]);
}
test("checks accessibility across workspace states and navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Check publications").click();
  await page.getByRole("dialog").waitFor();
  await audit(page);
  await page.getByText("Allow once").click();
  await page.getByText("Inspect evidence").click();
  await audit(page);
  for (const name of ["History", "Developers", "Publishers"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveTitle(`${name} · Echo`);
    await audit(page);
  }
});
for (const port of [5174, 5175]) {
  test(`checks the public reading experience on ${port}`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator("h1").waitFor();
    await audit(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = "4";
    });
    await page.getByLabel("Ask about the calendar").fill("Where is the workshop?");
    await page.getByText("Read calendar", { exact: true }).click();
    await expect(page.locator("output")).toContainText("LOCATION:");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("retains focus and readable dialogs at narrow widths in forced colors", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  for (const name of ["Model settings", "Change room", "Check publications"]) {
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.press("Enter");
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    expect(await modal.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(
      name === "Check publications"
        ? page.getByRole("button", { name: "Check again" })
        : trigger,
    ).toBeFocused();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});

test("keeps evidence usable at desktop and enlarged display sizes", async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 760 });
  await page.goto("/");
  await page.getByText("Check publications").click();
  await page.getByText("Allow once").click();
  await page.getByText("Review correction").waitFor();
  await expect(page.getByRole("textbox", { name: /Ask Echo/ })).toBeInViewport();
  await page.getByText("Inspect evidence").press("Enter");
  for (const width of [960, 768, 580, 320]) {
    await page.setViewportSize({ width, height: 600 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByRole("link", { name: "Open page" })).toBeVisible();
  }
});

test("reflows enlarged evidence and navigation without horizontal panning", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByText("Check publications").click();
  await page.getByText("Allow once").click();
  await page.getByText("Inspect evidence").click();
  for (const scale of [2, 4]) {
    await page.evaluate((n) => {
      document.documentElement.style.zoom = String(n);
    }, scale);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByRole("button", { name: "Review correction" })).toBeVisible();
    await expect(page.getByText(/coordinator → schedule/)).toBeVisible();
  }
});

test("reviews and declines with the keyboard in an enlarged venue window", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Check publications").press("Enter");
  await page.getByText("Allow once").press("Enter");
  await page.getByText("Review correction").press("Enter");
  await audit(page);
  const popup = page.waitForEvent("popup");
  await page.getByText("Continue as venue editor").press("Enter");
  const editor = await popup;
  await editor.locator("#rooms").waitFor();
  await audit(editor);
  await editor.setViewportSize({ width: 640, height: 780 });
  await editor.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await editor.keyboard.press("Tab");
  await expect(editor.getByText("Decline", { exact: true })).toBeFocused();
  await editor.keyboard.press("Enter");
  await expect(editor.getByText("Return to Echo")).toBeFocused();
  await expect(page.getByText(/Editor declined/)).toBeVisible();
});

test("a failed calendar read keeps keyboard focus on the retry action", async ({ page }) => {
  await page.route("**/workshop.ics?*", (r) => r.fulfill({ status: 503 }), { times: 1 });
  await page.goto("/");
  await page.getByRole("button", { name: "Check calendar" }).press("Enter");
  await page.getByRole("button", { name: "Allow once" }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("calendar is unavailable");
  const retry = page.getByRole("button", { name: "Check again" });
  await expect(retry).toBeFocused();
  await audit(page);
  await page.keyboard.press("Enter");
  await page.getByText("Allow once").press("Enter");
  await expect(page.locator("h1")).toContainText("A-101");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
