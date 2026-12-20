import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";
import type { Comparison } from "./calendar";
import { type ApprovedSession, label } from "./session";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];
function attribute(node: Element, key: string) {
  return node.attrs.find((a) => a.name === key)?.value;
}
function single(list: Element[]) {
  if (list.length !== 1 || !list[0]) throw new Error();
  return list[0];
}
function content(node: Element) {
  const first = node.childNodes[0];
  if (node.childNodes.length !== 1 || !first || !("value" in first)) throw new Error();
  return label.parse(first.value);
}
function elements(root: Node) {
  const result: Element[] = [];
  const queue = [root];
  while (queue.length) {
    const node = queue.pop();
    if (!node) break;
    if ("tagName" in node) result.push(node);
    if ("childNodes" in node) queue.push(...node.childNodes);
  }
  return result;
}
function visible(node: Element) {
  for (
    let current: Node | null = node;
    current && "tagName" in current;
    current = current.parentNode
  ) {
    if (
      (current === node && attribute(current, "aria-label") !== undefined) ||
      ["hidden", "inert", "style"].some((key) => attribute(current, key) !== undefined) ||
      attribute(current, "aria-hidden") === "true" ||
      ["template", "noscript", "dialog", "details"].includes(current.tagName)
    )
      return false;
  }
  return true;
}
export function comparePage(html: string, goal: ApprovedSession, calendar: string): Comparison {
  const invalid: Comparison = {
    result: "unknown",
    reason: "The page needs one visible workshop with a clear room and matching download.",
  };
  try {
    let malformed = false;
    const all = elements(
      parse(html, {
        onParseError: () => {
          malformed = true;
        },
      }),
    );
    if (
      malformed ||
      all.some((e) => ["base", "style", "iframe", "template"].includes(e.tagName))
    )
      return invalid;
    if (all.some((e) => attribute(e, "id") === "loading"))
      return { result: "unknown", reason: "The venue page is unavailable." };
    const article = single(all.filter((e) => e.tagName === "article"));
    if (attribute(article, "data-session-uid") !== goal.uid)
      return { result: "unknown", reason: "The page identifies a different workshop." };
    const children = elements(article);
    const field = (id: string, tag: string) => {
      const node = single(all.filter((e) => attribute(e, "id") === id));
      if (!children.includes(node) || node.tagName !== tag || !visible(node)) throw new Error();
      return node;
    };
    if (
      content(field("title", "h1")) !== goal.title ||
      children.some((e) => ["script", "object", "embed", "canvas"].includes(e.tagName))
    )
      return invalid;
    const links = all.filter(
      (e) => e.tagName === "a" && attribute(e, "download") !== undefined,
    );
    if (
      !links.some((e) => children.includes(e)) ||
      links.some((e) => !visible(e) || attribute(e, "href") !== calendar)
    )
      return invalid;
    const start = field("start", "time"),
      end = field("end", "time");
    const time = field("time", "p");
    if (
      start.parentNode !== time ||
      end.parentNode !== time ||
      time.childNodes.length !== 4 ||
      time.childNodes[0] !== start ||
      !time.childNodes[1] ||
      !("value" in time.childNodes[1]) ||
      time.childNodes[1].value !== " – " ||
      time.childNodes[2] !== end ||
      !time.childNodes[3] ||
      !("value" in time.childNodes[3]) ||
      time.childNodes[3].value !== " UTC"
    )
      return invalid;
    const { uid, startUtc, endUtc } = goal;
    if (
      attribute(start, "datetime") !== startUtc ||
      attribute(end, "datetime") !== endUtc ||
      content(start) !== startUtc.slice(11, 16) ||
      content(end) !== endUtc.slice(11, 16) ||
      content(field("date", "p")) !==
        new Date(startUtc).toLocaleDateString("en-GB", { timeZone: "UTC", dateStyle: "full" })
    )
      return {
        result: "unknown",
        reason: "The page does not confirm the workshop’s UTC interval.",
      };
    const slot = field("room", "strong");
    const panel = slot.parentNode;
    if (!panel || !("tagName" in panel) || panel.tagName !== "div") return invalid;
    const fields = panel.childNodes.filter(
      (child) => !("value" in child) || child.value.trim(),
    );
    const heading = fields[0];
    if (
      fields.length !== 4 ||
      !heading ||
      !("tagName" in heading) ||
      !visible(heading) ||
      content(heading) !== "Workshop room" ||
      fields[1] !== slot ||
      fields[2] !== field("date", "p") ||
      fields[3] !== time
    )
      return invalid;
    if (
      attribute(slot, "class") !== undefined ||
      all.some(
        (e) =>
          e !== slot &&
          (attribute(e, "data-field") === "location" || attribute(e, "id") === "room"),
      ) ||
      children.some((e) => e !== slot && e.tagName === "strong")
    )
      return invalid;
    const room = content(slot);
    const version = z
      .string()
      .regex(/^[1-9]\d{0,9}$/)
      .transform(Number)
      .parse(attribute(article, "data-edition"));
    const published = z.iso.datetime().parse(attribute(article, "data-published"));
    return {
      result: room === goal.room ? "matches" : "differs",
      event: { uid, startUtc, endUtc, room, version, published },
    };
  } catch {
    return invalid;
  }
}
