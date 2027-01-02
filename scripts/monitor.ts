import { createHash } from "node:crypto";
import { z } from "zod";
import {
  type MonitorState,
  type MonitorView,
  monitorPlan,
} from "../apps/organizer/src/background.ts";
import { calendarEdits } from "../apps/organizer/src/calendarEdits.ts";
import { compareSchedules, type Entry } from "../apps/organizer/src/schedule.ts";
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
  ]),
  plan: monitorPlan.optional(),
});
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
type Result = NonNullable<MonitorState["latest"]>;
type Snapshot = { rows: Entry[]; skipped: number };
type Reader = (
  source: Parameters<typeof readGoogle>[0],
  signal: AbortSignal,
  token: string,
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
      if (status === "conflict") result.conflicts++;
      else result.unknown++;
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
    signature: digest(JSON.stringify([publication.skipped, signatures.sort()])),
  };
}

export class MonitorService {
  private records = new Map<string, RecordData>();
  private owners = new Map<string, AbortController>();
  private store: Store;
  private read: Reader;
  private refresh: typeof refreshMonitor;
  constructor(store: Store, read: Reader = readGoogle, refresh = refreshMonitor) {
    this.store = store;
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
    let kind: MonitorState["history"][number]["kind"];
    try {
      try {
        const grant = await this.refresh(item.refresh, signal);
        signal.throwIfAborted();
        if (grant.refresh !== item.refresh) {
          next.refresh = grant.refresh;
          this.persist({ ...item, refresh: grant.refresh });
        }
        const { signature, result } = await check(state, this.read, grant.token, signal);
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
    } finally {
      if (this.owners.get(owner) === control) this.owners.delete(owner);
    }
  }
  async tick() {
    for (const item of this.records.values()) {
      if (item.state.next <= Date.now())
        await this.run(item).catch(() => this.storageError(item.owner));
    }
  }
  async handle(input: unknown): Promise<MonitorView | { url: string }> {
    const { key, action, plan } = request.parse(input);
    const owner = digest(key);
    const current = this.records.get(owner);
    if (action === "connect") return monitorLogin(owner);
    if (action === "remove" || action === "pause") {
      this.owners.get(owner)?.abort();
      this.owners.delete(owner);
      if (action === "remove") {
        this.store.remove(owner);
        this.records.delete(owner);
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
