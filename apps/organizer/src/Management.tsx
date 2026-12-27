import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type Approval,
  type Channel,
  calendarUrl,
  scoped,
  type VenueState,
} from "../../publication";
import css from "./Management.module.css";
import { feedback, save, timestamp, venueRequest } from "./publishing";
import styles from "./Workspace.module.css";

type Owner = { owner: Approval; onSave: (next: Approval, message: string) => void };
function Modal({
  title,
  children,
  close,
  busy,
  dirty,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
  dirty: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="edit-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id="edit-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function RoomChange({ owner: current, onSave }: Owner) {
  const [draft, setDraft] = useState<Approval | null>(null);
  const owner = draft ?? current;
  const [room, setRoom] = useState(owner.room);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() {
    setDraft(null);
    setReview(false);
    setError("");
  }
  async function submit() {
    if (busy || room === owner.room) return;
    if (!review) {
      setReview(true);
      return;
    }
    setBusy(true);
    try {
      const next = await save(owner.id, {
        operation: "approve",
        revision: owner.revision,
        room,
      });
      close();
      onSave(
        next,
        `Approved ${next.room} · Revision ${next.revision} saved. Venue publications are unchanged.`,
      );
    } catch (err) {
      setError(feedback(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={styles.settings}
        onClick={() => {
          setRoom(current.room);
          setDraft(current);
        }}
      >
        Change room
      </button>
      {draft && (
        <Modal
          title={review ? "Review room change" : "Change approved room"}
          busy={busy}
          dirty={room !== owner.room}
          close={close}
        >
          <p>
            {owner.session.title} · Revision {owner.revision}
          </p>
          {review ? (
            <>
              <strong className={css.delta}>
                {owner.room} → {room}
              </strong>
              <p>
                Only the organizer record will change. The venue publishes its page and calendar
                separately.
              </p>
            </>
          ) : (
            <>
              <p>
                Approved room <code>{owner.room}</code>
              </p>
              <label>
                New room{" "}
                <select
                  className={css.select}
                  value={room}
                  onChange={(e) => setRoom(e.target.value)}
                >
                  {owner.rooms.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className={css.actions}>
            <button type="button" disabled={busy} onClick={close}>
              {room !== owner.room ? "Discard changes" : "Cancel"}
            </button>
            {review && (
              <button type="button" disabled={busy} onClick={() => setReview(false)}>
                Back
              </button>
            )}
            <button
              type="button"
              className={styles.primary}
              disabled={busy || room === owner.room}
              onClick={submit}
            >
              {busy ? "Saving…" : review ? "Confirm change" : "Review change"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

type Intent = Channel | "reset";
function Release({
  owner,
  onSave,
  initial,
  clock,
  action,
  close,
  done,
}: Owner & {
  initial: VenueState;
  clock: number;
  action: Intent;
  close: () => void;
  done: (v: VenueState, msg: string) => void;
}) {
  const current = action === "reset" ? null : initial[action];
  const [room, setRoom] = useState(current?.room ?? "");
  const [delay, setDelay] = useState(false);
  const scheduled = current && Date.parse(current.published) > clock;
  const [available, setAvailable] = useState(current?.available ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = !!current && (room !== current.room || available !== current.available);
  const label = action === "page" ? "venue page" : "calendar";
  async function submit() {
    if (busy) return;
    setBusy(true);
    let partial = false;
    try {
      if (action === "reset") {
        await venueRequest(owner.id, {
          operation: "reset",
          page: initial.page.version,
          calendar: initial.calendar.version,
        });
        partial = true;
        const next = await save(owner.id, { operation: "restore", revision: owner.revision });
        onSave(next, "Demo reset. The original rooms are restored with new versions.");
      } else if (current && dirty) {
        const next = await venueRequest(owner.id, {
          operation: "release",
          channel: action,
          ...(delay && available ? { delay: 15 as const } : {}),
          room,
          available,
          version: current.version,
        });
        done(
          next,
          delay && available
            ? `Scheduled ${label} for ${timestamp(next[action].published)}. Visitors see the earlier edition until then.`
            : available
              ? `Published ${label} · ${room}`
              : `The ${label} is paused.`,
        );
      }
    } catch (err) {
      setError(
        partial
          ? "Venue reset succeeded. Organizer reset is unconfirmed. Reload and review both before retrying."
          : feedback(err),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={current ? `Release ${label}` : "Reset this demo?"}
      close={close}
      busy={busy}
      dirty={dirty}
    >
      {current ? (
        <>
          <p>
            Current room <code>{current.room}</code> ·{" "}
            {scheduled ? "Scheduled" : current.available ? "Published" : "Paused"} · Version{" "}
            {current.version}
          </p>
          <label>
            Publish room
            <select
              className={css.select}
              value={room}
              onChange={(e) => setRoom(e.target.value)}
            >
              {initial.rooms.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className={css.check}>
            <input
              type="checkbox"
              checked={available}
              onChange={(e) => setAvailable(e.target.checked)}
            />{" "}
            Available to visitors
          </label>
          {current.available && available && !scheduled && (
            <label className={css.check}>
              <input
                type="checkbox"
                checked={delay}
                onChange={(e) => setDelay(e.target.checked)}
              />
              Release in 15 seconds
            </label>
          )}
          <p>
            {available
              ? `${delay ? "Schedule" : "Publish"} ${room} on the ${label}.`
              : `Pause the ${label} for visitors.`}{" "}
            The other publication stays unchanged.
          </p>
        </>
      ) : (
        <p>
          Restore the original organizer room and both venue publications. Both services will be
          contacted. Other demos will stay unchanged. Version numbers continue forward.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={css.actions}>
        <button type="button" disabled={busy} onClick={close}>
          {dirty ? "Discard changes" : "Cancel"}
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || (!!current && !dirty)}
          onClick={submit}
        >
          {busy
            ? "Saving…"
            : !current
              ? "Confirm reset"
              : available
                ? delay
                  ? "Schedule release"
                  : "Publish now"
                : "Pause publication"}
        </button>
      </div>
    </Modal>
  );
}

export function Publishers({ owner, onSave, onEditor }: Owner & { onEditor: () => void }) {
  const [venue, setVenue] = useState<VenueState>();
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!venue) return;
    const next = Math.min(
      ...[venue.page, venue.calendar]
        .map((r) => Date.parse(r.published))
        .filter((time) => time > clock),
    );
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [clock, venue]);
  const [intent, setIntent] = useState<Intent>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function connect() {
    setBusy(true);
    setError("");
    try {
      setVenue(await venueRequest(owner.id));
      setClock(Date.now());
      onEditor();
    } catch (err) {
      setError(feedback(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={css.panel}>
      <p>{owner.session.title} &nbsp; / &nbsp; Demo roles</p>
      <h1>{venue ? "Venue editor" : "Publishers"}</h1>
      <p>
        Organizer approval &nbsp; <strong>{owner.room}</strong> · Revision {owner.revision}
      </p>
      <h2>Public visitor</h2>
      <div className={css.links}>
        <a href={scoped(`${owner.target.venue}/`, owner.id)} target="_blank" rel="noreferrer">
          Open venue page ↗
        </a>
        <a href={calendarUrl(owner.id)} download>
          Download .ics ↗
        </a>
      </div>
      <p>Share either read-only link to show this demo in another browser.</p>
      {!venue ? (
        <>
          <h2>Venue editor</h2>
          <p>
            Connect to {owner.target.venue} to view and release this demo’s publications. This
            sends the demo ID and editor access for this session only.
          </p>
          <button type="button" disabled={busy} className={styles.primary} onClick={connect}>
            {busy ? "Connecting…" : "Open venue editor"}
          </button>
        </>
      ) : (
        <>
          <h2>Venue publications</h2>
          {(["page", "calendar"] as const).map((channel) => {
            const row = venue[channel];
            return (
              <div className={css.channel} key={channel}>
                <div>
                  <strong>{channel === "page" ? "Venue page" : "Calendar file"}</strong>
                  <small>
                    {channel === "page" ? "Version" : "Sequence"} {row.version} ·{" "}
                    {timestamp(row.published)}
                  </small>
                </div>
                <code>{row.room}</code>
                <span>
                  {Date.parse(row.published) > clock
                    ? "Scheduled"
                    : row.available
                      ? "Published"
                      : "Paused"}
                </span>
                <button type="button" onClick={() => setIntent(channel)}>
                  Edit {channel}
                </button>
              </div>
            );
          })}
          <p role="status" className={css.success}>
            {message}
          </p>
          <div className={css.actions}>
            <a href="#workspace">Return to workspace</a>
            <button
              type="button"
              className={styles.settings}
              onClick={() => setIntent("reset")}
            >
              Reset demo
            </button>
          </div>
          {intent && (
            <Release
              owner={owner}
              initial={venue}
              clock={clock}
              close={() => setIntent(undefined)}
              action={intent}
              onSave={onSave}
              done={(next, msg) => {
                setClock(Date.now());
                setVenue(next);
                setIntent(undefined);
                setMessage(msg);
              }}
            />
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <small>Demo access only. Roles apply to your browser session.</small>
    </section>
  );
}
