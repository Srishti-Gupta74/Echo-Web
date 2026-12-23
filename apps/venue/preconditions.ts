import { resolveRoom } from "../catalog";
import type { Effect } from "../correction";
import { readApprovedSession } from "../organizer/src/session";
import type { Edition } from "../publication";
import { venueCatalog } from "./rooms";
export function sourceMatches(change: Effect, input: unknown) {
  const approval = readApprovedSession(input);
  return (
    approval?.uid === change.uid &&
    approval.startUtc === change.startUtc &&
    approval.endUtc === change.endUtc &&
    approval.revision === change.revision &&
    approval.room === change.after
  );
}
export function targetMatches(change: Effect, current: Edition, rooms: string[], now: number) {
  const catalog = venueCatalog(rooms);
  const previous = resolveRoom(catalog, current.room, change);
  return (
    current.available &&
    current.version === change.version &&
    current.room === change.before &&
    Date.parse(current.published) <= now &&
    catalog.version === change.catalog &&
    rooms.includes(change.after) &&
    previous.kind === "known" &&
    previous.room !== change.after
  );
}
