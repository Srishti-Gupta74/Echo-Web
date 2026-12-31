import { useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { type Edit, type Editable, edit, editable, maxReviewEvents } from "./calendarEdits";
import { correction } from "./connections";
import css from "./Investigations.module.css";
import styles from "./Workspace.module.css";

const eventPlan = z.object({
  title: z.string(),
  start: z.string(),
  end: z.string(),
  changes: z.array(edit).min(1).max(4),
  uid: z.string(),
  row: z.string(),
  event: z.string(),
});
const preview = z.object({
  operation: z.uuidv4(),
  expires: z.number(),
  url: z.url().refine((value) => new URL(value).origin === "https://accounts.google.com"),
  events: z.array(eventPlan).min(1).max(maxReviewEvents),
  calendar: z.string(),
  sheet: z.string(),
  range: z.string(),
});
const messages = {
  verified:
    "Verified in Google Calendar. All reviewed values match the Sheet and the event carries this operation ID.",
  observed:
    "The reviewed values match the Sheet. Echo could not attribute the change to this operation.",
  different: "One or more reviewed values still differ.",
  unknown: "Verification incomplete. Check again before considering another edit.",
  stale: "Google rejected the edit because the event changed. Run a new comparison.",
  blocked:
    "No edit sent for this event. The checks failed or the batch stopped early. Run a new comparison.",
  limited: "Google rate-limited this edit. Wait before running a new comparison.",
  denied: "Google refused the update. Check the calendar owner and edit permission.",
};
const outcome = z.object({
  event: z.string(),
  status: z.enum([
    "limited",
    "verified",
    "observed",
    "different",
    "unknown",
    "stale",
    "blocked",
    "denied",
  ]),
  at: z.number().optional(),
  observations: z.array(z.object({ name: editable, value: z.string().nullable() })).optional(),
  acknowledged: z.boolean().optional(),
});
type Preview = z.infer<typeof preview>;
const details = preview.omit({ url: true, expires: true });
type Outcome = z.infer<typeof outcome>;
export type Receipt = z.infer<typeof details> & { results: Outcome[] };
async function submit(
  action: "approve" | "verify",
  source: z.infer<typeof details>,
): Promise<Receipt> {
  const preview = details.parse(source);
  try {
    const { results } = z
      .object({ results: z.array(outcome).max(maxReviewEvents) })
      .parse(await correction({ action, operation: preview.operation }));
    if (
      results.length !== preview.events.length ||
      results.some((r, i) => preview.events[i]?.event !== r.event)
    )
      throw Error();
    return { ...preview, results };
  } catch {
    return {
      ...preview,
      results: preview.events.map(({ event }) => ({ event, status: "unknown" })),
    };
  }
}
const labels = { title: "Title", start: "Start", end: "End", location: "Location" };
function display(name: Editable, value: string) {
  if (name !== "start" && name !== "end") return value;
  if (value.length === 10) return value + (name === "end" ? " (exclusive)" : " (all day)");
  return (
    new Intl.DateTimeFormat(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "shortOffset",
    }).format(new Date(value)) +
    " · " +
    value
  );
}
function Changes({
  changes,
  observations,
}: {
  changes: z.infer<typeof eventPlan>["changes"];
  observations?: Outcome["observations"];
}) {
  return (
    <div className={observations ? undefined : css.draft}>
      {changes.map(({ name, from, to }) => {
        const seen = observations?.find((o) => o.name === name);
        return (
          <p key={name}>
            <b>{labels[name]}</b>
            <br />
            <bdi>{display(name, from)}</bdi>
            {from === to ? (
              " (unchanged)"
            ) : (
              <>
                {" "}
                →{" "}
                <strong>
                  <bdi>{display(name, to)}</bdi>
                </strong>
              </>
            )}
            {seen && (
              <>
                <br />
                Observed · <bdi>{seen.value ? display(name, seen.value) : "Missing"}</bdi> ·{" "}
                <b>{seen.value === to ? "Match" : "Differs"}</b>
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}
export function CorrectionReceipt({
  receipt,
  update,
}: {
  receipt: Receipt;
  update: (value: Receipt) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { events, results, operation, calendar } = receipt;
  const verified = results.filter((r) => r.status === "verified").length;
  const summary =
    events.length === 1
      ? messages[results[0]?.status ?? "unknown"]
      : verified + " of " + events.length + " events verified in Google Calendar.";
  const retry = results.some((r) => ["unknown", "observed", "different"].includes(r.status));
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  return (
    <section className={css.block} aria-label="Calendar correction result">
      <h2 ref={heading} tabIndex={-1}>
        Calendar review · {events.length === 1 ? events[0]?.title : events.length + " events"}
      </h2>
      <p role="status">
        <strong>{busy ? "Reading Calendar and Sheets again…" : summary}</strong>
      </p>
      {events.map(({ event, row, title, changes }, index) => {
        const result = results[index];
        if (!result) return null;
        const { status, at, acknowledged, observations } = result;
        return (
          <div className={css.item} key={event}>
            <h3>
              {row} · {title}
            </h3>
            {events.length > 1 && (
              <p>
                <strong>{messages[status]}</strong>
              </p>
            )}
            <Changes changes={changes} observations={observations} />
            {at && <p>Read back · {new Date(at).toISOString()}</p>}
            {acknowledged !== undefined && (
              <p>
                {acknowledged
                  ? "Google acknowledged the update."
                  : "No successful update response was received."}
              </p>
            )}
          </div>
        );
      })}
      <p>Calendar · {calendar}</p>
      <p>
        Operation · <code>{operation}</code>
      </p>
      {retry && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            update(await submit("verify", receipt));
            setBusy(false);
          }}
        >
          Verify again without editing
        </button>
      )}
      <p>Run a new comparison to check the rest of the schedule.</p>
    </section>
  );
}
export function CalendarCorrection({
  sheet,
  calendar,
  choices,
  finish,
}: {
  sheet: string;
  calendar: string;
  choices: { index: number; edits: Edit[]; uid: string; title: string; row: string }[];
  finish: (receipt: Receipt) => void;
}) {
  const multiple = choices.length > 1;
  const [selected, select] = useState<number[]>([]);
  const selections = choices.filter((c) => !multiple || selected.includes(c.index));
  const [plan, setPlan] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [expired, setExpired] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!plan) return;
    const dialog = ref.current;
    dialog?.showModal();
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, plan.expires - Date.now()),
    );
    return () => {
      window.clearTimeout(timer);
      dialog?.close();
    };
  }, [plan]);
  async function review() {
    setBusy(true);
    setReady(false);
    setExpired(false);
    setNotice("");
    try {
      const rows = selections.map(({ index, edits }) => ({
        index,
        fields: edits.map((e) => e.name),
      }));
      const review = preview.parse(
        await correction({ action: "review", sheet, calendar, selections: rows }),
      );
      if (
        review.events.length !== selections.length ||
        review.events.some(({ uid, row, changes }, i) => {
          const choice = selections[i];
          return (
            !choice ||
            choice.uid !== uid ||
            choice.row !== row ||
            JSON.stringify(choice.edits) !== JSON.stringify(changes)
          );
        })
      ) {
        await correction({ action: "cancel", operation: review.operation });
        throw Error();
      }
      setPlan(review);
    } catch {
      setNotice(
        "Review unavailable. Check your Google connections and run a fresh comparison.",
      );
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    if (!plan || sending || busy) return;
    setPlan(undefined);
    setNotice("");
    void correction({ action: "cancel", operation: plan.operation }).catch(() => {});
  }
  return (
    <div>
      {multiple && (
        <fieldset className={css.options} disabled={busy || !!plan}>
          <legend>Choose Calendar events to correct</legend>
          <p>Select up to {maxReviewEvents} eligible events for one approval.</p>
          <div className={css.actions}>
            {choices.length <= maxReviewEvents && (
              <button type="button" onClick={() => select(choices.map((c) => c.index))}>
                Select all eligible events
              </button>
            )}
            <button type="button" disabled={!selected.length} onClick={() => select([])}>
              Clear selection
            </button>
          </div>
          {choices.map(({ index, row, title, edits }) => (
            <label key={index}>
              <input
                type="checkbox"
                checked={selected.includes(index)}
                disabled={selected.length >= maxReviewEvents && !selected.includes(index)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...selected, index]
                      : selected.filter((n) => n !== index),
                  )
                }
              />
              <span>
                <b>
                  {row} · {title}
                </b>{" "}
                · {edits.map((edit) => edit.name).join(", ")}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <button
        type="button"
        className={styles.primary}
        disabled={busy || !!plan || !selections.length}
        onClick={review}
      >
        {multiple
          ? "Review selected events (" + selections.length + ")"
          : "Review Calendar correction"}
      </button>
      {!plan && notice && <p role="alert">{notice}</p>}
      {plan && (
        <dialog
          ref={ref}
          aria-labelledby={"edit-" + plan.operation}
          onCancel={(e) => {
            e.preventDefault();
            cancel();
          }}
        >
          <h2 id={"edit-" + plan.operation}>
            {plan.events.length === 1
              ? "Update this Calendar event?"
              : "Update " + plan.events.length + " Calendar events?"}
          </h2>
          <p>
            Calendar · {plan.calendar}
            <br />
            Sheet · {plan.sheet} · {plan.range}
          </p>
          {plan.events.length > 1 && (
            <p>
              Google saves each event separately. Some edits can succeed even if others fail.
              Successful edits stay in place.
            </p>
          )}
          {plan.events.map((item) => (
            <div className={css.item} key={item.event}>
              <h3>
                {item.row} · {item.title}
              </h3>
              <p>
                {item.start} – {item.end}
              </p>
              <Changes changes={item.changes} />
              <details>
                <summary>Event identifiers</summary>
                <p>
                  Event · {item.event}
                  <br />
                  UID · {item.uid}
                </p>
              </details>
            </div>
          ))}
          <p>
            Echo rechecks the selected events, sends only the reviewed changes with a private
            operation ID and verifies each update against Sheets.
          </p>
          <p>
            Operation · <code>{plan.operation}</code>
          </p>
          <p>
            Google grants permission to view, create, edit and delete events on calendars you
            own. Echo uses the edit token only for this review. Sign in with the calendar owner
            account.
          </p>
          {sending ? (
            <p role="status">Checking, updating and verifying… Keep this tab open.</p>
          ) : expired ? (
            <p role="alert">Review expired. Close and review again.</p>
          ) : (
            <>
              <p>Expires at {new Date(plan.expires).toLocaleTimeString()}</p>
              {!ready && (
                <a href={plan.url} target="_blank" rel="noreferrer">
                  Authorize Calendar edits with Google ↗
                </a>
              )}
              {notice && <p role="status">{notice}</p>}
            </>
          )}
          <div className={css.actions}>
            <button type="button" disabled={sending || busy} onClick={cancel}>
              Cancel
            </button>
            {!expired &&
              !sending &&
              (ready ? (
                <button
                  type="button"
                  className={styles.primary}
                  onClick={async () => {
                    if (Date.now() >= plan.expires) {
                      setExpired(true);
                      return;
                    }
                    setSending(true);
                    finish(await submit("approve", plan));
                  }}
                >
                  {plan.events.length > 1
                    ? "Approve and update " + plan.events.length + " events"
                    : plan.events[0]?.changes.length === 1 &&
                        plan.events[0]?.changes[0]?.name === "location"
                      ? "Approve and update location"
                      : "Approve and update event"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = z
                        .object({ ready: z.boolean() })
                        .parse(
                          await correction({ action: "ready", operation: plan.operation }),
                        );
                      setReady(result.ready);
                      setNotice(
                        result.ready
                          ? "Permission connected. No edit sent yet."
                          : "Finish Google sign-in, then check again.",
                      );
                    } catch {
                      setNotice("Permission unavailable. Cancel and start a fresh review.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Check edit permission
                </button>
              ))}
          </div>
        </dialog>
      )}
    </div>
  );
}
