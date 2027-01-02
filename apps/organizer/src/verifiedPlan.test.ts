import { afterEach, expect, it, vi } from "vitest";
import { modelDecider, opening } from "./agent";
import { pairedPlanner, secondDeviceModel } from "./provider";

const labels = ["Calendar 1", "Website 2", "Sheet 3"];
const plan = (target: string, fields: string[]) => ({ tool: "investigate", target, fields });
const room = plan("Calendar 1", ["location"]);
const goal = "Check rooms on the calendar. Skip the website.";
const ask = { tool: "clarify" };

function simulate(first: unknown, second: unknown, counts = [4, 2], selection: unknown = ask) {
  let planned = false;
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    const index = url.startsWith(pairedPlanner.base) ? 0 : 1;
    const provider = index === 0 ? pairedPlanner : secondDeviceModel;
    if (url.endsWith("/models"))
      return Response.json({
        data: [{ id: provider.model, meta: { n_params: counts[index] } }],
      });
    if (!init?.body) throw Error();
    if (index === 0 && planned)
      return Response.json({
        choices: [{ message: { content: JSON.stringify(selection) } }],
      });
    if (index === 0) planned = true;
    if (JSON.parse(String(init.body)).response_format.json_schema.name === "fields")
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ fields: ["title"] }) } }],
      });
    return Response.json({
      choices: [{ message: { content: JSON.stringify(index === 0 ? first : second) } }],
    });
  });
  vi.stubGlobal("fetch", send);
  return send;
}
const decide = (request = goal, signal = new AbortController().signal) => {
  const { context, tools } = opening(labels);
  return modelDecider(pairedPlanner)(request, context, [], tools, signal);
};
afterEach(() => vi.unstubAllGlobals());

it("checks distinct model sizes before sharing the goal", async () => {
  for (const counts of [[4, 4], [1], [-1, 4]]) {
    const send = simulate(room, room, counts);
    await expect(decide()).rejects.toThrow("Two different");
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(send.mock.calls)).not.toContain(goal);
  }
});
it("uses the original goal and publication hints without disclosing the planner answer or previous evidence", async () => {
  const send = simulate(plan("all", ["status"]), room);
  const { tools } = opening(labels);
  const action = await modelDecider(pairedPlanner)(
    goal,
    "Prior evidence sentinel",
    [],
    tools,
    new AbortController().signal,
  );
  expect(action).toEqual(room);
  const calls = send.mock.calls.filter(([url]) => url.endsWith("/chat/completions"));
  expect(calls.map(([url]) => url)).toEqual(
    [pairedPlanner.base, secondDeviceModel.base].map((base) => base + "/chat/completions"),
  );
  const review = JSON.parse(String(calls[1]?.[1]?.body));
  expect(review.messages[1].content).toBe(
    goal + "\nPublication mentioned: Calendar 1, Website 2 ->",
  );
  expect(review.model).toBe(secondDeviceModel.model);
  expect(JSON.stringify(review)).not.toContain("Prior evidence sentinel");
  for (const [, init] of calls)
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
});
it("separates the full audit selector from explicit attributes during generation", async () => {
  const send = simulate(room, room);
  await decide();
  for (const [, init] of send.mock.calls.filter(([url]) => url.endsWith("/chat/completions"))) {
    const schema = JSON.parse(String(init?.body)).response_format.json_schema.schema;
    const [individual, full] = schema.anyOf[0].properties.fields.anyOf;
    expect(individual.items.enum).not.toContain("all");
    expect(full.items.enum).toEqual(["all"]);
    expect(full.maxItems).toBe(1);
  }
  simulate(plan("Calendar 1", ["all", "status"]), room);
  await expect(decide()).rejects.toThrow("invalid tool");
});
it("does not replace a supported planner decision with a broader second opinion", async () => {
  simulate(room, plan("all", ["location"]));
  expect(await decide()).toEqual(room);
});
it("does not synthesize a new plan from two incompatible proposals", async () => {
  simulate(plan("Website 2", ["location"]), plan("Calendar 1", ["title"]));
  expect(await decide()).toEqual({ ...ask, clarification: "scope" });
});
it("requests clarification on conflicting sources instead of widening coverage", async () => {
  simulate(room, plan("all", ["location"]));
  expect(await decide("Verify rooms")).toEqual({ ...ask, clarification: "publications" });
});
it("checks explicit exclusions even on agreement", async () => {
  simulate(room, room);
  expect(await decide("Audit the calendar except for locations")).toEqual({
    ...ask,
    clarification: "fields",
  });
});
it("stops on an abstention, invalid verifier response or cancellation", async () => {
  simulate(room, ask);
  expect(await decide()).toEqual({ ...ask, clarification: "scope" });
  simulate(room, plan("all", ["uid"]));
  await expect(decide()).rejects.toThrow("invalid tool");
  const controller = new AbortController();
  const send = simulate(room, room);
  controller.abort();
  await expect(decide(goal, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(send).not.toHaveBeenCalled();
});
it("rechecks the verifier's fields independently if only its publication is supported", async () => {
  const send = simulate(plan("Website 2", ["title"]), room);
  const report = vi.fn();
  const { context, tools } = opening(labels);
  const result = await modelDecider(pairedPlanner, report)(
    "Verify titles on the calendar",
    context,
    [],
    tools,
    new AbortController().signal,
  );
  expect(result).toEqual(plan("Calendar 1", ["title"]));
  expect(report).toHaveBeenCalledWith(expect.stringContaining("rechecked"), ["location"]);
  expect(report).toHaveBeenCalledWith(
    expect.stringContaining("Models differed"),
    undefined,
    "Website 2",
  );
  const last = send.mock.calls.at(-1);
  expect(last?.[0]).toContain("8192/");
  const body = JSON.parse(String(last?.[1]?.body));
  expect(body.response_format.json_schema.name).toBe("fields");
  expect(body.messages[1].content).not.toContain("Website 2");
});

it("resolves competing field sets in a fresh context without plan attribution", async () => {
  const question = "Check when the event concludes on the calendar.";
  const end = plan("Calendar 1", ["end"]);
  const time = plan("Calendar 1", ["start", "end"]);
  const answers = { title: "no", start: "no", end: "yes", location: "no", status: "no" };
  const send = simulate(end, time, [4, 2], answers);
  await expect(decide(question)).resolves.toEqual(end);
  const last = send.mock.calls.at(-1);
  expect(last?.[0]).toContain("8193/");
  const body = JSON.parse(String(last?.[1]?.body));
  expect(body.messages[0].content).not.toMatch(/A =|B =|Calendar 1/);
  expect(body.messages[1].content).toEqual(question);
  expect(body.response_format.json_schema.name).toBe("attributes");
  expect(body.messages[0].content).not.toMatch(/planner|verifier|model/i);
  simulate(end, time, [4, 2], { ...answers, start: "yes" });
  await expect(decide(question)).resolves.toEqual(time);
  for (const start of ["unknown", "no"]) {
    simulate(end, time, [4, 2], { ...answers, start, title: "yes" });
    await expect(decide(question)).resolves.toEqual({ ...ask, clarification: "fields" });
  }
  simulate(end, time, [4, 2], { ...answers, start: "unknown" });
  await expect(decide(question)).resolves.toEqual({ ...ask, clarification: "fields" });
  for (const invalid of [
    { end: "yes" },
    { ...answers, uid: "yes" },
    { ...answers, location: "maybe" },
  ]) {
    simulate(end, time, [4, 2], invalid);
    await expect(decide(question)).rejects.toThrow("invalid tool");
  }
});

it("never uses semantic preference to overturn a recognized exclusion", async () => {
  const send = simulate(plan("Calendar 1", ["location", "title"]), room);
  await expect(decide("Verify rooms on the calendar but omit titles")).resolves.toEqual(room);
  expect(send).toHaveBeenCalledTimes(4);
});

it("requires independent support for extra attributes beyond partial glossary hints", async () => {
  const proposal = plan("Calendar 1", ["title", "status"]);
  const answer = { title: "yes", start: "no", end: "no", location: "no", status: "yes" };
  const request = "Verify titles and whether each class will proceed on the calendar";
  const send = simulate(proposal, proposal, [4, 2], answer);
  await expect(decide(request)).resolves.toEqual(proposal);
  expect(JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body)).messages[1].content).toBe(
    request,
  );
  simulate(proposal, proposal, [4, 2], { ...answer, status: "unknown" });
  await expect(decide(request)).resolves.toEqual({ ...ask, clarification: "fields" });
});

