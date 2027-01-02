import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { intent, requestedScope } from "../../intent";
import { type Partner, partners, primary } from "../../partners";
import { type Approval, sites } from "../../publication";
import { openReader } from "./bridge";
import { Corrections } from "./Corrections";
import { checkRoom, type Outcome } from "./check";
import { Developers } from "./Developers";
import { evaluate, maxAge, propose, type Row, type Scope } from "./decision";
import { Events } from "./Events";
import { History, remember } from "./History";
import { InvestigationView } from "./InvestigationView";
import { type Investigation, investigate, type PlanEdit } from "./investigate";
import { Publishers, RoomChange } from "./Management";
import { venue } from "./networks";
import { onDevice, type Provider } from "./provider";
import { openDemo, timestamp } from "./publishing";
import { Results, Sources, summary } from "./Results";
import { Settings } from "./Settings";
import type { ApprovedSession } from "./session";
import styles from "./Workspace.module.css";

const Investigations = lazy(() => import("./Investigations"));
const AlertReview = lazy(() => import("./AlertReview"));
const alertPrefix = "#investigate/alert/";
const alertRoute = () =>
  location.origin === sites.organizer && location.hash.startsWith(alertPrefix)
    ? location.hash.slice(alertPrefix.length)
    : undefined;
const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

type State = Outcome | { kind: "idle" | "loading" | "cancelled" };
type Observation = Extract<State, { kind: "observed" }>;

function headline(state: State, rows: Row[]) {
  switch (state.kind) {
    case "idle":
      return "The publications haven’t been checked.";
    case "cancelled":
      return "The check was stopped.";
    case "loading":
      return "Checking the workshop room…";
    case "declined":
      return "The venue was not contacted.";
    case "unknown":
      return "The room couldn’t be verified.";
    case "local":
      return (
        <>
          The approved room is <span>{state.goal.room}.</span>
        </>
      );
    case "observed":
      return summary(rows, state.goal.room);
  }
}

function ReaderLink({ demo }: { demo: string }) {
  const [message, setMessage] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function open() {
    current.current?.abort();
    const pending = new AbortController();
    current.current = pending;
    setMessage("Opening…");
    const ready = await openReader(pending.signal, demo);
    if (!pending.signal.aborted)
      setMessage(
        ready
          ? "Read-only window connected."
          : "Window unavailable. Download the calendar directly.",
      );
  }
  return (
    <>
      <dt>Independent check</dt>
      <dd>
        Open a read-only window at <code>{venue}</code> with a one-time connection ID.
        <div>
          <button type="button" className={styles.settings} onClick={open}>
            Open venue reader
          </button>{" "}
          <span role="status">{message}</span>
        </div>
      </dd>
    </>
  );
}

function Evidence({
  owner,
  session,
  observation,
  partner,
  rows,
  runDirect,
}: {
  owner: Approval;
  runDirect: () => void;
  session: ApprovedSession;
  rows: Row[];
  partner: Partner;
  observation?: Observation | undefined;
}) {
  return (
    <details>
      <summary>{observation ? "Inspect evidence" : "Organizer session details"}</summary>
      <dl>
        {session.revision === owner.revision && (
          <>
            <dt>Previous approval</dt>
            <dd>{owner.previous ?? "No earlier room"}</dd>
            <dt>Last updated</dt>
            <dd>{timestamp(owner.updated)}</dd>
          </>
        )}
        <dt>Session UID</dt>
        <dd>
          <code>{session.uid}</code>
        </dd>
        <dt>Scheduled time</dt>
        <dd>
          {dateTime.formatRange(new Date(session.startUtc), new Date(session.endUtc))} UTC
        </dd>
        {observation && (
          <>
            <dt>Venue catalog</dt>
            <dd>
              {observation.evidence.policy
                ? `Version ${observation.evidence.policy.catalog.version}`
                : "Unavailable"}
            </dd>
            <Sources rows={rows} />
            <dt>Browser agents</dt>
            <dd>{observation.agents.join(" → ") || "Direct check without agents"}</dd>
            {partner === primary && <ReaderLink demo={owner.id} />}
            <dt>Scope</dt>
            <dd>
              {observation.evidence.scope === "both"
                ? "Venue page and hosted calendar."
                : "Hosted calendar only. The page was not checked."}{" "}
              Personal calendars are outside this check.
            </dd>
          </>
        )}
      </dl>
      <p>Compare both publications using the same rules without a model or agents.</p>
      <button type="button" className={styles.settings} onClick={runDirect}>
        Run direct check
      </button>
    </details>
  );
}

