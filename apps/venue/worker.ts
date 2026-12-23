import type { DurableObjectState } from "@cloudflare/workers-types";
import { permission } from "../correction";
import { Publisher, service } from "../http";
import manifest from "./agent-manifest.json";
import links from "./links.json";
import { renderPage } from "./page";
import { venueCatalog } from "./rooms";
import { serialize } from "./serialize";
import network from "./venue_calendar.json";

export class Venue extends Publisher {
  constructor(state: DurableObjectState) {
    super(state, "venue");
  }
  read(path: string) {
    const { workshop, publisher } = this.ledger.profile;
    if (path === "/rooms.json") {
      const pending = (channel: "page" | "calendar") => {
        const release = this.ledger.latest(channel);
        return Date.parse(release.published) > Date.now() ? release.published : null;
      };
      return Response.json({
        review: permission,
        catalog: venueCatalog(this.ledger.profile.catalog),
        page: pending("page"),
        calendar: pending("calendar"),
      });
    }
    const calendar = path === publisher.calendar;
    const current = this.ledger.latest(calendar ? "calendar" : "page", true);
    if (!current.available) return new Response(null, { status: 503 });
    if (calendar)
      return new Response(serialize(current, workshop), {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'attachment; filename="workshop.ics"',
        },
      });
    const { uid, title, name, venue, startUtc, endUtc, description } = workshop;
    return Response.json({
      uid,
      title,
      name,
      venue,
      startUtc,
      endUtc,
      description,
      ...current,
    });
  }
}
export default service(
  "venue",
  {
    "/agent-manifest.json": manifest,
    "/venue_calendar.json": network,
    "/links.json": links,
  },
  renderPage,
);
