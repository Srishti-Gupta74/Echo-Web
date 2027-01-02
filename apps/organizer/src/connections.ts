import { z } from "zod";
import type { Approval } from "../../publication";
import type { Source } from "./agent";
import { alertReview } from "./background";
import { extract } from "./external";
import { dataset, entry } from "./schedule";
import { release } from "./sources";
import { CheckError } from "./transport";

export const names = {
  workspace: "Workspace approval",
  web: "Public website",
  calendar: "Public calendar (.ics)",
  conference: "Conference schedule (JSON)",
  feed: "Public CSV feed",
  csv: "CSV schedule",
  file: "Local calendar, HTML or JSON",
  google: "Google Calendar",
  sheet: "Google Sheets",
};
export type Spec = { id: string; kind: keyof typeof names; value: string; range: string };
export const initial = (kind: Spec["kind"]): Spec => ({
  id: crypto.randomUUID(),
  kind,
  value: kind === "google" ? "primary" : "",
  range: "A1:F101",
});
const session = crypto.randomUUID();
const service = (spec: Spec) => (spec.kind === "sheet" ? "sheet" : "calendar");
const document = z.strictObject({
  rows: dataset,
  skipped: z.int().nonnegative(),
  proof: z
    .strictObject({
      id: z.uuidv4(),
      kind: z.enum(["calendar", "sheet"]),
      eligible: z.array(z.string().max(100)).max(1500),
    })
    .optional(),
});
export async function connect(
  path: string,
  body: object,
  signal: AbortSignal,
  timeout = 15000,
) {
  const res = await fetch("http://127.0.0.1:5176/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(timeout), signal]),
  });
  if (!res.ok)
    throw new CheckError("Source unavailable. Check its format, address or sign-in.");
  return (await res.json()) as unknown;
}
export function correction(body: object) {
  return connect("google", { ...body, session }, new AbortController().signal, 120000);
}
export const monitorStorage = "echo.monitor.key";
export async function openAlert(alert: string, signal: AbortSignal) {
  const key = z.uuidv4().parse(localStorage.getItem(monitorStorage));
  return alertReview.parse(
    await connect("alert", { key, alert: z.uuidv4().parse(alert), session }, signal, 65000),
  );
}
export async function account(spec: Spec, action: "status" | "forget" | "connect") {
  const result = await connect(
    "google",
    { session, service: service(spec), action },
    new AbortController().signal,
  );
  if (action === "connect") {
    const { url } = z.object({ url: z.url() }).parse(result);
    if (new URL(url).origin !== "https://accounts.google.com") throw Error();
    return { url, connected: false, configured: true };
  }
  return {
    ...z.object({ connected: z.boolean(), configured: z.boolean().optional() }).parse(result),
    url: "",
  };
}
export function spreadsheetId(value: string) {
  const input = value.trim();
  if (/^[-\w]+$/.test(input)) return input;
  const url = URL.parse(input);
  const id = url?.pathname.match(
    /^\/spreadsheets\/(?:u\/\d+\/)?d\/([-\w]+)(?:\/(?:edit|view|preview)?)?$/,
  )?.[1];
  if (!url || url.origin !== "https://docs.google.com" || url.username || url.password || !id)
    throw new CheckError("Use a spreadsheet ID or a Google Sheets sharing link.");
  return id;
}

export function source(spec: Spec, index: number, owner: Approval): Source {
  const { kind, value, range } = spec;
  const labels = {
    workspace: "Organizer",
    web: "Website",
    calendar: "Calendar",
    conference: "Conference",
    feed: "CSV feed",
    csv: "CSV",
    file: "File",
    google: "Calendar",
    sheet: "Sheet",
  };
  const label = index ? labels[kind] + " " + index : "Reference";
  const base = { label, address: names[kind] };
  if (kind === "workspace")
    return {
      ...base,
      address: owner.session.title,
      read: async (signal) => {
        const current = await release(signal, owner.id);
        if (current.uid !== owner.session.uid) throw Error();
        return {
          skipped: 0,
          rows: [
            entry.parse({
              uid: current.uid,
              title: current.title,
              start: current.startUtc,
              end: current.endUtc,
              location: current.room,
              status: "confirmed",
              evidence: "Organizer revision " + current.revision,
            }),
          ],
        };
      },
    };
  if (!value.trim()) throw new CheckError("Complete all source details.");
  if (kind === "file" || kind === "csv")
    return {
      ...base,
      read: async () =>
        extract(
          kind === "csv"
            ? "csv"
            : value.trimStart().startsWith("BEGIN:VCALENDAR")
              ? "calendar"
              : value.trimStart().startsWith("{")
                ? "conference"
                : "web",
          value,
        ),
    };
  if (kind === "sheet" || kind === "google") {
    const id = kind === "sheet" ? spreadsheetId(value) : value.trim();
    return {
      ...base,
      address: names[kind] + " · " + id + (kind === "sheet" ? " · " + range : ""),
      read: async (signal) =>
        document.parse(
          await connect(
            "google",
            { session, service: service(spec), action: "read", id, range },
            signal,
          ),
        ),
    };
  }
  const url = URL.parse(
    kind === "calendar" ? value.trim().replace(/^webcal:\/\//i, "https://") : value,
  );
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash || url.port)
    throw new CheckError("Use a public HTTPS address without credentials or a fragment.");
  return {
    label,
    address: url.href,
    read: async (signal) =>
      document.parse(
        await connect(
          "read",
          { format: kind === "feed" ? "csv" : kind, url: url.href },
          signal,
        ),
      ),
  };
}
