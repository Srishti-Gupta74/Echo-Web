import { expect, test } from "@playwright/test";

test("compares an external listing only after consent and limits model context", async ({
  page,
}) => {
  const actions = [
    { tool: "investigate", target: "Website 1", channel: "location" },
    { tool: "read", target: "Website 1" },
    { tool: "prepare" },
    { tool: "finish" },
    { tool: "review", target: "conflicts" },
  ];
  const sent: string[] = [];
  let reads = 0;
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) => {
    sent.push(route.request().postData() ?? "");
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    });
  });
  await page.route("http://127.0.0.1:5176/read", (route) => {
    reads++;
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        rows: [{ title: "Night walk", location: "South gate", evidence: "HTML" }],
        skipped: 0,
      },
    });
  });
  await page.goto("/#investigate");
  await page.getByRole("combobox", { name: "Reference", exact: true }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nNight walk,North gate");
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/walk");
  await page.getByRole("button", { name: "Model settings" }).click();
  await page.getByText("Use second local model").click();
  await page.getByLabel("Investigation goal").fill("Check the venue and draft corrections");
  await page.getByText("Investigate →").click();
  await expect(page.getByRole("dialog")).toContainText("events.example");
  expect(reads).toBe(0);
  await page.getByText("Allow this plan").click();
  await expect(page.getByText("Correction draft · unsent")).toBeVisible();
  await expect(page.getByText(/Please update location/)).toContainText("North gate");
  await page.getByLabel("Follow up or start").fill("Just conflicts");
  await page.getByText("Investigate →").click();
  await expect(page.getByText(/Showing conflicts/)).toBeVisible();
  expect(reads).toBe(1);
  expect(sent.join(" ")).not.toMatch(/Night walk|South gate|events\.example/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});
