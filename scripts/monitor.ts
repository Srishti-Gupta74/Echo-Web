import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import {
  type AlertReview,
  type Delivery,
  type MonitorState,
  type MonitorView,
  monitorPlan,
} from "../apps/organizer/src/background.ts";
import { calendarEdits } from "../apps/organizer/src/calendarEdits.ts";
import { compareSchedules, type Entry } from "../apps/organizer/src/schedule.ts";
import { capture, type ReviewScope, type SourceRead } from "./calendarCorrection.ts";
import {
  AccessExpired,
  monitorGrant,
  monitorLogin,
  readGoogle,
  refreshMonitor,
} from "./google.ts";
import type { RecordData, Store } from "./monitorStore.ts";

const request = z.strictObject({
  key: z.uuidv4(),
  action: z.enum([
    "status",
    "connect",
    "start",
    "pause",
    "resume",
    "run",
    "remove",
    "reconnect",
    "alerts-on",
    "alerts-off",
    "test-alert",
  ]),
  plan: monitorPlan.optional(),
});
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
type Result = NonNullable<MonitorState["latest"]>;
type Notify = (
  count: number | "test",
  signal: AbortSignal,
  alert?: string,
  chrome?: boolean,
) => Promise<Delivery>;
type Snapshot = { rows: Entry[]; skipped: number; items?: unknown[] };
type Reader = (
  source: Parameters<typeof readGoogle>[0],
  signal: AbortSignal,
  token: string,
  tab?: Parameters<typeof readGoogle>[3],
) => Promise<Snapshot>;
class Changed extends Error {}

async function check(state: MonitorState, read: Reader, token: string, signal: AbortSignal) {
  const { sheet, range, calendar, fields } = state.plan;
  const reference = () => read({ service: "sheet", id: sheet, range }, signal, token);
  const first = await reference();
  if (first.skipped || !first.rows.length || first.rows.length > 100) throw Error();
  signal.throwIfAborted();
  const publication = await read(
    { service: "calendar", id: calendar, range: undefined },
    signal,
    token,
  );
  signal.throwIfAborted();
  const second = await reference();
  signal.throwIfAborted();
  if (second.skipped || JSON.stringify(first.rows) !== JSON.stringify(second.rows))
    throw new Changed();
  const findings = compareSchedules(first.rows, publication.rows, fields);
  const result: Result = {
    at: Date.now(),
    events: first.rows.length,
    skipped: publication.skipped,
    unknown: 0,
    conflicts: 0,
    differences: [],
  };
  const signatures: string[] = [];
  const conflicts: string[] = [];
  for (const finding of findings) {
    const { expected, observed, reason } = finding;
    const edits = publication.skipped ? [] : calendarEdits(finding);
    signatures.push(
      JSON.stringify([
        expected.uid ?? expected.title,
        observed?.uid,
        reason,
        fields.map((field) => [field, expected[field], observed?.[field]]),
      ]),
    );
    for (const { name, result: status } of finding.fields) {
      if (status === "match") continue;
      if (status === "conflict") {
        result.conflicts++;
        conflicts.push(
          digest(
            JSON.stringify([
              expected.uid ?? observed?.uid ?? expected.title,
              name,
              expected[name],
              observed?.[name],
            ]),
          ),
        );
      } else result.unknown++;
      result.differences.push({
        name,
        row: expected.evidence,
        title: expected.title,
        expected: expected[name],
        observed: observed?.[name],
        reason,
        result: status,
        suggested: edits.some((edit) => edit.name === name),
      });
    }
  }
  return {
    result,
    conflicts,
    first,
    publication,
    findings,
    signature: digest(JSON.stringify([publication.skipped, signatures.sort()])),
  };
}

const alertRequest = z.strictObject({
  key: z.uuidv4(),
  alert: z.uuidv4(),
  session: z.uuidv4(),
});

function linkConflicts(report: Awaited<ReturnType<typeof check>>, routes: Map<string, string>) {
  let index = 0;
  for (const difference of report.result.differences) {
    if (difference.result !== "conflict") continue;
    const hash = report.conflicts[index++];
    if (hash) difference.alert = routes.get(hash);
  }
}

