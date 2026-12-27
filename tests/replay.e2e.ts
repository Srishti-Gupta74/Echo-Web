import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("replays a saved check offline and flags a changed verdict", async ({ page, context }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Check publications" }).click();
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toHaveText("One publication still lists A-101.");
  await page.getByRole("link", { name: "History" }).click();
  const pending = page.waitForEvent("download");
  await page.getByText("Download receipt").click();
  const file = await pending;
  const raw = await readFile(await file.path(), "utf8");
  expect(raw).not.toMatch(/\?demo=|authorization|bearer |cookie|apiKey|[a-f0-9]{64}/i);
  const item = JSON.parse(raw);
  expect(item.data.readings).toHaveLength(2);
  await context.setOffline(true);
  let requests = 0;
  page.on("request", () => requests++);
  await page.getByText("Replay check").click();
  await expect(page.getByRole("status")).toContainText("Replay agrees");
  await expect(page.getByRole("status")).toContainText("Publisher · http://127.0.0.1:5174");
  item.decision.result = "matches";
  await page.getByLabel("Replay a receipt").setInputFiles({
    name: "check.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(item)),
  });
  await expect(page.getByRole("status")).toContainText("Replay differs");
  expect(requests).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});

test("one damaged snapshot cannot replace or hide verified local history", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Check publications").click();
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toContainText("A-101");
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("echo.checks."));
    if (!key) throw Error();
    const [item] = JSON.parse(localStorage.getItem(key) ?? "[]");
    localStorage.setItem(
      key,
      JSON.stringify([
        null,
        {
          ...item,
          check: crypto.randomUUID(),
          decision: { ...item.decision, result: "matches" },
        },
        item,
        item,
      ]),
    );
  });
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("button", { name: "Replay check" })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2 })).toContainText("differs");
});

test("repairs unreadable local history without affecting other browser data", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toContainText("A-101");
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("echo.checks."));
    if (!key) throw Error();
    localStorage.setItem(key, "[");
    localStorage.setItem("echo.checks.other", "[]");
  });
  await page.getByText("History", { exact: true }).click();
  await expect(page.getByText("Saved receipts are unavailable.")).toBeVisible();
  await page.getByText("Clear local history").click();
  await page.getByText("Keep checks").click();
  await page.getByText("Clear local history").click();
  await page.getByRole("button", { name: "Remove saved checks" }).click();
  await page.reload();
  await expect(page.getByText("No checks saved yet.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("echo.checks.other"))).toBe("[]");
});

test("rejects large and malformed receipt files offline", async ({ page, context }) => {
  await page.goto("/#history");
  const input = page.getByLabel("Replay a receipt");
  await expect(input).toBeVisible();
  await context.setOffline(true);
  for (const buffer of [Buffer.alloc(131073), Buffer.of(255), Buffer.from("{}")]) {
    await input.setInputFiles({ name: "data.json", mimeType: "application/json", buffer });
    await expect(page.getByRole("alert")).toContainText("invalid");
    await expect(page.getByRole("status")).toHaveCount(0);
  }
});

test("a slow imported file cannot overwrite a more recent selection", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toContainText("A-101");
  await page.getByRole("link", { name: "History" }).click();
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      await new Promise((resolve) =>
        window.addEventListener("finish-read", resolve, { once: true }),
      );
      const value = await read.call(this);
      requestAnimationFrame(() => document.body.setAttribute("data-finished", "true"));
      return value;
    };
  });
  await page.getByLabel("Replay a receipt").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await page.getByText("Replay check").click();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-read")));
  await expect(page.locator("body")).toHaveAttribute("data-finished", "true");
  await expect(page.getByRole("status")).toContainText("Replay agrees");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("history updates after another tab saves or clears a check", async ({ page, context }) => {
  await page.goto("/#history");
  await expect(page.getByText("No checks saved yet.")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await other.getByText("Check calendar").click();
  await other.getByText("Allow once").click();
  await expect(other.locator("h1")).toContainText("A-101");
  await page.getByText("Replay check").click({ timeout: 5000 });
  await expect(page.getByRole("status")).toContainText("Replay agrees");
  await other.getByRole("link", { name: "History" }).click();
  await other.getByText("Clear local history").click();
  await other.getByRole("button", { name: "Remove saved checks" }).click();
  await expect(page.getByText("No checks saved yet.")).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
});
