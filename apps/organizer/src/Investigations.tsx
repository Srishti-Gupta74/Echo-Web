import { useLayoutEffect, useRef, useState } from "react";
import { type Approval, sites } from "../../publication";
import { investigateSources, modelDecider, type Plan, type Report, type Source } from "./agent";
import { BackgroundMonitor } from "./BackgroundMonitor";
import { CorrectionReceipt, type Receipt } from "./CalendarCorrection";
import { initial, names, type Spec, source } from "./connections";
import { Findings } from "./Findings";
import css from "./Investigations.module.css";
import { Monitor } from "./Monitor";
import type { Clarification } from "./planner";
import type { Provider } from "./provider";
import { Settings } from "./Settings";
import { SourceEditor } from "./SourceEditor";
import { fieldNames } from "./schedule";
import { CheckError } from "./transport";
import styles from "./Workspace.module.css";

type Permission = {
  clarification: Clarification | undefined;
  goal: string;
  alternative: readonly string[] | undefined;
  otherSource: string | undefined;
  plan: Plan;
  reference: Source;
  sources: Source[];
  answer: (plan: Plan | null) => void;
};
function Consent({ request }: { request: Permission }) {
  const [targets, setTargets] = useState(request.plan.targets);
  const [fields, setFields] = useState(request.plan.fields);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="permission" onCancel={() => request.answer(null)}>
      <h2 id="permission">
        {request.clarification === "publications"
          ? "Which publications should I check?"
          : request.clarification === "fields"
            ? "Which fields should I compare?"
            : request.clarification
              ? "What should I compare?"
              : "Allow this investigation?"}
      </h2>
      <p>
        {request.clarification
          ? "I couldn't verify the scope of your request. Choose the publications and fields below. No sources have been read."
          : !request.goal
            ? "Select the publications and fields to check. This check makes no model calls."
            : "Review the model’s selections. Change the scope before allowing any reads."}
      </p>
      {request.goal && (
        <p>
          <b>Your request</b> · {request.goal}
        </p>
      )}
      {request.otherSource && (
        <p role="status" className={css.draft}>
          The models disagreed on publications. One suggested{" "}
          <b>{request.otherSource === "all" ? "all publications" : request.otherSource}</b>.
          Check the proposed selection before allowing access.
        </p>
      )}
      {request.alternative && (
        <p role="status" className={css.draft}>
          The checks suggested different scopes. One interpretation was{" "}
          <b>{request.alternative.join(", ")}</b>. The proposed comparison covers{" "}
          <b>{request.plan.fields.join(", ")}</b>. Review the checkboxes below.
        </p>
      )}
      <p>
        <b>Reference</b> · {request.reference.address}
      </p>
      <fieldset className={css.options}>
        <legend>Publications</legend>
        {request.sources.map((s) => (
          <label key={s.label}>
            <input
              type="checkbox"
              checked={targets.includes(s.label)}
              onChange={(e) =>
                setTargets(
                  e.target.checked
                    ? [...targets, s.label]
                    : targets.filter((v) => v !== s.label),
                )
              }
            />
            <span>
              <b>{s.label}</b> · {s.address}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className={css.options}>
        <legend>Fields to compare</legend>
        <div className={css.actions}>
          {fieldNames.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                checked={fields.includes(name)}
                onChange={(e) =>
                  setFields(
                    e.target.checked ? [...fields, name] : fields.filter((v) => v !== name),
                  )
                }
              />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <p>
        {request.reference.address.startsWith(names.sheet) &&
          request.sources.some((s) => s.address.startsWith(names.google)) && (
            <span>
              Check both start and end for schedule corrections. Check title to see Calendar
              UIDs for renames.{" "}
            </span>
          )}
        Echo reads the reference twice to detect changes and each selected publication once
        {!request.goal ? "." : ", with one retry if unavailable."}
      </p>
      <p>
        Public URLs are fetched by your local connector. Google requests use your connected
        account. No edits or messages will be sent.
      </p>
      <div className={css.actions}>
        <button type="button" onClick={() => request.answer(null)}>
          Decline
        </button>
        <button
          type="button"
          disabled={!targets.length || !fields.length}
          className={styles.primary}
          onClick={() => request.answer({ targets, fields })}
        >
          Allow this plan
        </button>
      </div>
    </dialog>
  );
}
export default function Investigations({
  owner,
  visitor,
  select,
}: {
  owner: Approval;
  visitor: Provider | null;
  select: (value: Provider | null) => void;
}) {
  const [items, setItems] = useState<Spec[]>([initial("workspace"), initial("web")]);
  const [goal, setGoal] = useState("");
  const [receipt, setReceipt] = useState<Receipt>();
  const [report, setReport] = useState<Report>();
  const [permission, setPermission] = useState<Permission>();
  const [activity, log] = useState<string[]>([]);
  const [watching, watch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => current.current?.abort(), []);
  function clear() {
    setReceipt(undefined);
    setReport(undefined);
    log([]);
    setError("");
  }
  function stop() {
    current.current?.abort();
    current.current = null;
    setPermission(undefined);
    setBusy(false);
    setError("Investigation stopped.");
  }
  async function start(manual = false) {
    const planner = manual ? null : visitor;
    if (busy || watching || (!manual && (!planner?.planning || !goal.trim()))) return;
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    setBusy(true);
    log([]);
    setError("");
    const began = performance.now();
    const trace = (line: string) => {
      if (!signal.aborted)
        log((prev) => [
          ...prev,
          "#" +
            (prev.length + 1) +
            " · " +
            ((performance.now() - began) / 1000).toFixed(1) +
            "s · " +
            line,
        ]);
    };
    try {
      const [reference, ...sources] = items.map((s, i) => source(s, i, owner));
      if (!reference) throw Error();
      trace(
        planner
          ? "Planning with " + new URL(planner.base).host
          : "Manual check · no model calls",
      );
      const requestGoal = manual ? "" : goal.trim();
      let alternative: readonly string[] | undefined;
      let otherSource: string | undefined;
      const result = await investigateSources({
        reference,
        sources,
        signal,
        goal: requestGoal,
        decide: planner
          ? modelDecider(planner, (line, other, otherLabel) => {
              if (other) alternative = other;
              if (otherLabel) otherSource = otherLabel;
              trace(line);
            })
          : null,
        log: trace,
        ...(report ? { previous: report } : {}),
        permit: (plan, limit, clarification) =>
          new Promise((resolve) => {
            const answer = (allow: Plan | null) => {
              limit.removeEventListener("abort", cancel);
              if (!signal.aborted) setPermission(undefined);
              resolve(allow);
            };
            const cancel = () => answer(null);
            if (limit.aborted) return cancel();
            limit.addEventListener("abort", cancel, { once: true });
            setPermission({
              goal: requestGoal,
              alternative,
              otherSource,
              plan,
              reference,
              sources,
              answer,
              clarification,
            });
          }),
      });
      if (!signal.aborted) {
        setReceipt(undefined);
        setReport(result);
        if (!manual) setGoal("");
      }
    } catch (e) {
      if (!signal.aborted)
        setError(
          e instanceof CheckError ||
            (e instanceof Error &&
              /^(Access declined|Specify the|The reference|Supply a complete|Investigation limit)/.test(
                e.message,
              ))
            ? e.message
            : "No verified report. Check the reference format, connector and model availability.",
        );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <div className={css.root}>
      <p className={css.eyebrow}>Cross-source verification</p>
      <h1>Investigate a schedule</h1>
      <p>
        Choose the trusted schedule and the publications attendees see. Echo will propose a plan
        before reading them.
      </p>

      {location.origin === sites.organizer && (
        <BackgroundMonitor
          disabled={busy || watching}
          review={(plan) => {
            clear();
            setItems([
              { ...initial("sheet"), value: plan.sheet, range: plan.range },
              { ...initial("google"), value: plan.calendar },
            ]);
            setGoal("Compare " + plan.fields.join(", ") + ".");
          }}
        />
      )}
      <fieldset disabled={busy || watching}>
        <div className={css.block}>
          {items.map((spec, i) => (
            <SourceEditor
              key={spec.id}
              spec={spec}
              index={i}
              update={(value) => {
                clear();
                setItems((list) => list.map((item, j) => (j === i ? value : item)));
              }}
              {...(i && items.length > 2
                ? {
                    remove: () => {
                      clear();
                      setItems(items.filter((_, j) => j !== i));
                    },
                  }
                : {})}
            />
          ))}
          <div className={css.actions}>
            {items.length < 6 && (
              <button
                type="button"
                onClick={() => {
                  clear();
                  setItems([...items, initial("calendar")]);
                }}
              >
                + Add publication
              </button>
            )}
            <button
              type="button"
              className={css.quiet}
              onClick={() => {
                clear();
                setItems([initial("web"), initial("calendar")]);
              }}
            >
              Use website as reference
            </button>
          </div>
          <details>
            <summary>Supported formats and privacy</summary>
            <p>
              Use direct public HTTPS URLs without private keys. Websites need structured event
              data or dated event listings. Choose conference JSON for a pretalx schedule
              export. Calendar subscriptions use HTTPS. ICS supports individual UTC, all-day and
              named time zone events with unambiguous local times. CSV and Sheets need a title
              header. Optional columns are uid, location, start, end and status. Use ISO dates
              or timestamps with offsets. A reference can contain up to 100 events. Use unique
              titles or shared IDs.
            </p>
            <p>
              Only your goal, source types and aggregate counts reach the model. Keep private
              details out of the goal. The local connector keeps Google evidence in memory for
              short-lived reviews.
            </p>
            <p>
              To correct an event, use Google Sheets as the reference and an explicit Google
              Calendar ID. Echo offers a separate review for confirmed, standalone events you
              organize without guests. Monitoring and model calls cannot edit events.
            </p>
            <p>
              Compare title to find Calendar UIDs. Add the matching <code>uid</code> to your
              Sheet before editing a title. For dates and times, compare both <code>start</code>{" "}
              and <code>end</code>. Format these columns as plain text. Use times with an offset
              such as <code>2030-05-15T09:00:00+05:30</code> or all-day dates with the day after
              the event as the end.
            </p>
          </details>
        </div>
      </fieldset>
      {!busy && !watching && (
        <Settings
          investigations
          current={visitor}
          select={(p) => {
            clear();
            select(p);
          }}
        />
      )}
      {!visitor?.planning && (
        <p>
          Choose a model for a planned investigation or select the sources and fields yourself.
        </p>
      )}
      {report && visitor?.planning && !busy && !watching && (
        <p>
          Ask about this report, draft corrections from its evidence or recheck affected
          sources. A new check replaces these results.
        </p>
      )}
      {!busy && !watching && (
        <button type="button" className={css.quiet} onClick={() => start(true)}>
          Check without a model
        </button>
      )}
      <form
        className={css.question}
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <label>
          {report ? "Follow up or start a new check" : "Investigation goal"}
          <input
            placeholder="Compare locations across all sources and draft corrections"
            maxLength={500}
            required
            disabled={busy || watching || !visitor?.planning}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>
        {busy ? (
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              stop();
            }}
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={watching || !visitor?.planning || !goal.trim()}
            className={styles.primary}
          >
            Investigate →
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{activity.at(-1)}</p>}
      {activity.length > 0 && (
        <details open={busy || !!error}>
          <summary>Activity · {activity.length} steps</summary>
          <ol>
            {activity.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </details>
      )}
      {report && !busy && !error && (
        <Monitor
          report={report}
          items={items}
          owner={owner}
          update={setReport}
          active={watching}
          change={watch}
        />
      )}
      {report && !busy && (
        <>
          {error && (
            <p className={css.draft}>
              Showing the previous report. These results were not refreshed.
            </p>
          )}
          <Findings
            key={report.checked}
            report={report}
            finish={
              watching || error
                ? undefined
                : (value) => {
                    setReceipt(value);
                    setReport(undefined);
                    log([]);
                  }
            }
          />
        </>
      )}
      {receipt && !busy && (
        <CorrectionReceipt
          receipt={receipt}
          update={(next) =>
            setReceipt((current) => (current?.operation === next.operation ? next : current))
          }
        />
      )}
      {permission && <Consent request={permission} />}
    </div>
  );
}
