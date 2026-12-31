import { useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { type Editable, edit, editable } from "./calendarEdits";
import { correction } from "./connections";
import css from "./Investigations.module.css";
import styles from "./Workspace.module.css";

const preview = z.object({
  operation: z.uuidv4(),
  expires: z.number(),
  url: z.url().refine((value) => new URL(value).origin === "https://accounts.google.com"),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  changes: z.array(edit).min(1).max(4),
  uid: z.string(),
  row: z.string(),
  event: z.string(),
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
    "Echo stopped before writing. The evidence changed, expired or could not be confirmed. Run a new comparison.",
  denied: "Google refused the update. Check the calendar owner and edit permission.",
};
const outcome = z.object({
  status: z.enum([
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
export type Receipt = z.infer<typeof details> & z.infer<typeof outcome>;
async function submit(
  action: "approve" | "verify",
  source: z.infer<typeof details>,
): Promise<Receipt> {
  const preview = details.parse(source);
  try {
    const result = outcome.parse(await correction({ action, operation: preview.operation }));
    return { ...preview, ...result };
  } catch {
    return { ...preview, status: "unknown" };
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
  changes: Preview["changes"];
  observations?: Receipt["observations"];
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
  const { status, title, changes, operation, calendar, observations, at, acknowledged } =
    receipt;
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  return (
    <section className={css.block} aria-label="Calendar correction result">
      <h2 ref={heading} tabIndex={-1}>
        {changes.find((c) => c.name === "title")?.to ?? title} · Calendar review
      </h2>
      <p role="status">
        <strong>{busy ? "Reading Calendar and Sheets again…" : messages[status]}</strong>
      </p>
      <Changes changes={changes} observations={observations} />
      {at && <p>Read back · {new Date(at).toISOString()}</p>}
      {acknowledged !== undefined && (
        <p>
          {acknowledged
            ? "Google acknowledged the update."
            : "No successful update response was received."}
        </p>
      )}
      <p>Calendar · {calendar}</p>
      <p>
        Operation · <code>{operation}</code>
      </p>
      {["unknown", "observed", "different"].includes(status) && (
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
  index,
  fields,
  finish,
}: {
  sheet: string;
  calendar: string;
  index: number;
  fields: Editable[];
  finish: (receipt: Receipt) => void;
}) {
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
      setPlan(
        preview.parse(await correction({ action: "review", sheet, calendar, index, fields })),
      );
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
    <div className={css.actions}>
      <button type="button" disabled={busy || !!plan} onClick={review}>
        Review Calendar correction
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
          <h2 id={"edit-" + plan.operation}>Update this Calendar event?</h2>
          <p>
            <b>{plan.title}</b>
            <br />
            {plan.start} – {plan.end}
          </p>
          <Changes changes={plan.changes} />
          <p>
            Calendar · {plan.calendar}
            <br />
            Event · {plan.event}
            <br />
            UID · {plan.uid}
          </p>
          <p>
            Sheet · {plan.sheet}
            <br />
            {plan.range} · {plan.row}
          </p>
          <p>
            Echo will recheck both sources, apply the changes above and save a private operation
            ID on the event, then read Calendar and Sheets again.
          </p>
          <p>
            Operation · <code>{plan.operation}</code>
          </p>
          <p>
            Google grants permission to view, create, edit and delete events on calendars you
            own. Echo uses the edit token once for this correction. Sign in with the calendar
            owner account.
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
                  {plan.changes.length === 1 && plan.changes[0]?.name === "location"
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
