import { z } from "zod";
import type { Finding } from "./schedule";

export const editable = z.enum(["title", "start", "end", "location"]);
export type Editable = z.infer<typeof editable>;
export const maxReviewEvents = 10;
export const selection = z.strictObject({
  index: z.int().min(0).max(99),
  fields: z
    .array(editable)
    .min(1)
    .max(4)
    .refine((fields) => new Set(fields).size === fields.length),
});
export type Selection = z.infer<typeof selection>;
export const edit = z.object({ name: editable, from: z.string(), to: z.string() });
export type Edit = z.infer<typeof edit>;

export function calendarEdits({ expected, observed, fields }: Finding): Edit[] {
  if (!observed?.uid || (expected.status && expected.status !== "confirmed")) return [];
  const changes: Edit[] = [];
  const result = (name: Editable) => fields.find((field) => field.name === name)?.result;
  const shared = expected.uid === observed.uid;
  const start = result("start"),
    end = result("end");
  const interval =
    (start === "match" || start === "conflict") &&
    (end === "match" || end === "conflict") &&
    (start === "conflict" || end === "conflict");
  if (
    !shared &&
    !interval &&
    ((expected.start && expected.start !== observed.start) ||
      (expected.end && expected.end !== observed.end))
  )
    return [];
  if (shared && result("title") === "conflict")
    changes.push({ name: "title", from: observed.title, to: expected.title });
  if (interval && expected.start && expected.end && observed.start && observed.end) {
    changes.push(
      { name: "start", from: observed.start, to: expected.start },
      { name: "end", from: observed.end, to: expected.end },
    );
  }
  if (result("location") === "conflict" && expected.location && observed.location)
    changes.push({ name: "location", from: observed.location, to: expected.location });
  return changes;
}
