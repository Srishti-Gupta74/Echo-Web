import type { DurableObjectState } from "@cloudflare/workers-types";
import { service } from "../http";
import { edition, event, rooms, sites } from "../publication";
import { renderPage } from "../venue/page";
import { serialize } from "../venue/serialize";
import manifest from "./agent-manifest.json";
import network from "./venue_calendar.json";

const origin = "http://127.0.0.1:5175";
const policy = {
  catalog: {
    version: 1,
    origin: origin,
    rooms,
    aliases: [
      {
        name: "Gallery",
        room: "B-204",
        from: "2026-01-01T00:00:00Z",
        until: "2028-01-01T00:00:00Z",
      },
      {
        name: "Studio",
        room: "C-301",
        from: "2026-01-01T00:00:00Z",
        until: "2028-01-01T00:00:00Z",
      },
    ],
  },
  page: null,
  calendar: null,
};
export class Archive {
  constructor(private state: DurableObjectState) {
    const sql = state.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS archive (channel TEXT PRIMARY KEY, edition TEXT NOT NULL)",
    );
    for (const [channel, room] of [
      ["page", "Gallery"],
      ["calendar", "Studio"],
    ] as const) {
      sql.exec(
        "INSERT OR IGNORE INTO archive VALUES (?,?)",
        channel,
        JSON.stringify({
          room,
          version: 1,
          published: new Date().toISOString(),
          available: true,
        }),
      );
    }
  }
  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") return new Response(null, { status: 405 });
    if (path === "/rooms.json") return Response.json(policy);
    const calendar = path === sites.calendar;
    const row = this.state.storage.sql
      .exec<{ edition: string }>(
        "SELECT edition FROM archive WHERE channel=?",
        calendar ? "calendar" : "page",
      )
      .one();
    const item = edition.parse(JSON.parse(row.edition));
    if (calendar)
      return new Response(serialize(item, event, "-//Riverside//Programme//EN"), {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'attachment; filename="workshop.ics"',
        },
      });
    const { uid, title, name, startUtc, endUtc, description } = event;
    return Response.json({
      uid,
      title,
      name,
      venue: "Riverside Arts Centre",
      startUtc,
      endUtc,
      description,
      ...item,
    });
  }
}
export default service(
  { origin, page: "/directory" },
  { "/agent-manifest.json": manifest, "/venue_calendar.json": network },
  (shell, publication, demo) => renderPage(shell, publication, demo, origin),
);
