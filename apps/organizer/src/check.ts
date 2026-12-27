import { intent, requestedScope } from "../../intent";
import { networkFor, type Partner, primary } from "../../partners";
import { executionBudget } from "./budget";
import type { Evidence, Reading } from "./decision";
import { directCheck } from "./direct";
import { modelClient } from "./model";
import { loadNetwork } from "./networks";
import type { Provider } from "./provider";
import { createRunner } from "./runtime";
import type { ApprovedSession } from "./session";
import { collect, confirm, release } from "./sources";
import { CheckError } from "./transport";

export type Outcome =
  | { kind: "declined" | "local"; goal: ApprovedSession }
  | { kind: "unknown"; reason: string }
  | {
      kind: "observed";
      goal: ApprovedSession;
      evidence: Evidence;
      agents: string[];
    };

type Ask = (goal: ApprovedSession, signal: AbortSignal) => Promise<boolean>;

export async function checkRoom(
  question: string,
  ask: Ask,
  cancel: AbortSignal,
  visitor: Provider | null = null,
  demo?: string,
  direct = false,
  partner: Partner = primary,
  task?: "local" | "calendar" | "both",
): Promise<Outcome> {
  const scope = task ? (task === "local" ? "local" : "calendar") : intent(question);
  if (scope === "unsupported")
    return {
      kind: "unknown",
      reason: "Ask about the approved workshop room or the published calendar.",
    };
  const target = task && task !== "local" ? task : requestedScope(question);
  if (direct && scope === "calendar") {
    try {
      return await directCheck(target, ask, cancel, demo, partner);
    } catch (error) {
      return {
        kind: "unknown",
        reason:
          error instanceof CheckError ? error.message : "The direct check could not complete.",
      };
    }
  }
  const budget = executionBudget(cancel);
  const { signal } = budget;
  const agents: string[] = [];
  let goal: ApprovedSession | undefined;
  let decision: boolean | undefined;
  let observation: Awaited<ReturnType<typeof collect>> | undefined;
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
    const local = await loadNetwork(`${location.origin}/echo`, signal, partner);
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
          if (!goal || !decision || url !== networkFor(partner))
            throw new CheckError("Venue contact was not authorized.");
          const approved = goal;
          const venue = await loadNetwork(url, signal, partner);
          return {
            invoke: () =>
              capture(async () => {
                if (observation)
                  throw new CheckError("Only one set of readings is allowed per check.");
                let result: { text: string } | undefined;
                observation = await collect(
                  target,
                  approved,
                  signal,
                  demo,
                  async (read) => {
                    let reading: Reading | undefined;
                    let started = false;
                    result = await run(venue, "Read the public workshop calendar.", () =>
                      capture(async () => {
                        if (started)
                          throw new CheckError("Only one download is allowed per check.");
                        started = true;
                        reading = await read();
                        return { received: reading.comparison.result !== "unknown" };
                      }),
                    );
                    guard();
                    if (!reading)
                      throw new CheckError("The calendar reader did not return evidence.");
                    return reading;
                  },
                  partner,
                );
                if (!result) throw new CheckError("The calendar reader was unavailable.");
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
    const evidence = await confirm(observation, signal, demo);
    return { kind: "observed", goal, agents, evidence };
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
