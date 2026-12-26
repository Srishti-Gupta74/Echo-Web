import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("developer resources open real organizer documents without venue discovery", async ({
  page,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).origin !== baseURL) external.push(req.url());
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Developers" }).click();
  await expect(page).toHaveTitle("Developers · Echo");
  for (const name of ["Agent manifest", "Organizer network", "Approved session"]) {
    const path = await page.getByRole("link", { name }).getAttribute("href");
    if (!path) throw Error();
    expect(new URL(path, baseURL).origin).toBe(baseURL);
    const res = await page.request.get(path);
    expect(res.ok()).toBe(true);
    expect(await res.json()).toBeTruthy();
  }
  expect(external).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});

test("inspects local calendar bytes offline without keeping them", async ({
  page,
  context,
}) => {
  await page.goto("/#developers");
  const input = page.getByLabel("Choose a local .ics file");
  await expect(input).toBeVisible();
  await context.setOffline(true);
  let requests = 0;
  page.on("request", () => requests++);
  const calendar = await readFile("tests/workshop.ics", "utf8");
  for (const room of ["A-101", "B-204", "Private Hall"]) {
    await input.setInputFiles({
      name: "meeting.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from(calendar.replace("A-101", room)),
    });
    const status = page.getByRole("status");
    await expect(status).toContainText("File " + room);
    await expect(status).toContainText(room === "B-204" ? "matches" : "differs");
  }
  await input.setInputFiles({
    name: "large.ics",
    mimeType: "text/calendar",
    buffer: Buffer.alloc(65537),
  });
  await expect(page.getByRole("alert")).toContainText("64 KB");
  await expect(page.getByRole("status")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Private Hall");
  expect(requests).toBe(0);
});
