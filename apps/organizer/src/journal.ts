import { z } from "zod";
import { type Operation, type Proposal, proposal, record, sameReview } from "../../correction";
import { endpoint } from "../../reviewLink";
import { editorKey } from "./publishing";
import { readJson } from "./transport";

const entry = z
  .strictObject({
    review: proposal,
    reply: record.nullable(),
    lookup: record.nullable(),
  })
  .refine(
    ({ reply, lookup }) =>
      !reply ||
      !lookup ||
      reply.status === "review" ||
      lookup.status === "review" ||
      reply.status === lookup.status,
  );
export type Entry = z.infer<typeof entry>;
export function latestDecision(item: Entry) {
  return item.lookup?.status === "review" && item.reply
    ? item.reply
    : (item.lookup ?? item.reply);
}
export function pending(item: Entry) {
  const state = latestDecision(item);
  return !state || state.status === "review";
}
export function journal(demo: string, storage: Storage = localStorage) {
  const prefix = `echo.review.${demo}.`;
  function read() {
    const items: Entry[] = [];
    for (let n = 0; n < storage.length; n++) {
      const key = storage.key(n);
      if (!key?.startsWith(prefix)) continue;
      const row = entry.parse(JSON.parse(storage.getItem(key) ?? "null"));
      if (
        row.review.change.demo !== demo ||
        prefix + row.review.id !== key ||
        [row.reply, row.lookup].some((x) => x && !sameReview(row.review, x.review))
      )
        throw Error();
      items.push(row);
    }
    return items.sort((a, b) => b.review.expires - a.review.expires);
  }
  function save(review: Proposal, via: "reply" | "lookup", result: Operation | null) {
    const entries = read();
    const item = entries.find((e) => e.review.id === review.id);
    if (
      review.change.demo !== demo ||
      (item && !sameReview(review, item.review)) ||
      (!item && entries.some(pending)) ||
      (result && !sameReview(review, result.review))
    )
      throw Error();
    const next: Entry = item ?? { review, reply: null, lookup: null };
    if (result && (!next[via] || next[via]?.status === "review")) next[via] = result;
    storage.setItem(prefix + review.id, JSON.stringify(entry.parse(next)));
    const complete = read().filter((row) => !pending(row));
    for (const old of complete.slice(12)) storage.removeItem(prefix + old.review.id);
  }
  return { read, save };
}
export async function lookup(review: Proposal, signal: AbortSignal) {
  signal.throwIfAborted();
  const { demo } = review.change;
  const key = await editorKey(demo);
  signal.throwIfAborted();
  const reply = record.parse(
    await readJson(
      endpoint("status", demo, review.id),
      AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      {
        headers: { Authorization: `Bearer ${key}` },
      },
    ),
  );
  if (!sameReview(review, reply.review)) throw Error();
  return reply;
}