export class MonitorService {
  private records = new Map<string, RecordData>();
  private owners = new Map<string, AbortController>();
  private store: Store;
  private read: Reader;
  private refresh: typeof refreshMonitor;
  private notify: Notify | undefined;
  private tested = new Map<string, number>();
  constructor(
    store: Store,
    read: Reader = readGoogle,
    refresh = refreshMonitor,
    notify?: Notify,
  ) {
    this.store = store;
    this.notify = notify;
    this.read = read;
    this.refresh = refresh;
    for (const item of store.load()) this.records.set(item.owner, item);
  }
  private persist(value: RecordData) {
    this.store.save(value);
    this.records.set(value.owner, value);
  }
  private async run(item: RecordData) {
    const { owner } = item;
    if (this.owners.has(owner) || item.state.paused || item.state.reconnect) return;
    const control = new AbortController();
    this.owners.set(owner, control);
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(60000)]);
    const next = structuredClone(item);
    const { state } = next;
    let pending: string[] = [];
    let kind: MonitorState["history"][number]["kind"];
    try {
      try {
        const grant = await this.refresh(item.refresh, signal);
        signal.throwIfAborted();
        if (grant.refresh !== item.refresh) {
          next.refresh = grant.refresh;
          this.persist({ ...item, refresh: grant.refresh });
        }
        const report = await check(state, this.read, grant.token, signal);
        const { signature, result, conflicts } = report;
        const notified = new Set(item.notified);
        next.notified = conflicts.filter((id) => notified.has(id));
        if (state.alerts !== false) pending = conflicts.filter((id) => !notified.has(id));
        const previous = new Map(item.routes?.map((r) => [r.hash, r.alert]));
        const announcing = new Set(pending);
        const alert = randomUUID();
        const other = randomUUID();
        next.routes = conflicts.map((hash) => ({
          hash,
          alert: announcing.has(hash) ? alert : (previous.get(hash) ?? other),
        }));
        linkConflicts(report, new Map(next.routes.map((r) => [r.hash, r.alert])));
        kind = !next.signature
          ? "initial"
          : signature !== next.signature
            ? "changed"
            : state.failures
              ? "restored"
              : "unchanged";
        state.latest = result;
        next.signature = signature;
        state.failures = 0;
      } catch (error) {
        if (control.signal.aborted) return;
        state.failures++;
        state.reconnect = error instanceof AccessExpired;
        kind = state.reconnect ? "reconnect" : error instanceof Changed ? "unstable" : "failed";
      }
      if (control.signal.aborted) return;
      const at = Date.now();
      const latest = state.failures ? undefined : state.latest;
      state.history = [
        {
          kind,
          at,
          conflicts: latest?.conflicts ?? 0,
          unknown: latest?.unknown ?? 0,
          skipped: latest?.skipped ?? 0,
        },
        ...state.history,
      ].slice(0, 20);
      state.next =
        at +
        60000 *
          (state.failures
            ? Math.min(
                360,
                Math.max(state.plan.minutes, 5 * 2 ** Math.min(7, state.failures - 1)),
              )
            : state.plan.minutes);
      this.persist(next);
      if (pending.length && this.notify) {
        const target = next.routes?.find((r) => r.hash === pending[0]);
        const delivery = await this.deliver(
          pending.length,
          control.signal,
          target?.alert,
          next.chrome,
        );
        if (control.signal.aborted || this.records.get(owner) !== next) return;
        const notified =
          delivery === "sent" || delivery === "unconfirmed"
            ? [...(next.notified ?? []), ...pending]
            : next.notified;
        this.persist({
          ...next,
          notified,
          state: { ...state, lastAlert: { at: Date.now(), count: pending.length, delivery } },
        });
      }
    } finally {
      if (this.owners.get(owner) === control) this.owners.delete(owner);
    }
  }
  private async deliver(
    count: number | "test",
    signal: AbortSignal,
    alert?: string,
    chrome?: boolean,
  ): Promise<Delivery> {
    try {
      return this.notify ? await this.notify(count, signal, alert, chrome) : "failed";
    } catch {
      return "failed";
    }
  }
  async tick() {
    for (const item of this.records.values()) {
      if (item.state.next <= Date.now())
        await this.run(item).catch(() => this.storageError(item.owner));
    }
  }
  async alert(input: unknown, stop: AbortSignal): Promise<AlertReview> {
    const { key, alert, session } = alertRequest.parse(input);
    const owner = digest(key);
    for (let i = 0; this.owners.has(owner) && i < 20; i++)
      await wait(200, undefined, { signal: stop });
    stop.throwIfAborted();
    const item = this.records.get(owner);
    if (!item || item.state.paused || item.state.reconnect || this.owners.has(owner))
      throw Error();
    const routes = new Map(
      item.routes?.filter((r) => r.alert === alert).map((r) => [r.hash, r.alert]),
    );
    if (!routes.size) return { at: Date.now(), differences: [] };
    const controller = new AbortController();
    this.owners.set(owner, controller);
    const signal = AbortSignal.any([stop, controller.signal, AbortSignal.timeout(60000)]);
    try {
      const grant = await this.refresh(item.refresh, signal);
      signal.throwIfAborted();
      if (grant.refresh !== item.refresh) this.persist({ ...item, refresh: grant.refresh });
      const expires = Date.now() + 600000;
      const current = () => {
        const record = this.records.get(owner);
        return (
          Date.now() < expires &&
          record?.refresh === grant.refresh &&
          !record.state.paused &&
          !record.state.reconnect
        );
      };
      const read = async (source: Parameters<Reader>[0], requestSignal: AbortSignal) => {
        if (!current()) throw Error();
        const data = await this.read(source, requestSignal, grant.token, {
          valid: current,
          expire: () => {
            throw new AccessExpired();
          },
        });
        return { ...data, items: data.items ?? [] };
      };
      const report = await check(item.state, read, grant.token, signal);
      signal.throwIfAborted();
      linkConflicts(report, routes);
      const { first, publication, findings, result } = report;
      const differences = result.differences.filter((d) => d.alert === alert);
      const response: AlertReview = { at: result.at, differences };
      if (!differences.length || publication.skipped || !publication.items?.length)
        return response;
      const choices = findings.flatMap((finding, index) => {
        const { expected, observed } = finding;
        if (!observed?.uid) return [];
        const row = expected.evidence;
        const edits = calendarEdits(finding).filter((edit) => {
          const time = edit.name === "start" || edit.name === "end";
          const relevant = result.differences.filter(
            (d) =>
              d.row === row &&
              (time ? d.name === "start" || d.name === "end" : d.name === edit.name),
          );
          return relevant.length && relevant.every((d) => d.alert === alert);
        });
        return edits.length
          ? [{ index, row, uid: observed.uid, title: expected.title, edits }]
          : [];
      });
      if (!choices.length) return response;
      const { sheet, range, calendar } = item.state.plan;
      const reference: SourceRead = { session, service: "sheet", id: sheet, range };
      const source: SourceRead = {
        session,
        service: "calendar",
        id: calendar,
        range: undefined,
      };
      const scope: ReviewScope = {
        token: grant.token,
        current,
        read: (s, signal) => {
          if (s !== reference && s !== source) throw Error();
          return read(s, signal);
        },
        selections: choices.map(({ index, edits }) => ({
          index,
          fields: edits.map((e) => e.name),
        })),
      };
      const evidence = capture(
        source,
        { ...publication, items: publication.items },
        scope,
      ).proof;
      if (!evidence) return response;
      const eligible = choices.filter((c) =>
        evidence.eligible.includes(findings[c.index]?.observed?.evidence ?? ""),
      );
      if (!eligible.length) return response;
      const proof = capture(reference, { ...first, items: [] }, scope).proof;
      if (proof)
        response.review = { sheet: proof.id, calendar: evidence.id, choices: eligible };
      return response;
    } finally {
      if (this.owners.get(owner) === controller) this.owners.delete(owner);
    }
  }
  async handle(input: unknown, chrome = true): Promise<MonitorView | { url: string }> {
    const { key, action, plan } = request.parse(input);
    const owner = digest(key);
    const current = this.records.get(owner);
    let testDelivery: Delivery | undefined;
    if (action === "connect") return monitorLogin(owner);
    if (action === "alerts-on" || action === "alerts-off") {
      if (!current || this.owners.has(owner)) throw Error();
      this.persist({ ...current, state: { ...current.state, alerts: action === "alerts-on" } });
    } else if (action === "test-alert") {
      if (!current || !this.notify || (this.tested.get(owner) ?? 0) > Date.now()) throw Error();
      this.tested.set(owner, Date.now() + 15000);
      testDelivery = await this.deliver(
        "test",
        AbortSignal.timeout(11000),
        current.routes?.at(-1)?.alert,
        chrome,
      );
    } else if (action === "remove" || action === "pause") {
      this.owners.get(owner)?.abort();
      this.owners.delete(owner);
      if (action === "remove") {
        this.store.remove(owner);
        this.records.delete(owner);
        this.tested.delete(owner);
        monitorGrant(owner, true);
      } else if (current)
        this.persist({ ...current, state: { ...current.state, paused: true } });
    } else if (action === "start" || action === "reconnect") {
      const refresh = monitorGrant(owner);
      if (!refresh || this.owners.has(owner)) throw Error();
      if (action === "start") {
        if (!plan || current || this.records.size >= 12) throw Error();
        this.persist({
          owner,
          chrome,
          refresh,
          state: {
            plan,
            paused: false,
            reconnect: false,
            next: Date.now(),
            failures: 0,
            history: [],
          },
        });
      } else {
        if (!current) throw Error();
        this.persist({
          ...current,
          refresh,
          state: { ...current.state, reconnect: false, next: Date.now() },
        });
      }
      monitorGrant(owner, true);
    } else if (action === "resume") {
      if (!current?.state.paused || current.state.reconnect) throw Error();
      this.persist({
        ...current,
        state: { ...current.state, paused: false, next: Date.now() },
      });
    } else if (
      action === "run" &&
      (!current || current.state.paused || current.state.reconnect)
    )
      throw Error();
    const item = this.records.get(owner);
    if (item && ["start", "resume", "run", "reconnect"].includes(action))
      void this.run(item).catch(() => this.storageError(owner));
    return {
      enabled: true,
      testDelivery,
      connected: !!monitorGrant(owner),
      running: this.owners.has(owner),
      state: this.records.get(owner)?.state,
    };
  }
  private storageError(owner: string) {
    const item = this.records.get(owner);
    if (item) item.state.paused = true;
    console.error("Background monitoring paused. Check local storage.");
  }
}
