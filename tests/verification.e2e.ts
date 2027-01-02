import { expect, test } from "@playwright/test";

test("stopping a pending investigation does not submit another plan", async ({ page }) => {
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("http://127.0.0.1:8192/v1/chat/completions", async (route) => {
    requests++;
    await pending;
    const action = { tool: "investigate", target: "Website 1", fields: ["title"] };
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(action) } }] },
    });
  });
  await page.goto("/#investigate");
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/schedule");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Model settings");
  await click("Use second local model");
  await page.getByLabel("Investigation goal").fill("Compare titles");
  try {
    await click("Investigate →");
    await expect.poll(() => requests).toBe(1);
    await click("Stop");
  } finally {
    release();
  }
  await expect(page.getByRole("alert")).toHaveText("Investigation stopped.");
  await expect(page.getByRole("button", { name: "Investigate →" })).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(requests).toBe(1);
});

test("compares local plans before consent and keeps the verifier away from evidence", async ({
  page,
}) => {
  const calls: number[] = [];
  const requests: string[] = [];
  const reads: string[] = [];
  let same = false;
  let unavailable = false;
  await page.route(/^http:\/\/127\.0\.0\.1:819[23]\/v1\//, (route) => {
    const r = route.request();
    const url = new URL(r.url());
    const planner = url.port === "8193";
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (url.pathname === "/v1/models") {
      return route.fulfill({
        headers,
        json: {
          data: [
            {
              id: planner ? "echo-planner" : "echo-qwen",
              meta: { n_params: planner || same ? 4 : 2 },
            },
          ],
        },
      });
    }
    calls.push(Number(url.port));
    requests.push(r.postData() ?? "");
    if (!planner && unavailable) return route.fulfill({ headers, status: 503 });
    const decision = {
      tool: "investigate",
      target: planner ? "all" : "Website 1",
      fields: ["location"],
    };
    return route.fulfill({
      headers,
      json: { choices: [{ message: { content: JSON.stringify(decision) } }] },
    });
  });
  await page.route("http://127.0.0.1:5176/**", (route) => {
    reads.push(route.request().url());
    return route.abort();
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page
    .getByLabel("Schedule with headers")
    .fill("title,location\nBirdwatching,North Gate");
  await click("+ Add publication");
  const urls = page.getByLabel("Public HTTPS URL");
  await urls.nth(0).fill("https://private.example/first");
  await urls.nth(1).fill("https://private.example/second");
  await click("Model settings");
  await click("Use two local models");
  await expect(page.getByText("Local planner · 8193 + verifier · 8192")).toBeVisible();
  await page.getByLabel("Investigation goal").fill("Check venues on the site");
  same = true;
  await click("Investigate →");
  await expect(page.getByRole("alert")).toContainText("Two different");
  expect(calls).toHaveLength(0);
  same = false;
  unavailable = true;
  await click("Investigate →");
  await expect(page.getByRole("alert")).toContainText("Model unavailable");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  unavailable = false;
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toContainText(
    "The models disagreed on publications",
  );
  await expect(dialog.getByRole("checkbox", { name: /Website 1/ })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /Calendar 2/ })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await click("Decline");
  await expect(page.getByRole("alert")).toContainText("Access declined");
  expect(reads).toHaveLength(0);
  expect(calls).toEqual([8193, 8192, 8193, 8192]);
  expect(requests.join(" ")).not.toMatch(/Birdwatching|North Gate|private\.example/);
});
