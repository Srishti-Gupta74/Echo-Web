import { afterEach, expect, it, vi } from "vitest";
import { modelClient } from "./model";
import { provider } from "./provider";

afterEach(() => vi.unstubAllGlobals());

it("validates structured actions before dispatch and recovers on a fresh turn", async () => {
  const visitor = provider(
    "https://model.example/v1",
    "test-model",
    crypto.randomUUID(),
    false,
    true,
  );
  const values = [
    "malformed",
    JSON.stringify({ name: "release", arguments: {} }),
    JSON.stringify({ name: "website_read_session", arguments: { edit: true } }),
    JSON.stringify({ name: "website_read_session", arguments: {} }),
    JSON.stringify({ summary: "B-204" }),
  ];
  const schemas: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url !== `${visitor.base}/chat/completions`) throw new Error();
    const body = JSON.parse(String(init.body));
    schemas.push(body.response_format.json_schema.name);
    return Response.json({ choices: [{ message: { content: values.shift() } }] });
  });
  const client = modelClient("unused", "local", new AbortController().signal, visitor, "local");
  const tools = [
    {
      function: {
        name: "website_read_session",
        parameters: { type: "object", properties: {} },
      },
    },
  ];
  const turn = { tools, messages: [{ role: "system" }, { role: "user" }] };
  for (let i = 0; i < 3; i++) await expect(client.chat(turn)).rejects.toThrow();
  const reply = await client.chat(turn);
  expect(reply.toolCalls[0]?.function).toEqual({
    name: "website_read_session",
    arguments: "{}",
  });
  const answer = await client.chat({ tools, messages: [...turn.messages, { role: "tool" }] });
  expect(answer.content).toBe("B-204");
  expect(schemas).toEqual(["action", "action", "action", "action", "report"]);
});
