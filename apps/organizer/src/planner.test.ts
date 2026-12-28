import { afterEach, expect, it, vi } from "vitest";
import { choose } from "./planner";
import { deviceModel, provider } from "./provider";

const visitor = provider("https://model.example/v1", "trial", crypto.randomUUID());
const tools = new Map([["finish", "Report the observations"]]);
const select = (goal = "Summarize", config = visitor) =>
  choose(config, goal, "", [], tools, new AbortController().signal);
const call = (name = "finish", args = "{}") => ({
  type: "function",
  id: "a",
  function: { name, arguments: args },
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  [call("approve")],
  [call("finish", '{"url":"https://other.example"}')],
  [call(), call()],
  [call("finish", "{")],
  [],
])("rejects invalid calls %j", async (...calls) => {
  vi.stubGlobal("fetch", () =>
    Response.json({
      choices: [{ message: { content: "Everything matches", tool_calls: calls } }],
    }),
  );
  await expect(select()).rejects.toThrow("invalid tool");
});

it("never sends or replays credentials as context", async () => {
  const request = vi.fn(() =>
    Response.json({ choices: [{ message: { content: visitor.key, tool_calls: [call()] } }] }),
  );
  vi.stubGlobal("fetch", request);
  await expect(select(visitor.key)).rejects.toThrow("withheld");
  expect(request).not.toHaveBeenCalled();
  await expect(select()).rejects.toThrow("invalid tool");
  expect(request).toHaveBeenCalledTimes(1);
});

it("limits on-device inference to a keyless request with an allowlisted response", async () => {
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    expect(url).toBe("http://127.0.0.1:8191/v1/chat/completions");
    expect(new Headers(options.headers).has("Authorization")).toBe(false);
    expect(options.redirect).toBe("error");
    return Response.json({ choices: [{ message: { content: '{"tool":"finish"}' } }] });
  });
  expect(await select("Summarize", deviceModel)).toEqual({ tool: "finish" });
});
it("reports provider throttling without retrying", async () => {
  const request = vi.fn(() => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", request);
  await expect(select()).rejects.toThrow("rate limit");
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  { tool: "plan_reads", target: "unregistered", channel: "page" },
  { tool: "plan_reads", target: "all", channel: "email" },
  { tool: "plan_reads", target: "all", channel: "calendar", url: "https://other.example" },
  { tool: "plan_reads", target: "all" },
  { tool: "plan_reads", channel: "page" },
])("rejects an invalid structured plan %j", async (action) => {
  vi.stubGlobal("fetch", () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(action) } }] }),
  );
  await expect(
    choose(
      deviceModel,
      "Compare downloads",
      "",
      [],
      new Map([
        [
          "plan_reads",
          { description: "Set coverage", targets: ["all"], channels: ["page", "calendar"] },
        ],
      ]),
      new AbortController().signal,
    ),
  ).rejects.toThrow("invalid tool");
});
