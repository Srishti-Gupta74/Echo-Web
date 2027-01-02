import { createServer } from "vite";
import type { Action } from "../apps/organizer/src/planner.ts";
import { type Field, fieldNames } from "../apps/organizer/src/schedule.ts";

const labels = ["Website 1", "Calendar 2", "Sheet 3"];
const scopes = [
  [
    "all",
    "every publication",
    "all sources",
    "the entire set",
    "each listing",
    "every connected channel",
  ],
  [
    "Website 1",
    "the website",
    "Website 1",
    "the event page",
    "the HTML listing",
    "the site alone",
  ],
  [
    "Calendar 2",
    "the calendar",
    "Calendar 2",
    "the ICS feed",
    "the downloadable calendar",
    "the calendar alone",
  ],
  [
    "Sheet 3",
    "the spreadsheet",
    "Sheet 3",
    "the sheet",
    "the spreadsheet rows",
    "the sheet alone",
  ],
];
const topics: [Field[], ...string[]][] = [
  [["location"], "venue", "room", "place to meet", "location", "building name"],
  [["start", "end"], "start and end times", "hours", "date", "time slot", "timing"],
  [["title"], "title", "event name", "name of each session", "session title", "event heading"],
  [
    ["status"],
    "cancellation status",
    "status",
    "confirmation status",
    "cancellations",
    "whether events were cancelled",
  ],
  [
    ["start", "end", "location"],
    "rooms and hours",
    "when and where sessions take place",
    "venues and dates",
    "time and location",
    "meeting places and start and end times",
  ],
  [
    [...fieldNames],
    "complete event details",
    "all fields",
    "full schedule",
    "all schedule details",
    "every field",
  ],
  [
    ["title", "start", "end", "location"],
    "title, start, end and location",
    "names, dates and rooms",
    "titles, start times, end times and locations",
    "event names, hours and venues",
    "all fields except status",
  ],
  [
    ["title", "location"],
    "titles and rooms",
    "venue and event name",
    "locations and names",
    "where sessions meet and what they are called",
    "event titles and locations only",
  ],
];
const forms = [
  "Verify {f} on {s}.",
  "Check {s} for any discrepancy in {f}.",
  "Compare {f} against the reference using {s}.",
  "I care about {f}. Please check {s}.",
  "Audit {s} for differences in {f}.",
];
const tests: { goal: string; expected: Action }[] = [];
for (const [target, ...names] of scopes)
  for (const [fields, ...terms] of topics) {
    if (!target) throw Error();
    forms.forEach((form, i) => {
      const field = terms[i],
        name = names[i];
      if (!field || !name) throw Error();
      tests.push({
        goal: form.replace("{s}", name).replace("{f}", field),
        expected: { tool: "investigate", target, fields },
      });
    });
  }
const combinations = [];
for (let mask = 1; mask < 2 ** fieldNames.length; mask++) {
  const fields = fieldNames.filter((_, i) => mask & (1 << i));
  combinations.push({
    goal:
      "Compare " +
      new Intl.ListFormat("en").format(fields) +
      " for both events on the calendar.",
    expected: { tool: "investigate", target: "Calendar 2", fields },
  });
}
const paired = process.argv.includes("--paired");
const vite = await createServer({
  configFile: false,
  server: {
    middlewareMode: true,
    watch: null,
    hmr: {
      port: paired ? 24680 : process.env.ECHO_SECOND_MODEL === "1" ? 24681 : 24682,
      host: "127.0.0.1",
    },
  },
  appType: "custom",
});
try {
  const agent = (await vite.ssrLoadModule(
    "/apps/organizer/src/agent.ts",
  )) as typeof import("../apps/organizer/src/agent.ts");
  const providers = (await vite.ssrLoadModule(
    "/apps/organizer/src/provider.ts",
  )) as typeof import("../apps/organizer/src/provider.ts");
  const provider = paired
    ? providers.pairedPlanner
    : process.env.ECHO_SECOND_MODEL === "1"
      ? providers.secondDeviceModel
      : providers.deviceModel;
  const decide = agent.modelDecider(provider);
  const { context, tools } = agent.opening(labels);
  const latencies: number[] = [];
  let exact = 0,
    source = 0,
    field = 0,
    errors = 0;
  const suite = process.argv.includes("--combinations")
    ? combinations
    : process.argv.includes("--smoke")
      ? tests.slice(0, topics.length * forms.length).filter((_, i) => i % forms.length === 0)
      : tests;
  for (const { goal, expected } of suite) {
    const start = Date.now();
    const actual = await decide(
      goal,
      context,
      [],
      tools,
      AbortSignal.timeout(paired ? 40000 : 15000),
    ).catch(() => null);
    const ms = Date.now() - start;
    latencies.push(ms);
    if (!actual) errors++;
    if (actual?.target === expected.target) source++;
    const matches = actual?.fields?.join() === expected.fields?.join();
    if (matches) field++;
    const pass = actual?.tool === expected.tool && actual.target === expected.target && matches;
    if (pass) exact++;
    console.log(JSON.stringify({ goal, expected, actual, pass, ms }));
    if (errors === 3 && latencies.length === 3)
      throw Error("Model unavailable or incompatible.");
  }
  latencies.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      endpoint: provider.base,
      ...(paired ? { verifier: providers.secondDeviceModel.base } : {}),
      total: suite.length,
      exact,
      source,
      field,
      errors,
      medianMs: latencies[Math.floor(suite.length / 2)],
      p95Ms: latencies[Math.ceil(suite.length * 0.95) - 1],
    }),
  );
  if (errors || (process.argv.includes("--combinations") && exact !== suite.length))
    process.exitCode = 1;
} finally {
  await vite.close();
}
