import { useEffect, useState } from "react";
import { primary } from "../../partners";
import { Corrections } from "./Corrections";
import { evaluate, maxAge, propose } from "./decision";
import type { Investigation } from "./investigate";
import { Results, Sources } from "./Results";
import styles from "./Workspace.module.css";

export function InvestigationView({
  run,
  demo,
  running,
  allowReview,
  prepareVerification,
}: {
  run: Investigation;
  demo: string;
  running: boolean;
  allowReview: boolean;
  prepareVerification: () => () => void;
}) {
  const [clock, tick] = useState(Date.now);
  const now = Math.max(clock, Date.now());
  useEffect(() => {
    const deadlines = run.findings.flatMap(({ evidence }) =>
      evidence.readings.flatMap((r) => [
        r.at + maxAge,
        Date.parse(evidence.policy?.[r.channel] ?? ""),
      ]),
    );
    const next = Math.min(...deadlines.filter((d) => d > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick(Date.now()), next - Date.now() + 10);
    return () => clearTimeout(timer);
  }, [run.findings, now]);
  return (
    <section className={styles.investigation} aria-label="AI investigation">
      <p role="status">{running ? run.events.at(-1)?.text : run.status}</p>
      {run.plan && <p>Planned sources · {run.plan.join(", ")}</p>}
      {run.explanation && <p>{run.explanation}</p>}
      {run.failure && (
        <p role="alert" className={styles.notice}>
          {run.failure} No automatic fallback. You can start a separate check.
        </p>
      )}
      {run.approval && (
        <p>
          Organizer · {run.approval.room} · Revision {run.approval.revision}
        </p>
      )}
      <details open={running || !run.findings.length}>
        <summary>
          Activity · {run.model} · {run.calls} model {run.calls === 1 ? "turn" : "turns"}
        </summary>
        <ol>
          {run.events.map((e) => (
            <li key={e.ms + "-" + e.text}>
              <code>{(e.ms / 1000).toFixed(1)}s</code> {e.text}
            </li>
          ))}
        </ol>
      </details>
      {run.findings.map(({ partner, evidence, saved }) => {
        const { rows } = evaluate(
          evidence.latest && run.approval && run.approval.revision > evidence.latest.revision
            ? { ...evidence, latest: run.approval }
            : evidence,
          now,
        );
        const current = run.approval?.revision === evidence.goal.revision;
        const suggestion =
          allowReview && !running && !run.failure && current && run.proposal === evidence
            ? propose(evidence, demo, now)
            : null;
        return (
          <section key={partner.origin + evidence.scope}>
            <h2>
              {partner.label} · {partner === primary ? "Editor review" : "Read only"}
            </h2>
            <p>
              Revision {evidence.goal.revision} ·{" "}
              {new Date(evidence.completed).toISOString().slice(11, 19)} UTC ·{" "}
              {evidence.scope === "both" ? "Page and calendar" : evidence.scope + " only"}
            </p>
            {!saved && <p role="alert">This observation could not be saved.</p>}
            <Corrections
              enabled={partner === primary}
              demo={demo}
              evidence={evidence}
              change={suggestion}
              now={now}
              checking={running}
              prepareVerification={prepareVerification}
            >
              {(button) => (
                <Results
                  partner={partner}
                  review={button}
                  rows={rows}
                  room={evidence.goal.room}
                  scope={evidence.scope}
                  status="unchecked"
                />
              )}
            </Corrections>
            <details>
              <summary>Inspect {partner.label} evidence</summary>
              <dl>
                <Sources rows={rows} />
              </dl>
            </details>
          </section>
        );
      })}
    </section>
  );
}
