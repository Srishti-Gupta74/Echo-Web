import { useEffect, useRef, useState } from "react";
import { receipt, replay } from "../../verification/replay";
import type { Evidence } from "./decision";
import { journal } from "./journal";
import { localText } from "./localFile";
import { timestamp } from "./publishing";
import styles from "./Workspace.module.css";

type Snapshot = ReturnType<typeof receipt>;
function key(demo: string) {
  return `echo.checks.${demo}`;
}
function list(demo: string): Snapshot[] {
  const items: unknown = JSON.parse(localStorage.getItem(key(demo)) ?? "[]");
  if (!Array.isArray(items)) throw Error();
  const valid: Snapshot[] = [];
  for (const raw of items.slice(0, 12)) {
    try {
      const { item, agrees } = replay(raw);
      if (agrees && !valid.some((entry) => entry.check === item.check)) valid.push(item);
    } catch {}
  }
  return valid;
}
export function remember(demo: string, data: Evidence, direct: boolean) {
  try {
    const item = receipt(
      data,
      direct ? "direct" : "delegated",
      crypto.randomUUID(),
      data.policy?.review ? journal(demo).read() : [],
    );
    localStorage.setItem(key(demo), JSON.stringify([item, ...list(demo)].slice(0, 12)));
    return true;
  } catch {
    return false;
  }
}
function download(item: Snapshot) {
  const file = new Blob([JSON.stringify(item, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `echo-${item.check.slice(0, 8)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function Replay({ snapshot }: { snapshot: Snapshot }) {
  const { agrees, computed } = replay(snapshot);
  return (
    <section className={agrees ? styles.saved : styles.notice} role="status">
      <h2>
        {agrees ? "Replay agrees" : "Replay differs"} · {computed.result}
      </h2>
      <p>
        Revision {snapshot.data.goal.revision} · Approved {snapshot.data.goal.room} ·{" "}
        {timestamp(new Date(snapshot.clock).toISOString())}
      </p>
      {computed.rows.map((row) => {
        const source = snapshot.data.readings.find((r) => r.channel === row.channel);
        return (
          <p key={row.channel}>
            {row.channel === "page" ? "Venue page" : "Calendar file"} ·{" "}
            {source && source.comparison.result !== "unknown"
              ? source.comparison.event.room
              : "—"}{" "}
            · {row.result} {row.reason}
          </p>
        );
      })}
      <p>Publisher · {snapshot.data.policy?.catalog.origin ?? "Unconfirmed"}</p>
      {snapshot.history.map(({ ref, change, reply, lookup }) => (
        <p key={ref}>
          Request {ref} · {change.before} → {change.after} · Revision {change.revision} · Reply{" "}
          {reply?.status ?? "unconfirmed"} · Lookup {lookup?.status ?? "unconfirmed"}
        </p>
      ))}
      <p>
        Historical result from parsed fields. This does not verify the original bytes,
        authenticity or current delivery.
      </p>
    </section>
  );
}
export function saved(demo: string) {
  try {
    return list(demo);
  } catch {
    return null;
  }
}
export function History({ demo }: { demo: string }) {
  const [items, setItems] = useState(() => saved(demo));
  const [selection, select] = useState<Snapshot | string | null>(null);
  const selected =
    typeof selection === "string" ? items?.find((item) => item.check === selection) : selection;
  const [error, report] = useState("");
  const [confirming, confirm] = useState(false);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key !== null && event.key !== key(demo)) return;
      setItems(saved(demo));
      confirm(false);
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [demo]);
  function clear() {
    try {
      localStorage.removeItem(key(demo));
      request.current++;
      setItems([]);
      select(null);
      confirm(false);
      report("");
    } catch {
      report("This browser could not clear saved checks.");
    }
  }
  const request = useRef(0);
  async function restore(file: File) {
    const id = ++request.current;
    select(null);
    report("");
    try {
      const { item } = replay(JSON.parse(await localText(file, 131072)));
      if (id === request.current) select(item);
    } catch {
      if (id === request.current)
        report("This file is invalid, too large or uses an unsupported format.");
    }
  }
  return (
    <>
      <h1>Check history</h1>
      <p>
        The last 12 checks for this demo in this browser. Replay uses the recorded time and
        saved observations offline. The workspace keeps pending venue requests and the last 12
        completed decisions separately.
      </p>
      <p className={styles.notice}>
        <label>
          Replay a receipt{" "}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) restore(file);
              e.target.value = "";
            }}
          />
        </label>
      </p>
      {(items === null || items.length > 0) && (
        <section className={styles.receipts}>
          {confirming ? (
            <>
              <p>
                Remove saved checks for this demo on this device? This keeps venue decisions,
                downloads and public releases.
              </p>
              <div className={styles.options}>
                <button type="button" onClick={() => confirm(false)}>
                  Keep checks
                </button>
                <button type="button" onClick={clear}>
                  Remove saved checks
                </button>
              </div>
            </>
          ) : (
            <button type="button" className={styles.settings} onClick={() => confirm(true)}>
              Clear local history
            </button>
          )}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {selected && <Replay snapshot={selected} />}
      {!items ? (
        <p>Saved receipts are unavailable.</p>
      ) : !items.length ? (
        <p>No checks saved yet.</p>
      ) : (
        items.map((item) => (
          <section key={item.check} className={styles.receipts}>
            <h2>
              {item.decision.result} · {item.data.goal.room}
            </h2>
            <p>
              {item.data.policy?.catalog.origin ?? "Unknown publisher"} ·{" "}
              {timestamp(new Date(item.clock).toISOString())} · Revision{" "}
              {item.data.goal.revision} · {item.reader} ·{" "}
              {item.data.scope === "both"
                ? "Page and calendar"
                : item.data.scope === "page"
                  ? "Page only"
                  : "Calendar only"}
            </p>
            <div className={styles.options}>
              <button
                type="button"
                onClick={() => {
                  report("");
                  request.current++;
                  select(item.check);
                  window.scrollTo(0, 0);
                }}
              >
                Replay check
              </button>
              <button type="button" className={styles.settings} onClick={() => download(item)}>
                Download receipt
              </button>
            </div>
          </section>
        ))
      )}
    </>
  );
}
