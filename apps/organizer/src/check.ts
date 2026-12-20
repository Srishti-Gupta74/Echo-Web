import { intent } from "../../intent";
import { calendarUrl, scoped } from "../../publication";
import { executionBudget } from "./budget";
import { type Comparison, compareCalendar } from "./calendar";
import { modelClient } from "./model";
import { loadNetwork, peer } from "./networks";
import type { Provider } from "./provider";
import { createRunner } from "./runtime";
import { type ApprovedSession, readApprovedSession } from "./session";
import { CheckError, readJson, readText } from "./transport";

export type Outcome =
  | { kind: "declined" | "local"; goal: ApprovedSession }
  | { kind: "unknown"; reason: string }
  | {
      kind: "observed";
      goal: ApprovedSession;
      comparison: Comparison;
      at: string;
      agents: string[];
    };

type Ask = (goal: ApprovedSession, signal: AbortSignal) => Promise<boolean>;

async function release(signal: AbortSignal, demo?: string) {
  const goal = readApprovedSession(await readJson(scoped("/session.json", demo), signal));
  if (!goal) throw new CheckError("No valid approved session was found.");
  return goal;
}

export async function checkRoom(
  question: string,
  ask: Ask,
  cancel: AbortSignal,
  visitor: Provider | null = null,
  demo?: string,
): Promise<Outcome> {
  const scope = intent(question);
  if (scope === "unsupported")
    return {
      kind: "unknown",
      reason: "Ask about the approved workshop room or the published calendar.",
    };
  const budget = executionBudget(cancel);
  const { signal } = budget;
  const agents: string[] = [];
  let goal: ApprovedSession | undefined;
  let decision: boolean | undefined;
  let observation: Extract<Outcome, { kind: "observed" }> | undefined;
  let failure: unknown;
  function guard() {
    signal.throwIfAborted();
    if (failure) throw failure;
  }
  // The runner reports tool failures to its model. Keep the original failure for the verdict.
  async function capture<T>(action: () => Promise<T>): Promise<T> {
    guard();
    try {
      return await action();
    } catch (error) {
      failure = error;
      throw error;
    }
  }
  try {
    const local = await loadNetwork(`${location.origin}/echo`, signal);
    const router = local.manifest.llm_router;
    const run = await createRunner({
      signal,
      agents,
      deadline: () => budget.deadline,
      client: modelClient(router.base_url, router.model, signal, visitor, scope),
      consent: async () => {
        guard();
        if (scope === "local") return "decline";
        if (!goal || decision !== undefined)
          throw new CheckError("An approved workshop is required before contact.");
        const approved = goal;
        decision = await budget.decide(() => ask(approved, signal));
        guard();
        return decision ? "allow" : "decline";
      },
      resolveRemote: (url) =>
        capture(async () => {
          if (!goal || !decision || url !== peer)
            throw new CheckError("Venue contact was not authorized.");
          const approved = goal;
          const venue = await loadNetwork(url, signal);
          return {
            invoke: () =>
              capture(async () => {
                const result = await run(venue, "Read the public workshop calendar.", () =>
                  capture(async () => {
                    if (observation)
                      throw new CheckError("Only one download is allowed per check.");
                    const bytes = await readText(calendarUrl(demo), signal, "text/calendar");
                    const comparison = compareCalendar(bytes, approved);
                    observation = {
                      kind: "observed",
                      goal: approved,
                      comparison,
                      at: new Date().toISOString(),
                      agents,
                    };
                    return comparison;
                  }),
                );
                return { result };
              }),
          };
        }),
    });
    await run(local, question, () =>
      capture(async () => {
        if (goal) throw new CheckError("The organizer was asked for a duplicate read.");
        goal = await release(signal, demo);
        return goal;
      }),
    );
    guard();
    if (!goal) throw new CheckError("The agent did not resolve an approved workshop.");
    if (decision === false) return { kind: "declined", goal };
    if (decision === undefined && scope === "local") return { kind: "local", goal };
    if (!observation) throw new CheckError("The check ended without calendar evidence.");
    const latest = await release(signal, demo);
    if (JSON.stringify(latest) !== JSON.stringify(goal))
      throw new CheckError("The organizer changed the session. Check again.");
    if (Date.now() - Date.parse(observation.at) > 30000)
      throw new CheckError("The observation expired. Check again.");
    return observation;
  } catch (error) {
    if (!signal.aborted && decision === false && goal) return { kind: "declined", goal };
    const cause = failure ?? error;
    return {
      kind: "unknown",
      reason:
        cause instanceof CheckError
          ? cause.message
          : signal.aborted || (cause instanceof Error && cause.name === "TimeoutError")
            ? "The check timed out."
            : "The check could not retrieve reliable evidence.",
    };
  } finally {
    budget.stop();
  }
}
