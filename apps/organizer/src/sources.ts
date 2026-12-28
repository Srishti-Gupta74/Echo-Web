import { type Partner, primary } from "../../partners";
import { type Channel, scoped, sites } from "../../publication";
import { compareCalendar } from "./calendar";
import { policySchema, type Reading, type Scope } from "./decision";

import { type ApprovedSession, readApprovedSession } from "./session";
import { CheckError, readJson, readText } from "./transport";

export async function release(signal: AbortSignal, demo?: string) {
  const goal = readApprovedSession(await readJson(scoped("/session.json", demo), signal));
  if (!goal) throw new CheckError("No valid approved session was found.");
  return goal;
}

export function readPolicy(partner: Partner, signal: AbortSignal, demo?: string) {
  return readJson(scoped(`${partner.origin}/rooms.json`, demo), signal).then((data) => {
    const policy = policySchema.parse(data);
    if (
      policy.catalog.origin !== partner.origin ||
      (policy.review &&
        (partner.access !== "editor" || policy.review.destination !== partner.origin))
    )
      throw Error();
    return policy;
  });
}

export async function collect(
  scope: Scope,
  goal: ApprovedSession,
  signal: AbortSignal,
  demo?: string,
  delegate?: (read: () => Promise<Reading>) => Promise<Reading>,
  partner: Partner = primary,
) {
  const started = Date.now();
  const calendar = scoped(partner.origin + sites.calendar, demo);
  const page = scoped(`${partner.origin}/`, demo);
  async function read(channel: Channel): Promise<Reading> {
    const url = channel === "page" ? page : calendar;
    try {
      const bytes = await readText(
        url,
        signal,
        channel === "page" ? "text/html" : "text/calendar",
      );
      const at = Date.now();
      const comparison =
        channel === "page"
          ? (await import("./page")).comparePage(bytes, goal, calendar)
          : compareCalendar(bytes, goal);
      return { channel, url, at, comparison };
    } catch (error) {
      signal.throwIfAborted();
      const reason =
        error instanceof CheckError
          ? error.message
          : error instanceof Error && error.name === "TimeoutError"
            ? "The request timed out."
            : "The publication could not be read.";
      return { channel, url, at: Date.now(), comparison: { result: "unknown", reason } };
    }
  }
  const [policy, document, file] = await Promise.all([
    readPolicy(partner, signal, demo).catch(() => null),
    scope === "calendar" ? null : read("page"),
    scope === "page" ? null : delegate ? delegate(() => read("calendar")) : read("calendar"),
  ]);
  signal.throwIfAborted();
  return {
    scope,
    goal,
    started,
    policy,
    readings: [document, file].filter((item) => item !== null),
  };
}

export async function confirm(
  reads: Awaited<ReturnType<typeof collect>>,
  signal: AbortSignal,
  demo?: string,
) {
  const latest = await release(signal, demo).catch(() => null);
  signal.throwIfAborted();
  return { ...reads, latest, completed: Date.now() };
}
