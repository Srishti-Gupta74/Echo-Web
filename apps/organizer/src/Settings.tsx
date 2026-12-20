import { useRef, useState } from "react";
import { type Provider, provider } from "./provider";
import { CheckError } from "./transport";
import styles from "./Workspace.module.css";

export function Settings({
  current,
  select,
}: {
  current: Provider | null;
  select: (value: Provider | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  function apply(value: Provider | null) {
    select(value);
    dialog.current?.close();
  }
  return (
    <div className={styles.mode}>
      <span>
        {current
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
              apply(
                provider(
                  String(data.get("base")),
                  String(data.get("model")),
                  String(data.get("credential")),
                  data.get("format") === "stream",
                  data.get("format") === "structured",
                ),
              );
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
              defaultValue={current?.base ?? "https://api.otari.ai/api/v1"}
            />
          </label>
          <label>
            Model
            <input
              name="model"
              required
              defaultValue={current?.model ?? "alibaba/qwen3.8-flash"}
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
            <select
              className={styles.format}
              name="format"
              defaultValue={
                current?.structured ? "structured" : current?.stream ? "stream" : "native"
              }
            >
              <option value="native">Native tool calls</option>
              <option value="stream">Stream model responses</option>
              <option value="structured">JSON schema</option>
            </select>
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
