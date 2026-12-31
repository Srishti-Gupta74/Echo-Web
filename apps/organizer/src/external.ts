import ICAL from "ical.js";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";
import { type Entry, entry, readCsv } from "./schedule.ts";

type Node = DefaultTreeAdapterMap["node"];
const children = (n: Node) => ("childNodes" in n ? n.childNodes : []);
const tag = (n: Node) => ("tagName" in n ? n.tagName : "");
function eventLink(input: unknown) {
  const url = typeof input === "string" && input.length <= 1024 ? URL.parse(input) : null;
  return url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.search &&
    (url.pathname !== "/" || url.hash)
    ? url.href
    : undefined;
}
const attr = (n: Node, key: string) =>
  "attrs" in n ? n.attrs.find((a) => a.name === key)?.value : undefined;
function nodes(root: Node) {
  const stack = [root],
    out: Node[] = [];
  while (stack.length) {
    const n = stack.pop();
    if (
      !n ||
      ["style", "template", "noscript"].includes(tag(n)) ||
      attr(n, "hidden") !== undefined ||
      attr(n, "aria-hidden") === "true"
    )
      continue;
    out.push(n);
    if (out.length > 30000) throw Error("Page too complex.");
    if (tag(n) !== "script") stack.push(...children(n).slice().reverse());
  }
  return out;
}
const content = (n: Node) =>
  nodes(n)
    .map((v) => ("value" in v ? v.value : ""))
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
function linked(input: unknown, add: (data: unknown) => void) {
  const list = [input];
  while (list.length) {
    const value = list.pop();
    if (Array.isArray(value)) {
      list.push(...value);
      continue;
    }
    const obj = z.record(z.string(), z.unknown()).safeParse(value).data;
    if (!obj) continue;
    list.push(obj["@graph"], obj.itemListElement, obj.item, obj.mainEntity, obj.subEvent);
    if (
      ![obj["@type"]]
        .flat()
        .some(
          (type) =>
            typeof type === "string" && /^(?:https?:\/\/schema.org\/)?\w*Event$/.test(type),
        )
    )
      continue;
    const location =
      typeof obj.location === "string"
        ? obj.location
        : z.object({ name: z.string() }).safeParse(obj.location).data?.name;
    const status =
      typeof obj.eventStatus === "string" ? obj.eventStatus.split("/").at(-1) : null;
    add({
      title: obj.name,
      eventUrl: eventLink(obj.url),
      location,
      start: obj.startDate,
      end: obj.endDate,
      status:
        status === "EventCancelled"
          ? "cancelled"
          : status === "EventScheduled"
            ? "confirmed"
            : undefined,
      evidence: "JSON-LD · Event",
    });
  }
}
function web(input: string, add: (data: unknown) => void) {
  const all = nodes(parse(input));
  let found = false;
  for (const n of all) {
    if (tag(n) !== "script" || attr(n, "type") !== "application/ld+json") continue;
    const raw = children(n)[0];
    if (!raw || !("value" in raw)) continue;
    try {
      linked(JSON.parse(raw.value), (row) => {
        found = true;
        add(row);
      });
    } catch {
      add(null);
    }
  }
  if (found) return;
  for (const n of all) {
    if (!["li", "article", "tr"].includes(tag(n))) continue;
    const parts = nodes(n);
    if (parts.slice(1).some((p) => ["li", "article", "tr"].includes(tag(p)))) continue;
    const times = parts.filter((p) => tag(p) === "time" && attr(p, "datetime"));
    const titles = parts.filter((p) => /^h[1-6]$/.test(tag(p)) || tag(p) === "th");
    if (!times.length || !titles.length) continue;
    const places = parts.filter(
      (p) =>
        attr(p, "itemprop") === "location" ||
        /(?:^|[-_\s])(location|venue)(?:$|\s)/.test(attr(p, "class") ?? ""),
    );
    if (times.length > 2 || titles.length !== 1 || places.length > 1) {
      add(null);
      continue;
    }
    add({
      title: titles[0] && content(titles[0]),
      start: times[0] && attr(times[0], "datetime"),
      end: times[1] && attr(times[1], "datetime"),
      location: places[0] && content(places[0]),
      evidence: "HTML · " + tag(n) + " / time",
    });
  }
}
function wallClock(iso: string, format: Intl.DateTimeFormat) {
  const wall = Date.parse(iso + "Z");
  const local = (instant: number) => {
    const parts = Object.fromEntries(
      format.formatToParts(instant).map((p) => [p.type, p.value]),
    );
    return Date.parse(
      `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
    );
  };
  // Round-trip both sides of a clock change. Gaps and repeated hours have no unique instant.
  const matches = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const probe = wall + delta;
    const candidate = wall - (local(probe) - probe);
    if (local(candidate) === wall) matches.add(candidate);
  }
  if (matches.size !== 1) throw Error();
  return new Date([...matches][0]!).toISOString();
}
function calendar(input: string, add: (data: unknown) => void) {
  const zones = new Map<string, Intl.DateTimeFormat>();
  const root = ICAL.Component.fromString(input);
  if (
    root.name !== "vcalendar" ||
    !["PUBLISH", undefined, null].includes(root.getFirstPropertyValue("method") as string)
  )
    throw Error();
  for (const [index, item] of root.getAllSubcomponents("vevent").entries()) {
    try {
      const get = (name: string) => {
        const fields = item.getAllProperties(name);
        if (fields.length > 1) throw Error();
        return fields[0]?.getFirstValue();
      };
      if (["rrule", "rdate", "recurrence-id"].some((name) => item.hasProperty(name)))
        throw Error();
      const stamp = (key: string) => {
        const value = get(key);
        if (value === undefined) return;
        if (!(value instanceof ICAL.Time)) throw Error();
        const zone = item.getFirstProperty(key)?.getParameter("tzid");
        const iso = value.toString();
        if (
          iso.replace(/[:-]/g, "") !==
          item.getFirstProperty(key)?.toICALString().split(":").at(-1)
        )
          throw Error();
        if (zone === undefined) {
          if (!value.isDate && value.zone !== ICAL.Timezone.utcTimezone) throw Error();
          return iso;
        }
        if (
          typeof zone !== "string" ||
          value.isDate ||
          iso.endsWith("Z") ||
          !/^[A-Za-z][A-Za-z0-9_+\-/]{0,79}$/.test(zone)
        )
          throw Error();
        let format = zones.get(zone);
        if (!format) {
          if (zones.size >= 32) throw Error();
          format = new Intl.DateTimeFormat("en-GB", {
            timeZone: zone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
          });
          zones.set(zone, format);
        }
        return wallClock(iso, format);
      };
      const status = get("status");
      add({
        title: get("summary"),
        uid: get("uid"),
        eventUrl: eventLink(get("url")),
        start: stamp("dtstart"),
        end: stamp("dtend"),
        location: get("location"),
        status: typeof status === "string" ? status.toLowerCase() : undefined,
        evidence: "VEVENT " + (index + 1),
      });
    } catch {
      add(null);
    }
  }
}
function conference(input: string, add: (data: unknown) => void) {
  const rooms = z.record(z.string(), z.array(z.unknown()).max(1500));
  const data = z
    .object({
      schedule: z.object({
        conference: z.object({ days: z.array(z.object({ rooms })).max(366) }),
      }),
    })
    .parse(JSON.parse(input));
  const session = z.object({
    title: z.string(),
    room: z.string().optional(),
    date: z.string(),
    end: z.string().nullish(),
    url: z.string().nullish(),
  });
  let i = 0;
  for (const day of data.schedule.conference.days)
    for (const [name, entries] of Object.entries(day.rooms))
      for (const raw of entries) {
        if (++i > 1500) throw Error();
        const item = session.safeParse(raw).data;
        if (!item || (item.room && item.room !== name)) {
          add(null);
          continue;
        }
        add({
          title: item.title,
          location: name,
          start: item.date,
          end: item.end ?? undefined,
          eventUrl: eventLink(item.url),
          evidence: "Schedule session " + i,
        });
      }
}
export const formats = ["web", "calendar", "csv", "conference"] as const;
export function extract(format: (typeof formats)[number], input: string) {
  if (new TextEncoder().encode(input).length > 1048576) throw Error("File exceeds 1 MB.");
  if (format === "csv") return { rows: readCsv(input), skipped: 0 };
  const rows: Entry[] = [];
  let skipped = 0;
  const parseSource = { calendar, web, conference }[format];
  parseSource(input, (value) => {
    try {
      const parsed = entry.parse(value);
      rows.push(
        format === "web"
          ? { ...parsed, evidence: parsed.evidence + " · item " + (rows.length + skipped + 1) }
          : parsed,
      );
    } catch {
      skipped++;
    }
  });
  if (!rows.length || rows.length > 1500)
    throw Error("No supported schedule or too many entries.");
  return { rows, skipped };
}
