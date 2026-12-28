import { z } from "zod";

export const fieldNames = ["title", "start", "end", "location", "status"] as const;
export type Field = (typeof fieldNames)[number];
const text = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((v) => !/[\p{Cc}\p{Cf}]/u.test(v));
const date = z.iso.date();
const instant = z.iso.datetime({ offset: true });
function time(value: string) {
  if (date.safeParse(value).success) return value;
  if (!instant.safeParse(value).success || !Number.isFinite(Date.parse(value)))
    throw Error("Use an ISO date or a timestamp with a time zone.");
  return new Date(value).toISOString();
}
export const entry = z
  .strictObject({
    title: text,
    uid: text.optional(),
    location: text.optional(),
    start: text.transform(time).optional(),
    end: text.transform(time).optional(),
    status: z.enum(["confirmed", "cancelled", "tentative"]).optional(),
    evidence: text,
  })
  .refine((v) => !v.end || !v.start || (v.start.length === v.end.length && v.start < v.end));
export type Entry = z.infer<typeof entry>;
export const dataset = z.array(entry).min(1).max(1500);
export type Finding = {
  expected: Entry;
  observed?: Entry;
  reason?: string;
  fields: { name: Field; result: "match" | "conflict" | "unknown" }[];
};
const normalize = (v: string) => v.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();

export function compareSchedules(
  reference: Entry[],
  source: Entry[],
  fields: readonly Field[],
): Finding[] {
  return reference.map((expected) => {
    const ids = expected.uid ? source.filter((r) => r.uid === expected.uid) : [];
    const byName = (r: Entry) => normalize(r.title) === normalize(expected.title);
    const names = source.filter(byName);
    const candidates = ids.length ? ids : names;
    const observed =
      candidates.length === 1 && (ids.length || reference.filter(byName).length === 1)
        ? candidates[0]
        : undefined;
    const reason = observed
      ? undefined
      : candidates.length
        ? "More than one possible event"
        : "No corresponding event";
    return {
      expected,
      ...(observed ? { observed } : {}),
      ...(reason ? { reason } : {}),
      fields: fields.map((name) => {
        const a = expected[name],
          b = observed?.[name];
        const unknown =
          !a || !b || ((name === "start" || name === "end") && a.length !== b.length);
        return {
          name,
          result: unknown ? "unknown" : normalize(a) === normalize(b) ? "match" : "conflict",
        };
      }),
    };
  });
}

export function sheetRows(rows: unknown): Entry[] {
  const [header, ...data] = z
    .array(z.array(z.string().max(1024)).max(30))
    .min(2)
    .max(1501)
    .parse(rows);
  const names = header?.map(normalize) ?? [];
  if (!names.includes("title") || new Set(names).size !== names.length)
    throw Error("Use a unique header for each column, including title.");
  return dataset.parse(
    data.map((values, i) => {
      const get = (key: string) => values[names.indexOf(key)]?.trim() || undefined;
      return {
        uid: get("uid"),
        title: get("title"),
        start: get("start"),
        end: get("end"),
        location: get("location"),
        status: get("status")?.toLowerCase(),
        evidence: "Row " + (i + 2),
      };
    }),
  );
}
export function readCsv(input: string) {
  if (input.length > 1048576) throw Error("Schedule too large.");
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (input[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === "," || ch === "\n" || ch === "\r") {
      row.push(value);
      if (row.length > 30 || rows.length > 1501) throw Error("Schedule too large.");
      value = "";
      closed = false;
      if (ch !== ",") {
        if (ch === "\r" && input[i + 1] === "\n") i++;
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
      }
    } else if (closed || (ch === '"' && value)) throw Error("Invalid CSV field.");
    else if (ch === '"') quoted = true;
    else value += ch;
  }
  if (quoted) throw Error("Unclosed CSV field.");
  return sheetRows(rows);
}
