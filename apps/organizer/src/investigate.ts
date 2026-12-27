import { type Partner, partners, primary } from "../../partners";
import { rooms, event as workshop } from "../../publication";
import { executionBudget } from "./budget";
import { checkRoom } from "./check";
import { type Evidence, evaluate, propose, type Scope } from "./decision";
import { directCheck } from "./direct";
import { remember, saved } from "./History";
import { journal, latestDecision } from "./journal";
import { choose, type Step, type Tools } from "./planner";
import type { Provider } from "./provider";
import type { ApprovedSession } from "./session";
import { CheckError } from "./transport";

type Access = (
  partner: Partner,
  scope: Scope,
  goal: ApprovedSession,
  signal: AbortSignal,
) => Promise<boolean>;
type Finding = { partner: Partner; evidence: Evidence; saved: boolean };
export type Investigation = {
  model: string;
  events: { ms: number; text: string }[];
  findings: Finding[];
  proposal?: Evidence;
  approval?: ApprovedSession;
  status: string;
  explanation?: string;
  failure?: string;
  calls: number;
};

function history(demo: string) {
  const items = saved(demo);
  let review: string;
  try {
    const entry = journal(demo).read()[0];
    review = entry ? (latestDecision(entry)?.status ?? "unconfirmed") : "none";
  } catch {
    review = "unavailable";
  }
  return {
    review,
    checks:
      items?.slice(0, 3).map(({ data, decision }) => ({
        publisher: partners.find((p) => p.origin === data.policy?.catalog.origin)?.label,
        revision: data.goal.revision,
        scope: data.scope,
        result: decision.result,
      })) ?? null,
  };
}

function facts(evidence: Evidence) {
  const { rows } = evaluate(evidence, Date.now());
  return rows.map(({ channel, result, canonical, event, reason }) => ({
    channel,
    result,
    room: canonical && rooms.includes(canonical) ? canonical : null,
    alias: !!canonical && canonical !== event?.room,
    version: event?.version,
    reason: result === "unknown" && !event ? "unavailable or invalid" : reason,
  }));
}

