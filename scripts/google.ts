import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { entry, sheetRows } from "../apps/organizer/src/schedule.ts";
import { capture, correct, disconnect, type SourceRead } from "./calendarCorrection.ts";

const redirect = "http://127.0.0.1:5176/callback";
const editScope = "https://www.googleapis.com/auth/calendar.events.owned";
const scopes = { calendar: "calendar.events.readonly", sheet: "spreadsheets.readonly" };
const service = z.enum(["calendar", "sheet"]);
type Service = z.infer<typeof service>;
const session = z.uuidv4();
const client = z.object({
  installed: z.object({
    client_id: z.string().endsWith(".apps.googleusercontent.com"),
    client_secret: z.string().min(1),
  }),
});
const pending = new Map<
  string,
  {
    verifier: string;
    slot: string;
    edit: boolean;
    offline: boolean;
    expires: number;
    used?: boolean;
  }
>();
const staged = new Map<string, { refresh: string; expires: number }>();
const monitorScopes = Object.values(scopes).map(
  (name) => "https://www.googleapis.com/auth/" + name,
);
export class AccessExpired extends Error {}
const grants = new Map<string, { token: string; expires: number }>();
const slotOf = (id: string, kind: Service) => id + "/" + kind;
function cleanup() {
  for (const map of [pending, grants, staged])
    for (const [key, value] of map) if (Date.now() >= value.expires) map.delete(key);
}
setInterval(cleanup, 60000).unref();
async function config() {
  const path = process.env.ECHO_GOOGLE_CLIENT;
  if (!path) throw Error();
  return client.parse(JSON.parse(await readFile(path, "utf8"))).installed;
}
export async function callback(url: URL) {
  const state = url.searchParams.get("state") ?? "";
  const response = url.searchParams.get("code");
  const auth = pending.get(state);
  if (!auth || !response || auth.expires <= Date.now()) return false;
  const body = new URLSearchParams({
    ...(await config()),
    code: response,
    code_verifier: auth.verifier,
    grant_type: "authorization_code",
    redirect_uri: redirect,
  });
  if (pending.get(state) !== auth || auth.used) return false;
  auth.used = true;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return false;
  const grant = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      expires_in: z.number().positive(),
      scope: z.string().optional(),
    })
    .parse(await res.json());
  if (
    !pending.delete(state) ||
    auth.expires <= Date.now() ||
    (auth.edit && !grant.scope?.split(" ").includes(editScope))
  )
    return false;
  if (auth.offline) {
    const permissions = grant.scope?.split(" ") ?? [];
    if (
      !grant.refresh_token ||
      !monitorScopes.every((scope) => permissions.includes(scope)) ||
      permissions.some((scope) => !monitorScopes.includes(scope))
    )
      return false;
    staged.set(auth.slot, { refresh: grant.refresh_token, expires: Date.now() + 600000 });
    return true;
  }
  grants.set(auth.slot, {
    token: grant.access_token,
    expires: Math.min(
      auth.edit ? auth.expires : Infinity,
      Date.now() + 1000 * Math.min(3600, grant.expires_in),
    ),
  });
  return true;
}

const eventDate = z.object({ dateTime: z.string().optional(), date: z.string().optional() });
const item = z.object({
  summary: z.string(),
  iCalUID: z.string(),
  start: eventDate,
  end: eventDate,
  location: z.string().optional(),
  status: z.string(),
});
export function googleEvents(data: unknown, allowEmpty = false) {
  const page = z
    .object({ items: z.array(z.unknown()).max(1500), nextPageToken: z.never().optional() })
    .parse(data);
  const rows = page.items.flatMap((data, i) => {
    try {
      const v = item.parse(data);
      return [
        entry.parse({
          uid: v.iCalUID,
          title: v.summary,
          start: v.start.dateTime ?? v.start.date,
          end: v.end.dateTime ?? v.end.date,
          location: v.location,
          status: v.status,
          evidence: "Calendar event " + (i + 1),
        }),
      ];
    } catch {
      return [];
    }
  });
  if (!rows.length && !allowEmpty) throw Error();
  return { rows, skipped: page.items.length - rows.length };
}
const request = z.strictObject({
  session,
  service,
  action: z.enum(["connect", "status", "forget", "read"]),
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_@.+-]{1,256}$/)
    .optional(),
  range: z.string().trim().min(1).max(100).optional(),
});

