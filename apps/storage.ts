import type { DurableObjectState, SqlStorage } from "@cloudflare/workers-types";
import { type Decision, type Effect, type Operation, record, sameReview } from "./correction";
import { type Channel, type Edit, event, rooms, sites } from "./publication";
import { targetMatches } from "./venue/preconditions";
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
  private currentProfile: Profile;
  constructor(
    private state: DurableObjectState,
    private authority: "organizer" | "venue",
  ) {
    this.sql = state.storage.sql;
    this.currentProfile = state.storage.transactionSync(() => {
      this.sql.exec(
        "CREATE TABLE IF NOT EXISTS settings (schema_version INTEGER PRIMARY KEY, profile TEXT NOT NULL)",
      );
      if (authority === "venue")
        this.sql.exec(
          "CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, receipt TEXT NOT NULL)",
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
  get profile() {
    return this.currentProfile;
  }
  initialize(workshop: typeof event) {
    const current = this.profile.workshop;
    if (current.uid === workshop.uid) {
      if (
        current.title !== workshop.title ||
        current.room !== workshop.room ||
        current.startUtc !== workshop.startUtc ||
        current.endUtc !== workshop.endUtc
      )
        throw new Problem(409);
      return;
    }
    if (this.profile.workshop.uid !== event.uid) throw new Problem(409);
    if (
      this.authority === "venue" &&
      this.sql.exec("SELECT 1 FROM operations LIMIT 1").toArray().length
    )
      throw new Problem(409);
    const profile = { ...this.profile, workshop };
    this.state.storage.transactionSync(() => {
      const channels: Publication[] =
        this.authority === "organizer" ? ["approval"] : ["page", "calendar"];
      for (const channel of channels) {
        if (this.latest(channel).version !== first[channel]) throw new Problem(409);
        this.sql.exec(
          "UPDATE releases SET version=1, room=?,published=? WHERE channel=?",
          workshop.room,
          new Date().toISOString(),
          channel,
        );
      }
      this.sql.exec(
        "UPDATE settings SET profile=? WHERE schema_version=1",
        JSON.stringify(profile),
      );
    });
    this.currentProfile = profile;
  }
  private matches(change: Effect) {
    const { uid, startUtc, endUtc } = this.profile.workshop;
    return change.uid === uid && change.startUtc === startUtc && change.endUtc === endUtc;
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

  lookup(id: string, now = Date.now()): Operation | null {
    if (this.authority !== "venue") throw new Problem(403);
    const row = this.sql
      .exec<{ receipt: string }>("SELECT receipt FROM operations WHERE id=?", id)
      .toArray()[0];
    if (!row) return null;
    const item = record.parse(JSON.parse(row.receipt));
    if (item.status === "review" && item.review.expires <= now)
      return { ...item, status: "expired", at: item.review.expires };
    return item;
  }
  private saveReceipt(item: Operation) {
    const value = record.parse(item);
    this.sql.exec(
      "INSERT OR REPLACE INTO operations VALUES (?,?)",
      value.review.id,
      JSON.stringify(value),
    );
    return value;
  }
  prepare(id: string, change: Effect) {
    return this.state.storage.transactionSync(() => {
      const at = Date.now();
      const previous = this.lookup(id, at);
      if (previous) {
        if (!sameReview({ ...previous.review, change }, previous.review))
          throw new Problem(409);
        return previous;
      }
      if (
        !this.matches(change) ||
        !targetMatches(change, this.latest("calendar"), this.profile.catalog, at)
      )
        throw new Problem(409);
      return this.saveReceipt({
        review: { id, change, expires: at + change.policy.lifetime },
        status: "review",
        at,
        edition: null,
      });
    });
  }
  decide({ review, choice }: Decision, sourceCurrent: boolean) {
    return this.state.storage.transactionSync(() => {
      const at = Date.now();
      const item = this.lookup(review.id, at);
      if (!item || !sameReview(review, item.review)) throw new Problem(409);
      if (item.status !== "review") {
        if (
          (item.status === "committed" && choice === "decline") ||
          (item.status === "declined" && choice === "approve")
        )
          throw new Problem(409);
        return item;
      }
      const change = item.review.change;
      const status =
        choice === "decline"
          ? "declined"
          : sourceCurrent &&
              this.matches(change) &&
              targetMatches(change, this.latest("calendar"), this.profile.catalog, at)
            ? "committed"
            : "stale";
      if (status === "committed") this.update("calendar", change.version, change.after, true);
      return this.saveReceipt({
        ...item,
        at,
        status,
        edition: status === "committed" ? change.version + 1 : null,
      });
    });
  }
  commit(change: Edit) {
    return this.state.storage.transactionSync(() => {
      if (this.authority === "organizer" && change.operation === "approve") {
        this.update("approval", change.revision, change.room, true);
      } else if (this.authority === "organizer" && change.operation === "restore") {
        this.update("approval", change.revision, this.profile.workshop.room, true, true);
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
        this.update("page", change.page, this.profile.workshop.room, true, true);
        this.update(
          "calendar",
          change.calendar,
          this.profile.workshop.uid === event.uid
            ? defaults.calendar
            : this.profile.workshop.room,
          true,
          true,
        );
      } else throw new Problem(403);
      return this.current();
    });
  }
}
