import { z } from "zod";

const delta = z.object({
  content: z.string().nullish(),
  tool_calls: z
    .array(
      z.object({
        index: z.literal(0),
        id: z.string().optional(),
        type: z.literal("function").optional(),
        function: z.object({ name: z.string().optional(), arguments: z.string().optional() }),
      }),
    )
    .max(1)
    .optional(),
});

// Keep fragmented arguments inert until the stream ends and the full call is validated.
export function streamedCompletion(text: string) {
  let content = "";
  let id = "";
  let name = "";
  let args = "";
  let hasCall = false;
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim();
    if (!data) continue;
    if (data === "[DONE]") {
      const tool_calls = hasCall
        ? [{ id, type: "function", function: { name, arguments: args } }]
        : [];
      return { choices: [{ message: { content, tool_calls } }] };
    }
    const frame = z
      .object({
        choices: z
          .array(z.object({ delta, finish_reason: z.enum(["stop", "tool_calls"]).nullish() }))
          .max(1),
      })
      .parse(JSON.parse(data));
    const part = frame.choices[0]?.delta;
    content += part?.content ?? "";
    const call = part?.tool_calls?.[0];
    if (!call) continue;
    hasCall = true;
    if (call.id && id && id !== call.id) throw new Error("Unexpected second tool call");
    id = call.id || id;
    name += call.function.name ?? "";
    args += call.function.arguments ?? "";
  }
  throw new Error("Incomplete model stream");
}
