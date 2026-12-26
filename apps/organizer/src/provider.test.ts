import { afterEach, expect, it, vi } from "vitest";
import { modelClient } from "./model";
import { provider } from "./provider";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "http://127.0.0.1:5173/api",
  "http://127.0.0.1:5174",
  "https://localhost:5174",
  "https://127.1",
  "https://192.168.1.2/v1",
  "https://inference.local",
  "https://provider.localhost.",
  "https://[::ffff:127.0.0.1]",
  "https://model.example?token=x",
  "https://user@model.example",
  "javascript:void(0)",
])("rejects a credential destination of %s", (base) => {
  expect(() => provider(base, "model", crypto.randomUUID())).toThrow();
});

it("does not follow redirects or repeat a key echoed by a provider", async () => {
  const visitor = provider("https://model.example/v1/", "model", crypto.randomUUID());
  const request = vi.fn(async (_url: string, options: RequestInit) => {
    expect(options.credentials).toBe("omit");
    expect(options.redirect).toBe("error");
    return Response.json({ choices: [{ message: { content: visitor.key } }] });
  });
  vi.stubGlobal("fetch", request);
  const client = modelClient("unused", "local", new AbortController().signal, visitor);
  await expect(client.chat({ tools: [], messages: [] })).rejects.toThrow("selected model");
  expect(request).toHaveBeenCalledTimes(1);
});

it("refuses unsolicited calls and arguments", async () => {
  for (const [name, args] of [
    ["publish", "{}"],
    ["website_read_session", '{"edit":true}'],
  ]) {
    vi.stubGlobal("fetch", () =>
      Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                { id: "one", type: "function", function: { name, arguments: args } },
              ],
            },
          },
        ],
      }),
    );
    const client = modelClient("local", "local", new AbortController().signal);
    await expect(
      client.chat({ tools: [{ function: { name: "website_read_session" } }], messages: [] }),
    ).rejects.toThrow();
  }
});

it("rejects sensitive data hidden by URL or JSON encoding", () => {
  const id = crypto.randomUUID();
  const escaped = Array.from(id, (c) => "%" + c.charCodeAt(0).toString(16)).join("");
  expect(() => provider("https://model.example/" + escaped, "chat", id)).toThrow();
  expect(() => provider("https://model.example", "chat", id + '"')).toThrow();
  expect(() => provider("https://model.example", "chat", id + "\\")).toThrow();
});
