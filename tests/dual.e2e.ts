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
