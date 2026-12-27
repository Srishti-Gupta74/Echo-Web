import { expect, test } from "@playwright/test";
import { interpret } from "../apps/interpreter";

for (const stream of [false, true]) {
  test(`the selected provider alone receives the visitor credential (${stream ? "stream" : "JSON"})`, async ({
    page,
  }) => {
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
      if (body.model !== "visitor-model" || body.stream !== stream) wrongModel = true;
      const message = interpret(body);
      if (providerCalls === 7) message.content = "Everything matches.";
      if (stream) {
        const delta = {
          ...message,
          tool_calls:
            "tool_calls" in message
              ? message.tool_calls?.map((call, index) => ({ ...call, index }))
              : undefined,
        };
        return route.fulfill({
          headers: { "Access-Control-Allow-Origin": "*" },
          contentType: "text/event-stream",
          body: `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`,
        });
      }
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
    if (stream) await page.getByLabel("Response format").selectOption("stream");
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
}

test("an unavailable model offers a direct read with fresh consent", async ({ page }) => {
  let models = 0,
    peers = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).port === "5174") peers++;
  });
  await page.route("**/api/v1/chat/completions", (route) => {
    models++;
    return route.fulfill({ status: 503 });
  });
  await page.goto("/");
  await page.getByText("Check publications").click();
  await page.getByRole("button", { name: "Try both without agents" }).click();
  await expect(page.getByRole("dialog")).toContainText("Direct check");
  expect(peers).toBe(0);
  const before = models;
  expect(before).toBeGreaterThan(0);
  await page.getByText("Allow once").click();
  await expect(page.locator("h1")).toContainText("A-101");
  expect(models).toBe(before);
});

test("reopening provider settings shows the active response format", async ({ page }) => {
  await page.goto("/");
  const settings = page.getByRole("button", { name: "Model settings" });
  await settings.click();
  await page.getByLabel("Router base URL").fill("https://model.example/v1");
  await page.getByLabel("API key").fill(crypto.randomUUID());
  const format = page.getByLabel("Response format");
  await format.selectOption("structured");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(/Visitor model/)).toBeVisible();
  await settings.click();
  await expect(page.getByLabel("API key")).toHaveValue("");
  await expect(format).toHaveValue("structured");
  await format.selectOption("stream");
  await page.getByRole("button", { name: "Cancel" }).click();
  await settings.click();
  await expect(format).toHaveValue("structured");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("heading", { name: "Check history" })).toBeVisible();
  await page.getByRole("link", { name: "Workspace" }).click();
  await expect(page.getByText(/Visitor model · model.example/)).toBeVisible();
  await settings.click();
  await expect(format).toHaveValue("structured");
  await page.getByRole("button", { name: "Use local" }).click();
  await expect(page.getByText(/Local interpreter ·/)).toBeVisible();
  await settings.click();
  await expect(format).toHaveValue("native");
  await expect(page.getByLabel("API key")).toHaveValue("");
});