it("does not use missing vocabulary to resolve a disagreement as a full audit", async () => {
  const proposal = plan("Calendar 1", ["status"]);
  const answer = { title: "no", start: "no", end: "no", location: "no", status: "yes" };
  simulate(plan("Calendar 1", ["all"]), proposal, [4, 2], answer);
  await expect(decide("Are the events in the calendar still happening?")).resolves.toEqual(
    proposal,
  );
});

it("accepts corroborated interpretations of partial hints without expanding on a split vote", async () => {
  const name = plan("Calendar 1", ["title"]);
  const send = simulate(name, name);
  const question = "Check what the room booking is called on the calendar";
  await expect(decide(question)).resolves.toEqual(name);
  expect(send).toHaveBeenCalledTimes(5);
  simulate(room, room);
  await expect(decide("Check the event title on the calendar")).resolves.toEqual({
    ...ask,
    clarification: "fields",
  });
  simulate(name, name);
  await expect(decide("Check every detail on the calendar")).resolves.toEqual({
    ...ask,
    clarification: "fields",
  });
});

it("keeps model follow-ups and actions after permission out of the verifier", async () => {
  const send = simulate({ tool: "review", target: "all" }, room);
  const { tools, context } = opening(labels, {
    plan: { targets: labels, fields: ["status"] },
    reference: { rows: [], skipped: 0 },
    results: [],
    checked: 0,
    draft: false,
    view: "all",
  });
  const result = await modelDecider(pairedPlanner)(
    "Show results",
    context,
    [],
    tools,
    new AbortController().signal,
  );
  expect(result).toEqual({ tool: "review", target: "all" });
  expect(send.mock.calls.filter(([url]) => url.endsWith("/chat/completions"))).toHaveLength(1);
  const finish = simulate({ tool: "finish" }, room);
  await modelDecider(pairedPlanner)(
    goal,
    "",
    [{ tool: "read", result: { count: 1 } }],
    new Map([["finish", "Stop"]]),
    new AbortController().signal,
  );
  expect(finish).toHaveBeenCalledTimes(1);
  expect(finish.mock.calls[0]?.[0]).toContain("8193");
});
