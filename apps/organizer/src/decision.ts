import { z } from "zod";
import { catalogSchema, resolveRoom } from "../../catalog";
import { type Effect, effect, reviewPolicy } from "../../correction";
import { type Channel, calendarUrl, rooms } from "../../publication";
import type { Comparison, EventFields } from "./calendar";
import type { ApprovedSession } from "./session";

const deadline = z.iso.datetime().nullable();
export const policySchema = z.strictObject({
  review: reviewPolicy.optional(),
  catalog: catalogSchema,
  page: deadline,
  calendar: deadline,
});
export type Policy = z.infer<typeof policySchema>;
export type Scope = Channel | "both";
export const targets: Record<Scope, Channel[]> = {
  page: ["page"],
  calendar: ["calendar"],
  both: ["page", "calendar"],
};
export type Reading = { channel: Channel; url: string; at: number; comparison: Comparison };
export type Evidence = {
  scope: Scope;
  goal: ApprovedSession;
  readings: Reading[];
  policy: Policy | null;
  started: number;
  completed: number;
  latest: ApprovedSession | null;
};
export type Result = "matches" | "differs" | "pending" | "unknown" | "superseded";
export type Row = {
  channel: Channel;
  result: Result;
  reason?: string;
  event?: EventFields;
  canonical?: string;
  until?: string;
  reading?: Reading;
};
export const maxAge = 30000;

function compare(e: Evidence, channel: Channel, now: number, age: number): Row {
  const candidates = e.readings.filter((r) => r.channel === channel);
  const reading = candidates[0];
  if (!reading || candidates.length !== 1)
    return { channel, result: "unknown", reason: "A single observation is required." };
  const { comparison, at } = reading;
  const base = { channel, reading };
  if (comparison.result === "unknown")
    return { ...base, result: "unknown", reason: comparison.reason };
  const { goal, policy } = e;
  const event = comparison.event;
  const raw = { ...base, event };
  if (
    !Number.isFinite(at) ||
    at < e.started ||
    at > e.completed ||
    now < e.completed ||
    now - at >= age
  )
    return { ...raw, result: "unknown", reason: "This observation has expired. Check again." };
  if (
    event.uid !== goal.uid ||
    event.startUtc !== goal.startUtc ||
    event.endUtc !== goal.endUtc
  )
    return { ...base, result: "unknown", reason: "The workshop identity or time changed." };
  if (!policy?.catalog.rooms.includes(goal.room) || !rooms.includes(goal.room)) {
    return {
      ...raw,
      result: "unknown",
      reason: "The venue’s room catalog or release policy could not be confirmed.",
    };
  }
  const mapping = resolveRoom(policy.catalog, event.room, goal);
  if (mapping.kind !== "known")
    return {
      ...raw,
      result: "unknown",
      reason:
        mapping.kind === "ambiguous"
          ? "This name refers to multiple rooms. Ask the venue to clarify."
          : "No room mapping covers this workshop. Ask the venue to clarify.",
    };
  const mapped = { ...raw, canonical: mapping.room };
  const until = policy[channel];
  if (until) {
    const remaining = Date.parse(until) - now;
    if (remaining > 0 && remaining <= 15000)
      return {
        ...mapped,
        result: "pending",
        until,
        reason: "A release is scheduled. Check again after the deadline.",
      };
    return { ...mapped, result: "unknown", reason: "The release window needs a fresh check." };
  }
  return { ...mapped, result: mapping.room === goal.room ? "matches" : "differs" };
}

export function evaluate(e: Evidence, now: number, age = maxAge) {
  const rows = targets[e.scope].map((c) => compare(e, c, now, age));
  const stale =
    e.latest &&
    Object.entries(e.goal).some(
      ([key, value]) => e.latest?.[key as keyof ApprovedSession] !== value,
    );
  if (!e.latest || stale) {
    const result = stale ? ("superseded" as const) : ("unknown" as const);
    const reason = stale
      ? "The organizer changed the session. Check again."
      : "The latest organizer revision could not be confirmed.";
    return { rows: rows.map((r): Row => ({ ...r, result, reason })), result };
  }
  const first = rows[0]?.result;
  const result =
    first && rows.every((r) => r.result === first)
      ? first
      : rows.some((r) => r.result === "unknown" || r.result === "pending")
        ? ("partial" as const)
        : ("differs" as const);
  return { rows, result };
}

export function propose(e: Evidence, demo: string, now: number): Effect | null {
  const policy = e.policy;
  if (!policy?.review || policy.calendar !== null) return null;
  const row = evaluate(e, now).rows.find((r) => r.channel === "calendar");
  if (row?.result !== "differs" || !row.event || row.reading?.url !== calendarUrl(demo))
    return null;
  const { uid, startUtc, endUtc, revision, room } = e.goal;
  return (
    effect.safeParse({
      demo,
      uid,
      startUtc,
      endUtc,
      revision,
      version: row.event.version,
      catalog: policy.catalog.version,
      policy: policy.review,
      before: row.event.room,
      after: room,
    }).data ?? null
  );
}
