import { useRef, useState } from "react";
import {
  deviceModel,
  onDevice,
  type Provider,
  pairedPlanner,
  provider,
  secondDeviceModel,
} from "./provider";
import { CheckError } from "./transport";
import styles from "./Workspace.module.css";

export function Settings({
  current,
  select,
  investigations = false,
}: {
  current: Provider | null;
  select: (value: Provider | null) => void;
  investigations?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const format = current?.structured ? "structured" : current?.stream ? "stream" : "native";
  function apply(value: Provider | null) {
    select(value);
    dialog.current?.close();
  }
  return (
    <div className={styles.mode}>
      <span>
        {investigations && current === pairedPlanner
          ? "Local planner · 8193 + verifier · 8192"
          : current && onDevice(current)
            ? `On-device AI · ${new URL(current.base).port}`
            : current
              ? `Visitor model · ${new URL(current.base).host}`
              : "Local interpreter · Scripted, no key"}
      </span>
      <button
        className={styles.settings}
        type="button"
        aria-controls="provider"
        onClick={() => dialog.current?.showModal()}
      >
        Model settings
      </button>
      <dialog
        id="provider"
        aria-labelledby="settings-title"
        ref={dialog}
        onClose={() => {
          dialog.current?.querySelector("form")?.reset();
          setError("");
        }}
      >
        <h2 id="settings-title">Model settings</h2>
        {location.origin === "http://127.0.0.1:5173" && (
          <p>
            <button
              type="button"
              className={styles.settings}
              onClick={() => apply(deviceModel)}
            >
              Use on-device AI
            </button>{" "}
            Port 8191
            <br />
            <button
              type="button"
              className={styles.settings}
              onClick={() => apply(secondDeviceModel)}
            >
              Use second local model
            </button>{" "}
            Port 8192
            <br />
            {investigations && (
              <>
                <button
                  type="button"
                  className={styles.settings}
                  onClick={() => apply(pairedPlanner)}
                >
                  Use two local models
                </button>{" "}
                Plan on 8193. For new investigations, 8192 also receives the goal and
                publication labels for an independent check.
                <br />
              </>
            )}
            Use a trusted local model server. No key.
          </p>
        )}
        <p>
          The local interpreter runs scripted reads without a key. A compatible provider
          receives your question, agent instructions and read results directly from this tab.
          Provider charges may apply.
        </p>
        <form
          className={styles.settingsForm}
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            try {
              apply({
                ...provider(
                  String(data.get("base")),
                  String(data.get("model")),
                  String(data.get("credential")),
                  data.get("format") === "stream",
                  data.get("format") === "structured",
                ),
                planning: data.has("planning"),
              });
            } catch (error) {
              setError(
                error instanceof CheckError ? error.message : "Check your provider settings.",
              );
            }
          }}
        >
          <label>
            Router base URL
            <input
              type="url"
              name="base"
              required
              defaultValue={current?.key ? current.base : "https://api.otari.ai/api/v1"}
            />
          </label>
          <label>
            Model
            <input
              name="model"
              required
              defaultValue={current?.key ? current.model : "alibaba/qwen3.8-flash"}
            />
          </label>
          <label>
            API key
            <input
              type="password"
              autoComplete="off"
              name="credential"
              required
              data-agent-check="key"
            />
          </label>
          <span>
            Kept in memory until you switch to local mode or reload. Only use a provider you
            trust.
          </span>
          <label>
            Response format
            <select key={format} className={styles.format} name="format" defaultValue={format}>
              <option value="native">Native tool calls</option>
              <option value="stream">Stream model responses</option>
              <option value="structured">JSON schema</option>
            </select>
          </label>
          <label>
            <span>
              <input name="planning" type="checkbox" defaultChecked={current?.planning} /> Plan
              questions with AI
            </span>
            Leave off for guided network calls. Planning sends the goal and compact results,
            including requested history summaries.
          </label>
          {error && <p role="alert">{error}</p>}
          <div className={styles.actions}>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="button" onClick={() => apply(null)}>
              Use local
            </button>
            <button className={styles.primary} data-agent-check="key-save" type="submit">
              Apply
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
