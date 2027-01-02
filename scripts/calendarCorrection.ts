import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  calendarEdits,
  type Editable,
  maxReviewEvents,
  type Selection,
  selection,
} from "../apps/organizer/src/calendarEdits.ts";
import { compareSchedules, type Entry, entry } from "../apps/organizer/src/schedule.ts";

export type SourceRead = {
  session: string;
  service: "sheet" | "calendar";
  id: string;
  range: string | undefined;
};
type Snapshot = { rows: Entry[]; skipped: number; items: unknown[] };
type Access = {
  read: (source: SourceRead, signal: AbortSignal) => Promise<Snapshot>;
  authorize: (operation: string, expires: number) => Promise<{ url: string }>;
  forget: (slot: string) => void;
  token: (slot: string) => string | undefined;
};
const boundary = z.object({ timeZone: z.string().max(128).optional() });
const eligible = z.object({
  start: boundary,
  end: boundary,
  endTimeUnspecified: z.literal(false).optional(),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,1024}$/),
  etag: z.string().regex(/^"[a-zA-Z0-9_-]{1,128}"$/),
  organizer: z.object({ self: z.literal(true) }),
  status: z.literal("confirmed"),
  eventType: z.literal("default"),
  attendees: z.array(z.never()).max(0).optional(),
  attendeesOmitted: z.literal(false).optional(),
  locked: z.literal(false).optional(),
  recurrence: z.never().optional(),
  recurringEventId: z.never().optional(),
});
export type ReviewScope = {
  current: () => boolean;
  token: string;
  read: Access["read"];
  selections: Selection[];
};
function evidence(source: SourceRead, data: Snapshot, scope?: ReviewScope) {
  const targets = new Map<string, z.infer<typeof eligible>>();
  if (source.service === "calendar" && source.id.toLowerCase() !== "primary" && !data.skipped)
    data.items.forEach((raw, i) => {
      const parsed = eligible.safeParse(raw);
      const row = data.rows[i];
      if (parsed.success && row?.start && row.end) targets.set(row.evidence, parsed.data);
    });
  return { source, targets, rows: data.rows, expires: Date.now() + 600000, scope };
}
type Evidence = ReturnType<typeof evidence>;
const receipts = new Map<string, Evidence>();
type Item = Selection & {
  target: Change;
  progress: "blocked" | "sent" | "stale" | "denied" | "limited";
  acknowledged: boolean;
};
type Operation = {
  sheet: Evidence;
  calendar: Evidence;
  items: Item[];
  expires: number;
  started: boolean;
  finished: boolean;
};
const operations = new Map<string, Operation>();
function prune() {
  const now = Date.now();
  for (const [key, snapshot] of receipts) if (snapshot.expires <= now) receipts.delete(key);
  for (const [key, op] of operations)
    if (op.expires + (op.started ? 600000 : 0) <= now) operations.delete(key);
}
setInterval(prune, 60000).unref();
export function disconnect(session: string, forget: Access["forget"]) {
  for (const [key, receipt] of receipts)
    if (receipt.source.session === session) receipts.delete(key);
  for (const [id, op] of operations)
    if (op.sheet.source.session === session) {
      forget(id);
      operations.delete(id);
    }
}
export function capture(source: SourceRead, data: Snapshot, scope?: ReviewScope) {
  const { rows, skipped } = data;
  const snapshot = evidence(source, data, scope);
  if (source.service === "sheet" ? rows.length > 100 : !snapshot.targets.size)
    return { rows, skipped };
  prune();
  if (receipts.size >= 32) {
    const first = receipts.keys().next().value;
    if (first) receipts.delete(first);
  }
  const id = randomUUID();
  receipts.set(id, snapshot);
  return {
    rows,
    skipped,
    proof: { id, kind: source.service, eligible: [...snapshot.targets.keys()] },
  };
}
function change(sheet: Evidence, calendar: Evidence, index: number, fields: Editable[]) {
  const finding = compareSchedules(sheet.rows, calendar.rows, fields)[index];
  const event = finding?.observed;
  const target = event && calendar.targets.get(event.evidence);
  if (!finding || !event?.uid || !target) throw Error();
  const changes = calendarEdits(finding);
  if (changes.length !== fields.length || !changes.every((c) => fields.includes(c.name)))
    throw Error();
  return {
    id: target.id,
    etag: target.etag,
    uid: event.uid,
    title: event.title,
    start: event.start,
    end: event.end,
    row: finding.expected.evidence,
    changes,
    zones: { start: target.start.timeZone, end: target.end.timeZone },
  };
}
type Change = ReturnType<typeof change>;
function patch(target: Change, operation: string) {
  const body: Record<string, unknown> = {
    extendedProperties: { private: { echoCalendarOperation: operation } },
  };
  for (const { name, to } of target.changes) {
    if (name === "start" || name === "end") {
      body[name] =
        to.length === 10 ? { date: to } : { dateTime: to, timeZone: target.zones[name] };
    } else body[name === "title" ? "summary" : "location"] = to;
  }
  return body;
}
const key = z.uuidv4();
const request = z.union([
  z.strictObject({
    session: key,
    action: z.literal("review"),
    sheet: key,
    calendar: key,
    selections: z
      .array(selection)
      .min(1)
      .max(maxReviewEvents)
      .refine((rows) => new Set(rows.map((r) => r.index)).size === rows.length),
  }),
  z.strictObject({
    session: key,
    action: z.enum(["ready", "cancel", "approve", "verify"]),
    operation: key,
  }),
]);
function eventUrl(calendar: Evidence, target: Change) {
  return new URL(
    "https://www.googleapis.com/calendar/v3/calendars/" +
      encodeURIComponent(calendar.source.id) +
      "/events/" +
      encodeURIComponent(target.id),
  );
}
async function readBack(
  calendar: Evidence,
  target: Change,
  token: string,
  signal: AbortSignal,
) {
  const url = eventUrl(calendar, target);
  url.searchParams.set(
    "fields",
    "id,iCalUID,summary,start,end,location,status,extendedProperties/private",
  );
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal,
  });
  if (!response.ok || !response.body) throw Error();
  const buffer: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 131072) throw Error();
    buffer.push(chunk);
  }
  const when = z.union([
    z.object({ date: z.iso.date(), dateTime: z.never().optional() }).transform((v) => v.date),
    z
      .object({ dateTime: z.iso.datetime({ offset: true }), date: z.never().optional() })
      .transform((v) => v.dateTime),
  ]);
  const event = z
    .object({
      id: z.literal(target.id),
      summary: z.string(),
      start: when,
      end: when,
      iCalUID: z.literal(target.uid),
      status: z.literal("confirmed"),
      location: z.string().max(300).optional(),
      extendedProperties: z
        .object({
          private: z.object({ echoCalendarOperation: z.string().optional() }).optional(),
        })
        .optional(),
    })
    .parse(JSON.parse(Buffer.concat(buffer).toString("utf8")));
  const observed = entry.parse({
    title: event.summary,
    location: event.location,
    start: event.start,
    end: event.end,
    evidence: "Calendar readback",
  });
  return { observed, marker: event.extendedProperties?.private?.echoCalendarOperation };
}

