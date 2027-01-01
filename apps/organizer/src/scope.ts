import { mentions, withGlossary } from "./planningFields";
import { type Field, fieldNames } from "./schedule";

const publications: Record<string, string> = {
  Website: "web, site, page, HTML, webpage",
  Calendar: "ICS, invitation, download, invite",
  Sheet: "spreadsheet, workbook",
};

function publicationTerms(labels: string[]) {
  return Object.fromEntries(
    labels.map((label) => {
      const kind = label.replace(/ \d+$/, "");
      return [label, [kind, publications[kind]].filter(Boolean).join(", ")];
    }),
  );
}

export function publicationGoal(goal: string, labels: string[], previous: boolean) {
  if (labels.length < 2) return goal;
  return withGlossary(
    goal,
    publicationTerms(labels),
    "Publication mentioned",
    previous ? "" : "default to all if no source is named.",
  );
}

const exclusion =
  /\b(?:except(?: for)?|exclud(?:e|ing)|omit(?:ting)?|skip(?:ping)?|ignor(?:e|ing)|disregard|without|apart from|other than|rather than|leav(?:e|ing) out|not(?! only)|don't|no need to)\b/i;
const clauseBoundary =
  /[.?!;\n]|\b(?:but|instead|then|however)\b|(?:,|\band\b|(?<!need )\bto\b)\s*(?=(?:please )?(?:check|verify|audit|compare|review|look|only|just|run)\b)/i;

const separatedExclusion =
  /\b(?:leav(?:e|ing)|keep(?:ing)?|set(?:ting)?) (?!out\b)((?:(?!\b(?:leave|keep|set)\b)[^.?!;])+?) (?:out|aside|alone|(?<!called )off)\b/gi;

function evidence() {
  return { fields: new Set<Field>(), labels: new Set<string>() };
}

function collectFields(part: string, fields: Set<Field>) {
  const concepts = mentions(part);
  const boundary = concepts.has("start") || concepts.has("end");
  for (const field of fieldNames) {
    if (
      concepts.has(field) ||
      (!boundary && concepts.has("time") && (field === "start" || field === "end"))
    )
      fields.add(field);
  }
  return concepts;
}

export function scopeEvidence(goal: string, labels: string[]) {
  const sources = publicationTerms(labels);
  const positive = evidence(),
    negative = evidence();
  let broad = false;
  let ambiguous = false;
  const omissions: string[] = [];
  const normalized = goal.replaceAll("’", "'").replace(/\s+/g, " ");
  const phrasing = normalized.replace(separatedExclusion, "omit $1;");
  for (const clause of phrasing.split(clauseBoundary)) {
    for (const [index, part] of clause.split(exclusion).entries()) {
      const exclude = index > 0;
      const concepts = collectFields(part, (exclude ? negative : positive).fields);
      if (exclude && concepts.size) omissions.push(part.trim());
      if (!exclude && concepts.has("everything")) broad = true;

      const named = mentions(part, sources);
      const excludedSource = exclude && !concepts.size;
      if (
        exclude &&
        !named.size &&
        !concepts.size &&
        /\b(?:read|access|use|using|open|either|both)\b/i.test(part)
      )
        ambiguous = true;
      for (const name of named) (excludedSource ? negative : positive).labels.add(name);
      if (named.size > 1 && !/\b(both|all|every)\b/i.test(part)) ambiguous = true;
      for (const [requested] of part.matchAll(/\b[a-z]+ \d+\b/gi))
        if (
          mentions(requested, publications).size &&
          !labels.some((label) => label.toLowerCase() === requested.toLowerCase())
        )
          ambiguous = true;
      if (exclude && named.size && concepts.size && !/\b(on|in|from|of)\b/i.test(part))
        ambiguous = true;
      for (const kind of mentions(part, publications)) {
        if (!exclude && ![...named].some((name) => name.startsWith(kind))) ambiguous = true;
      }
    }
  }

  const available = labels.filter((label) => !negative.labels.has(label));
  const wanted = positive.labels.size ? [...positive.labels] : available;
  const target =
    wanted.length === 1 ? wanted[0] : wanted.length === labels.length ? "all" : undefined;
  if (!target || wanted.some((label) => negative.labels.has(label))) ambiguous = true;

  const inclusive = broad && /\binclud(?:e|ing)\b/i.test(goal);
  const fields = fieldNames.filter(
    (field) =>
      (inclusive || !positive.fields.size || positive.fields.has(field)) &&
      !negative.fields.has(field),
  );
  const conflict =
    /\b(?:not|don't|never) omit\b/i.test(phrasing) ||
    !fields.length ||
    [...positive.fields].some((field) => negative.fields.has(field));
  return {
    phrasing: !positive.fields.size && negative.fields.size ? omissions.join(", ") : goal,
    target: ambiguous ? undefined : target,
    fields: conflict ? [] : fields,
    explicit: positive.fields.size > 0 || negative.fields.size > 0 || broad,
    unspecified: !positive.fields.size && !negative.fields.size,
    complement: !positive.fields.size && negative.fields.size > 0,
    excluded: [...negative.labels, ...negative.fields],
  };
}
