import { z } from "zod";
import type { Provider } from "./provider";
import { streamedCompletion } from "./stream";
import { CheckError, readJson, readText } from "./transport";

const call = z.object({
  id: z.string().min(1).max(128),
  type: z.literal("function"),
  function: z.object({ name: z.string(), arguments: z.string().max(2048) }),
});
const completion = z.object({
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
export type ModelTurn = { messages: unknown[]; tools: { function: { name: string } }[] };

export function modelClient(
  base: string,
  model: string,
  signal: AbortSignal,
  visitor: Provider | null = null,
) {
  let remaining = 10;
  return {
    async chat({ messages, tools }: ModelTurn) {
      if (--remaining < 0) throw new CheckError("The check reached its step limit.");
      const headers = new Headers({ "Content-Type": "application/json" });
      const body = JSON.stringify({
        model: visitor?.model ?? model,
        messages,
        tools,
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
          return completion.parse(data).choices[0].message;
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
        if (!tools.some((tool) => tool.function.name === name))
          throw new CheckError("An agent requested an unavailable action.");
        const schema = name.startsWith("website_")
          ? z.strictObject({})
          : z.strictObject({ request: z.string().min(1).max(500) });
        schema.parse(JSON.parse(args));
      }
      return { content: message.content ?? "", toolCalls: message.tool_calls ?? [] };
    },
  };
}
