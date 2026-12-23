import { networkFor, type Partner, primary } from "../../partners";
import { executionBudget } from "./budget";
import type { Scope } from "./decision";
import { loadNetwork } from "./networks";
import type { ApprovedSession } from "./session";
import { collect, confirm, release } from "./sources";

export async function directCheck(
  scope: Scope,
  ask: (goal: ApprovedSession, signal: AbortSignal) => Promise<boolean>,
  cancel: AbortSignal,
  demo?: string,
  partner: Partner = primary,
) {
  const budget = executionBudget(cancel);
  const { signal } = budget;
  try {
    const goal = await release(signal, demo);
    const allowed = await budget.decide(() => ask(goal, signal));
    signal.throwIfAborted();
    if (!allowed) return { kind: "declined", goal } as const;
    await loadNetwork(networkFor(partner), signal, partner);
    const reads = await collect(scope, goal, signal, demo, undefined, partner);
    const evidence = await confirm(reads, signal, demo);
    return { kind: "observed" as const, goal, evidence, agents: [] as string[] };
  } finally {
    budget.stop();
  }
}
