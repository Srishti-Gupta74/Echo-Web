import { type Effect, type Proposal, sameReview } from "../../correction";
import { sites } from "../../publication";
import { accept, outgoing } from "../../reviewLink";
import { journal } from "./journal";
import { editorKey } from "./publishing";

export function openReview(change: Effect, onSaved: () => void, signal: AbortSignal) {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const popup = window.open(
    `${sites.venue}/review#${id}`,
    "_blank",
    "popup,width=690,height=850",
  );
  if (!popup) throw Error();
  const peer = popup;
  return new Promise<boolean>((resolve) => {
    let request: Proposal | undefined;
    let sent = false;
    let stopped = false;
    let preparing = false;
    const check = setInterval(() => {
      if (peer.closed) stop();
    }, 500);
    const timeout = setTimeout(stop, 145000);
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timeout);
      clearInterval(check);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", stop);
      resolve(Boolean(request));
    }
    async function receive(e: MessageEvent) {
      const msg = accept(e, peer, sites.venue, id, outgoing);
      if (!msg) return;
      try {
        if (msg.type === "ready" && !sent) {
          sent = true;
          const key = await editorKey(change.demo);
          if (!stopped && !signal.aborted && !peer.closed)
            peer.postMessage({ type: "open", id, key, change }, sites.venue);
        } else if (msg.type === "prepared" && sent && !preparing) {
          preparing = true;
          const review = msg.review;
          if (
            !sameReview(review, { id, change, expires: review.expires }) ||
            review.expires <= Date.now() ||
            review.expires > Date.now() + change.policy.lifetime + 2000
          )
            throw Error();
          await navigator.locks.request(`echo-review-${change.demo}`, () => {
            if (stopped || signal.aborted || peer.closed || review.expires <= Date.now())
              return stop();
            journal(change.demo).save(review, "reply", null);
            request = review;
            onSaved();
            peer.postMessage({ type: "saved", id }, sites.venue);
          });
        } else if (msg.type === "finished" && request) {
          journal(change.demo).save(request, "reply", msg.receipt);
          onSaved();
          stop();
        } else if (msg.type === "failed") stop();
      } catch {
        stop();
      }
    }
    window.addEventListener("message", receive);
    signal.addEventListener("abort", stop, { once: true });
  });
}
