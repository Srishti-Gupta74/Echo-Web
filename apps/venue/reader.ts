import { z } from "zod";
import { modelClient } from "../organizer/src/model";
import { loadNetwork, peer } from "../organizer/src/networks";
import { createRunner } from "../organizer/src/runtime";
import { readJson, readText } from "../organizer/src/transport";
import { calendarUrl, demoId, edition, scoped, sites } from "../publication";

const form = document.querySelector("form");
const command = document.querySelector("input");
const output = document.querySelector("output");
if (!form || !command || !output) throw new Error("Missing calendar controls");

const raw = new URLSearchParams(location.search).get("demo");
const demo = raw === null ? undefined : demoId.safeParse(raw).data;
const source = calendarUrl(demo);
const page = edition.extend({
  name: z.string(),
  venue: z.string(),
  title: z.string(),
  description: z.string(),
  startUtc: z.iso.datetime(),
  endUtc: z.iso.datetime(),
});
function find(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error("Missing event section");
  return element;
}
async function showEvent() {
  const status = find("#loading");
  if (raw !== null && !demo) {
    status.textContent = "This event link is invalid.";
    find("nav").hidden = true;
    find("#calendar").hidden = true;
    return;
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[download]"))
    link.href = source;
  try {
    const info = page.parse(
      await readJson(scoped("/publication.json", demo), AbortSignal.timeout(10000)),
    );
    const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "full" });
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", timeStyle: "short" });
    find("#forum").textContent = info.name;
    find("#title").textContent = info.title;
    find("#abstract").textContent = info.description;
    find("#venue").textContent = info.venue;
    find("#room").textContent = info.room;
    find("#date").textContent = date.format(new Date(info.startUtc));
    find("#time").textContent =
      `${time.format(new Date(info.startUtc))} – ${time.format(new Date(info.endUtc))} UTC`;
    find("#updated").textContent = `Page updated ${new Date(info.published).toUTCString()}`;
    status.hidden = true;
    find("article").hidden = false;
    find("#visit").hidden = false;
  } catch {
    find('a[href="#visit"]').hidden = true;
    status.textContent =
      "The event page is temporarily unavailable. The calendar is published independently.";
  }
}
void showEvent();

const id = location.hash.slice(1);
if (window.opener && /^[a-f0-9-]{36}$/.test(id)) {
  window.opener.postMessage({ type: "reader-ready", id }, sites.organizer);
  window.opener = null;
  history.replaceState(null, "", location.pathname + location.search);
}

let active: AbortController | undefined;
form.onsubmit = async (event) => {
  event.preventDefault();
  active?.abort();
  const request = new AbortController();
  active = request;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)]);
  output.textContent = "Reading the file…";
  try {
    const site = await loadNetwork(peer, signal);
    const router = site.manifest.llm_router;
    const run = await createRunner({
      signal,
      agents: [],
      client: modelClient(router.base_url, router.model, signal),
      consent: async () => "decline",
      resolveRemote: async () => {
        throw new Error("No peers allowed");
      },
    });
    let file: string | undefined;
    await run({ ...site, local: true }, command.value, async () => {
      if (file !== undefined) throw new Error("Already read");
      file = await readText(source, signal, "text/calendar");
      return { file };
    });
    signal.throwIfAborted();
    if (!file) throw new Error("No file received");
    output.textContent = file;
  } catch {
    if (!request.signal.aborted) output.textContent = "The calendar could not be read.";
  }
};
