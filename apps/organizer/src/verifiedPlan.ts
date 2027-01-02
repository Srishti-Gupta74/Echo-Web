import { z } from "zod";
import {
  type Action,
  type Clarification,
  choose,
  chooseFields,
  interpretFields,
  type Tools,
} from "./planner";
import { withGlossary } from "./planningFields";
import { type Provider, pairedPlanner, secondDeviceModel } from "./provider";
import { type Field, fieldNames } from "./schedule";
import { publicationGoal, scopeEvidence } from "./scope";
import { CheckError, readJson } from "./transport";

const models = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        meta: z.object({ n_params: z.number().int().positive() }),
      }),
    )
    .length(1),
});

async function size(provider: Provider, signal: AbortSignal) {
  const result = models.parse(await readJson(provider.base + "/models", signal));
  const model = result.data[0];
  if (model?.id !== provider.model) throw Error();
  return model.meta.n_params;
}

async function verifyPair(signal: AbortSignal) {
  try {
    const [planner, verifier] = await Promise.all([
      size(pairedPlanner, signal),
      size(secondDeviceModel, signal),
    ]);
    if (planner === verifier) throw Error();
  } catch {
    signal.throwIfAborted();
    throw new CheckError(
      "Two different local models are required. Check the aliases and parameter counts on ports 8193 and 8192.",
    );
  }
}

export type PlanReporter = (
  line: string,
  alternative?: readonly Field[],
  otherSource?: string,
) => void;

export async function verifiedPlan(
  goal: string,
  context: string,
  reviewContext: string,
  tools: Tools,
  labels: string[],
  signal: AbortSignal,
  report?: PlanReporter,
): Promise<Action> {
  signal.throwIfAborted();
  await verifyPair(signal);
  signal.throwIfAborted();
  const previous = tools.has("review");
  const request = previous
    ? goal
    : publicationGoal(withGlossary(goal, undefined, undefined, ""), labels, false);
  const instructions = previous
    ? context
    : [
        context,
        "The request may be a question, a partial sentence or a request to find problems. Investigate if it asks to check published event information. Clarify if the intent is missing, unrelated or asks only for an action other than checking.",
        "Glossary hints describe mentions, including exclusions. Infer intent from the request itself. Resolve the publication separately from the attributes. With no field restriction, check every attribute. For exclusions alone, return all remaining attributes individually.",
      ].join("\n");
  const first = await choose(
    pairedPlanner,
    request,
    "",
    [],
    tools,
    signal,
    undefined,
    instructions,
  );
  if (first.tool !== "investigate" || !first.fields || !first.target) return first;
  signal.throwIfAborted();
  const evidence = scopeEvidence(goal, labels);
  const ask = (clarification: Clarification) => {
    report?.("Choose the scope · " + clarification);
    return { tool: "clarify", clarification };
  };
  if (!evidence.target) return ask("publications");
  if (!evidence.fields.length) return ask("fields");
  report?.("Checking the request independently on port 8192");
  const options: Tools = new Map();
  for (const [name, spec] of tools)
    if (name === "investigate" || name === "clarify") options.set(name, spec);
  const review = await choose(
    secondDeviceModel,
    publicationGoal(goal, labels, false),
    "",
    [],
    options,
    signal,
    undefined,
    reviewContext,
  );
  signal.throwIfAborted();
  if (review.tool !== "investigate" || !review.fields || !review.target) return ask("scope");
  const sourcesDiffer = first.target !== review.target;
  const expected = evidence.fields.join();
  const fieldsAgree = first.fields.join() === review.fields.join();
  const extendsHints =
    evidence.explicit &&
    first.fields.length > evidence.fields.length &&
    evidence.fields.every((field) => first.fields?.includes(field));
  if (
    !sourcesDiffer &&
    first.target === evidence.target &&
    (fieldsAgree ? extendsHints : !evidence.explicit || first.fields.join() !== expected) &&
    !evidence.excluded.length
  ) {
    report?.("Rechecking field intent without either proposal");
    const selected = await interpretFields(pairedPlanner, goal, signal);
    signal.throwIfAborted();
    const primary = selected?.join() === first.fields.join();
    if (!selected || (!primary && selected.join() !== review.fields.join()))
      return ask("fields");
    if (fieldsAgree) {
      report?.("Field review confirmed the additional attributes");
      return first;
    }
    const other = primary ? review.fields : first.fields;
    report?.("Models differed · field review selected " + selected.join(", "), other);
    return primary ? first : review;
  }
  if (
    evidence.explicit &&
    (first.target !== evidence.target || first.fields.join() !== expected) &&
    review.target === evidence.target &&
    review.fields.join() !== expected
  ) {
    const checked = await chooseFields(
      secondDeviceModel,
      evidence.phrasing,
      signal,
      undefined,
      evidence.complement,
    );
    signal.throwIfAborted();
    if (
      !sourcesDiffer &&
      first.fields.join() === review.fields.join() &&
      !evidence.excluded.length
    ) {
      if (
        checked.join() !== first.fields.join() ||
        evidence.fields.length === fieldNames.length
      )
        return ask("fields");
      report?.(
        "Both models and a separate field check agreed despite different glossary hints",
      );
      return first;
    }
    if (checked.join() !== expected) return ask(sourcesDiffer ? "scope" : "fields");
    report?.(
      "Verifier rechecked fields · " + review.fields.join(", ") + " to " + checked.join(", "),
      review.fields,
    );
    review.fields = checked;
  }
  const fieldsDiffer = first.fields.join() !== review.fields.join();
  const supports = (plan: Action) =>
    plan.target === evidence.target && plan.fields?.join() === evidence.fields.join();
  if (!sourcesDiffer && !fieldsDiffer) {
    if (first.target !== evidence.target) return ask("publications");
    if (first.fields.some((name) => evidence.excluded.includes(name))) return ask("fields");
    report?.("Both local models selected the same publications and fields");
    return first;
  }
  const resolved = supports(first) ? first : supports(review) ? review : undefined;
  if (!resolved || (sourcesDiffer && resolved.target === "all"))
    return ask(sourcesDiffer ? (fieldsDiffer ? "scope" : "publications") : "fields");
  const other = resolved === first ? review : first;
  report?.(
    "Models differed · request supports " +
      resolved.target +
      " · " +
      resolved.fields?.join(", ") +
      " over " +
      other.target +
      " · " +
      other.fields?.join(", "),
    fieldsDiffer ? other.fields : undefined,
    sourcesDiffer ? other.target : undefined,
  );
  return resolved;
}
