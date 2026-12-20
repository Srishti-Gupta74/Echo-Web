import type { ApprovedSession } from "./session";
import styles from "./Workspace.module.css";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function CalendarRow({ room }: { room: string }) {
  return (
    <table aria-label="Calendar room comparison">
      <thead>
        <tr>
          <th scope="col">Publication</th>
          <th scope="col">Expected</th>
          <th scope="col">Observed</th>
          <th scope="col">Result</th>
          <th scope="col">Source</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">
            <span className={styles.publication}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect x="2" y="5" width="20" height="17" rx="2" />
                <path d="M7 2v6m10-6v6M2 10h20M6 14h2m3 0h2m3 0h2M6 18h2m3 0h2m3 0h2" />
              </svg>
              Calendar file
            </span>
          </th>
          <td data-label="Expected">
            <code>{room}</code>
          </td>
          <td data-label="Observed">—</td>
          <td data-label="Result">
            <span className={styles.status}>Unchecked</span>
          </td>
          <td data-label="Source">—</td>
        </tr>
      </tbody>
    </table>
  );
}

function SessionView({ session }: { session: ApprovedSession }) {
  return (
    <>
      <p className={styles.context}>
        {session.title}{" "}
        <span>
          Revision <code>{session.revision}</code>
        </span>
      </p>
      <h1>The calendar hasn’t been checked.</h1>
      <p className={styles.room}>
        Approved room <code>{session.room}</code>
      </p>
      <CalendarRow room={session.room} />
      <details>
        <summary>Organizer session details</summary>
        <dl>
          <dt>Session UID</dt>
          <dd>
            <code>{session.uid}</code>
          </dd>
          <dt>Scheduled time</dt>
          <dd>
            {dateTime.formatRange(new Date(session.startUtc), new Date(session.endUtc))} UTC
          </dd>
        </dl>
      </details>
    </>
  );
}

export function Workspace({ session }: { session: ApprovedSession | null }) {
  return (
    <>
      <header>
        <div className={styles.bar}>
          <span className={styles.brand}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
              <path d="M0 1h24v5H0zm5 8.5h19v5H5zM0 18h24v5H0z" />
            </svg>
            Echo
          </span>
          <a href="#workspace" aria-current="page">
            Workspace
          </a>
          <span className={styles.demo}>Demo event</span>
          <span>Organizer</span>
        </div>
      </header>
      <main id="workspace">
        {session ? (
          <SessionView session={session} />
        ) : (
          <h1>No approved session is available.</h1>
        )}
      </main>
    </>
  );
}
