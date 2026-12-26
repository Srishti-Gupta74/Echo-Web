import { networkFor, partners } from "../../partners";
import { type Approval, scoped } from "../../publication";
import css from "./Management.module.css";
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
