import { afterEach, expect, it, vi } from "vitest";
import { modelDecider, opening } from "./agent";
import { choose, chooseFormat } from "./planner";
import { withGlossary } from "./planningFields";
import { deviceModel, provider } from "./provider";
import { fieldNames } from "./schedule";
import { scopeEvidence } from "./scope";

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
  goal = "Compare the calendar title",
) =>
  modelDecider(config, report)(
    goal,
    scope.context,
    [],
    scope.tools,
    new AbortController().signal,
  );

it("preserves the selected publication across field subsets, complements and conflicts", () => {
  const kinds = ["Website", "Sheet", "Calendar", "CSV feed", "File"];
  const list = new Intl.ListFormat("en");
  for (let size = 1; size <= kinds.length; size++) {
    const labels = kinds.slice(0, size).map((name, i) => name + " " + (i + 1));
    for (const target of labels) {
      for (let mask = 1; mask < 2 ** fieldNames.length; mask++) {
        const fields = fieldNames.filter((_, i) => mask & (1 << i));
        const except = fieldNames.filter((name) => !fields.includes(name));
        const attributes = list.format(fields);
        const goal = "Compare " + attributes + " on " + target;
        expect(scopeEvidence(goal, labels)).toMatchObject({ target, fields });
        expect(
          scopeEvidence("Audit " + target + " without " + attributes, labels),
        ).toMatchObject({ target, fields: except });
        expect(scopeEvidence(goal + " but ignore " + fields[0], labels).fields).toEqual([]);
      }
    }
  }
});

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
    expect(await propose(deviceModel, report, "Compare calendar " + fields.join(", "))).toEqual(
      plan(fields),
    );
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
    .mockResolvedValueOnce(response({ tool: "audit" }))
    .mockResolvedValueOnce(response(plan(["title"])))
    .mockResolvedValueOnce(response({ fields: ["everything"] }));
  vi.stubGlobal("fetch", send);
  expect(await propose(deviceModel, undefined, "Compare the calendar")).toEqual(
    plan(fieldNames),
  );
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
  ["rooms across the whole program", "location"],
  ["titles for the entire weekend", "title"],
  ["the whole record", "everything"],
  ["every field except location", "location, everything"],
  ["event name and building name", "title, location"],
])("keeps the most specific hint at each occurrence in %s", (goal, hints) => {
  expect(withGlossary(goal)).toBe(goal + "\nRelevant concepts: " + hints);
});

it("keeps unspecified scope advisory and allows clarification without a field call", async () => {
  const goal = "Look for mismatches";
  const send = vi
    .fn()
    .mockResolvedValueOnce(response({ tool: "audit" }))
    .mockResolvedValueOnce(response({ ...plan(["end"]), target: "all" }))
    .mockResolvedValueOnce(response({ fields: ["end"] }))
    .mockResolvedValueOnce(response({ tool: "clarify" }));
  vi.stubGlobal("fetch", send);
  const decide = modelDecider(deviceModel);
  const signal = new AbortController().signal;
  expect(await decide(goal, scope.context, [], scope.tools, signal)).toEqual({
    ...plan(["end"]),
    target: "all",
  });
  const prompts = send.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content);
  expect(prompts[0]).toBe(goal + " ->");
  expect(prompts[1]).toContain(goal + "\nPublication mentioned: default to all");
  expect(prompts[2]).toContain(goal + "\nRelevant concepts: unspecified");
  expect(await decide("Help me write a story", scope.context, [], scope.tools, signal)).toEqual(
    { tool: "clarify" },
  );
  expect(send).toHaveBeenCalledTimes(4);
});

