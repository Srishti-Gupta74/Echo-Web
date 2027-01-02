import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Delivery,
  intervals,
  type MonitorPlan,
  type MonitorView,
  monitorPlan,
  monitorView,
} from "./background";
import { connect, spreadsheetId, monitorStorage as storage } from "./connections";
import css from "./Investigations.module.css";
import { type Field, fieldNames } from "./schedule";
import styles from "./Workspace.module.css";

const deliveryText: Record<Delivery, string> = {
  sent: "Recorded in Windows Notification Center.",
  blocked: "Windows blocked the alert. Check notification settings for Windows PowerShell.",
  unconfirmed: "Sent to Windows. Delivery could not be confirmed.",
  failed: "Could not send the Windows notification.",
};
const when = (at: number) => new Date(at).toLocaleString();
const counts = ({
  conflicts,
  unknown,
  skipped,
}: {
  conflicts: number;
  unknown: number;
  skipped: number;
}) =>
  `${conflicts} ${conflicts === 1 ? "difference" : "differences"} · ${unknown} unknown · ${skipped} skipped`;
function existing() {
  try {
    return localStorage.getItem(storage);
  } catch {
    return null;
  }
}
export function BackgroundMonitor({
  disabled,
  review,
}: {
  disabled: boolean;
  review: (plan: MonitorPlan) => void;
}) {
  const [view, setView] = useState<MonitorView>();
  const [sheet, setSheet] = useState("");
  const [calendar, setCalendar] = useState("");
  const [range, setRange] = useState("A1:F101");
  const [fields, setFields] = useState<Field[]>(fieldNames.filter((f) => f !== "status"));
  const [minutes, setMinutes] = useState(15);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [prepared, setPrepared] = useState(false);
  const [test, setTest] = useState<Delivery>();
  const [savingAlerts, setSavingAlerts] = useState<boolean>();
  const [cooldown, setCooldown] = useState(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(false), 15000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const pending = useRef<{ controller: AbortController; action: string } | null>(null);
  const refresh = useCallback(async (action = "status", plan?: MonitorPlan) => {
    if (pending.current) {
      if (action === "status" || pending.current.action !== "status") return;
      pending.current.controller.abort();
    }
    const controller = new AbortController();
    pending.current = { controller, action };
    if (action !== "status") setBusy(true);
    if (action === "alerts-on" || action === "alerts-off")
      setSavingAlerts(action === "alerts-on");
    if (action === "test-alert") {
      setTest(undefined);
      setCooldown(true);
    }
    try {
      let key = existing();
      if (!key) {
        if (action !== "connect") return;
        key = crypto.randomUUID();
        localStorage.setItem(storage, key);
      }
      const response = await connect("monitor", { key, action, plan }, controller.signal);
      if (controller.signal.aborted) return;
      if (
        action === "connect" &&
        response &&
        typeof response === "object" &&
        "url" in response &&
        typeof response.url === "string"
      ) {
        if (new URL(response.url).origin !== "https://accounts.google.com") throw Error();
        setUrl(response.url);
      } else {
        const next = monitorView.parse(response);
        setView(next);
        if (action === "test-alert") setTest(next.testDelivery);
        if (!next.state) setTest(undefined);
        if (next.connected || (next.state && !next.state.reconnect)) setUrl("");
        if (action === "remove" && next.enabled) {
          localStorage.removeItem(storage);
          setUrl("");
          setCalendar("");
          setSheet("");
          setPrepared(false);
        }
      }
      setError((previous) =>
        action === "status" && !previous.startsWith("Connector unreachable") ? previous : "",
      );
    } catch {
      if (!controller.signal.aborted)
        setError(
          action === "status"
            ? "Connector unreachable. Displayed results may be stale."
            : "Action not confirmed. Check the connector, browser storage and Google sign-in.",
        );
    } finally {
      if (pending.current?.controller === controller) {
        pending.current = null;
        setSavingAlerts(undefined);
        setBusy(false);
      }
    }
  }, []);
  const { running, connected, state } = view ?? {};
  const {
    latest,
    history = [],
    paused,
    reconnect,
    plan,
    alerts = true,
    lastAlert,
  } = state ?? {};
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), running || url ? 2000 : 15000);
    return () => clearInterval(timer);
  }, [refresh, running, url]);
  function start() {
    try {
      const input = monitorPlan.parse({
        sheet: spreadsheetId(sheet),
        range,
        calendar,
        fields,
        minutes,
      });
      void refresh("start", input);
    } catch {
      setError(
        "Enter a Sheets link or ID, a range such as A1:F101, an explicit calendar ID and at least one field.",
      );
    }
  }
  return (
    <details className={css.block}>
      <summary>
        <strong>Background monitoring</strong> ·{" "}
        <span aria-live="polite">
          {error
            ? "Check connection"
            : !state
              ? "Google Sheets and Calendar"
              : reconnect
                ? "Reconnect Google"
                : paused
                  ? "Paused"
                  : running
                    ? "Checking…"
                    : state.failures
                      ? "Check failed"
                      : latest
                        ? counts(latest)
                        : "Scheduled"}
        </span>
      </summary>
      <p>
        Read-only checks continue with this tab closed while the Windows connector runs. Missed
        checks resume on restart. This PC stores encrypted Google access, settings and results.
        Remove the monitor before clearing browser data.
      </p>
      {error && <p role="alert">{error}</p>}
      {view?.enabled === false && (
        <p role="alert">
          Start the Windows connector with a Google desktop client and check local storage.
        </p>
      )}
      {(!state || reconnect) && (
        <fieldset disabled={busy}>
          {!state && (
            <>
              <div className={css.editor}>
                <label className={css.wide}>
                  Monitored spreadsheet link or ID
                  <input value={sheet} onChange={(e) => setSheet(e.target.value)} />
                </label>
                <label>
                  Monitored range
                  <input value={range} onChange={(e) => setRange(e.target.value)} />
                </label>
                <label>
                  Monitored calendar ID
                  <input value={calendar} onChange={(e) => setCalendar(e.target.value)} />
                </label>
                <label>
                  Check every
                  <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                    {intervals.map((m) => (
                      <option key={m} value={m}>
                        {m < 60 ? m + " minutes" : m === 60 ? "1 hour" : "6 hours"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset className={css.options}>
                <legend>Fields to monitor</legend>
                {fieldNames.map((f) => (
                  <label key={f}>
                    <input
                      type="checkbox"
                      checked={fields.includes(f)}
                      onChange={(e) =>
                        setFields(
                          e.target.checked
                            ? [...fields, f]
                            : fields.filter((name) => name !== f),
                        )
                      }
                    />
                    {f}
                  </label>
                ))}
              </fieldset>
              <p>
                Include a title header and up to 100 events. Use shared UIDs to detect renamed
                events. Select only columns present in your sheet. Google grants read access
                across the account. Echo checks the selected range and the next 90 days on this
                calendar.
              </p>
            </>
          )}
          {reconnect && <p role="alert">Google access expired. Reconnect to resume checks.</p>}
          <div className={css.actions}>
            {connected ? (
              <>
                <strong>Read-only access ready</strong>
                <button
                  className={styles.primary}
                  type="button"
                  onClick={state ? () => void refresh("reconnect") : start}
                >
                  {state ? "Confirm reconnection" : "Allow recurring Google reads"}
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => void refresh("connect")}>
                  {url ? "Restart Google sign-in" : "Connect for background checks"}
                </button>
                {url && (
                  <a target="_blank" rel="noreferrer" href={url}>
                    Open Google sign-in ↗
                  </a>
                )}
              </>
            )}
            {(url || connected) && !state && (
              <button type="button" onClick={() => void refresh("remove")}>
                Cancel setup
              </button>
            )}
          </div>
        </fieldset>
      )}
      {state && plan && (
        <>
          <p>
            Every {plan.minutes} min · {plan.fields.join(", ")} · {plan.range}
          </p>
          <details>
            <summary>Saved sources</summary>
            <p>Sheet {plan.sheet}</p>
            <p>Calendar {plan.calendar}</p>
          </details>
          <div className={css.actions}>
            <label>
              <input
                type="checkbox"
                checked={savingAlerts ?? alerts}
                disabled={busy || running}
                onChange={(e) => void refresh(e.target.checked ? "alerts-on" : "alerts-off")}
              />{" "}
              Windows notifications
            </label>
            <button
              type="button"
              className={css.quiet}
              disabled={busy || cooldown}
              onClick={() => void refresh("test-alert")}
            >
              Send test notification
            </button>
          </div>
          <p>
            {savingAlerts !== undefined
              ? "Saving notification preference…"
              : alerts
                ? "New or changed conflicts trigger a local alert, even with Chrome closed."
                : "Automatic alerts are off."}{" "}
            Windows PowerShell shows only a count and a link to Echo.
          </p>
          {lastAlert && (
            <p role="status">
              Last alert · {when(lastAlert.at)} · {deliveryText[lastAlert.delivery]}
            </p>
          )}
          {test && <p role="status">Notification test · {deliveryText[test]}</p>}
          {!paused && !reconnect && (
            <p>{running ? "Reading both sources…" : "Next check " + when(state.next)}</p>
          )}
          {!!state.failures && (
            <p role="alert">
              {history[0]?.kind === "unstable"
                ? "Spreadsheet changed during the check."
                : "Could not confirm both sources."}{" "}
              Earlier results may be stale.
            </p>
          )}
          {latest && (
            <>
              <h3>Last verified · {when(latest.at)}</h3>
              <p>
                {latest.events} {latest.events === 1 ? "event" : "events"} · {counts(latest)}
              </p>
              {latest.differences.map((d, index) => (
                <div className={css.draft} key={d.row + d.name}>
                  <strong>
                    {d.title} · {d.row} · {d.name}
                  </strong>
                  <p>
                    Calendar {d.observed ?? "unavailable"} → Sheet {d.expected ?? "unavailable"}
                  </p>
                  {d.suggested
                    ? "Suggested change · approval required"
                    : (d.reason ??
                      (d.result === "unknown" ? "Cannot verify" : "Review manually"))}
                  {d.alert &&
                    !paused &&
                    !reconnect &&
                    latest.differences.findIndex((other) => other.alert === d.alert) ===
                      index && (
                      <p>
                        <a href={"#investigate/alert/" + d.alert}>Open discrepancy review</a>
                      </p>
                    )}
                </div>
              ))}
            </>
          )}
          <div className={css.actions}>
            {!reconnect && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void refresh(paused ? "resume" : "pause")}
              >
                {paused ? "Resume monitoring" : "Pause monitoring"}
              </button>
            )}
            {!paused && !reconnect && (
              <button
                type="button"
                disabled={running || busy}
                onClick={() => void refresh("run")}
              >
                Check now
              </button>
            )}
            {!!latest?.conflicts && (
              <button
                type="button"
                disabled={disabled || busy}
                onClick={() => {
                  review(plan);
                  setPrepared(true);
                }}
              >
                Use sources for review
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Stop monitoring and delete saved access, settings and history from this PC?",
                  )
                )
                  void refresh("remove");
              }}
            >
              Remove monitor
            </button>
          </div>
          {prepared && (
            <p role="status">
              Sources loaded below. Connect both sources for this tab and run a fresh
              investigation before approving any changes.
            </p>
          )}
          {!!history.length && (
            <details>
              <summary>Recent checks ({history.length})</summary>
              <ol>
                {history.map((h) => (
                  <li key={h.at}>
                    {when(h.at)} · {h.kind}
                    {!["failed", "unstable", "reconnect"].includes(h.kind) && " · " + counts(h)}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </details>
  );
}
