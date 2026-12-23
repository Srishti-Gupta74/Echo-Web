import { z } from "zod";
import { effect, operation, proposal, record } from "./correction";
import { demoId, scoped, sites } from "./publication";
export const incoming = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("open"), id: operation, change: effect, key: demoId }),
  z.strictObject({ type: z.literal("saved"), id: operation }),
]);
export const outgoing = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready"), id: operation }),
  z.strictObject({ type: z.literal("prepared"), id: operation, review: proposal }),
  z.strictObject({ type: z.literal("finished"), id: operation, receipt: record.nullable() }),
  z.strictObject({ type: z.literal("failed"), id: operation }),
]);
export function accept<T>(
  message: MessageEvent,
  source: Window,
  origin: string,
  id: string,
  schema: z.ZodType<T & { id: string }>,
) {
  if (!source || message.source !== source || message.origin !== origin) return;
  const parsed = schema.safeParse(message.data);
  if (parsed.success && parsed.data.id === id) return parsed.data;
}
export function endpoint(path: "status" | "prepare" | "decide", demo: string, id: string) {
  return `${scoped(`${sites.venue}/review/${path}`, demo)}&id=${operation.parse(id)}`;
}
