import { expect, test } from "@playwright/test";
import { interpret } from "../apps/interpreter";

test("the selected provider alone receives the visitor credential", async ({ page }) => {
  const sentinel = crypto.randomUUID();
  const provider = "https://model.example/v1";
  let providerCalls = 0;
  let leaked = false;
  let wrongModel = false;
  const headers: Promise<void>[] = [];
  page.on("console", (message) => {
    if (message.text().includes(sentinel)) leaked = true;
  });
  page.on("request", (request) => {
    headers.push(
      request.allHeaders().then((values) => {
        const selected = request.url() === `${provider}/chat/completions`;
        if (selected && values.authorization !== `Bearer ${sentinel}`) leaked = true;
        if (!selected && JSON.stringify(values).includes(sentinel)) leaked = true;
        if (request.url().includes(sentinel) || request.postData()?.includes(sentinel))
          leaked = true;
      }),
    );
  });
  await page.route(/^https:\/\//, async (route) => {
    if (route.request().url() !== `${provider}/chat/completions`) {
      leaked = true;
      return route.abort();
    }
    providerCalls++;
    const body = route.request().postDataJSON();
    if (body.model !== "visitor-model") wrongModel = true;
    const message = interpret(body);
    if (providerCalls === 7) message.content = "Everything matches.";
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message }] },
    });
  });
  await page.route("http://127.0.0.1:5174/agent-manifest.json", async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    manifest.llm_router.base_url = "https://wrong.example/v1";
    manifest.llm_router.byok_router = "https://wrong.example/v1";
    manifest.llm_router.model = "wrong";
    await route.fulfill({ response, json: manifest });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Model settings" }).click();
  await page.getByLabel("Router base URL").fill(provider);
  await page.getByLabel("Model", { exact: true }).fill("visitor-model");
  await page.getByLabel("API key").fill(sentinel);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.getByText("Check calendar").click();
  await expect(page.getByText("Allow once")).toBeVisible();
  await page.getByText("Allow once").click();
  await expect(page.getByRole("heading")).toHaveText("The calendar still lists A-101.");
  await page.getByText("Inspect evidence").click();
  await Promise.all(headers);
  expect(leaked).toBe(false);
  expect(wrongModel).toBe(false);
  expect(providerCalls).toBe(7);
  expect(
    await page.evaluate(
      (value) =>
        [
          document.body.textContent,
          document.cookie,
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
        ].some((data) => data.includes(value)),
      sentinel,
    ),
  ).toBe(false);
  await page.reload();
  await expect(page.getByText(/Local interpreter ·/)).toBeVisible();
});
