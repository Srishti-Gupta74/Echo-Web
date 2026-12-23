import { z } from "zod";
import { type Evidence, evaluate, policySchema } from "../organizer/src/decision";
import { label, release } from "../organizer/src/session";
import { channel, sites } from "../publication";

const time = z.int().nonnegative();
const status = z.enum(["matches", "differs", "unknown", "pending", "superseded"]);
const comparison = z.union([
  z.strictObject({
    result: z.enum(["matches", "differs"]),
    event: z.strictObject({
      uid: label,
      room: label,
      startUtc: z.iso.datetime(),
      endUtc: z.iso.datetime(),
      version: time,
      published: z.iso.datetime(),
    }),
  }),
  z.strictObject({ result: z.literal("unknown"), reason: label }),
]);
const observation = z.strictObject({ channel, url: z.url(), at: time, comparison });
const evidence = z.strictObject({
  goal: release,
  latest: release.nullable(),
  started: time,
  completed: time,
  scope: z.enum(["both", "calendar"]),
  readings: z.array(observation).max(2),
  policy: policySchema.nullable(),
});
const decision = z.strictObject({
  result: z.union([status, z.literal("partial")]),
  rows: z
    .array(
      z.strictObject({
        channel,
        result: status,
        reason: label.nullable(),
        canonical: label.nullable(),
      }),
    )
    .max(2),
});
const format = z.strictObject({
  schema: z.literal(1),
  check: z.uuidv4(),
  clock: time,
  reader: z.enum(["direct", "delegated"]),
  data: evidence,
  decision,
});
function summarize(data: Evidence, clock: number) {
  const { result, rows } = evaluate(data, clock);
  return {
    result,
    rows: rows.map(({ channel, result, reason, canonical }) => ({
      channel,
      result,
      reason: reason ?? null,
      canonical: canonical ?? null,
    })),
  };
}
export function receipt(
  data: Evidence,
  reader: "direct" | "delegated",
  check = crypto.randomUUID(),
) {
  const readings = data.readings.map((r) => {
    const url = new URL(r.url);
    if (
      url.origin !== sites.venue ||
      url.pathname !== (r.channel === "calendar" ? sites.calendar : "/")
    )
      throw Error();
    return { ...r, url: url.origin + url.pathname };
  });
  const safe = evidence.parse({ ...data, readings });
  return format.parse({
    schema: 1,
    check,
    clock: data.completed,
    reader,
    data: safe,
    decision: summarize(safe, data.completed),
  });
}
export function replay(input: unknown) {
  const item = format.parse(input);
  if (item.clock !== item.data.completed || item.clock < item.data.started) throw Error();
  const computed = summarize(item.data, item.clock);
  return { item, computed, agrees: JSON.stringify(computed) === JSON.stringify(item.decision) };
}
