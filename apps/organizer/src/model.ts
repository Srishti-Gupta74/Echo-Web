import { z } from "zod";
import type { Provider } from "./provider";
import { streamedCompletion } from "./stream";
import { structuredReply, structuredRequest } from "./structured";
import { CheckError, readJson, readText } from "./transport";

const call = z.object({
  id: z.string().min(1).max(128),
  type: z.literal("function"),
  function: z.object({ name: z.string(), arguments: z.string().max(2048) }),
});
export const completion = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.enum(["stop", "tool_calls"]).nullish(),
      message: z.object({
        content: z.string().max(8192).nullish(),
        tool_calls: z.array(call).max(1).optional(),
      }),
    }),
  ]),
});
export type ModelTurn = {
  messages: { role: string }[];
  tools: { function: { name: string; parameters?: unknown } }[];
};

export function modelClient(
  base: string,
  model: string,
  signal: AbortSignal,
  visitor: Provider | null = null,
  scope?: "local" | "calendar",
) {
  let remaining = 10;
  return {
    async chat({ messages, tools }: ModelTurn) {
      if (--remaining < 0) throw new CheckError("The check reached its step limit.");
      const headers = new Headers({ "Content-Type": "application/json" });
      const results = messages.filter((message) => message.role === "tool").length;
      const coordinator = tools.some((tool) => tool.function.name === "schedule");
      const needed = results === 0 || (results === 1 && coordinator && scope === "calendar");
      const candidates =
        visitor && scope && coordinator && needed
          ? tools.filter((t) => (t.function.name === "schedule") === (results === 0))
          : tools;
      const body = JSON.stringify({
        model: visitor?.model ?? model,
        ...(visitor?.structured
          ? structuredRequest({ messages, tools: candidates }, needed)
          : {
              messages,
              tools: candidates,
              tool_choice: visitor && scope ? (needed ? "required" : "none") : undefined,
            }),
        stream: visitor?.stream ?? false,
      });
      if (visitor) {
        if (body.includes(visitor.key))
          throw new CheckError("Sensitive data was withheld from the model context.");
        headers.set("Authorization", `Bearer ${visitor.key}`);
      }
      const endpoint = `${visitor?.base ?? base}/chat/completions`;
      const options = { method: "POST", headers, body };
      const response = visitor?.stream
        ? readText(endpoint, signal, "text/event-stream", options).then(streamedCompletion)
        : readJson(endpoint, signal, options);
      const message = await response
        .then((data) => {
          if (visitor && JSON.stringify(data).includes(visitor.key)) throw new Error();
          const reply = completion.parse(data).choices[0].message;
          return visitor?.structured ? structuredReply(reply.content ?? "", needed) : reply;
        })
        .catch(() => {
          throw new CheckError(
            visitor
              ? "The selected model did not return a usable response. Check its settings."
              : "The local interpreter could not complete this request.",
          );
        });
      for (const item of message.tool_calls ?? []) {
        const { name, arguments: args } = item.function;
        if (
          (visitor && scope && !needed) ||
          !candidates.some((tool) => tool.function.name === name)
        )
          throw new CheckError("An agent requested an unavailable action.");
        if (args.length > 2048) throw new CheckError("The action arguments were too long.");
        const schema = name.startsWith("website_")
          ? z.strictObject({})
          : z.strictObject({ request: z.string().min(1).max(500) });
        schema.parse(JSON.parse(args));
      }
      return { content: message.content ?? "", toolCalls: message.tool_calls ?? [] };
    },
  };
}
