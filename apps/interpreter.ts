import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

const turn = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant", "tool"]),
        content: z.string().nullable(),
        name: z.string().optional(),
      }),
    )
    .min(2)
    .max(12),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })).max(6),
});

export function interpret(input: unknown) {
  const { messages, tools } = turn.parse(input);
  const instructions = messages[0]?.content ?? "";
  const question = messages[1]?.content ?? "";
  const results = messages.filter((message) => message.role === "tool");
  const steps = Array.from(instructions.matchAll(/\bCall ([a-z_]+)\b/g), (match) => match[1]);
  const step = steps[results.length];
  const previous = results.at(-1);
  const finish = (content: string) => ({ role: "assistant", content });
  if (!step) return finish(previous?.content ?? "No read requested.");
  if (!tools.some((tool) => tool.function.name === step)) throw new Error("Tool not offered");
  if (previous) {
    const answer = JSON.parse(previous.content ?? "null");
    const receipt = JSON.parse(answer.text);
    if (receipt?.status !== "succeeded" || receipt.result?.status !== "approved") {
      return finish("No approved session.");
    }
    if (
      /\bapproved\b/i.test(question) &&
      !/\b(calendar|file|live|check|match)\b/i.test(question)
    )
      return finish(answer.text);
  }
  const args = step.startsWith("website_")
    ? {}
    : { request: previous ? "Read the public workshop calendar." : question };
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: `call_${results.length}`,
        type: "function",
        function: { name: step, arguments: JSON.stringify(args) },
      },
    ],
  };
}

export async function router(request: IncomingMessage, response: ServerResponse) {
  if (
    request.method !== "POST" ||
    request.headers.authorization ||
    !request.headers["content-type"]?.startsWith("application/json")
  ) {
    response.writeHead(400).end();
    return;
  }
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const part of request) {
      length += part.length;
      if (length > 65536) throw new Error("Oversize request");
      chunks.push(part);
    }
    const message = interpret(JSON.parse(Buffer.concat(chunks).toString()));
    response
      .writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(
        JSON.stringify({
          object: "chat.completion",
          model: "echo-local",
          choices: [
            {
              index: 0,
              message,
              finish_reason: "tool_calls" in message ? "tool_calls" : "stop",
            },
          ],
        }),
      );
  } catch {
    response.writeHead(400).end();
  }
}