export async function investigate(input: {
  goal: string;
  provider: Provider;
  partner: Partner;
  demo: string;
  allowReview: boolean;
  signal: AbortSignal;
  ask: Access;
  update: (run: Investigation) => void;
}) {
  const { goal, provider, partner, demo, ask, update } = input;
  const budget = executionBudget(input.signal);
  const { signal } = budget;
  const start = performance.now();
  const run: Investigation = {
    model: provider.model + " · " + new URL(provider.base).host,
    events: [],
    findings: [],
    status: "Planning",
    calls: 0,
  };
  const steps: Step[] = [];
  const attempts = new Map<Partner, number>();
  let boundary: Scope | undefined;
  const refused = new Set<Partner>();
  const context =
    "Event: " +
    workshop.title +
    ". Selected publisher: " +
    partner.label +
    ". Registered: " +
    partners.map((p) => p.label + " (" + p.access + ")").join(", ") +
    ".";
  function event(text: string) {
    if (input.signal.aborted) return;
    run.events.push({ ms: Math.round(performance.now() - start), text });
    update({ ...run, events: [...run.events] });
  }
  const note = (tool: string, result: unknown, text: string) => {
    steps.push({ tool, result });
    event(text);
  };
  function available() {
    const tools: Tools = new Map();
    if (steps.length)
      tools.set(
        "finish",
        "Stop now when requested coverage is complete or access was declined",
      );
    const reads = new Map<string, { publishers: readonly Partner[]; scope: Scope }>();
    const used = (name: string) => steps.some((s) => s.tool === name);
    const internal = steps[0]?.tool === "approved_room";
    if (!attempts.size && !internal) {
      for (const scope of ["calendar", "page", "both"] as const) {
        const name = "compare_all_" + (scope === "both" ? "page_and_calendar" : scope);
        reads.set(name, { publishers: partners, scope });
        tools.set(
          name,
          "Compare every publisher's " +
            (scope === "both" ? "page and calendar" : scope + " only"),
        );
      }
    }
    for (const p of partners) {
      const tries = attempts.get(p) ?? 0;
      if (internal || (attempts.size && !tries && !used("discover_publishers"))) continue;
      if (refused.has(p) || tries >= 2) continue;
      const prior = run.findings.find((f) => f.partner === p);
      for (const scope of ["both", "calendar", "page"] as const) {
        if (boundary && boundary !== "both" && scope !== boundary) continue;
        if (
          prior &&
          (prior.evidence.scope !== scope ||
            facts(prior.evidence).every(
              (row) => row.result === "matches" || row.result === "differs",
            ))
        )
          continue;
        const name = (tries ? "retry_" : "check_") + p.label.toLowerCase() + "_" + scope;
        reads.set(name, { publishers: [p], scope });
        tools.set(
          name,
          (tries ? "Retry this incomplete read once with new consent at " : "Check ") +
            p.label +
            " " +
            (scope === "both" ? "page and calendar" : scope + " only") +
            " against approval",
        );
      }
    }
    if (!used("approved_room") && !run.approval)
      tools.set(
        "approved_room",
        "Read only the organizer's approved room, no publisher contact",
      );
    if (!used("discover_publishers") && !internal && !attempts.size)
      tools.set("discover_publishers", "List registered publishers, access and capabilities");
    if (!used("recent_checks") && !internal)
      tools.set("recent_checks", "Read historical checks and latest editor decision");
    const editable = run.findings.find((f) => f.partner === primary)?.evidence;
    if (
      input.allowReview &&
      editable &&
      run.approval?.revision === editable.goal.revision &&
      propose(editable, demo, Date.now()) &&
      !run.proposal
    )
      tools.set(
        "suggest_correction",
        "Prepare eligible calendar correction for human review only",
      );
    if (run.findings.length && !used("explain_rooms"))
      tools.set("explain_rooms", "Explain alias mappings and differences across observations");
    if (!steps.length)
      tools.set("clarify", "Ask for clarification if goal is unclear or unrelated");

    return { tools, reads, editable };
  }
  async function verify(publishers: readonly Partner[], scope: Scope) {
    const observations = [];
    for (const p of publishers) {
      signal.throwIfAborted();
      const tries = attempts.get(p) ?? 0;
      attempts.set(p, tries + 1);
      const permit = (approval: ApprovedSession, inner: AbortSignal) =>
        budget.decide(async () => {
          event("Permission requested · " + p.label + " · " + scope);
          const allowed = await ask(p, scope, approval, inner);
          if (!allowed) refused.add(p);
          event(p.label + (allowed ? " · allowed once" : " · declined"));
          return allowed;
        });
      event(
        (tries ? "Follow-up · " : "") +
          p.label +
          (scope === "page" ? " · direct page check" : " · delegated to browser network"),
      );
      const outcome =
        scope === "page"
          ? await directCheck(scope, permit, signal, demo, p).catch(() => ({
              kind: "unknown" as const,
            }))
          : await checkRoom("Check publications.", permit, signal, null, demo, false, p, scope);
      signal.throwIfAborted();
      if (outcome.kind !== "observed") {
        observations.push({ publisher: p.label, status: outcome.kind });
        event(
          p.label + " · " + (outcome.kind === "declined" ? "no access" : "read unavailable"),
        );
        continue;
      }
      const evidence = outcome.evidence;
      run.approval = evidence.latest ?? evidence.goal;
      const stored = remember(demo, evidence, scope === "page");
      run.findings = [
        ...run.findings.filter((f) => f.partner !== p),
        { partner: p, evidence, saved: stored },
      ];
      const rows = facts(evidence);
      const result = {
        revision: evidence.goal.revision,
        approved: rooms.find((r) => r === evidence.goal.room),
        rows,
        ...(tries === 0 && rows.some((r) => r.result === "unknown" || r.result === "superseded")
          ? { retryable: true }
          : {}),
        review: !!propose(evidence, demo, Date.now()) && input.allowReview,
      };
      observations.push({ publisher: p.label, ...result });
      event(
        [p.label, ...outcome.agents, ...rows.map((r) => r.channel + " " + r.result)].join(
          " · ",
        ),
      );
    }

    return observations;
  }
  try {
    event(
      "Goal received · " + (input.allowReview ? "review suggestions allowed" : "read only"),
    );
    for (let turn = 0; turn < 8; turn++) {
      signal.throwIfAborted();
      const { tools, reads, editable } = available();
      run.calls++;
      event("Coordinator · requesting action " + run.calls);
      const tool = await choose(provider, goal, context, steps, tools, signal);
      signal.throwIfAborted();
      event("Model selected " + tool);
      if (tool === "finish" || tool === "clarify") {
        run.status =
          tool === "finish"
            ? run.findings.length === 0
              ? "No live publication evidence."
              : run.findings.length === 1
                ? "Checked one publisher."
                : "Checked " + run.findings.length + " publishers."
            : "Please specify a workshop publisher and what to check.";
        event(run.status);
        return;
      }
      if (tool === "discover_publishers") {
        run.explanation = partners
          .map(
            (p) =>
              p.label + (p.access === "editor" ? " accepts editor reviews." : " is read only."),
          )
          .join(" ");
        note(
          tool,
          partners.map(({ label, access }) => ({ label, access, reads: ["page", "calendar"] })),
          partners.map((p) => p.label + " · " + p.access).join(" / "),
        );
      } else if (tool === "recent_checks") {
        const result = history(demo);
        run.explanation =
          "Last recorded editor decision · " +
          result.review +
          ". Historical results are in Activity.";
        note(
          tool,
          result,
          "Last editor decision · " +
            result.review +
            ". Historical checks · " +
            (result.checks
              ?.map((c) => c.publisher + " " + c.scope + " " + c.result)
              .join(", ") || "none available"),
        );
      } else if (tool === "approved_room") {
        const answer = await checkRoom(
          "Read organizer approval.",
          () => Promise.resolve(false),
          signal,
          null,
          demo,
          false,
          partner,
          "local",
        );
        signal.throwIfAborted();
        if (answer.kind === "local") {
          run.approval = answer.goal;
          run.explanation =
            "The schedule agent read the organizer's approval. No venue read was needed for this step.";
          const room = rooms.find((r) => r === answer.goal.room);
          note(
            tool,
            { room, revision: answer.goal.revision },
            "Schedule agent · " +
              (room ?? "unlisted room") +
              " · revision " +
              answer.goal.revision,
          );
        } else note(tool, { error: "unavailable" }, "Approval unavailable");
      } else if (tool === "explain_rooms") {
        const observations = run.findings.map((f) => ({
          publisher: f.partner.label,
          rows: facts(f.evidence),
        }));
        const text = observations
          .flatMap((o) =>
            o.rows.map(
              (r) =>
                o.publisher +
                " " +
                r.channel +
                " · " +
                (r.alias ? "maps to " : "") +
                (r.room ?? "unresolved") +
                " · " +
                r.result,
            ),
          )
          .join(". ");
        run.explanation = text + ". See the dated observations below.";
        note(tool, observations, text);
      } else if (tool === "suggest_correction") {
        if (!editable || !propose(editable, demo, Date.now())) {
          note(tool, { eligible: false }, "Correction no longer eligible · check again");
        } else {
          run.proposal = editable;
          run.explanation =
            "The calendar differs. Review the proposed change with the venue editor before any release.";
          note(
            tool,
            { approval: "required" },
            "Northbridge calendar correction suggested · editor approval required",
          );
        }
      } else {
        const read = reads.get(tool);
        if (!read) throw new CheckError("Action unavailable.");
        const { publishers, scope } = read;
        boundary ??= scope;
        const observations = await verify(publishers, scope);
        steps.push({ tool, result: observations });
      }
    }
    throw new CheckError("Action limit reached. Review the available evidence.");
  } catch (error) {
    if (input.signal.aborted) return;
    run.status = "Stopped";
    run.failure = signal.aborted
      ? "Planning timed out."
      : error instanceof CheckError
        ? error.message
        : "The investigation could not continue.";
    event(run.failure);
  } finally {
    budget.stop();
  }
}
