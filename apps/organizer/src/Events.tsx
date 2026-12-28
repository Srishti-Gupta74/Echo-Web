import { useState } from "react";
import { z } from "zod";
import { type Approval, event, rooms, sessionDraft, slotId } from "../../publication";
import { createEvent, feedback, selectedSlot } from "./publishing";
import styles from "./Workspace.module.css";

const indexKey = "echo-events";
function savedEvents() {
  try {
    return z
      .array(z.strictObject({ slot: slotId, title: z.string().max(100) }))
      .parse(JSON.parse(localStorage.getItem(indexKey) ?? "[]"));
  } catch {
    return [];
  }
}
export function Events({ owner }: { owner: Approval }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    slot: string;
    draft: z.infer<typeof sessionDraft>;
  }>();
  const events = savedEvents();
  return (
    <section className={styles.saved}>
      <h2>Events</h2>
      <p>
        {owner.session.title} · {owner.session.startUtc.slice(0, 16).replace("T", " ")} UTC
      </p>
      <div className={styles.options}>
        {selectedSlot && <a href="/">{event.title}</a>}
        {events
          .filter((item) => item.slot !== selectedSlot)
          .map((item) => (
            <a key={item.slot} href={"/?event=" + item.slot}>
              {item.title}
            </a>
          ))}
      </div>
      <details>
        <summary>Create an event</summary>
        <p>
          Publish the title, UTC schedule and starting room to both demo venues. Use public
          sample data. Event links stay in this browser and require the organizer cookie.
        </p>
        <form
          className={styles.settingsForm}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = new FormData(e.currentTarget);
            const result = sessionDraft.safeParse({
              title: String(form.get("title")).trim(),
              startUtc: form.get("start") + ":00Z",
              endUtc: form.get("end") + ":00Z",
              room: form.get("room"),
            });
            if (!result.success) {
              setError(
                "Enter a plain title, a start in 1970 or later and an end time after the start.",
              );
              return;
            }
            const draft = result.data;
            const slot =
              pending && JSON.stringify(pending.draft) === JSON.stringify(draft)
                ? pending.slot
                : crypto.randomUUID();
            setPending({ slot, draft });
            setError("");
            setBusy(true);
            try {
              const record = await createEvent(slot, draft);
              localStorage.setItem(
                indexKey,
                JSON.stringify([
                  ...savedEvents().filter((item) => item.slot !== slot),
                  { slot, title: record.session.title },
                ]),
              );
              location.assign("/?event=" + slot);
            } catch (err) {
              setError(feedback(err));
              setBusy(false);
            }
          }}
        >
          <label>
            Event title
            <input name="title" required maxLength={100} disabled={busy} />
          </label>
          <label>
            Starts (UTC)
            <input name="start" type="datetime-local" required disabled={busy} />
          </label>
          <label>
            Ends (UTC)
            <input name="end" type="datetime-local" required disabled={busy} />
          </label>
          <label>
            Starting room
            <select className={styles.format} name="room" disabled={busy}>
              {rooms.map((room) => (
                <option key={room}>{room}</option>
              ))}
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className={styles.primary} disabled={busy}>
            {busy ? "Creating…" : "Create on both publishers"}
          </button>
        </form>
      </details>
    </section>
  );
}
