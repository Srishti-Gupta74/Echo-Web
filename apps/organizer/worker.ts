import type { DurableObjectState } from "@cloudflare/workers-types";
import { Publisher, service } from "../http";

export class Organizer extends Publisher {
  constructor(state: DurableObjectState) {
    super(state, "organizer");
  }
  read() {
    const { uid, title, startUtc, endUtc, status } = this.ledger.profile.workshop;
    const { version, room } = this.ledger.latest("approval");
    return Response.json({ uid, title, startUtc, endUtc, status, revision: version, room });
  }
}
export default service("organizer");
