import { networkFor, type Partner, partners, primary } from "../../partners";
import { type Channel, rooms } from "../../publication";
import { executionBudget } from "./budget";
import { checkRoom } from "./check";
import { type Evidence, evaluate, propose, type Scope } from "./decision";
import { directCheck } from "./direct";
import { remember, saved } from "./History";
import { journal, latestDecision } from "./journal";
import { loadNetwork } from "./networks";
import { type Action, choose, chooseFormat, type Step, type Tools } from "./planner";
import { onDevice, type Provider } from "./provider";
import type { ApprovedSession } from "./session";
import { readPolicy, release } from "./sources";
import { CheckError } from "./transport";

export type PlanEdit = {
  available: string[];
  alternative?: string[];
  multipleFormats: boolean;
  change: (selection: string[]) => void;
};
type Access = (
  partner: Partner,
  scope: Scope | "capabilities",
  goal: ApprovedSession,
  signal: AbortSignal,
  edit?: PlanEdit,
) => Promise<boolean>;
type Finding = { partner: Partner; evidence: Evidence; saved: boolean };
export type Investigation = {
  model: string;
  events: { ms: number; text: string }[];
  findings: Finding[];
  plan?: string[];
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
  session: ApprovedSession;
  previous: Finding[];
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
  let plan: Set<string> | undefined;
  let alternative: string[] | undefined;
  let multipleFormats = false;
  let editableSources: string[] | undefined;
  const attempts = new Map<string, number>();
  const refused = new Set<Partner>();
  const blocked = new Set<Partner>();
  const prior = input.previous.filter(
    ({ evidence: e }) =>
      e.goal.uid === input.session.uid && e.goal.revision === input.session.revision,
  );
  const context =
    "Registered publishers: " +
    partners.map((p) => p.label).join(", ") +
    ". Use " +
    partner.label +
    " only as a default when no publisher or comparison is specified. " +
    (prior.length
      ? "Previous check (use explain_rooms for follow-up questions about these observations): " +
        JSON.stringify(
          prior.map((f) => ({ publisher: f.partner.label, rows: facts(f.evidence) })),
        )
      : "");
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

    const reads = new Map<string, { partner: Partner; scope: Channel }>();
    const used = (name: string) => steps.some((s) => s.tool === name);
    const internal = steps[0]?.tool === "approved_room";
    const inspect: string[] = [];
    for (const p of partners) {
      if (internal || refused.has(p) || blocked.has(p)) continue;
      if (!steps.some((s) => s.tool === "inspect_publisher" && s.target === p.label))
        inspect.push(p.label);
      for (const scope of ["calendar", "page"] as const) {
        const target = p.label + " " + scope;
        if (plan && !plan.has(target)) continue;
        if ((attempts.get(target) ?? 0) >= 2) continue;
        const prior = run.findings.find((f) => f.partner === p && f.evidence.scope === scope);
        if (
          prior &&
          facts(prior.evidence).every(
            (r) => r.result === "matches" || r.result === "differs" || r.result === "pending",
          )
        )
          continue;
        reads.set(target, { partner: p, scope });
      }
    }
    if (!plan && reads.size)
      tools.set("plan_reads", {
        description:
          "Check rooms or find outdated publications. Select all for cross-venue comparisons",
        targets: ["all", ...new Set([...reads.values()].map((r) => r.partner.label))],
        channels: ["calendar", "page", "both"],
      });
    const missing = [...reads.keys()].filter((target) => !attempts.has(target));
    if (plan && reads.size)
      tools.set("read_publication", {
        description: missing.length
          ? "Check a remaining planned source"
          : "Retry a failed download with new permission",
        targets: [...reads.keys()],
      });
    if (!plan && inspect.length)
      tools.set("inspect_publisher", {
        description:
          "Check a publisher's live agent capabilities, room catalog and editor policy only",
        targets: inspect,
      });
    if (!plan && !used("approved_room") && !run.approval)
      tools.set(
        "approved_room",
        "Read only the organizer's approved room, no publisher contact",
      );
    if (!used("discover_publishers") && !internal && !plan)
      tools.set("discover_publishers", "List registered publisher names locally");
    if (!used("recent_checks") && !internal && !plan)
      tools.set("recent_checks", "Read historical checks and latest editor decision");
    const editable = run.findings.find(
      (f) => f.partner === primary && f.evidence.scope === "calendar",
    )?.evidence;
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
    if ((run.findings.length || (!plan && prior.length)) && !used("explain_rooms"))
      tools.set("explain_rooms", "Explain alias mappings and differences across observations");
    if (!steps.length)
      tools.set("clarify", "Ask for clarification if goal is unclear or unrelated");

    if (steps.length && (!plan || !missing.length))
      tools.set("finish", "Report completed work and stop");
    return { tools, reads, editable };
  }
  async function verify(p: Partner, scope: Channel, target: string) {
    signal.throwIfAborted();
    const tries = attempts.get(target) ?? 0;
    const options = editableSources;
    let revised: string[] | undefined;
    const edit = options
      ? {
          available: options,
          multipleFormats,
          ...(alternative ? { alternative } : {}),
          change: (next: string[]) => {
            revised = next;
          },
        }
      : undefined;
    attempts.set(target, tries + 1);
    const permit = (approval: ApprovedSession, inner: AbortSignal) =>
      budget.decide(async () => {
        event("Permission requested · " + p.label + " · " + scope);
        const allowed = await ask(p, scope, approval, inner, edit);
        editableSources = undefined;
        if (revised) return false;
        if (!allowed) {
          refused.add(p);
          if (edit && (edit.multipleFormats || edit.alternative)) {
            for (const publisher of partners) refused.add(publisher);
            event("Unconfirmed plan declined · no publisher reads");
          }
        }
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
    if (revised) {
      if (!revised.length || !revised.every((name) => options?.includes(name)))
        throw new CheckError("Invalid source selection.");
      plan = new Set(revised);
      attempts.delete(target);
      run.plan = [...plan];
      event("Organizer revised sources · " + run.plan.join(", "));
      return { status: "cancelled before contact", revisedPlan: run.plan };
    }
    if (outcome.kind !== "observed") {
      event(p.label + " · " + (outcome.kind === "declined" ? "no access" : "read unavailable"));
      return { status: outcome.kind };
    }
    const evidence = outcome.evidence;
    run.approval = evidence.latest ?? evidence.goal;
    const stored = remember(demo, evidence, scope === "page");
    run.findings = [
      ...run.findings.filter((f) => f.partner !== p || f.evidence.scope !== scope),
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

    event(
      [p.label, ...outcome.agents, ...rows.map((r) => r.channel + " " + r.result)].join(" · "),
    );
    return result;
  }
  try {
    event(
      "Goal received · " + (input.allowReview ? "review suggestions allowed" : "read only"),
    );
    for (let turn = 0; turn < 10; turn++) {
      signal.throwIfAborted();
      const { tools, reads, editable } = available();
      run.calls++;
      event("Coordinator · requesting action " + run.calls);
      let action = await choose(
        provider,
        goal,
        context,
        steps,
        tools,
        signal,
        prior.length ? undefined : partner.label,
      );
      signal.throwIfAborted();
      const { tool, target } = action;
      event("Model selected " + tool + (target ? " · " + target : ""));
      if (tool === "finish" || tool === "clarify") {
        const checked = new Set(run.findings.map((f) => f.partner)).size;
        const incomplete = run.plan?.filter(
          (target) =>
            !run.findings.some((f) => f.partner.label + " " + f.evidence.scope === target),
        );
        run.status =
          tool === "clarify"
            ? "Please specify a publisher and what to check."
            : incomplete?.length
              ? "No evidence for " + incomplete.join(", ") + "."
              : !checked
                ? "No live publication evidence."
                : checked === 1
                  ? "Checked one publisher."
                  : "Checked " + checked + " publishers.";
        event(run.status);
        return;
      }
      if (tool === "plan_reads") {
        editableSources = [...reads.keys()];
        const expand = (proposal: Action) =>
          [...reads]
            .filter(
              ([, r]) =>
                (proposal.target === "all" || proposal.target === r.partner.label) &&
                (proposal.channel === "both" || proposal.channel === r.scope),
            )
            .map(([name]) => name);
        plan = new Set(expand(action));
        if (!steps.length && !prior.length && onDevice(provider)) {
          run.calls++;
          event("Checking publication formats separately");
          const channel = await chooseFormat(provider, goal, signal);
          signal.throwIfAborted();
          if (channel !== action.channel) {
            alternative = [...plan];
            action = { ...action, channel };
            plan = new Set(expand(action));
            event("Different interpretations · review the source selection");
          } else event("Both interpretations selected the same formats");
        }
        multipleFormats = action.channel === "both";
        if (!plan.size) throw new CheckError("No available sources.");
        run.plan = [...plan];
        steps.push({ ...action, result: { planned: run.plan } });
        event("Planned sources · " + [...plan].join(", "));
      } else if (tool === "discover_publishers") {
        const names = partners.map((p) => p.label);
        run.explanation = "Registered publishers · " + names.join(", ") + ".";
        note(tool, names, run.explanation);
      } else if (tool === "inspect_publisher") {
        const p = partners.find((p) => p.label === target);
        if (!p || !target) throw new CheckError("Publisher unavailable.");
        const goal = await release(signal, demo);
        const consent = await budget.decide(() => ask(p, "capabilities", goal, signal));
        signal.throwIfAborted();
        if (!consent) {
          refused.add(p);
          steps.push({ tool, target, result: "declined" });
          event(p.label + " · declined");
          continue;
        }
        try {
          const [network, policy] = await Promise.all([
            loadNetwork(networkFor(p), signal, p),
            readPolicy(p, signal, demo),
          ]);
          const result = {
            agent: network.front,
            action: network.actionName,
            catalog: policy.catalog.version,
            rooms: policy.catalog.rooms.filter((r) => rooms.includes(r)),
            review: !!policy.review,
          };
          steps.push({ tool, target, result });
          const text =
            p.label +
            " · " +
            result.agent +
            " · " +
            result.action +
            " · catalog " +
            result.catalog +
            (result.review ? " · editor review" : " · read only");
          run.explanation = [run.explanation, text].filter(Boolean).join(". ");
          event(text);
        } catch {
          signal.throwIfAborted();
          blocked.add(p);
          steps.push({ tool, target, result: "unverified" });
          event(p.label + " · capabilities unavailable");
        }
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
        const previous = !run.findings.length;
        if (previous) {
          run.approval = await release(signal, demo);
          run.findings = prior.map((f) => ({
            ...f,
            evidence: {
              ...f.evidence,
              latest: f.evidence.latest ? (run.approval ?? null) : null,
            },
          }));
        }
        const observations = run.findings.map((f) => ({
          publisher: f.partner.label,
          rows: facts(f.evidence),
        }));
        const text = run.findings
          .flatMap(({ partner: p, evidence: e }) =>
            evaluate(e, Date.now()).rows.map((r) => {
              const source =
                p.label +
                " " +
                r.channel +
                " at " +
                new Date(e.completed).toISOString().slice(11, 19) +
                " UTC";
              if (!r.canonical || !["matches", "differs"].includes(r.result))
                return source + " · " + (r.reason ?? "Check again.");
              const alias = r.event?.room !== r.canonical ? r.event?.room + " maps to " : "";
              return (
                source +
                " · " +
                alias +
                r.canonical +
                " " +
                (r.result === "matches" ? "matches" : "differs from") +
                " the approved room " +
                e.goal.room +
                " (revision " +
                e.goal.revision +
                ")."
              );
            }),
          )
          .join(" ");
        run.explanation = (previous ? "From the previous check. " : "") + text;
        if (previous) {
          run.status = "Previous observations reviewed. No new publisher reads.";
          event(run.status);
          return;
        }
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
        const read = target && reads.get(target);
        if (!read || !target || tool !== "read_publication")
          throw new CheckError("Action unavailable.");
        steps.push({ tool, target, result: await verify(read.partner, read.scope, target) });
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