export async function correct(input: unknown, signal: AbortSignal, access: Access) {
  prune();
  const req = request.parse(input);
  const { session, action } = req;
  if (action === "review") {
    const sheet = receipts.get(req.sheet);
    const calendar = receipts.get(req.calendar);
    if (
      !sheet ||
      !calendar ||
      sheet.source.service !== "sheet" ||
      calendar.source.service !== "calendar" ||
      sheet.source.session !== session ||
      calendar.source.session !== session ||
      sheet.scope !== calendar.scope ||
      (sheet.scope &&
        (!sheet.scope.current() ||
          !req.selections.every(({ index, fields }) =>
            sheet.scope?.selections.some(
              (allowed) =>
                allowed.index === index &&
                JSON.stringify(allowed.fields) === JSON.stringify(fields),
            ),
          ))) ||
      operations.size >= 32
    )
      throw Error();
    const items: Item[] = req.selections.map(({ index, fields }) => ({
      index,
      fields,
      target: change(sheet, calendar, index, fields),
      progress: "blocked",
      acknowledged: false,
    }));
    if (new Set(items.map((item) => item.target.id)).size !== items.length) throw Error();
    const operation = randomUUID();
    const expires = Date.now() + 180000;
    const auth = await access.authorize(operation, expires);
    if (receipts.get(req.sheet) !== sheet || receipts.get(req.calendar) !== calendar) {
      access.forget(operation);
      throw Error();
    }
    operations.set(operation, {
      sheet,
      calendar,
      items,
      expires,
      started: false,
      finished: false,
    });
    return {
      ...auth,
      operation,
      expires,
      events: items.map(({ target }) => ({
        title: target.title,
        start: target.start,
        end: target.end,
        changes: target.changes,
        uid: target.uid,
        row: target.row,
        event: target.id,
      })),
      sheet: sheet.source.id,
      range: sheet.source.range,
      calendar: calendar.source.id,
    };
  }
  const { operation } = req;
  const op = operations.get(operation);
  if (!op || op.sheet.source.session !== session) throw Error();
  if (action === "cancel" && !op.started) {
    operations.delete(operation);
    access.forget(operation);
    return { cancelled: true };
  }

  const scope = op.sheet.scope;
  if (scope) {
    const original = access;
    access = {
      ...original,
      read: scope.read,
      token: (slot) =>
        slot === session + "/sheet" || slot === session + "/calendar"
          ? scope.current()
            ? scope.token
            : undefined
          : original.token(slot),
    };
  }
  const current = () =>
    operations.get(operation) === op &&
    !!access.token(session + "/sheet") &&
    !!access.token(session + "/calendar");
  if (action === "ready")
    return { ready: !!access.token(operation) && current() && !op.started };
  if (action === "approve") {
    const writer = access.token(operation);
    if (!writer || !current() || op.started || op.expires <= Date.now()) throw Error();
    op.started = true;
    access.forget(operation);
    try {
      await applyChanges(op, operation, writer, access, current, signal);
    } finally {
      op.finished = true;
    }
  } else if (action !== "verify" || !op.finished) throw Error();
  return { results: await verifyChanges(op, operation, access, current, signal) };
}

