import { z } from "zod";
import type { ModelTurn } from "./model";

const report = z.strictObject({ summary: z.string().max(120) });
const action = z.strictObject({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()),
});

export function structuredRequest({ messages, tools }: ModelTurn, needed: boolean) {
  const schema = needed
    ? {
        type: "object",
        properties: {
          name: { type: "string", enum: tools.map((tool) => tool.function.name) },
          arguments: tools[0]?.function.parameters,
        },
        required: ["name", "arguments"],
        additionalProperties: false,
      }
    : {
        type: "object",
        properties: { summary: { type: "string", maxLength: 120 } },
        required: ["summary"],
        additionalProperties: false,
      };
  const prompt = needed
    ? [
        {
          role: "system",
          content: `Respond with a single JSON tool call selected from ${JSON.stringify(tools)} based on the agent instructions. Only tool name and arguments.`,
        },
        ...messages.map((m) => (m.role === "system" ? { ...m, role: "user" } : m)),
      ]
    : [
        {
          role: "system",
          content:
            "Summarize the completed read in one short sentence using only the provided result. Never request another action.",
        },
        { role: "user", content: JSON.stringify(messages.at(-1)) },
      ];
  return {
    messages: prompt,
    response_format: {
      type: "json_schema",
      json_schema: { name: needed ? "action" : "report", strict: true, schema },
    },
  };
}

export function structuredReply(content: string, needed: boolean) {
  const value = JSON.parse(content);
  if (!needed) return { content: report.parse(value).summary, tool_calls: [] };
  const call = action.parse(value);
  return {
    content: "",
    tool_calls: [
      {
        id: crypto.randomUUID(),
        type: "function" as const,
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      },
    ],
  };
}
