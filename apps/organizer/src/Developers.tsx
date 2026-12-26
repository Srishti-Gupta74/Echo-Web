import { useRef, useState } from "react";
import { networkFor, partners } from "../../partners";
import { type Approval, scoped } from "../../publication";
import { type Comparison, compareCalendar } from "./calendar";
import { localText } from "./localFile";
import css from "./Management.module.css";
import styles from "./Workspace.module.css";
export function Developers({ owner }: { owner: Approval }) {
  return (
    <section className={css.panel}>
      <h1>Developers</h1>
      <p>
        Inspect the organizer’s browser network and the public session behind this demo. The
        coordinator asks the schedule agent for the approved room before it requests venue
        access.
      </p>
      <div className={css.links}>
        <a href="/agent-manifest.json" target="_blank" rel="noreferrer">
          Agent manifest ↗
        </a>
        <a href="/echo.json" target="_blank" rel="noreferrer">
          Organizer network ↗
        </a>
        <a href={scoped("/session.json", owner.id)} target="_blank" rel="noreferrer">
          Approved session ↗
        </a>
      </div>
      <Inspector owner={owner} />
      <h2>Publisher networks</h2>
      <p>
        Choose a publisher under Publishers. Echo uses the selected network name and reads the
        venue’s room catalog, public page and calendar after consent. The links above stay on
        this site.
      </p>
      <dl style={{ gridTemplateColumns: "1fr" }}>
        {partners.map((p) => (
          <div key={p.origin}>
            <dt>
              {p.label} · {p.access === "editor" ? "Editor review" : "Read only"}
            </dt>
            <dd>
              <code>{networkFor(p)}</code>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function Inspector({ owner }: { owner: Approval }) {
  const current = useRef(0);
  const [result, show] = useState<Comparison | null>(null);
  async function inspect(file: File) {
    const id = ++current.current;
    show(null);
    try {
      const bytes = await localText(file, 65536);
      if (id === current.current)
        show(
          compareCalendar(bytes, {
            ...owner.session,
            room: owner.room,
            status: "approved",
            revision: owner.revision,
          }),
        );
    } catch {
      if (id === current.current)
        show({ result: "unknown", reason: "Choose a readable UTF-8 calendar up to 64 KB." });
    }
  }
  return (
    <>
      <h2>Inspect a calendar file</h2>
      <p>
        Compare one downloaded file with the loaded approval for {owner.session.title}, revision{" "}
        {owner.revision}. This reads the exact location text without resolving aliases or
        checking live delivery.
      </p>
      <div className={styles.notice}>
        <label>
          Choose a local .ics file{" "}
          <input
            type="file"
            accept=".ics,text/calendar"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) inspect(file);
              event.target.value = "";
            }}
          />
        </label>
        <p>Stays in this tab. Nothing is uploaded or added to history.</p>
      </div>
      {result &&
        (result.result === "unknown" ? (
          <p role="alert">{result.reason}</p>
        ) : (
          <section role="status" className={styles.receipts}>
            <h3>
              {result.result === "matches" ? "Location text matches" : "Location text differs"}
            </h3>
            <p>
              Approved <code>{owner.room}</code> · File <code>{result.event.room}</code>
            </p>
            <p>
              Sequence {result.event.version} · Published {result.event.published}
            </p>
            <p>
              <code>{result.event.uid}</code>
            </p>
            <p>
              {result.event.startUtc} – {result.event.endUtc}
            </p>
          </section>
        ))}
    </>
  );
}
