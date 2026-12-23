import { modelClient } from "../organizer/src/model";
import { loadNetwork } from "../organizer/src/networks";
import { createRunner } from "../organizer/src/runtime";
import { readText } from "../organizer/src/transport";
import { networkFor, partners } from "../partners";
import { demoId, scoped, sites } from "../publication";

const form = document.querySelector("form");
const command = document.querySelector("input");
const output = document.querySelector("output");
if (!form || !command || !output) throw new Error("Missing calendar controls");

const raw = new URLSearchParams(location.search).get("demo");
const demo = raw === null ? undefined : demoId.safeParse(raw).data;
const publisher = partners.find((p) => p.origin === location.origin);
if (!publisher) throw Error();
const source = scoped(publisher.origin + sites.calendar, demo);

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
    const site = await loadNetwork(networkFor(publisher), signal, publisher);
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
