import { useLayoutEffect, useRef, useState } from "react";
import type { Approval } from "../../publication";
import { investigateSources, type Report, summary } from "./agent";
import { type Spec, source } from "./connections";
import css from "./Investigations.module.css";

function signature(report: Report) {
  if (report.results.some((r) => r.failure || r.skipped)) return undefined;
  return JSON.stringify(
    report.results
      .toSorted((a, b) => a.label.localeCompare(b.label))
      .map((r) => [
        r.label,
        r.findings
          .map((f) =>
            JSON.stringify([
              f.expected.uid,
              f.expected.eventUrl,
              f.expected.title,
              f.observed?.uid,
              f.observed?.eventUrl,
              f.reason,
              f.fields.map((field) => [
                field.name,
                f.expected[field.name],
                f.observed?.[field.name],
                field.result,
              ]),
            ]),
          )
          .sort(),
      ]),
  );
}
export function Monitor({
  report,
  items,
  owner,
  update,
  active,
  change,
}: {
  report: Report;
  items: Spec[];
  owner: Approval;
  update: (value: Report) => void;
  active: boolean;
  change: (value: boolean) => void;
}) {
  const [minutes, setMinutes] = useState(60);
  const [log, setLog] = useState<string[]>([]);
  const [alert, setAlert] = useState("");
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => controller.current?.abort(), []);
  const selected = items
    .map((spec, i) => source(spec, i, owner))
    .filter((s, i) => !i || report.plan.targets.includes(s.label));
  function watch() {
    const [reference, ...sources] = selected;
    if (!reference || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    const { signal } = abort;
    change(true);
    setAlert("");
    setLog([]);
    let lastComplete = signature(report);
    let interrupted = lastComplete === undefined;
    let timer: number;
    const record = (message: string) =>
      setLog((prev) =>
        [new Date().toISOString().slice(11, 19) + " UTC · " + message, ...prev].slice(0, 10),
      );
    const tick = async () => {
      if (signal.aborted) return;
      try {
        const fresh = await investigateSources(
          {
            sources,
            reference,
            goal: "",
            signal,
            decide: async () => {
              throw Error();
            },
            permit: async () => null,
            log: () => {},
          },
          report.plan,
        );
        if (signal.aborted) return;
        const now = signature(fresh);
        const counts = fresh.results.map(summary);
        const conflicts = counts.reduce((n, c) => n + c.conflicts, 0);
        const unknown = counts.reduce((n, c) => n + c.unknown, 0);
        const changed = lastComplete !== undefined && now !== lastComplete;
        let status = "No change";
        if (now === undefined) status = "Incomplete check";
        else if (changed) status = "Schedule changed";
        else if (interrupted) status = "Coverage restored";
        const message = `${status} · ${conflicts} conflict${conflicts === 1 ? "" : "s"} · ${unknown} unknown field${unknown === 1 ? "" : "s"}`;
        if (now === undefined || changed || interrupted) setAlert(message);
        record(message);
        interrupted = now === undefined;
        if (now !== undefined) lastComplete = now;
        update(fresh);
      } catch {
        if (signal.aborted) return;
        interrupted = true;
        const message = "Reference unavailable or changed. Showing the previous report.";
        record(message);
        setAlert(message);
      } finally {
        if (!signal.aborted) timer = window.setTimeout(tick, minutes * 60000);
      }
    };
    timer = window.setTimeout(tick, minutes * 60000);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }
  return (
    <div className={css.monitor}>
      <details open={active}>
        <summary>
          {active ? "Monitoring every " + minutes + " min" : "Monitor these sources"}
        </summary>
        <p>
          Repeat this exact plan while this view stays open. Each cycle reads the reference
          twice and each selected publication once. Local files stay fixed. No model calls or
          writes. Sleeping tabs can delay checks.
        </p>
        <ul>
          {selected.map((s) => (
            <li key={s.label}>
              {s.label} · {s.address}
            </li>
          ))}
        </ul>
        <div className={css.actions}>
          {active ? (
            <button
              type="button"
              onClick={() => {
                controller.current?.abort();
                controller.current = null;
                change(false);
                setAlert("");
              }}
            >
              Stop monitoring
            </button>
          ) : (
            <>
              <label>
                Check every{" "}
                <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  {[5, 15, 60, 360].map((n) => (
                    <option key={n} value={n}>
                      {n} min
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={watch}>
                Allow recurring reads
              </button>
            </>
          )}
        </div>
        {log.length > 0 && (
          <ol>
            {log.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        )}
      </details>
      {alert && (
        <div role="status" className={css.draft}>
          {alert}{" "}
          <button type="button" onClick={() => setAlert("")}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
