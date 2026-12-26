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