it("keeps a single time boundary when the model limits a request", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(response(plan(["start", "end"])))
    .mockResolvedValueOnce(response({ fields: ["end"] }));
  vi.stubGlobal("fetch", send);
  const goal = "Check just the end time on the calendar";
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
  const goal = "Compare calendar names, times and venues";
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
async function decideFor(goal: string, labels: string[], replies: unknown[]) {
  const send = vi.fn(async () => response(replies.shift()));
  vi.stubGlobal("fetch", send);
  const { context, tools } = opening(labels);
  const result = await modelDecider(deviceModel)(
    goal,
    context,
    [],
    tools,
    new AbortController().signal,
  );
  return { result, send };
}

it.each([
  ["Verify a calendar", ["Calendar 1", "Calendar 2"]],
  ["Compare room on Website 3", ["Website 1", "Calendar 2"]],
  ["Inspect the sheet", ["Website 1", "Calendar 2"]],
  ["Check the calendar but ignore the calendar", ["Calendar 2"]],
  ["Check both the page and the sheet", ["Website 1", "Calendar 2", "Sheet 3"]],
] as [string, string[]][])("asks which publication for %s", async (goal, labels) => {
  const { result, send } = await decideFor(goal + " for titles", labels, [plan(["title"])]);
  expect(result).toEqual({ tool: "clarify", clarification: "publications" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("asks about a conflicting attribute before taking any further action", async () => {
  const { result, send } = await decideFor(
    "Check the venue but skip location",
    ["Calendar 2"],
    [plan(["location"])],
  );
  expect(result).toEqual({ tool: "clarify", clarification: "fields" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("can retain the first choice when the field check reintroduces an exclusion", async () => {
  const { result, send } = await decideFor(
    "Ignore the hours. Verify title and venue in the calendar",
    ["Calendar 2"],
    [plan(["location", "title"]), { fields: ["location", "title", "time"] }],
  );
  expect(result).toEqual(plan(["title", "location"]));
  expect(send).toHaveBeenCalledTimes(2);
});

it.each(["A", "B", "unclear"])(
  "uses an independent review of an overbroad source selection (%s)",
  async (verdict) => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(response({ ...plan(["location"]), target: "all" }))
      .mockResolvedValueOnce(response({ fields: ["location"] }))
      .mockResolvedValueOnce(
        response(
          verdict === "unclear" ? { tool: "clarify" } : { tool: "select", target: verdict },
        ),
      );
    vi.stubGlobal("fetch", send);
    const goal = "Compare the rooms on the calendar. Skip the web page.";
    const result = await modelDecider(deviceModel)(
      goal,
      scope.context,
      [],
      scope.tools,
      new AbortController().signal,
    );
    const review = JSON.parse(send.mock.calls[2]?.[1].body).messages;
    expect(review[0].content).toContain("A: Calendar 2 / location");
    expect(review[0].content).toContain("B: all publications / location");
    expect(review[1].content).toBe(goal + " ->");
    expect(result).toEqual(
      verdict === "A" ? plan(["location"]) : { tool: "clarify", clarification: "publications" },
    );
    expect(send).toHaveBeenCalledTimes(3);
  },
);

it("requires confirmation for a new field set even after two identical proposals", async () => {
  const { result } = await decideFor(
    "Verify rooms except for session titles",
    ["Calendar 2"],
    [plan(["end"]), { fields: ["end"] }, { tool: "select", target: "B" }],
  );
  expect(result).toEqual(plan(["location"]));
});

it("fails closed if a reviewer returns an unoffered choice", async () => {
  await expect(
    decideFor(
      "Verify rooms",
      ["Calendar 2"],
      [plan(["title"]), { fields: ["title"] }, { tool: "select", target: "C" }],
    ),
  ).rejects.toThrow("invalid tool");
});
it("extracts omissions independently before taking the complement", async () => {
  const { result, send } = await decideFor(
    "Audit calendar events apart from date and room",
    ["Calendar 2"],
    [plan(["all"]), { fields: ["location", "end", "start"] }],
  );
  expect(result).toEqual(plan(["title", "status"]));
  const request = vi.mocked(fetch).mock.calls[1]?.[1];
  const { messages } = JSON.parse(String(request?.body));
  expect(messages[1].content).toContain("Compare date and room");
  expect(messages[1].content).not.toMatch(/apart from|calendar/i);
  expect(send).toHaveBeenCalledTimes(2);
});

it("never treats a model excluding every field as a full audit", async () => {
  const { result } = await decideFor(
    "Check everything except time",
    ["Calendar 2"],
    [plan(["all"]), { fields: fieldNames }],
  );
  expect(result).toEqual({ tool: "clarify", clarification: "fields" });
});

it.each(fieldNames)(
  "keeps a separated exclusion of %s out of the proposed plan",
  async (field) => {
    const labels = ["Calendar 2"];
    const wanted = fieldNames.filter((name) => name !== field);
    for (const request of [
      "Leave " + field + " out",
      "Set " + field + " aside",
      "Keep " + field + " out of the comparison",
    ]) {
      const { result } = await decideFor(request, labels, [plan([field]), { fields: [field] }]);
      expect(result).toEqual(plan(wanted));
    }
  },
);

it("does not reinstate an excluded publication when an attribute follows", () => {
  const labels = ["Calendar 1", "Website 2"];
  expect(scopeEvidence("Keep the site out of the room comparison", labels)).toMatchObject({
    target: "Calendar 1",
    fields: ["location"],
    excluded: ["Website 2"],
  });
  expect(scopeEvidence("Keep title and leave the hours out", labels)).toMatchObject({
    target: "all",
    fields: ["title"],
    excluded: ["start", "end"],
  });
});

it("requests clarification for a negated omission", async () => {
  const { result } = await decideFor(
    "Don't leave the room out",
    ["Calendar 2"],
    [plan(["title"])],
  );
  expect(result).toEqual({ tool: "clarify", clarification: "fields" });
});
