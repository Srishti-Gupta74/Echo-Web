import { expect, test } from "@playwright/test";

const file = "http://127.0.0.1:5174/workshop.ics";

test("a local question uses the specialist without a peer call", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await page.getByRole("textbox", { name: /Ask Echo/ }).fill("What room was approved?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByRole("heading")).toHaveText("The approved room is B-204.");
  expect(requests.some((url) => url.includes(":5174"))).toBe(false);
  expect(requests.some((url) => new URL(url).pathname === "/session.json")).toBe(true);
});

test("only the downloaded location changes the observed result", async ({ page }) => {
  await page.route(`${file}*`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replace("LOCATION:A-101", "LOCATION:B-204"),
    });
  });
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.getByRole("heading")).toHaveText("The calendar matches B-204.");
});

test("a slow calendar stops at the download deadline", async ({ page }) => {
  await page.route(`${file}*`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 11000));
    await route.abort();
  });
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.getByRole("alert")).toContainText("timed out", { timeout: 15000 });
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
});

test("a redirect cannot expand venue permission", async ({ page }) => {
  let followed = false;
  await page.route("**/other", (route) => {
    followed = true;
    return route.abort();
  });
  await page.route(`${file}*`, (route) =>
    route.fulfill({
      status: 302,
      headers: { Location: "http://127.0.0.1:5173/other", "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
  expect(followed).toBe(false);
});

test("a failed network read never produces a comparison", async ({ page }) => {
  await page.route(`${file}*`, (route) => route.abort("failed"));
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(page.getByText("Differs", { exact: true })).toHaveCount(0);
});

test("stopping a slow check leaves no stale verdict or receipt", async ({ page }) => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/workshop.ics?*", async (route) => {
    await pending;
    await route.abort();
  });
  await page.goto("/");
  await page.getByText("Check calendar").click();
  const start = page.waitForRequest("**/workshop.ics?*");
  await page.getByText("Allow once").click();
  await start;
  await page.getByRole("button", { name: "Stop check" }).press("Enter");
  release();
  await expect(page.locator("h1")).toHaveText("The check was stopped.");
  await expect(page.getByText("Check again")).toBeFocused();
  await expect(page.getByText("Unchecked")).toBeVisible();
  await page.getByText("History", { exact: true }).click();
  await expect(page.getByText("No checks saved yet.")).toBeVisible();
});
