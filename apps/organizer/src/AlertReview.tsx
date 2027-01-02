import { useEffect, useState } from "react";
import { z } from "zod";
import type { AlertReview as Evidence } from "./background";
import { CalendarCorrection, CorrectionReceipt, type Receipt } from "./CalendarCorrection";
import { monitorStorage, openAlert } from "./connections";
import css from "./Investigations.module.css";

export default function AlertReview({ id }: { id: string }) {
  const [receipt, setReceipt] = useState<Receipt>();
  const [evidence, setEvidence] = useState<Evidence>();
  const [error, setError] = useState("");
  const [request, retry] = useState({ id });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (!z.uuidv4().safeParse(request.id).success) {
          setError("This notification link is invalid.");
          return;
        }
        if (!localStorage.getItem(monitorStorage)) {
          setError(
            "Open this link in the browser profile that started monitoring. This profile has no saved monitor.",
          );
          return;
        }
        const result = await openAlert(request.id, controller.signal);
        if (!controller.signal.aborted) setEvidence(result);
      } catch {
        if (!controller.signal.aborted)
          setError(
            "Could not verify this alert. Check the local connector and your monitor. If a check is running, try again when it finishes.",
          );
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);
  const review = evidence?.review;
  return (
    <div className={css.root}>
      <p className={css.eyebrow}>Background monitoring</p>
      <h1>{receipt ? "Calendar correction" : "Review schedule differences"}</h1>
      {receipt ? (
        <CorrectionReceipt receipt={receipt} update={setReceipt} />
      ) : (
        <>
          {error ? (
            <p role="alert">{error}</p>
          ) : !evidence ? (
            <p role="status">Checking the alert against Google Sheets and Calendar…</p>
          ) : !evidence.differences.length ? (
            <p role="status">
              No current differences match this alert. The data may have changed, or the alert
              may belong to another monitor. No edit was sent.
            </p>
          ) : (
            <>
              <p>
                Checked {new Date(evidence.at).toLocaleString()} · Only differences from this
                alert are shown.
              </p>
              <section className={css.block} aria-label="Alert differences">
                {evidence.differences.map((d) => (
                  <div key={d.row + d.name} className={css.item}>
                    <h3>
                      {d.title} · {d.row}
                    </h3>
                    <div className={css.field} data-state="conflict">
                      <b>{d.name}</b>
                      <span>
                        Calendar <bdi>{d.observed}</bdi>
                      </span>
                      <span>
                        Sheet <bdi>{d.expected}</bdi>
                      </span>
                      <strong>Differs</strong>
                    </div>
                    {!review?.choices.some(
                      (c) => c.row === d.row && c.edits.some((e) => e.name === d.name),
                    ) && <p>This field needs manual review.</p>}
                  </div>
                ))}
                {review && (
                  <>
                    <p>
                      Review the proposed changes, authorize Calendar edits with Google, then
                      approve in Echo. Opening this alert sends no edits.
                    </p>
                    <CalendarCorrection {...review} finish={setReceipt} />
                  </>
                )}
              </section>
            </>
          )}
          {(error || evidence) && (
            <button
              type="button"
              className={css.quiet}
              onClick={() => {
                setError("");
                setEvidence(undefined);
                retry({ id });
              }}
            >
              Recheck alert
            </button>
          )}
        </>
      )}
      <p>
        <a href="#investigate">Back to Investigate</a>
      </p>
    </div>
  );
}
