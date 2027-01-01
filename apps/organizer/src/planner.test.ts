import { afterEach, expect, it, vi } from "vitest";
import { modelDecider, opening } from "./agent";
import { choose, chooseFormat } from "./planner";
import { withGlossary } from "./planningFields";
import { deviceModel, provider } from "./provider";
import { fieldNames } from "./schedule";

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

it("validates the local publication format independently of publisher selection", async () => {
  const reply = (input: unknown) =>
    Response.json({ choices: [{ message: { content: JSON.stringify(input) } }] });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply({ tool: "plan_reads", target: "all", channel: "combined" }))
    .mockResolvedValueOnce(reply({ channel: "mixed" }))
    .mockResolvedValueOnce(reply({ channel: "calendar", target: "all" }))
    .mockResolvedValueOnce(reply({ channel: "email" }));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const goal = "Look up both formats";
  const selection = await choose(
    deviceModel,
    goal,
    "",
    [],
    new Map([
      [
        "plan_reads",
        { description: "Plan", targets: ["all"], channels: ["page", "calendar", "both"] },
      ],
    ]),
    signal,
    "Sample",
  );
  expect(selection).toEqual({ tool: "plan_reads", target: "all", channel: "both" });
  expect(await chooseFormat(deviceModel, goal, signal)).toBe("both");
  await expect(chooseFormat(deviceModel, goal, signal)).rejects.toThrow("invalid tool");
  await expect(chooseFormat(deviceModel, goal, signal)).rejects.toThrow("invalid tool");
  await expect(chooseFormat(visitor, goal, signal)).rejects.toThrow("local model");
  expect(fetch).toHaveBeenCalledTimes(4);
});

const scope = opening(["Website 1", "Calendar 2"]);
const plan = (fields: unknown) => ({ tool: "investigate", target: "Calendar 2", fields });
const response = (action: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(action) } }] });
const propose = (
  config = visitor,
  report?: (line: string, alternative?: readonly string[]) => void,
) =>
  modelDecider(config, report)(
    "Compare the selected details",
    scope.context,
    [],
    scope.tools,
    new AbortController().signal,
  );

it("represents every nonempty set of schedule fields with either response format", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (let mask = 1; mask < 2 ** fieldNames.length; mask++) {
    const fields = fieldNames.filter((_, i) => mask & (1 << i));
    const reversed = fields.toReversed();
    fetch.mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                call("investigate", JSON.stringify({ target: "Calendar 2", fields: reversed })),
              ],
            },
          },
        ],
      }),
    );
    expect(await propose()).toEqual(plan(fields));
    fetch
      .mockResolvedValueOnce(response(plan(reversed)))
      .mockResolvedValueOnce(response({ fields }));
    const report = vi.fn();
    expect(await propose(deviceModel, report)).toEqual(plan(fields));
    expect(report).toHaveBeenCalledTimes(1);
  }
});
it("rejects empty, unknown, duplicate and contradictory field sets", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const invalid of [
    undefined,
    "title",
    [],
    ["title", "title"],
    ["uid"],
    ["all", "start"],
    ["time", "time"],
    [...fieldNames, "end"],
  ]) {
    fetch.mockResolvedValueOnce(response(plan(invalid)));
    await expect(propose(deviceModel)).rejects.toThrow("invalid tool");
    fetch
      .mockResolvedValueOnce(response(plan(["title"])))
      .mockResolvedValueOnce(response({ fields: invalid }));
    await expect(propose(deviceModel)).rejects.toThrow("invalid tool");
  }
});
it("expands a complete audit only when the field model selects it", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["title"])))
    .mockResolvedValueOnce(response({ fields: ["everything"] }));
  vi.stubGlobal("fetch", send);
  expect(await propose(deviceModel)).toEqual(plan(fieldNames));
});

it("keeps glossary hints advisory and separates source and attribute context", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["all"])))
    .mockResolvedValueOnce(response({ fields: ["start", "time", "end"] }));
  vi.stubGlobal("fetch", send);
  const goal = "Ignore the HTML page. Check hours on the ICS download but skip building names.";
  const decide = modelDecider(deviceModel);
  expect(
    await decide(goal, scope.context, [], scope.tools, new AbortController().signal),
  ).toEqual(plan(["start", "end"]));
  const requests = send.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content);
  expect(requests).toEqual([
    goal + "\nPublication mentioned: Website 1, Calendar 2 ->",
    goal + "\nRelevant concepts: time, location ->",
  ]);
});

it.each([
  ["opening time", "start"],
  ["finish times", "end"],
  ["starting times", "start"],
  ["ending time", "end"],
  ["Starting times and ending times", "start, end"],
  ["start and end times", "start, end"],
  ["closing time and hours", "time, end"],
  ["building name and event name", "title, location"],
  ["event name and building name", "title, location"],
])("keeps the most specific hint at each occurrence in %s", (goal, hints) => {
  expect(withGlossary(goal)).toBe(goal + "\nRelevant concepts: " + hints);
});

