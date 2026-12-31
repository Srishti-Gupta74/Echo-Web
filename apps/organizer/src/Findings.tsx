import { type Report, summary } from "./agent";
import { CalendarCorrection, type Receipt } from "./CalendarCorrection";
import { calendarEdits } from "./calendarEdits";
import css from "./Investigations.module.css";
export function Findings({
  report,
  finish,
}: {
  report: Report;
  finish?: ((receipt: Receipt) => void) | undefined;
}) {
  const counts = report.results.map(summary);
  const conflicts = counts.reduce((n, r) => n + r.conflicts, 0);
  const unknown = counts.reduce((n, r) => n + r.unknown, 0);
  const incomplete = counts.filter((r) => r.skipped || r.failed).length;
  return (
    <section aria-label="Schedule evidence">
      {report.interrupted && (
        <p role="alert" className={css.draft}>
          The planner stopped early. Echo confirmed the reference and kept the evidence it
          collected. Check coverage below before using these results.
        </p>
      )}
      <h2>
        {conflicts
          ? conflicts + " field " + (conflicts === 1 ? "conflict" : "conflicts")
          : incomplete || unknown
            ? "Some details could not be verified"
            : "Checked fields agree"}
      </h2>
      <p>
        {report.reference.rows.length} reference events · {unknown} unknown fields ·{" "}
        {incomplete} incomplete sources ·{" "}
        {new Date(report.checked).toISOString().slice(0, 19).replace("T", " ")} UTC
      </p>
      <p>
        Showing {report.view} · {report.plan.fields.join(", ")}
      </p>
      {report.results.map((result) => {
        const visible = result.findings.filter(
          (f) =>
            report.view === "all" ||
            f.fields.some(
              (field) =>
                field.result === (report.view === "conflicts" ? "conflict" : "unknown"),
            ),
        );
        const proof = result.proof;
        const choices = visible.flatMap((finding) => {
          const { expected, observed } = finding;
          if (
            !observed?.uid ||
            proof?.kind !== "calendar" ||
            !proof.eligible.includes(observed.evidence)
          )
            return [];
          const edits = calendarEdits(finding);
          return edits.length
            ? [
                {
                  index: report.reference.rows.indexOf(expected),
                  edits,
                  uid: observed.uid,
                  title: expected.title,
                  row: expected.evidence,
                },
              ]
            : [];
        });
        return (
          <div className={css.block} key={result.label}>
            <h3>
              {result.label} ·{" "}
              {result.at === null
                ? "No read attempted"
                : new Date(result.at).toISOString().slice(11, 19) + " UTC"}
            </h3>
            {result.failure ? (
              <p>{result.failure}. No verdict.</p>
            ) : (
              <>
                {result.skipped > 0 && (
                  <p>{result.skipped} unsupported entries skipped. Coverage is incomplete.</p>
                )}
                {result.calendarKeys && (
                  <details>
                    <summary>Find event UIDs for Google Sheets</summary>
                    <p>
                      Match the event and date, then copy its UID into the <code>uid</code>{" "}
                      column in your Sheet. Keep this identifier when renaming an event. Run a
                      fresh comparison after updating the Sheet.
                    </p>
                    {result.calendarKeys.map(({ title, start, uid }) => (
                      <p key={JSON.stringify([title, start, uid])}>
                        <b>{title}</b> · {start}
                        <br />
                        <code>{uid}</code>
                      </p>
                    ))}
                  </details>
                )}
                {!visible.length && <p>No rows in this view.</p>}
                {visible.map((finding) => {
                  const { observed, expected, fields, reason } = finding;
                  return (
                    <div className={css.item} key={JSON.stringify(expected)}>
                      <strong>{expected.title}</strong>
                      <p>
                        {expected.evidence} · {observed?.evidence ?? reason}
                        {observed &&
                          (expected.uid && expected.uid === observed.uid
                            ? " · Shared ID"
                            : expected.eventUrl && expected.eventUrl === observed.eventUrl
                              ? " · Shared event link"
                              : " · Unique title")}
                      </p>
                      {fields.map(({ name, result }) => (
                        <div key={name} className={css.field} data-state={result}>
                          <b>{name}</b>
                          <span>
                            Expected <code>{expected[name] ?? "—"}</code>
                          </span>
                          <span>
                            Observed <code>{observed?.[name] ?? "—"}</code>
                          </span>
                          <strong>{result}</strong>
                        </div>
                      ))}
                      {report.draft && fields.some((f) => f.result === "conflict") && (
                        <div className={css.draft}>
                          <b>Correction draft · unsent</b>
                          {fields
                            .filter((f) => f.result === "conflict")
                            .map(({ name }) => (
                              <p key={name}>
                                Please update {name} for {expected.title} from{" "}
                                {observed?.[name]} to {expected[name]}.
                              </p>
                            ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {finish &&
                  !report.interrupted &&
                  report.reference.proof?.kind === "sheet" &&
                  proof?.kind === "calendar" &&
                  choices.length > 0 && (
                    <CalendarCorrection
                      key={proof.id + report.view}
                      choices={choices}
                      sheet={report.reference.proof.id}
                      calendar={proof.id}
                      finish={finish}
                    />
                  )}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