async function applyChanges(
  op: Operation,
  operation: string,
  writer: string,
  access: Access,
  current: () => boolean,
  signal: AbortSignal,
) {
  const { calendar, sheet, items } = op;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
  try {
    const fresh = evidence(calendar.source, await access.read(calendar.source, limit));
    for (const { index, fields, target } of items) {
      if (JSON.stringify(change(sheet, fresh, index, fields)) !== JSON.stringify(target))
        return;
    }
  } catch {
    return;
  }
  for (const item of items) {
    if (limit.aborted || !current() || op.expires <= Date.now()) break;
    try {
      const fresh = await access.read(sheet.source, limit);
      if (fresh.skipped || JSON.stringify(fresh.rows) !== JSON.stringify(sheet.rows)) break;
    } catch {
      break;
    }
    if (limit.aborted || !current() || op.expires <= Date.now()) break;
    const url = eventUrl(calendar, item.target);
    url.searchParams.set("fields", "id");
    item.progress = "sent";
    try {
      const res = await fetch(url, {
        method: "PATCH",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + writer,
          "Content-Type": "application/json",
          "If-Match": item.target.etag,
        },
        body: JSON.stringify(patch(item.target, operation)),
      });
      item.acknowledged = res.ok;
      if (res.status === 412) item.progress = "stale";
      if ([400, 401, 403, 404].includes(res.status)) item.progress = "denied";
      if (res.status === 429) item.progress = "limited";
      await res.body?.cancel();
      if ([401, 403, 429].includes(res.status) || res.status >= 500) break;
    } catch {
      // The last write might have committed. Stop dispatching and reconcile by reading.
      break;
    }
  }
}

async function verifyChanges(
  op: Operation,
  operation: string,
  access: Access,
  current: () => boolean,
  signal: AbortSignal,
) {
  const { sheet, calendar, items } = op;
  const reader = access.token(calendar.source.session + "/calendar");
  const readings = new Map<string, Awaited<ReturnType<typeof readBack>> & { at: number }>();
  const sent = items.filter((item) => item.progress === "sent");
  if (reader && current()) {
    for (let i = 0; i < sent.length; i += 3) {
      if (signal.aborted || !current()) break;
      await Promise.all(
        sent.slice(i, i + 3).map(async ({ target }) => {
          try {
            const result = await readBack(
              calendar,
              target,
              reader,
              AbortSignal.any([signal, AbortSignal.timeout(12000)]),
            );
            readings.set(target.id, { ...result, at: Date.now() });
          } catch {
            // A failed read leaves only this event unresolved.
          }
        }),
      );
    }
  }
  const fresh =
    sent.length && current() && !signal.aborted
      ? await access.read(sheet.source, signal).catch(() => undefined)
      : undefined;
  return items.map(({ target, index, progress, acknowledged }) => {
    const event = target.id;
    if (progress !== "sent") return { event, status: progress };
    const reading = readings.get(event);
    if (
      !reading ||
      !current() ||
      !fresh ||
      fresh.skipped ||
      JSON.stringify(fresh.rows[index]) !== JSON.stringify(sheet.rows[index])
    )
      return { event, status: "unknown", acknowledged };
    const matches = target.changes.every((c) => reading.observed[c.name] === c.to);
    return {
      event,
      status: matches ? (reading.marker === operation ? "verified" : "observed") : "different",
      acknowledged,
      at: reading.at,
      observations: target.changes.map(({ name }) => ({
        name,
        value: reading.observed[name] ?? null,
      })),
    };
  });
}
