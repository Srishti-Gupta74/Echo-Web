import { expect, test } from "@playwright/test";

test("connects a read-only venue window and inspects the hosted bytes", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await page.getByText("Inspect evidence").click();
  const pending = page.waitForEvent("popup");
  await page.getByText("Open venue reader").click();
  const reader = await pending;
  await expect(page.getByText("Read-only window connected.")).toBeVisible();
  await expect(reader).toHaveURL(/^http:\/\/127\.0\.0\.1:5174\/\?demo=[a-f0-9]{64}$/);
  await reader.getByLabel("Ask about the calendar").fill("Where is the workshop?");
  await reader.getByText("Read calendar").click();
  await expect(reader.locator("output")).toContainText("LOCATION:A-101");
  await expect(reader.locator("output")).toContainText("UID:workshop-42@festival.example");
  await reader.close();
});

test("a blocked window leaves the direct download available", async ({ page }) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await page.getByText("Inspect evidence").click();
  await page.getByText("Open venue reader").click();
  await expect(page.getByText(/Window unavailable/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Download/ })).toHaveAttribute(
    "href",
    /^http:\/\/127\.0\.0\.1:5174\/workshop\.ics\?demo=[a-f0-9]{64}$/,
  );
});

const source = "http://127.0.0.1:5174/workshop.ics";
test("a fresh visitor can download the read-only calendar", async ({ page, request }) => {
  const pending = page.waitForEvent("download");
  await page.goto(source).catch(() => undefined);
  const download = await pending;
  expect(download.suggestedFilename()).toBe("workshop.ics");
  const response = await request.get(source);
  expect(response.headers()["content-type"]).toContain("text/calendar");
  expect(await response.text()).toContain("\r\nLOCATION:A-101\r\n");
  expect((await request.post(source)).status()).toBe(405);
});