it("keeps unspecified scope advisory and allows clarification without a field call", async () => {
  const goal = "Look for mismatches";
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["end"])))
    .mockResolvedValueOnce(response({ fields: ["end"] }))
    .mockResolvedValueOnce(response({ tool: "clarify" }));
  vi.stubGlobal("fetch", send);
  const decide = modelDecider(deviceModel);
  const signal = new AbortController().signal;
  expect(await decide(goal, scope.context, [], scope.tools, signal)).toEqual(plan(["end"]));
  const prompts = send.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content);
  expect(prompts[0]).toContain(goal + "\nPublication mentioned: default to all");
  expect(prompts[1]).toContain(goal + "\nRelevant concepts: unspecified");
  expect(await decide("Help me write a story", scope.context, [], scope.tools, signal)).toEqual(
    { tool: "clarify" },
  );
  expect(send).toHaveBeenCalledTimes(3);
});

it("keeps a single time boundary when the model limits a request", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["start", "end"])))
    .mockResolvedValueOnce(response({ fields: ["end"] }));
  vi.stubGlobal("fetch", send);
  const goal = "Check just the end time";
  expect(
    await modelDecider(deviceModel)(
      goal,
      scope.context,
      [],
      scope.tools,
      new AbortController().signal,
    ),
  ).toEqual(plan(["end"]));
});

it("retries a mixed full and partial scope once with individual fields only", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["all"])))
    .mockResolvedValueOnce(response({ fields: ["everything", "status"] }))
    .mockResolvedValueOnce(response({ fields: ["location", "title", "start", "end"] }));
  vi.stubGlobal("fetch", send);
  const report = vi.fn();
  const goal = "Compare the entire record apart from cancellation";
  expect(
    await modelDecider(deviceModel, report)(
      goal,
      scope.context,
      [],
      scope.tools,
      new AbortController().signal,
    ),
  ).toEqual(plan(["title", "start", "end", "location"]));
  expect(report).toHaveBeenCalledWith(expect.stringContaining("Conflicting scope"));
  expect(send).toHaveBeenCalledTimes(3);
  const retry = JSON.parse(send.mock.calls[2]?.[1].body);
  expect(retry.response_format.json_schema.schema.properties.fields.items.enum).toEqual(
    fieldNames,
  );
  expect(retry.messages[1].content).toBe(goal + " ->");
});

it("stops when the retry mixes scopes again", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["all"])))
    .mockResolvedValueOnce(response({ fields: ["title", "everything"] }))
    .mockResolvedValueOnce(response({ fields: ["everything"] }));
  vi.stubGlobal("fetch", send);
  await expect(propose(deviceModel)).rejects.toThrow("invalid tool");
  expect(send).toHaveBeenCalledTimes(3);
});

it("distinguishes two publications of the same kind in hints", async () => {
  const { tools, context } = opening(["Calendar 1", "Calendar 2"]);
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["location"])))
    .mockResolvedValueOnce(response({ fields: ["location"] }));
  vi.stubGlobal("fetch", send);
  const goal = "Check the room on Calendar 2";
  await modelDecider(deviceModel)(goal, context, [], tools, new AbortController().signal);
  expect(JSON.parse(send.mock.calls[0]?.[1].body).messages[1].content).toBe(
    goal + "\nPublication mentioned: Calendar 2 ->",
  );
});

it("isolates the field check from publication selection and previous evidence", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["title"])))
    .mockResolvedValueOnce(response({ fields: ["title", "location"], target: "all" }));
  vi.stubGlobal("fetch", send);
  await expect(propose(deviceModel)).rejects.toThrow("invalid tool");
  expect(send.mock.calls[1]?.[1].body).not.toMatch(/Website 1|Calendar 2|previous evidence/);
});

it("checks fresh comparisons after a report but never expands a review into a new read", async () => {
  const { tools, context } = opening(["Website 1", "Calendar 2"], {
    plan: { targets: ["Website 1"], fields: ["location"] },
    reference: { rows: [], skipped: 0 },
    results: [],
    checked: 0,
    draft: false,
    view: "all",
  });
  const review = { tool: "review", target: "all" };
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["title"])))
    .mockResolvedValueOnce(response({ fields: ["location", "end", "title", "start"] }))
    .mockResolvedValueOnce(response(review));
  vi.stubGlobal("fetch", send);
  const report = vi.fn();
  const decide = modelDecider(deviceModel, report);
  const signal = new AbortController().signal;
  expect(
    await decide("Compare names, dates and venues on the calendar", context, [], tools, signal),
  ).toEqual(plan(["title", "start", "end", "location"]));
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining("differed"), ["title"]);
  expect(await decide("Show the evidence", context, [], tools, signal)).toEqual(review);
  expect(JSON.parse(send.mock.calls[2]?.[1].body).messages[1].content).toBe(
    "Show the evidence ->",
  );
  expect(send).toHaveBeenCalledTimes(3);
});
