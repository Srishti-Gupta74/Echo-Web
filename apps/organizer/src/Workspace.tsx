import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Approval, calendarUrl, sites } from "../../publication";
import { openReader } from "./bridge";
import { checkRoom, type Outcome } from "./check";
import { Publishers, RoomChange } from "./Management";
import { venue } from "./networks";
import type { Provider } from "./provider";
import { timestamp } from "./publishing";
import { Settings } from "./Settings";
import type { ApprovedSession } from "./session";
import styles from "./Workspace.module.css";
import workshop from "./workshop.json";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

type State = Outcome | { kind: "idle" | "loading" };
type Observation = Extract<State, { kind: "observed" }>;

function headline(state: State) {
  switch (state.kind) {
    case "idle":
      return "The calendar hasn’t been checked.";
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
    case "observed": {
      const value = state.comparison;
      if (value.result === "unknown") return "The room couldn’t be verified.";
      return value.result === "matches" ? (
        <>
          The calendar matches <span>{value.event.room}.</span>
        </>
      ) : (
        <>
          The calendar still lists <span>{value.event.room}.</span>
        </>
      );
    }
  }
}

function CalendarRow({ room, state, source }: { room: string; state: State; source: string }) {
  const reading = state.kind === "observed" ? state.comparison : null;
  const status =
    reading?.result ??
    (state.kind === "unknown"
      ? "unknown"
      : state.kind === "loading"
        ? "checking"
        : "unchecked");
  const labels = {
    matches: "Matches",
    differs: "Differs",
    unknown: "Unknown",
    checking: "Checking",
    unchecked: "Unchecked",
  };
  return (
    <table aria-label="Calendar room comparison">
      <thead>
        <tr>
          <th scope="col">Publication</th>
          <th scope="col">Expected</th>
          <th scope="col">Observed</th>
          <th scope="col">Result</th>
          <th scope="col">Source</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">
            <span className={styles.publication}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect x="2" y="5" width="20" height="17" rx="2" />
                <path d="M7 2v6m10-6v6M2 10h20M6 14h2m3 0h2m3 0h2M6 18h2m3 0h2m3 0h2" />
              </svg>
              Calendar file
            </span>
          </th>
          <td data-label="Expected">
            <code>{room}</code>
          </td>

          <td data-label="Observed">
            {reading && reading.result !== "unknown" ? (
              <code className={reading.result === "differs" ? styles.highlight : undefined}>
                {reading.event.room}
              </code>
            ) : (
              "—"
            )}
          </td>
          <td data-label="Result">
            <span className={styles.status} data-result={status}>
              {labels[status]}
            </span>
          </td>
          <td data-label="Source">
            {reading ? (
              <a href={source} referrerPolicy="no-referrer">
                Download .ics <span aria-hidden="true">↗</span>
              </a>
            ) : (
              "—"
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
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
}: {
  owner: Approval;
  session: ApprovedSession;
  observation?: Observation | undefined;
}) {
  const source = calendarUrl(owner.id);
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
            <dt>Retrieved</dt>
            <dd>
              <code>{observation.at}</code>
            </dd>
            <dt>Source</dt>
            <dd>
              <a href={source} referrerPolicy="no-referrer">
                {source}
              </a>
            </dd>
            {observation.comparison.result !== "unknown" && (
              <>
                <dt>Event in file</dt>
                <dd>
                  <code>{observation.comparison.event.uid}</code>
                </dd>
                <dt>File interval</dt>
                <dd>
                  <code>
                    {observation.comparison.event.startUtc} –{" "}
                    {observation.comparison.event.endUtc}
                  </code>
                </dd>
                <dt>File location</dt>
                <dd>
                  <code>{observation.comparison.event.room}</code>
                </dd>
              </>
            )}
            <dt>Browser agents</dt>
            <dd>{observation.agents.join(" → ")}</dd>
            <ReaderLink demo={owner.id} />
            <dt>Scope</dt>
            <dd>
              Hosted calendar only. Personal calendars and the venue page were not checked.
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}

type Prompt = { goal: ApprovedSession; answer: (allow: boolean) => void };

function Consent({ prompt }: { prompt: Prompt }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="consent-title" onCancel={() => prompt.answer(false)}>
      <h2 id="consent-title">Allow Echo to contact the venue once?</h2>
      <p>
        Check the public calendar for {prompt.goal.title} against room{" "}
        <code>{prompt.goal.room}</code>.
      </p>
      <p>
        <strong>Demo venue</strong> · <code>{venue}</code>
      </p>
      <p>
        Echo will request the agent manifest, the {sites.network} network and{" "}
        {sites.calendar.slice(1)} for this demo. The venue receives these public file requests
        without your question, organizer record or credentials.
      </p>
      <div className={styles.actions}>
        <button type="button" onClick={() => prompt.answer(false)}>
          Decline
        </button>
        <button type="button" className={styles.primary} onClick={() => prompt.answer(true)}>
          Allow once
        </button>
      </div>
    </dialog>
  );
}

function SessionView({
  owner,
  onSave,
}: {
  owner: Approval;
  onSave: (next: Approval, message: string) => void;
}) {
  const session: ApprovedSession = {
    ...workshop,
    status: "approved",
    revision: owner.revision,
    room: owner.room,
  };
  const [visitor, setVisitor] = useState<Provider | null>(null);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const [question, setQuestion] = useState("");
  const observation = state.kind === "observed" ? state : undefined;
  const goal = "goal" in state ? state.goal : (prompt?.goal ?? session);
  const comparison = observation?.comparison;
  const error =
    state.kind === "unknown"
      ? state.reason
      : comparison?.result === "unknown"
        ? comparison.reason
        : null;
  async function start(text: string) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState({ kind: "loading" });
    setPrompt(null);
    const result = await checkRoom(
      text,
      (goal, signal) =>
        new Promise((resolve) => {
          const answer = (allow: boolean) => {
            signal.removeEventListener("abort", cancel);
            if (active.current === controller) setPrompt(null);
            resolve(allow);
          };
          const cancel = () => answer(false);
          signal.addEventListener("abort", cancel, { once: true });
          setPrompt({ goal, answer });
        }),
      controller.signal,
      visitor,
      owner.id,
    );
    if (!controller.signal.aborted) setState(result);
  }
  return (
    <>
      <p className={styles.context}>
        {goal.title}{" "}
        <span>
          Revision <code>{goal.revision}</code>
        </span>
        <RoomChange owner={owner} onSave={onSave} />
      </p>
      <h1 aria-live="polite">{headline(state)}</h1>
      <div className={styles.controls}>
        <p className={styles.room}>
          Approved room <code>{goal.room}</code>
          {observation && <span>Checked at {observation.at.slice(11, 19)} UTC</span>}
        </p>
        <button type="button" onClick={() => start("Check the workshop calendar.")}>
          <span aria-hidden="true">↻</span>{" "}
          {state.kind === "idle" ? "Check calendar" : "Check again"}
        </button>
      </div>
      <CalendarRow source={calendarUrl(owner.id)} room={goal.room} state={state} />
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
      {comparison && comparison.result === "differs" && (
        <section className={styles.notice}>
          <p>Calendar location</p>
          <code>
            {comparison.event.room} → {goal.room}
          </code>
          <p>Ask the venue editor to update the calendar.</p>
        </section>
      )}
      <Evidence owner={owner} session={goal} observation={observation} />
      <div className={styles.command}>
        <Settings
          current={visitor}
          select={(value) => {
            active.current?.abort();
            setVisitor(value);
            setState({ kind: "idle" });
          }}
        />
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (question.trim()) {
              start(question.trim());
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
      {prompt && <Consent prompt={prompt} />}
    </>
  );
}
export function Workspace({ initial }: { initial: Approval }) {
  const [owner, setOwner] = useState(initial);
  const [publishing, setPublishing] = useState(location.hash === "#publishers");
  const [editor, setEditor] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    function navigate() {
      setPublishing(location.hash === "#publishers");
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
      setPublishing(false);
      setEditor(false);
    }
    setOwner(next);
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
          <a href="#workspace" aria-current={!publishing ? "page" : undefined}>
            Workspace
          </a>
          <a href="#publishers" aria-current={publishing ? "page" : undefined}>
            Publishers
          </a>
          <span className={styles.demo}>Demo event</span>
          <span>{editor && publishing ? "Venue editor" : "Organizer"}</span>
        </div>
      </header>
      <main id="workspace">
        {notice && (
          <p role="status" className={styles.saved}>
            {notice}
          </p>
        )}
        {publishing ? (
          <Publishers
            owner={owner}
            onSave={onSave}
            onEditor={() => {
              if (location.hash === "#publishers") setEditor(true);
            }}
          />
        ) : (
          <SessionView key={owner.revision} owner={owner} onSave={onSave} />
        )}
      </main>
    </>
  );
}
