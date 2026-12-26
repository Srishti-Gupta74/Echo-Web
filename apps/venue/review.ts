import { type Decision, type Proposal, record, sameReview } from "../correction";
import { responseJson } from "../organizer/src/transport";
import { event, sites } from "../publication";
import { accept, endpoint, incoming } from "../reviewLink";

function element<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);
  if (!node) throw Error();
  return node;
}
const id = location.hash.slice(1);
const parentWindow = window.opener as Window | null;
const message = element<HTMLParagraphElement>("#message");
const approve = element<HTMLButtonElement>("#approve");
const decline = element<HTMLButtonElement>("#decline");
const done = element<HTMLButtonElement>("#done");
function reply(data: object) {
  parentWindow?.postMessage({ ...data, id }, sites.organizer);
}
function finish(text: string) {
  message.textContent = text;
  done.hidden = false;
  done.onclick = () => window.close();
  done.focus();
}
function present(review: Proposal, decide: (choice: Decision["choice"]) => void) {
  const { change: c, expires } = review;
  element("#title").textContent = event.title;
  element("#rooms").textContent = `${c.before} → ${c.after}`;
  const list = element("dl");
  for (const [name, value] of Object.entries({
    Destination: c.policy.destination,
    File: c.policy.path,
    Workshop: c.uid,
    Time: `${c.startUtc.slice(0, 10)} · ${c.startUtc.slice(11, 16)} – ${c.endUtc.slice(11, 16)} UTC`,
    "Approved revision": c.revision,
    "Current edition": c.version,
    "Room catalog": c.catalog,
    "Release policy": c.policy.version,
    "Review closes": new Date(expires).toISOString().replace("T", " ").slice(0, 19) + " UTC",
    Request: id.slice(0, 8),
  })) {
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    dd.textContent = String(value);
    list.append(dt, dd);
  }
  element("section").hidden = false;
  message.textContent = "Only approve this change if the destination and rooms are correct.";
  approve.hidden = decline.hidden = false;
  let sent = false;
  function choose(choice: Decision["choice"]) {
    if (sent) return;
    sent = true;
    clearTimeout(timer);
    approve.hidden = decline.hidden = true;
    message.textContent = "Recording your decision…";
    decide(choice);
  }
  const timer = setTimeout(
    () => {
      sent = true;
      approve.hidden = decline.hidden = true;
      finish("Review expired. Return to Echo to check status.");
      reply({ type: "finished", receipt: null });
    },
    Math.max(0, expires - Date.now()),
  );
  approve.onclick = () => choose("approve");
  decline.onclick = () => choose("decline");
}
let opening = false;
let show: (() => void) | undefined;
const timeout = setTimeout(failed, 15000);
function failed() {
  clearTimeout(timeout);
  window.removeEventListener("message", receive);
  finish("Review unavailable. Return to Echo and check the current editions.");
  reply({ type: "failed" });
}
async function receive(e: MessageEvent) {
  if (!parentWindow) return;
  const msg = accept(e, parentWindow, sites.organizer, id, incoming);
  if (!msg) return;
  if (msg.type === "saved" && show) {
    clearTimeout(timeout);
    window.removeEventListener("message", receive);
    show();
    return;
  }
  if (opening || msg.type !== "open") return;
  opening = true;
  const { key, change } = msg;
  async function send(path: "prepare" | "decide", body: unknown) {
    const response = await fetch(endpoint(path, change.demo, id), {
      signal: AbortSignal.timeout(9000),
      credentials: "omit",
      redirect: "error",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      referrerPolicy: "origin",
    });
    if (!response.ok) throw Error();
    return record.parse(await responseJson(response));
  }
  try {
    const { review, status } = await send("prepare", change);
    if (status !== "review" || !sameReview(review, { id, change, expires: review.expires }))
      throw Error();
    show = () =>
      present(review, async (choice) => {
        try {
          const receipt = await send("decide", { review, choice });
          if (!sameReview(receipt.review, review)) throw Error();
          finish(
            {
              committed: "Calendar released. Return to Echo to verify delivery.",
              declined: "Declined. No change was published.",
              stale: "The approval or calendar changed. Review a fresh check.",
              expired: "This review has expired.",
              review: "The decision is unconfirmed.",
            }[receipt.status],
          );
          reply({ type: "finished", receipt });
        } catch {
          finish("The outcome is unknown. Check status in Echo before trying again.");
          reply({ type: "finished", receipt: null });
        }
      });
    reply({ type: "prepared", review });
  } catch {
    failed();
  }
}
if (parentWindow) {
  window.addEventListener("message", receive);
  reply({ type: "ready" });
} else failed();
