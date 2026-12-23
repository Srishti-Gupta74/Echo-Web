import { type Evidence, evaluate } from "./decision";
import { type Entry, latestDecision } from "./journal";
export function attribution(entry: Entry, evidence: Evidence | undefined, now: number) {
  const { review } = entry;
  const result = latestDecision(entry);
  if (!result || result.status === "review") return "Attribution unresolved.";
  if (result.status !== "committed") return "No release from this request.";
  if (!evidence || evidence.started < result.at)
    return "Check the public file to verify delivery.";
  const { change } = review;
  if (
    evidence.goal.revision !== change.revision ||
    evidence.latest?.revision !== change.revision
  )
    return "The original approval is superseded or unconfirmed.";
  const row = evaluate(evidence, now).rows.find((r) => r.channel === "calendar");
  if (
    row?.result !== "matches" ||
    row.event?.version !== result.edition ||
    row.event.room !== change.after ||
    row.reading?.url !== change.policy.destination + change.policy.path + "?demo=" + change.demo
  )
    return "The observed edition cannot be linked to this request.";
  return "The public calendar matches the venue receipt for edition " + result.edition + ".";
}
