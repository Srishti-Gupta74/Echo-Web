import { z } from "zod";
import { demoId, event, sites } from "./publication";
export const reviewPolicy = z.strictObject({
  version: z.literal(1),
  action: z.literal("replace-calendar-location"),
  actor: z.literal("venue-editor"),
  destination: z.literal(sites.venue),
  path: z.literal(sites.calendar),
  lifetime: z.literal(120000),
});
export const permission = reviewPolicy.parse({
  version: 1,
  action: "replace-calendar-location",
  actor: "venue-editor",
  destination: sites.venue,
  path: sites.calendar,
  lifetime: 120000,
});
const number = z.int().positive();
export const effect = z
  .strictObject({
    demo: demoId,
    uid: z.string(),
    startUtc: z.iso.datetime({ precision: 0 }),
    endUtc: z.iso.datetime({ precision: 0 }),
    revision: number,
    version: number,
    catalog: number,
    policy: reviewPolicy,
    before: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/),
    after: z.string().regex(/^[A-Z]-[0-9]{3}$/),
  })
  .refine((x) =>
    x.uid === event.uid
      ? x.startUtc === event.startUtc && x.endUtc === event.endUtc
      : x.uid === x.demo + "@echo.example" && x.startUtc < x.endUtc,
  )
  .refine((x) => x.before !== x.after);
export type Effect = z.infer<typeof effect>;
export const operation = z.uuidv4();
export const proposal = z.strictObject({ id: operation, change: effect, expires: number });
export type Proposal = z.infer<typeof proposal>;
export const decision = z.strictObject({
  review: proposal,
  choice: z.enum(["approve", "decline"]),
});
export type Decision = z.infer<typeof decision>;
export const outcome = z.enum(["review", "declined", "committed", "expired", "stale"]);
export const record = z
  .strictObject({ review: proposal, status: outcome, at: number, edition: number.nullable() })
  .refine((r) =>
    r.status === "committed" ? r.edition === r.review.change.version + 1 : r.edition === null,
  );
export type Operation = z.infer<typeof record>;
export function sameReview(a: Proposal, b: Proposal) {
  return JSON.stringify(proposal.parse(a)) === JSON.stringify(proposal.parse(b));
}
