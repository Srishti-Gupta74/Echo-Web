import type { DurableObjectState, SqlStorage } from "@cloudflare/workers-types";
import { type Channel, type Edit, event, rooms, sites } from "./publication";
import { publicationNames } from "./venue/rooms";

export class Problem extends Error {
  constructor(readonly status: number) {
    super();
  }
}

type RecordRow = { version: number; room: string; published: string; active: number };
type Publication = Channel | "approval";
type Profile = { workshop: typeof event; publisher: typeof sites; catalog: string[] };
const defaults = { approval: event.room, page: event.room, calendar: "A-101" };
const first = { approval: event.revision, page: 4, calendar: 7 };

export class Ledger {
  private sql: SqlStorage;
  readonly profile: Profile;
  constructor(
    private state: DurableObjectState,
    private authority: "organizer" | "venue",
  ) {
    this.sql = state.storage.sql;
    this.profile = state.storage.transactionSync(() => {
      this.sql.exec(
        "CREATE TABLE IF NOT EXISTS settings (schema_version INTEGER PRIMARY KEY, profile TEXT NOT NULL)",
      );
      const stored = this.sql
        .exec<{ profile: string }>("SELECT profile FROM settings WHERE schema_version=1")
        .toArray()[0];
      if (stored) return JSON.parse(stored.profile) as Profile;
      this.sql.exec(`CREATE TABLE releases(
    channel TEXT NOT NULL, version INTEGER NOT NULL, room TEXT NOT NULL,
    published TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
    PRIMARY KEY(channel,version)
 )`);
      const profile = { workshop: event, publisher: sites, catalog: rooms };
      this.sql.exec("INSERT INTO settings VALUES (1,?)", JSON.stringify(profile));
      if (authority === "organizer") this.seed("approval");
      else {
        this.seed("page");
        this.seed("calendar");
      }
      return profile;
    });
  }
  private seed(channel: Publication) {
    this.append(channel, first[channel], defaults[channel], true);
  }
  private append(
    channel: Publication,
    version: number,
    room: string,
    available: boolean,
    delay = 0,
  ) {
    this.sql.exec(
      "INSERT INTO releases VALUES (?,?,?,?,?)",
      channel,
      version,
      room,
      new Date(Date.now() + delay * 1000).toISOString(),
      Number(available),
    );
  }
  private recent(channel: Publication) {
    return this.sql
      .exec<RecordRow>(
        "SELECT version,room,published,active FROM releases WHERE channel=? ORDER BY version DESC LIMIT 2",
        channel,
      )
      .toArray();
  }
  latest(channel: Publication, publicRead = false) {
    const [head, prior] = this.recent(channel);
    const row = publicRead && head && Date.parse(head.published) > Date.now() ? prior : head;
    if (!row) throw new Problem(404);
    return {
      version: row.version,
      room: row.room,
      available: Boolean(row.active),
      published: row.published,
    };
  }
  current() {
    const rooms = this.profile.catalog;
    if (this.authority === "venue")
      return {
        page: this.latest("page"),
        calendar: this.latest("calendar"),
        rooms: publicationNames(rooms),
      };
    const [current, prior] = this.recent("approval");
    if (!current) throw new Problem(503);
    const { title, uid, startUtc, endUtc } = this.profile.workshop;
    const { venue, network, calendar, action, reader } = this.profile.publisher;
    return {
      session: { title, uid, startUtc, endUtc },
      target: { venue, network, calendar, action, reader },
      room: current.room,
      revision: current.version,
      updated: current.published,
      previous: prior?.room ?? null,
      rooms,
    };
  }
  private update(
    channel: Publication,
    version: number,
    room: string,
    available: boolean,
    reset = false,
    delay = 0,
  ) {
    const current = this.latest(channel);
    if (current.version !== version) throw new Problem(409);
    const allowed =
      channel === "approval" ? this.profile.catalog : publicationNames(this.profile.catalog);
    if (!allowed.includes(room)) throw new Problem(422);
    if (
      delay &&
      (!available || !current.available || Date.parse(current.published) > Date.now())
    )
      throw new Problem(409);
    if (reset || current.room !== room || current.available !== available)
      this.append(channel, version + 1, room, available, delay);
  }
  commit(change: Edit) {
    return this.state.storage.transactionSync(() => {
      if (this.authority === "organizer" && change.operation === "approve") {
        this.update("approval", change.revision, change.room, true);
      } else if (this.authority === "organizer" && change.operation === "restore") {
        this.update("approval", change.revision, defaults.approval, true, true);
      } else if (this.authority === "venue" && change.operation === "release") {
        this.update(
          change.channel,
          change.version,
          change.room,
          change.available,
          false,
          change.delay,
        );
      } else if (this.authority === "venue" && change.operation === "reset") {
        // Advance both versions even when the rooms match so old tabs cannot publish after reset.
        this.update("page", change.page, defaults.page, true, true);
        this.update("calendar", change.calendar, defaults.calendar, true, true);
      } else throw new Problem(403);
      return this.current();
    });
  }
}
