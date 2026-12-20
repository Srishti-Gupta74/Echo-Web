import { scoped } from "../../publication";
import { venue } from "./networks";

export function matchesReader(event: MessageEvent, reader: Window, id: string) {
  return (
    event.origin === venue &&
    event.source === reader &&
    event.data?.type === "reader-ready" &&
    event.data.id === id
  );
}

export function openReader(signal: AbortSignal, demo?: string): Promise<boolean> {
  const id = crypto.randomUUID();
  let popup: Window | null;
  try {
    popup = window.open(
      `${venue}${scoped("/", demo)}#${id}`,
      "_blank",
      "popup,width=760,height=780",
    );
  } catch {
    return Promise.resolve(false);
  }
  if (!popup) return Promise.resolve(false);
  const reader = popup;
  return new Promise((resolve) => {
    const timeout = window.setTimeout(stop, 8000);
    function stop() {
      finish(false);
    }
    function finish(ok: boolean) {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", stop);
      resolve(ok);
    }
    function receive(event: MessageEvent) {
      if (matchesReader(event, reader, id)) finish(true);
    }
    window.addEventListener("message", receive);
    signal.addEventListener("abort", stop, { once: true });
  });
}
