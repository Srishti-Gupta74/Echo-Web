import { Fragment } from "react";
import type { Partner } from "../../partners";
import type { Channel } from "../../publication";
import { type Result, type Row, type Scope, targets } from "./decision";
import styles from "./Workspace.module.css";

const names = { page: "Venue page", calendar: "Calendar file" };
const labels = {
  matches: "Matches",
  differs: "Differs",
  unknown: "Unknown",
  superseded: "Superseded",
  pending: "Pending",
  unchecked: "Unchecked",
  checking: "Checking",
};

export function summary(rows: Row[], room: string) {
  if (!rows.length) return "The publications haven’t been checked.";
  const different = rows.filter((row) => row.result === "differs");
  const pending = rows.some((row) => row.result === "pending");
  const missing = rows.some((row) => row.result === "unknown");
  if (rows.some((row) => row.result === "superseded")) return "The approved revision changed.";
  if (different.length === 2) return "Both publications differ.";
  if (different.length) {
    const value = different[0]?.event?.room;
    if (pending) return "One differs. One release is pending.";
    if (missing) return "One differs. One is unverified.";
    return rows.length === 1
      ? `The calendar still lists ${value}.`
      : `One publication still lists ${value}.`;
  }
  if (pending) return missing ? "One pending. One unverified." : "A publication is pending.";
  if (missing)
    return rows.length === 2 && rows.some((r) => r.result === "matches")
      ? "One publication is unverified."
      : "The room couldn’t be verified.";
  return rows.length === 2
    ? `Both publications match ${room}.`
    : `The calendar matches ${room}.`;
}

function Icon({ channel }: { channel: Channel }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <rect
        x="2"
        y={channel === "page" ? 3 : 5}
        width="20"
        height={channel === "page" ? 18 : 16}
        rx="2"
      />
      {channel === "page" ? (
        <path d="M2 8h20M4 5.5h1m1 0h1m1 0h1" />
      ) : (
        <path d="M7 2v6m10-6v6M2 10h20M6 14h2m3 0h2m3 0h2M6 17h2m3 0h2" />
      )}
    </svg>
  );
}

type Status = Result | "unchecked" | "checking";
export function Results({
  partner,
  review,
  room,
  scope,
  rows,
  status,
}: {
  review: React.ReactNode;
  partner: Partner;
  room: string;
  scope: Scope;
  rows: Row[];
  status: Status;
}) {
  const changes = rows.filter((r) => r.result === "differs");
  return (
    <>
      <table aria-label="Publication room comparison">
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
          {targets[scope].map((channel) => {
            const row = rows.find((r) => r.channel === channel);
            const value = row?.event?.room;
            const state = row?.result ?? status;
            const link = row?.reading?.url;
            return (
              <tr key={channel}>
                <th scope="row">
                  <span className={styles.publication}>
                    <Icon channel={channel} />
                    {names[channel]}
                  </span>
                </th>
                <td data-label="Expected">
                  <code>{room}</code>
                </td>
                <td data-label="Observed">
                  {value ? (
                    <div>
                      <code className={state === "differs" ? styles.highlight : undefined}>
                        {value}
                      </code>
                      {row?.canonical && value !== row.canonical && (
                        <small>Listed as {row.canonical}</small>
                      )}
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="Result">
                  <span className={styles.status} data-result={state}>
                    {labels[state]}
                  </span>
                </td>
                <td data-label="Source">
                  {link ? (
                    <a
                      href={link}
                      target={channel === "page" ? "_blank" : undefined}
                      rel="noreferrer"
                    >
                      {channel === "page" ? "Open page" : "Download .ics"}{" "}
                      <span aria-hidden="true">↗</span>
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {changes.length > 0 && (
        <section className={styles.changes}>
          <div>
            {changes.map((row) => (
              <div key={row.channel}>
                <p>{row.channel === "calendar" ? "Calendar" : "Venue page"} location</p>
                <code>
                  {row.event?.room} → {room}
                </code>
              </div>
            ))}
            <p>
              {partner.access === "editor"
                ? "Only the venue editor can publish a change."
                : "Read only. Share this difference with the publisher."}
            </p>
          </div>
          <div className={styles.options}>
            {partner.access === "editor" ? (
              <a href="#publishers">
                Manage releases <span aria-hidden="true">→</span>
              </a>
            ) : (
              <a href={partner.origin + "/#contact"} target="_blank" rel="noreferrer">
                Contact publisher ↗
              </a>
            )}
            {review}
          </div>
        </section>
      )}
      {rows.some((r) => r.reason) && (
        <div role="alert" className={styles.notice}>
          {rows.map((row) =>
            row.reason ? (
              <p key={row.channel}>
                <strong>{names[row.channel]} · </strong>
                {row.reason} {row.until && <>Due at {row.until.slice(11, 19)} UTC.</>}
              </p>
            ) : null,
          )}
        </div>
      )}
    </>
  );
}

export function Sources({ rows }: { rows: Row[] }) {
  return (
    <>
      {rows.map((row) => (
        <Fragment key={row.channel}>
          <dt>{names[row.channel]}</dt>
          <dd>
            {row.reading && (
              <>
                Read at <code>{new Date(row.reading.at).toISOString()}</code>
                <br />
                <a href={row.reading.url} target="_blank" rel="noreferrer">
                  {row.reading.url}
                </a>
              </>
            )}
            {row.event && (
              <>
                <p>
                  {row.channel === "page" ? "Edition" : "Sequence"} {row.event.version} ·
                  Published {row.event.published}
                </p>
                <p>
                  <code>{row.event.uid}</code>
                </p>
                <p>
                  {row.event.startUtc} – {row.event.endUtc}
                </p>
                <p>
                  Location <code>{row.event.room}</code>
                  {row.canonical && row.canonical !== row.event.room && (
                    <>
                      {" "}
                      maps to <code>{row.canonical}</code>
                    </>
                  )}
                </p>
              </>
            )}
            {row.reason && <p>{row.reason}</p>}
          </dd>
        </Fragment>
      ))}
    </>
  );
}
