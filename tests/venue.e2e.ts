import { expect, test } from "@playwright/test";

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
