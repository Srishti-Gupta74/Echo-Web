import { z } from "zod";
import { edit } from "./calendarEdits.ts";
import { fieldNames } from "./schedule.ts";

export const intervals = [5, 15, 60, 360] as const;
export const monitorPlan = z.strictObject({
  sheet: z
    .string()
    .trim()
    .regex(/^[-\w]{1,256}$/),
  range: z
    .string()
    .trim()
    .max(100)
    .regex(/^(?:[^!/\\]+!)?[A-Z]{1,3}\d*:[A-Z]{1,3}\d*$/),
  calendar: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_@.+-]{1,256}$/)
    .refine((v) => ![".", "..", "primary"].includes(v.toLowerCase())),
  fields: z
    .array(z.enum(fieldNames))
    .min(1)
    .max(fieldNames.length)
    .refine((a) => new Set(a).size === a.length),
  minutes: z.literal(intervals),
});
export type MonitorPlan = z.infer<typeof monitorPlan>;
const history = z.object({
  at: z.number(),
  kind: z.enum([
    "initial",
    "changed",
    "unchanged",
    "restored",
    "failed",
    "reconnect",
    "unstable",
  ]),
  conflicts: z.number(),
  unknown: z.number(),
  skipped: z.number(),
});
const result = z.object({
  at: z.number(),
  events: z.number(),
  conflicts: z.number(),
  unknown: z.number(),
  skipped: z.number(),
  differences: z.array(
    z.object({
      row: z.string(),
      title: z.string(),
      name: z.enum(fieldNames),
      alert: z.uuidv4().optional(),
      expected: z.string().optional(),
      observed: z.string().optional(),
      reason: z.string().optional(),
      result: z.enum(["conflict", "unknown"]),
      suggested: z.boolean(),
    }),
  ),
});
const delivery = z.enum(["sent", "blocked", "unconfirmed", "failed"]);
export type Delivery = z.infer<typeof delivery>;
export const monitorState = z.object({
  plan: monitorPlan,
  alerts: z.boolean().optional(),
  lastAlert: z.object({ at: z.number(), count: z.int().positive(), delivery }).optional(),
  paused: z.boolean(),
  reconnect: z.boolean(),
  next: z.number(),
  failures: z.number(),
  history: z.array(history).max(20),
  latest: result.optional(),
});
export type MonitorState = z.infer<typeof monitorState>;
export const monitorView = z.object({
  testDelivery: delivery.optional(),
  enabled: z.boolean(),
  connected: z.boolean(),
  running: z.boolean(),
  state: monitorState.optional(),
});
export type MonitorView = z.infer<typeof monitorView>;

export const alertReview = z.object({
  at: z.number(),
  differences: result.shape.differences,
  review: z
    .object({
      sheet: z.uuidv4(),
      calendar: z.uuidv4(),
      choices: z
        .array(
          z.object({
            index: z.int().min(0).max(99),
            row: z.string(),
            uid: z.string(),
            title: z.string(),
            edits: z.array(edit).min(1).max(4),
          }),
        )
        .min(1)
        .max(100),
    })
    .optional(),
});
export type AlertReview = z.infer<typeof alertReview>;
