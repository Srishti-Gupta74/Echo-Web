import { z } from "zod";

export const label = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))
  .refine((value) => value.trim() === value);
const utc = z.iso.datetime({ precision: 0 }).refine((value) => value.endsWith("Z"));
export const release = z
  .strictObject({
    title: label,
    uid: label,
    revision: z.int().positive(),
    status: z.literal("approved"),
    room: label,
    startUtc: utc,
    endUtc: utc,
  })
  .refine((session) => session.startUtc < session.endUtc);

export type ApprovedSession = Readonly<z.infer<typeof release>>;

export function readApprovedSession(input: unknown): ApprovedSession | null {
  return release.safeParse(input).data ?? null;
}
