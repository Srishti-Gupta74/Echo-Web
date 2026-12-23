import type { DurableObjectState } from "@cloudflare/workers-types";
import { decision, effect, permission } from "../correction";
import { Publisher, service } from "../http";
import { readJson } from "../organizer/src/transport";
import { scoped, sites } from "../publication";
import { Problem } from "../storage";
import manifest from "./agent-manifest.json";
import links from "./links.json";
import { renderPage } from "./page";
import { sourceMatches } from "./preconditions";
import { venueCatalog } from "./rooms";
import { serialize } from "./serialize";
import network from "./venue_calendar.json";

export class Venue extends Publisher {
  constructor(state: DurableObjectState) {
    super(state, "venue");
  }

  protected override async review(req: Request) {
    const { pathname, searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const demo = searchParams.get("demo");
    if (!id || !demo) throw new Problem(400);
    const stored = this.ledger.lookup(id);
    if (pathname === "/review/status") {
      if (!stored) throw new Problem(404);
      return Response.json(stored);
    }
    const input = await req.json();
    const current = () =>
      readJson(scoped(sites.organizer + "/session.json", demo), AbortSignal.timeout(5000));
    if (pathname === "/review/prepare") {
      const parsed = effect.safeParse(input);
      if (!parsed.success || parsed.data.demo !== demo) throw new Problem(400);
      if (!stored && !sourceMatches(parsed.data, await current())) throw new Problem(409);
      return Response.json(this.ledger.prepare(id, parsed.data));
    }
    const answer = decision.safeParse(input);
    if (
      !answer.success ||
      answer.data.review.id !== id ||
      answer.data.review.change.demo !== demo
    )
      throw new Problem(400);
    const fresh =
      stored?.status === "review" &&
      answer.data.choice === "approve" &&
      sourceMatches(answer.data.review.change, await current());
    return Response.json(this.ledger.decide(answer.data, fresh));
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
