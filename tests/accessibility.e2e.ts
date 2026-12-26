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
  });
}