function forget(slot: string) {
  grants.delete(slot);
  staged.delete(slot);
  for (const [state, auth] of pending) if (auth.slot === slot) pending.delete(state);
}
async function authorize(slot: string, scope: string, expires: number, offline = false) {
  if (pending.size >= 16) throw Error();
  const { client_id } = await config();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const params = new URLSearchParams({
    client_id,
    state,
    redirect_uri: redirect,
    response_type: "code",
    ...(offline ? { access_type: "offline", prompt: "consent" } : {}),
    scope,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  pending.set(state, { slot, verifier, expires, offline, edit: scope === editScope });
  return { url: "https://accounts.google.com/o/oauth2/v2/auth?" + params };
}
export async function monitorLogin(owner: string) {
  const slot = "monitor/" + owner;
  forget(slot);
  return authorize(slot, monitorScopes.join(" "), Date.now() + 600000, true);
}
export function monitorGrant(owner: string, consume = false) {
  cleanup();
  const slot = "monitor/" + owner;
  const refresh = staged.get(slot)?.refresh;
  if (consume) forget(slot);
  return refresh;
}
export async function refreshMonitor(refresh: string, signal: AbortSignal) {
  const body = new URLSearchParams({
    ...(await config()),
    grant_type: "refresh_token",
    refresh_token: refresh,
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    if (z.object({ error: z.literal("invalid_grant") }).safeParse(result).success)
      throw new AccessExpired();
    throw Error();
  }
  const grant = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      scope: z.string().optional(),
    })
    .parse(result);
  if (
    grant.scope &&
    (!monitorScopes.every((scope) => grant.scope?.split(" ").includes(scope)) ||
      grant.scope.split(" ").some((scope) => !monitorScopes.includes(scope)))
  )
    throw new AccessExpired();
  return { token: grant.access_token, refresh: grant.refresh_token ?? refresh };
}
export async function google(input: unknown, signal: AbortSignal) {
  cleanup();
  if (
    z
      .object({ action: z.enum(["review", "ready", "cancel", "approve", "verify"]) })
      .safeParse(input).success
  )
    return correct(input, signal, {
      authorize: (op, expires) => authorize(op, editScope, expires),
      forget,
      token: (slot) => {
        const grant = grants.get(slot);
        return grant && Date.now() < grant.expires ? grant.token : undefined;
      },
      read,
    });
  const { session, service, action, id, range } = request.parse(input);
  const slot = slotOf(session, service);
  if (action === "status")
    return { connected: grants.has(slot), configured: !!process.env.ECHO_GOOGLE_CLIENT };
  if (action !== "read") {
    forget(slot);
    disconnect(session, forget);
    if (action === "forget") return { connected: false };
    return authorize(
      slot,
      "https://www.googleapis.com/auth/" + scopes[service],
      Date.now() + 180000,
    );
  }
  if (!id) throw Error();
  const source = { session, service, id, range };
  const snapshot = await read(source, signal);
  return capture(source, snapshot);
}
async function read({ session, service, id, range }: SourceRead, signal: AbortSignal) {
  const slot = slotOf(session, service);
  const grant = grants.get(slot);
  if (!grant) throw Error();
  return readGoogle({ service, id, range }, signal, grant.token, {
    valid: () => grants.get(slot) === grant && grant.expires > Date.now(),
    expire: () => {
      if (grants.get(slot) === grant) grants.delete(slot);
    },
  });
}

export async function readGoogle(
  { service, id, range }: Omit<SourceRead, "session">,
  signal: AbortSignal,
  token: string,
  tab?: { valid: () => boolean; expire: () => void },
) {
  if (!id || id === "." || id === "..") throw Error();
  const resource = encodeURIComponent(id);
  let url: URL;
  if (service === "sheet") {
    if (
      !range ||
      !/^(?:[^!/\\]+!)?[A-Z]{1,3}\d*:[A-Z]{1,3}\d*$/.test(range) ||
      !/^[-\w]+$/.test(id)
    )
      throw Error();
    url = new URL(
      "https://sheets.googleapis.com/v4/spreadsheets/" +
        resource +
        "/values/" +
        encodeURIComponent(range),
    );
  } else {
    url = new URL("https://www.googleapis.com/calendar/v3/calendars/" + resource + "/events");
    url.search = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      timeMin: new Date().toISOString(),
      timeMax: new Date(Date.now() + 90 * 86400000).toISOString(),
      fields: tab
        ? "nextPageToken,accessRole,items(summary,iCalUID,start,end,endTimeUnspecified,status,location,id,etag,eventType,organizer(self),attendees(responseStatus),attendeesOmitted,recurringEventId,recurrence,locked)"
        : "nextPageToken,items(summary,iCalUID,start,end,status,location)",
    }).toString();
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  let size = 0;
  const items: unknown[] = [];
  let owner = true;
  const seen = new Set<string>();
  for (let page = 0; page < 6; page++) {
    deadline.throwIfAborted();
    if (tab && !tab.valid()) throw Error();
    const res = await fetch(new URL(url), {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: deadline,
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      if (res.status === 401) {
        if (!tab) throw new AccessExpired();
        tab.expire();
      }
      throw Error();
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1048576) throw Error();
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    deadline.throwIfAborted();
    if (tab && !tab.valid()) throw Error();
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (service === "sheet") {
      const row = Number(range?.match(/([0-9]+):[A-Z]+[0-9]*$/)?.[1] ?? "1");
      if (!Number.isSafeInteger(row) || row < 1 || row > 10000000) throw Error();
      return {
        rows: sheetRows(z.object({ values: z.unknown() }).parse(data).values, row),
        skipped: 0,
        items,
      };
    }
    const next = z
      .object({
        items: z.array(z.unknown()).max(250),
        accessRole: z.string().optional(),
        nextPageToken: z.string().min(1).max(4096).optional(),
      })
      .parse(data);
    owner &&= next.accessRole === "owner";
    items.push(...next.items);
    if (!next.nextPageToken)
      return { ...googleEvents({ items }, !tab), items: tab && owner ? items : [] };
    if (seen.has(next.nextPageToken)) throw Error();
    seen.add(next.nextPageToken);
    url.searchParams.set("pageToken", next.nextPageToken);
  }
  throw Error();
}
