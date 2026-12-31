import { createServer } from "vite";
import type { Action } from "../apps/organizer/src/planner.ts";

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
const topics = [
  ["location", "venue", "room", "place to meet", "location", "building name"],
  ["time", "start and end times", "hours", "date", "time slot", "timing"],
  ["title", "title", "event name", "name of each session", "session title", "event heading"],
  [
    "status",
    "cancellation status",
    "status",
    "confirmation status",
    "cancellations",
    "whether events were cancelled",
  ],
  [
    "time_and_location",
    "rooms and hours",
    "when and where sessions take place",
    "venues and dates",
    "time and location",
    "meeting places and start times",
  ],
  [
    "everything",
    "complete event details",
    "all fields",
    "full schedule",
    "all schedule details",
    "names, dates and rooms",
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
  for (const [channel, ...fields] of topics) {
    if (!target || !channel) throw Error();
    forms.forEach((form, i) => {
      const field = fields[i],
        name = names[i];
      if (!field || !name) throw Error();
      tests.push({
        goal: form.replace("{s}", name).replace("{f}", field),
        expected: { tool: "investigate", target, channel },
      });
    });
  }
const vite = await createServer({
  configFile: false,
  server: {
    middlewareMode: true,
    watch: null,
    hmr: { port: process.env.ECHO_SECOND_MODEL === "1" ? 24681 : 24682, host: "127.0.0.1" },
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
  const provider =
    process.env.ECHO_SECOND_MODEL === "1" ? providers.secondDeviceModel : providers.deviceModel;
  const decide = agent.modelDecider(provider);
  const { context, tools } = agent.opening(labels);
  const latencies: number[] = [];
  let exact = 0,
    source = 0,
    field = 0,
    errors = 0;
  const suite = process.argv.includes("--smoke") ? tests.slice(0, 2) : tests;
  for (const { goal, expected } of suite) {
    const start = Date.now();
    const actual = await decide(goal, context, [], tools, AbortSignal.timeout(15000)).catch(
      () => null,
    );
    const ms = Date.now() - start;
    latencies.push(ms);
    if (!actual) errors++;
    if (actual?.target === expected.target) source++;
    if (actual?.channel === expected.channel) field++;
    const pass =
      actual?.tool === expected.tool &&
      actual.target === expected.target &&
      actual.channel === expected.channel;
    if (pass) exact++;
    console.log(JSON.stringify({ goal, expected, actual, pass, ms }));
    if (errors === 3 && latencies.length === 3)
      throw Error("Model unavailable or incompatible.");
  }
  latencies.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      endpoint: provider.base,
      total: suite.length,
      exact,
      source,
      field,
      errors,
      medianMs: latencies[Math.floor(suite.length / 2)],
      p95Ms: latencies[Math.ceil(suite.length * 0.95) - 1],
    }),
  );
  if (errors) process.exitCode = 1;
} finally {
  await vite.close();
}
