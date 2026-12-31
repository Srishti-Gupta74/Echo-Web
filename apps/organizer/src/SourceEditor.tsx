import { useState } from "react";
import { account, initial, names, type Spec } from "./connections";
import css from "./Investigations.module.css";
export function SourceEditor({
  spec,
  update,
  index,
  remove,
}: {
  spec: Spec;
  update: (s: Spec) => void;
  index: number;
  remove?: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [link, setLink] = useState("");
  async function auth(action: "status" | "connect" | "forget") {
    setLink("");
    try {
      const result = await account(spec, action);
      setLink(result.url);
      setNotice(
        action === "forget"
          ? "Access removed from this connector."
          : !result.configured
            ? "Set ECHO_GOOGLE_CLIENT to your desktop OAuth file and restart the connector."
            : result.connected
              ? "Connected for this tab."
              : result.url
                ? "Finish sign-in, then check the connection."
                : "No active connection.",
      );
    } catch {
      setNotice("Connector unavailable. Start Echo with npm run dev.");
    }
  }
  const title = index ? "Publication " + index : "Reference";
  const { kind, value } = spec;
  const google = kind === "sheet" || kind === "google";
  return (
    <div className={css.editor}>
      <label>
        {title}
        <select
          value={kind}
          onChange={(e) => {
            setNotice("");
            setLink("");
            update(initial(e.target.value as Spec["kind"]));
          }}
        >
          {Object.entries(names).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {kind === "workspace" ? (
        <p>Current event and approved room</p>
      ) : kind === "csv" ? (
        <label>
          Schedule with headers
          <textarea
            rows={3}
            required
            value={value}
            onChange={(e) => update({ ...spec, value: e.target.value })}
            placeholder={"title,location,start,end,status,uid\n"}
          />
        </label>
      ) : kind === "file" ? (
        <label>
          HTML, ICS or conference JSON file
          <input
            type="file"
            accept=".html,.htm,.ics,.json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              const el = e.target;
              update({ ...spec, value: "" });
              setNotice("");
              if (!file || file.size > 1048576) {
                setNotice("Select a file up to 1 MB.");
                return;
              }
              const data = await file.text().catch(() => "");
              if (el.isConnected && el.files?.[0] === file) update({ ...spec, value: data });
            }}
          />
        </label>
      ) : (
        <label>
          {google
            ? kind === "sheet"
              ? "Spreadsheet ID or Google Sheets link"
              : "Calendar ID"
            : "Public HTTPS URL"}
          <input
            type={google ? "text" : "url"}
            autoComplete="off"
            placeholder={google ? "" : "https://"}
            value={value}
            required
            onChange={(e) => update({ ...spec, value: e.target.value })}
          />
        </label>
      )}
      {remove && (
        <button className={css.quiet} type="button" onClick={remove}>
          Remove
        </button>
      )}
      {kind === "sheet" && (
        <label>
          Range with headers
          <input
            required
            value={spec.range}
            onChange={(e) => update({ ...spec, range: e.target.value })}
          />
        </label>
      )}
      {google && (
        <div className={css.wide}>
          <p>
            Google grants read access to{" "}
            {kind === "sheet" ? "your spreadsheets" : "events on your calendars"}. Echo requests
            only the specified{" "}
            {kind === "sheet"
              ? "range"
              : "calendar for the next 90 days (up to six pages per read)"}
            .
          </p>
          <div className={css.actions}>
            <button type="button" onClick={() => auth("connect")}>
              Connect Google
            </button>
            <button type="button" onClick={() => auth("status")}>
              Check connection
            </button>
            <button type="button" onClick={() => auth("forget")}>
              Disconnect
            </button>
            {link && (
              <a href={link} target="_blank" rel="noreferrer">
                Open Google sign-in ↗
              </a>
            )}
          </div>
        </div>
      )}
      {notice && (
        <p className={css.wide} role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
