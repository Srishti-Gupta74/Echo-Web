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
const time = text
  .pipe(z.union([date, instant.refine((v) => Number.isFinite(Date.parse(v)))]))
  .transform((value) => (value.length === 10 ? value : new Date(value).toISOString()));
export const entry = z
  .strictObject({
    title: text,
    uid: text.optional(),
    eventUrl: z
      .url({ protocol: /^https$/ })
      .max(1024)
      .refine((v) => {
        const url = URL.parse(v);
        return !!url && !url.username && !url.password && !url.search;
      })
      .optional(),
    location: text.optional(),
    start: time.optional(),
    end: time.optional(),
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

function index(rows: Entry[]) {
  const ids = new Map<string, Entry | null>();
  const links = new Map<string, Entry | null>();
  const titles = new Map<string, Entry | null>();
  for (const row of rows) {
    if (row.uid) ids.set(row.uid, ids.has(row.uid) ? null : row);
    if (row.eventUrl) links.set(row.eventUrl, links.has(row.eventUrl) ? null : row);
    const title = normalize(row.title);
    titles.set(title, titles.has(title) ? null : row);
  }
  return { ids, links, titles };
}

export function compareSchedules(
  reference: Entry[],
  source: Entry[],
  fields: readonly Field[],
): Finding[] {
  const trusted = index(reference);
  const published = index(source);
  return reference.map((expected) => {
    const title = normalize(expected.title);
    const id = expected.uid;
    const sameId = id ? published.ids.get(id) : undefined;
    const link = expected.eventUrl;
    const sameLink = link ? published.links.get(link) : undefined;
    const candidate =
      sameId !== undefined
        ? sameId
        : sameLink !== undefined
          ? sameLink
          : published.titles.get(title);
    let reason: string | undefined;
    if (candidate === undefined) reason = "No corresponding event";
    else if (
      !candidate ||
      (id && !trusted.ids.get(id)) ||
      (candidate.uid && !published.ids.get(candidate.uid)) ||
      (!sameId &&
        ((candidate.uid && trusted.ids.has(candidate.uid)) ||
          (link && !trusted.links.get(link)) ||
          (!sameLink &&
            (!trusted.titles.get(title) ||
              (candidate.eventUrl && trusted.links.has(candidate.eventUrl))))))
    )
      reason = "More than one possible event";
    else if (id && candidate.uid && id !== candidate.uid) reason = "Event identifiers differ";
    else if (!sameId && link && candidate.eventUrl && link !== candidate.eventUrl)
      reason = "Event links differ";
    const observed = reason ? undefined : candidate;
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

export function sheetRows(rows: unknown, headerRow = 1): Entry[] {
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
        evidence: `Row ${headerRow + i + 1}`,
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