type Prompt = {
  partner: Partner;
  direct: boolean;
  scope: Scope | "capabilities";
  goal: ApprovedSession;
  answer: (allow: boolean) => void;
  edit?: PlanEdit;
};

function Consent({
  prompt,
  partner,
  plan,
}: {
  prompt: Prompt;
  partner: Partner;
  plan: string[] | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selection, setSelection] = useState(plan ?? []);
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const needsReview = !!(prompt.edit?.multipleFormats || prompt.edit?.alternative);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="consent-title" onCancel={() => prompt.answer(false)}>
      <h2 id="consent-title">Allow Echo to contact the venue once?</h2>
      {plan && (
        <p>Planned sources · {plan.join(", ")}. Only this next read needs your permission.</p>
      )}
      {needsReview && (
        <p role="status">
          <strong>Check the scope.</strong>{" "}
          {prompt.edit?.multipleFormats && "This plan includes both pages and calendars. "}
          {prompt.edit?.alternative &&
            "The model also suggested " + prompt.edit.alternative.join(", ") + ". "}
          Confirm or edit the sources. Declining cancels this plan.
        </p>
      )}
      {prompt.edit && !editing && (
        <button type="button" className={styles.settings} onClick={() => setEditing(true)}>
          Edit planned sources
        </button>
      )}
      {editing && prompt.edit ? (
        <>
          <fieldset>
            <legend>Sources for this check</legend>
            {prompt.edit.alternative?.length ? (
              <button
                type="button"
                className={styles.settings}
                onClick={() => setSelection(prompt.edit?.alternative ?? [])}
              >
                Select alternative
              </button>
            ) : null}
            {prompt.edit.available.map((name) => (
              <p key={name}>
                <label>
                  <input
                    type="checkbox"
                    checked={selection.includes(name)}
                    onChange={(e) =>
                      setSelection(
                        e.target.checked
                          ? [...selection, name]
                          : selection.filter((s) => s !== name),
                      )
                    }
                  />{" "}
                  {name}
                </label>
              </p>
            ))}
          </fieldset>
          <p>
            Echo will ask the model to choose from these sources. Each read still needs
            permission.
          </p>
          <div className={styles.actions}>
            <button type="button" onClick={() => setEditing(false)}>
              Back
            </button>
            <button
              type="button"
              className={styles.primary}
              disabled={!selection.length}
              onClick={() => {
                prompt.edit?.change(selection);
                prompt.answer(false);
              }}
            >
              Replan
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {prompt.direct ? "Direct check of" : "Check"}{" "}
            {prompt.scope === "capabilities"
              ? "publisher capabilities"
              : prompt.scope === "both"
                ? "the public venue page and calendar"
                : prompt.scope === "page"
                  ? "the public page"
                  : "the public calendar"}{" "}
            for {prompt.goal.title} against room <code>{prompt.goal.room}</code>.
          </p>
          <p>
            <strong>Demo venue · {partner.label}</strong> · <code>{partner.origin}</code>
          </p>
          <p>
            Echo will request the agent manifest, the {sites.network} network, room catalog,
            release deadlines
            {prompt.scope === "both"
              ? ", attendee page and " + sites.calendar.slice(1)
              : prompt.scope === "page"
                ? " and attendee page"
                : prompt.scope === "calendar"
                  ? " and " + sites.calendar.slice(1)
                  : ""}{" "}
            for this demo. Requests include the public demo ID, without your question, organizer
            record or credentials.
          </p>
          {needsReview && (
            <p>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{" "}
                I checked the planned sources
              </label>
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" onClick={() => prompt.answer(false)}>
              Decline
            </button>
            <button
              type="button"
              className={styles.primary}
              disabled={needsReview && !confirmed}
              onClick={() => prompt.answer(true)}
            >
              Allow once
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}

function SessionView({
  partner,
  owner,
  visitor,
  setVisitor,
  onSave,
  onRefresh,
}: {
  owner: Approval;
  partner: Partner;
  visitor: Provider | null;
  setVisitor: (value: Provider | null) => void;
  onSave: (next: Approval, message: string) => void;
  onRefresh: (next: Approval) => void;
}) {
  const session: ApprovedSession = {
    ...owner.session,
    status: "approved",
    revision: owner.revision,
    room: owner.room,
  };
  const [state, setState] = useState<State>({ kind: "idle" });
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const [unsaved, setUnsaved] = useState(false);
  const [question, setQuestion] = useState("");
  const [run, setRun] = useState<Investigation | null>(null);
  const [allowReview, setReview] = useState(false);
  const [subject, setSubject] = useState(partner);
  const observation = state.kind === "observed" ? state : undefined;
  const goal = "goal" in state ? state.goal : (prompt?.goal ?? run?.approval ?? session);
  const checkButton = useRef<HTMLButtonElement>(null);
  const [scope, setScope] = useState<Scope>("both");
  const [canRetryDirect, retryDirect] = useState(false);
  const [direct, setDirect] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const evidence = observation?.evidence;
  const now = Math.max(clock, Date.now());
  const rows = evidence ? evaluate(evidence, now).rows : [];
  useEffect(() => {
    if (!evidence) return;
    const deadlines = evidence.readings.flatMap((r) => [
      r.at + maxAge,
      Date.parse(evidence.policy?.[r.channel] ?? ""),
    ]);
    const next = Math.min(...deadlines.filter((t) => t > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, next - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [evidence, now]);
  async function start(
    text: string,
    withoutAgents = false,
    authorized = false,
    selected = partner,
    plan = false,
  ) {
    setRun(null);
    setSubject(selected);
    const target = plan && visitor?.planning ? "both" : requestedScope(text);
    setScope(target);
    retryDirect(!(plan && visitor?.planning) && !withoutAgents && intent(text) === "calendar");
    setDirect(withoutAgents);
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setUnsaved(false);
    setState({ kind: "loading" });
    setPrompt(null);
    function ask(
      p: Partner,
      scope: Scope | "capabilities",
      goal: ApprovedSession,
      signal: AbortSignal,
      direct: boolean,
      edit?: PlanEdit,
    ) {
      return new Promise<boolean>((resolve) => {
        const answer = (allow: boolean) => {
          signal.removeEventListener("abort", cancel);
          if (active.current === controller) setPrompt(null);
          resolve(allow);
        };
        const cancel = () => answer(false);
        if (signal.aborted) return cancel();
        signal.addEventListener("abort", cancel, { once: true });
        setPrompt({ goal, answer, scope, direct, partner: p, ...(edit ? { edit } : {}) });
      });
    }
    if (plan && visitor?.planning) {
      let checked: ApprovedSession | undefined;
      await investigate({
        goal: text,
        previous: run?.findings ?? [],
        session,
        provider: visitor,
        demo: owner.id,
        partner,
        signal: controller.signal,
        allowReview,
        ask: (p, scope, goal, signal, edit) =>
          ask(p, scope, goal, signal, scope === "page", edit),
        update: (progress) => {
          checked = progress.approval;
          setRun(progress);
        },
      });
      await refresh(checked);
      if (!controller.signal.aborted) setState({ kind: "idle" });
      return;
    }
    const result = await checkRoom(
      text,
      (goal, signal) =>
        authorized ? Promise.resolve(true) : ask(selected, target, goal, signal, withoutAgents),
      controller.signal,
      onDevice(visitor) ? null : visitor,
      owner.id,
      withoutAgents,
      selected,
    );
    const latest =
      result.kind === "observed"
        ? (result.evidence.latest ?? result.goal)
        : "goal" in result
          ? result.goal
          : null;
    await refresh(latest);
    if (!controller.signal.aborted) {
      setUnsaved(
        result.kind === "observed" && !remember(owner.id, result.evidence, withoutAgents),
      );
      setState(result);
    }
    async function refresh(latest: ApprovedSession | null | undefined) {
      if (!controller.signal.aborted && latest && latest.revision > owner.revision) {
        const next = await openDemo().catch(() => null);
        if (
          !controller.signal.aborted &&
          next?.id === owner.id &&
          next.revision >= latest.revision
        ) {
          onRefresh(next);
        }
      }
    }
  }
  return (
    <>
      <p className={styles.context}>
        {goal.title}{" "}
        <span>
          Revision <code>{goal.revision}</code>
        </span>
        {!run && subject !== primary && <span>{subject.label} · Read only</span>}
        <RoomChange owner={owner} onSave={onSave} />
      </p>
      <h1 aria-live="polite">
        {run
          ? state.kind === "loading"
            ? "Investigating your request…"
            : "Investigation results"
          : headline(state, rows)}
      </h1>
      <div className={styles.controls}>
        <p className={styles.room}>
          Approved room <code>{goal.room}</code>
          {observation && (
            <span>
              {direct ? "Direct check at" : "Checked at"}{" "}
              {new Date(observation.evidence.completed).toISOString().slice(11, 19)} UTC
              {!direct &&
                visitor?.planning &&
                (onDevice(visitor) ? " · Scripted" : " · Guided")}
            </span>
          )}
        </p>
        <div className={styles.choices}>
          <button
            ref={checkButton}
            type="button"
            onClick={() =>
              start(
                scope === "both" ? "Check both publications." : "Check the workshop calendar.",
                direct,
                false,
                subject,
              )
            }
          >
            <span aria-hidden="true">↻</span>{" "}
            {state.kind === "idle" || state.kind === "local"
              ? "Check publications"
              : "Check again"}
          </button>
          <button
            type="button"
            className={styles.settings}
            onClick={() => {
              checkButton.current?.focus({ preventScroll: true });
              start(
                scope === "both" ? "Check the workshop calendar." : "Check both publications.",
              );
            }}
          >
            {scope === "both" ? "Check calendar" : "Check publications"}
          </button>
          {state.kind === "loading" && !prompt && (
            <button
              type="button"
              className={styles.settings}
              onClick={() => {
                active.current?.abort();
                setRun(null);
                setState({ kind: "cancelled" });
                checkButton.current?.focus();
              }}
            >
              Stop check
            </button>
          )}
        </div>
      </div>
      {run ? (
        <InvestigationView
          run={run}
          demo={owner.id}
          allowReview={allowReview}
          running={state.kind === "loading"}
          prepareVerification={() => {
            const previous = active.current;
            return () => {
              if (previous === active.current)
                start("Check both publications.", true, true, primary);
            };
          }}
        />
      ) : (
        <>
          <Corrections
            key={subject.origin}
            enabled={subject === primary}
            demo={owner.id}
            evidence={evidence}
            change={evidence ? propose(evidence, owner.id, now) : null}
            now={now}
            checking={state.kind === "loading"}
            prepareVerification={() => {
              active.current ??= new AbortController();
              const previous = active.current;
              return () => {
                if (active.current === previous)
                  start("Check both publications.", true, true, subject);
              };
            }}
          >
            {(button) => (
              <Results
                review={button}
                partner={subject}
                room={goal.room}
                rows={rows}
                scope={scope}
                status={
                  state.kind === "loading"
                    ? "checking"
                    : state.kind === "unknown"
                      ? "unknown"
                      : "unchecked"
                }
              />
            )}
          </Corrections>
          {state.kind === "unknown" && (
            <p className={styles.notice} role="alert">
              {state.reason}
              {canRetryDirect && (
                <button
                  type="button"
                  className={styles.settings}
                  onClick={() => start("Check both publications.", true)}
                >
                  Try both without agents
                </button>
              )}
            </p>
          )}
          {unsaved && <p role="alert">This check could not be saved in history.</p>}
          <Evidence
            partner={subject}
            runDirect={() => start("Check both publications.", true, false, subject)}
            owner={owner}
            session={goal}
            observation={observation}
            rows={rows}
          />
        </>
      )}
      <div className={styles.command}>
        <Settings
          current={visitor}
          select={(value) => {
            active.current?.abort();
            active.current = null;
            setRun(null);
            setReview(false);
            setSubject(partner);
            setVisitor(value);
            setScope("both");
            setDirect(false);
            setState({ kind: "idle" });
          }}
        />
        {visitor?.planning && (
          <div className={styles.plan}>
            <span>
              AI planner · type a goal below. Buttons above run{" "}
              {onDevice(visitor) ? "scripted" : "guided"} checks for {partner.label}.
            </span>
            <label>
              <input
                type="checkbox"
                checked={allowReview}
                onChange={(e) => setReview(e.target.checked)}
                disabled={state.kind === "loading"}
              />{" "}
              Allow correction suggestions
            </label>
          </div>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (question.trim()) {
              start(question.trim(), false, false, partner, true);
              setQuestion("");
            }
          }}
        >
          <span aria-hidden="true">☰</span>
          <input
            aria-label="Ask Echo about this check"
            data-agent-check="input"
            placeholder="Ask Echo about this check"
            maxLength={500}
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            type="submit"
            className={styles.primary}
            data-agent-check="send"
            aria-label="Send question"
          >
            →
          </button>
        </form>
      </div>
      {prompt && <Consent plan={run?.plan} prompt={prompt} partner={prompt.partner} />}
    </>
  );
}
function currentPage() {
  if (alertRoute() !== undefined) return "Investigate";
  switch (location.hash) {
    case "#investigate":
      return "Investigate";
    case "#developers":
      return "Developers";
    case "#history":
      return "History";
    case "#publishers":
      return "Publishers";
    default:
      return "Workspace";
  }
}
export function Workspace({ initial }: { initial: Approval }) {
  const [owner, setOwner] = useState(initial);
  const [visitor, setVisitor] = useState<Provider | null>(null);
  const [savedRevision, setSavedRevision] = useState(initial.revision);
  const [partner, selectPartner] = useState<Partner>(primary);
  const [page, setPage] = useState(currentPage);
  const [alert, setAlert] = useState(alertRoute);
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  const past = page === "History";
  const publishing = page === "Publishers";
  useLayoutEffect(() => {
    document.title = page + " · Echo";
    if (!first.current) main.current?.focus({ preventScroll: true });
    first.current = false;
  }, [page]);
  const [editor, setEditor] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    function navigate() {
      setPage(currentPage());
      setAlert(alertRoute());
      setEditor(false);
      setNotice("");
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  function onSave(next: Approval, message: string) {
    if (publishing) {
      history.replaceState(null, "", "#workspace");
      setPage("Workspace");
      setEditor(false);
    }
    setOwner(next);
    setSavedRevision(next.revision);
    setNotice(message);
  }
  return (
    <>
      <header>
        <div className={styles.bar}>
          <span className={styles.brand}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
              <path d="M0 1h24v5H0zm5 8.5h19v5H5zM0 18h24v5H0z" />
            </svg>
            Echo
          </span>
          <nav aria-label="Main">
            {["Workspace", "Investigate", "Publishers", "History", "Developers"].map(
              (label) => (
                <a
                  key={label}
                  href={"#" + label.toLowerCase()}
                  aria-current={page === label ? "page" : undefined}
                >
                  {label}
                </a>
              ),
            )}
          </nav>
          <span className={styles.demo}>Demo event</span>
          <span>{editor && publishing ? "Venue editor" : "Organizer"}</span>
        </div>
      </header>
      <main id="workspace" ref={main} tabIndex={-1}>
        {notice && (
          <p role="status" className={styles.saved}>
            {notice}
          </p>
        )}
        {page === "Investigate" ? (
          <Suspense fallback={<p role="status">Loading sources…</p>}>
            {alert !== undefined ? (
              <AlertReview key={alert} id={alert} />
            ) : (
              <Investigations owner={owner} visitor={visitor} select={setVisitor} />
            )}
          </Suspense>
        ) : page === "Developers" ? (
          <Developers owner={owner} />
        ) : past ? (
          <History demo={owner.id} />
        ) : publishing ? (
          <>
            {" "}
            {!editor && <Events owner={owner} />}
            {partners.length > 1 && !editor && (
              <section className={styles.saved}>
                <h2>Verification publisher</h2>
                <div className={styles.options}>
                  {partners.map((p) => (
                    <button
                      type="button"
                      key={p.origin}
                      aria-pressed={partner === p}
                      onClick={() => {
                        selectPartner(p);
                        location.hash = "#workspace";
                      }}
                    >
                      Check {p.label}
                    </button>
                  ))}
                </div>
                <p>
                  Choose a publisher for the workspace. Editor tools below apply only to{" "}
                  {primary.label}.
                </p>
              </section>
            )}
            <Publishers
              owner={owner}
              onSave={onSave}
              onEditor={() => {
                if (location.hash === "#publishers") setEditor(true);
              }}
            />
          </>
        ) : (
          <SessionView
            partner={partner}
            key={partner.origin + savedRevision}
            owner={owner}
            visitor={visitor}
            setVisitor={setVisitor}
            onSave={onSave}
            onRefresh={(next) => {
              setOwner(next);
              setNotice("");
            }}
          />
        )}
      </main>
    </>
  );
}
