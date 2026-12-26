import assert from "node:assert/strict";
import { chromium } from "playwright";
import { summarize } from "./samples.ts";

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const publisher of ["Northbridge", "Riverside"]) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.protocol === "http:" &&
        url.hostname === "127.0.0.1" &&
        ["5173", "5174", "5175"].includes(url.port)
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const home = "http://127.0.0.1:5173/";
    const samples = { delegated: [] as number[], direct: [] as number[] };
    const failures = { delegated: 0, direct: 0 };
    const elapsed = { delegated: 0, direct: 0 };
    for (let round = 0; round < 12; round++) {
      const modes = ["delegated", "direct"] as const;
      for (const mode of round % 2 ? [...modes].reverse() : modes) {
        await page.goto(home + "#publishers");
        await page.getByText(`Check ${publisher}`).click();
        if (mode === "direct") await page.getByText("Organizer session details").click();
        const button = page.getByRole("button", {
          name: mode === "direct" ? "Run direct check" : "Check publications",
          exact: true,
        });
        await button.waitFor();
        const begin = performance.now();
        try {
          await button.click();
          await page.getByText("Allow once").click();
          await page.locator("tbody a").first().waitFor();
          const ms = Math.round(performance.now() - begin);
          assert.deepEqual(await page.locator('td[data-label="Result"]').allTextContents(), [
            "Matches",
            "Differs",
          ]);
          assert.equal(
            await page.getByRole("button", { name: "Review correction" }).count(),
            publisher === "Northbridge" ? 1 : 0,
          );
          samples[mode].push(ms);
        } catch {
          failures[mode]++;
          process.exitCode = 1;
        } finally {
          elapsed[mode] += performance.now() - begin;
        }
      }
    }
    for (const mode of ["direct", "delegated"] as const) {
      console.log(
        JSON.stringify({
          publisher,
          mode,
          ...summarize(samples[mode], failures[mode], elapsed[mode]),
        }),
      );
    }
    await context.close();
  }
} finally {
  await browser.close();
}
