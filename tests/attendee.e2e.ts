import { expect, test } from "@playwright/test";
import { sites } from "../apps/publication";

test("the public site displays its own edition with no organizer requests", async ({
  page,
}) => {
  const visits: string[] = [];
  page.on("request", (req) => visits.push(req.url()));
  await page.goto(sites.venue);
  await expect(
    page.getByRole("heading", { name: "Distributed Systems Workshop" }),
  ).toBeVisible();
  await expect(page.getByText("B-204", { exact: true })).toBeVisible();
  await expect(page.getByText("09:00 – 10:00 UTC")).toBeVisible();
  await page.getByRole("link", { name: "Visit", exact: true }).click();
  await expect(page).toHaveURL(/#visit$/);
  expect(visits.every((url) => url.startsWith(sites.venue))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await expect(page.getByRole("button", { name: /publish|edit/i })).toHaveCount(0);
});
test("invalid demo identifiers cannot fall through to sample publications", async ({
  page,
}) => {
  await page.goto(`${sites.venue}/?demo=unknown`);
  await expect(page.getByText("This event link is invalid.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Download/ })).toHaveCount(0);
});

test("the ordinary HTML carries the workshop and download without scripts", async ({
  browser,
}) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    const id = "b".repeat(64);
    await page.goto(`${sites.venue}/?demo=${id}`);
    await expect(page.locator("article")).toHaveAttribute(
      "data-session-uid",
      "workshop-42@festival.example",
    );
    await expect(page.locator("#room")).toBeVisible();
    await expect(page.locator("#room")).toHaveText("B-204");
    await expect(page.locator("#start")).toHaveAttribute("datetime", "2027-01-08T09:00:00Z");
    await expect(page.locator("#file")).toHaveAttribute(
      "href",
      `${sites.venue + sites.calendar}?demo=${id}`,
    );
  } finally {
    await page.close();
  }
});
