import { z } from "zod";
import { effect, type Operation, outcome, type Proposal, sameReview } from "../correction";
import { type Evidence, evaluate, policySchema, targets } from "../organizer/src/decision";
import { label, release } from "../organizer/src/session";
import { registered } from "../partners";
import { channel, sites } from "../publication";

const time = z.int().nonnegative().max(8640000000000000);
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
function source(origin: string, kind: "page" | "calendar") {
  if (!registered(origin)) throw Error();
  return origin + (kind === "calendar" ? sites.calendar : "/");
}
const observation = z
  .strictObject({ channel, url: z.url(), at: time, comparison })
  .refine((r) => {
    try {
      return r.url === source(new URL(r.url).origin, r.channel);
    } catch {
      return false;
    }
  });
const evidence = z
  .strictObject({
    goal: release,
    latest: release.nullable(),
    started: time,
    completed: time,
    scope: z.enum(["both", "calendar", "page"]),
    readings: z.array(observation).max(2),
    policy: policySchema.nullable(),
  })
  .refine(({ scope, started, completed, readings, policy }) => {
    const origin = policy?.catalog.origin ?? URL.parse(readings[0]?.url ?? "")?.origin;
    return (
      started <= completed &&
      readings.length === targets[scope].length &&
      targets[scope].every((kind) =>
        readings.some(
          (r) =>
            r.channel === kind &&
            r.at >= started &&
            r.at <= completed &&
            r.url.startsWith(origin + "/"),
        ),
      )
    );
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

const observationStatus = z
  .strictObject({ at: time, status: outcome, edition: time.nullable() })
  .nullable();
const history = z
  .strictObject({
    ref: z.string().regex(/^[0-9a-f]{8}$/),
    change: z
      .object({
        uid: label,
        revision: time,
        version: time,
        before: label,
        after: label,
        catalog: time,
        policy: effect.shape.policy,
      })
      .strict(),
    expires: time,
    reply: observationStatus,
    lookup: observationStatus,
  })
  .refine(({ change, reply, lookup }) => {
    const valid = [reply, lookup].every(
      (r) =>
        !r ||
        (r.status === "committed" ? r.edition === change.version + 1 : r.edition === null),
    );
    return (
      valid &&
      (!reply ||
        !lookup ||
        reply.status === "review" ||
        lookup.status === "review" ||
        reply.status === lookup.status)
    );
  });
type Trail = { review: Proposal; reply: Operation | null; lookup: Operation | null };
function redact({ review, reply, lookup }: Trail) {
  const { uid, revision, version, before, after, catalog, policy } = review.change;
  function response(op: Operation | null) {
    if (!op) return null;
    if (!sameReview(op.review, review)) throw Error();
    return { at: op.at, status: op.status, edition: op.edition };
  }
  return {
    ref: review.id.slice(0, 8),
    change: { uid, revision, version, before, after, catalog, policy },
    expires: review.expires,
    reply: response(reply),
    lookup: response(lookup),
  };
}
const format = z
  .strictObject({
    schema: z.literal(1),
    history: z.array(history).max(5).default([]),
    check: z.uuidv4(),
    clock: time,
    reader: z.enum(["direct", "delegated"]),
    data: evidence,
    decision,
  })
  .refine(({ data, history }) =>
    history.every(
      ({ change }) =>
        change.uid === data.goal.uid &&
        change.policy.destination === data.policy?.catalog.origin,
    ),
  );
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
  trail: Trail[] = [],
) {
  const readings = data.readings.map((r) => {
    const url = new URL(r.url);
    const expected = source(url.origin, r.channel);
    if (url.origin + url.pathname !== expected) throw Error();
    return { ...r, url: expected };
  });
  const safe = evidence.parse({ ...data, readings });
  return format.parse({
    schema: 1,
    history: trail.slice(0, 5).map(redact),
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
