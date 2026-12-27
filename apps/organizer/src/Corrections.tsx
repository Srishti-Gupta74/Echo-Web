import { useEffect, useRef, useState } from "react";
import type { Effect, Proposal } from "../../correction";
import { attribution } from "./attribution";
import type { Evidence } from "./decision";
import { type Entry, journal, latestDecision, lookup, pending } from "./journal";
import { openReview } from "./review";
import styles from "./Workspace.module.css";

function load(demo: string) {
  try {
    return journal(demo).read();
  } catch {
    return null;
  }
}
export function Corrections({
  enabled,
  demo,
  change,
  evidence,
  now,
  prepareVerification,
  checking,
  children,
}: {
  enabled: boolean;
  children: (button: React.ReactNode) => React.ReactNode;
  demo: string;
  change: Effect | null;
  evidence: Evidence | undefined;
  now: number;
  prepareVerification: () => () => void;
  checking: boolean;
}) {
  const [entries, setEntries] = useState(() => load(demo));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const refresh = () => setEntries(load(demo));
  useEffect(() => {
    const sync = () => setEntries(load(demo));
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      controller.current?.abort();
    };
  }, [demo]);
  async function begin(change: Effect) {
    const verify = prepareVerification();
    dialog.current?.close();
    setBusy(true);
    setNotice("Review the change in the venue window.");
    const active = new AbortController();
    controller.current = active;
    try {
      const prepared = await openReview(change, refresh, active.signal);
      if (!prepared) throw Error();
      if (!active.signal.aborted) {
        setNotice("");
        refresh();
        verify();
      }
    } catch {
      setNotice("Review unavailable. Allow pop-ups and check the latest publications.");
    } finally {
      setBusy(false);
    }
  }
  async function recover(review: Proposal) {
    const verify = prepareVerification();
    setBusy(true);
    setNotice("");
    const active = new AbortController();
    controller.current = active;
    try {
      const result = await lookup(review, active.signal);
      active.signal.throwIfAborted();
      journal(demo).save(review, "lookup", result);
      refresh();
    } catch {
      setNotice("Status unavailable. No publication was retried.");
    } finally {
      setBusy(false);
      if (!active.signal.aborted) verify();
    }
  }
  if (!enabled) return children(null);
  if (!entries)
    return (
      <>
        {children(null)}
        <p role="alert">
          Local review history is unavailable. Check with the venue before publishing.
        </p>
      </>
    );
  const blocked = entries.some(
    (entry) =>
      pending(entry) || (change && (latestDecision(entry)?.edition ?? 0) > change.version),
  );
  return (
    <>
      {children(
        change && !blocked && !busy && (
          <>
            <button
              type="button"
              className={styles.primary}
              onClick={() => dialog.current?.showModal()}
            >
              Review correction <span aria-hidden="true">→</span>
            </button>
            <dialog ref={dialog} aria-labelledby="review-title">
              <h2 id="review-title">Open the venue editor?</h2>
              <p>
                Calendar location{" "}
                <code>
                  {change.before} → {change.after}
                </code>
              </p>
              <p>
                Send this workshop’s ID, times, revision {change.revision}, room change, edition{" "}
                {change.version} and demo editor access to{" "}
                <code>{change.policy.destination}</code>. The venue will refresh the approval
                and ask you to decide in a separate window.
              </p>
              <p>
                After review, Echo will read the organizer and both public outputs once. Opening
                the editor leaves the file unchanged.
              </p>
              <div className={styles.actions}>
                <button type="button" onClick={() => dialog.current?.close()}>
                  Cancel
                </button>
                <button type="button" className={styles.primary} onClick={() => begin(change)}>
                  Continue as venue editor
                </button>
              </div>
            </dialog>
          </>
        ),
      )}
      {notice && <p role="status">{notice}</p>}
      {entries.length > 0 && (
        <section className={styles.receipts} aria-label="Venue decisions">
          {entries.map((entry, i) => (
            <Receipt
              key={entry.review.id}
              entry={entry}
              evidence={evidence}
              now={now}
              disabled={busy || checking}
              recover={recover}
              latest={i === 0}
            />
          ))}
        </section>
      )}
    </>
  );
}
function Receipt({
  entry,
  evidence,
  now,
  disabled,
  recover,
  latest,
}: {
  entry: Entry;
  evidence: Evidence | undefined;
  now: number;
  disabled: boolean;
  recover: (review: Proposal) => void;
  latest: boolean;
}) {
  const { review, reply, lookup } = entry;
  const result = latestDecision(entry);
  const state = result?.status ?? "unknown";
  const label = {
    unknown: "Decision unknown",
    committed: "Venue committed",
    review: "Awaiting decision",
    declined: "Editor declined",
    expired: "Review expired",
    stale: "Review blocked by a change",
  }[state];
  return (
    <details open={latest || pending(entry)}>
      <summary>
        {label} · Calendar {review.change.before} → {review.change.after}
      </summary>
      <p>
        Request {review.id.slice(0, 8)} · Revision {review.change.revision} · Edition{" "}
        {review.change.version}
        {result?.edition ? ` → ${result.edition}` : ""}
      </p>
      <p>
        Reply {reply?.status ?? "unconfirmed"} · Status lookup {lookup?.status ?? "unconfirmed"}
      </p>
      <p>{attribution(entry, evidence, now)}</p>
      {pending(entry) && (
        <>
          <p>
            Check the venue’s status and both public outputs. This never repeats a release. An
            unanswered review expires after two minutes.
          </p>
          <button type="button" disabled={disabled} onClick={() => recover(review)}>
            Check status and publications
          </button>
        </>
      )}
    </details>
  );
}
