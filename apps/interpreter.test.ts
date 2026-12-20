import { expect, it } from "vitest";
import { interpret } from "./interpreter";

it("runs the offered instruction and rejects a missing tool", () => {
  const turn = {
    messages: [
      { role: "system", content: "Call lookup with no arguments." },
      { role: "user", content: "Check the room." },
    ],
    tools: [{ function: { name: "lookup" } }],
  };
  expect(interpret(turn)).toMatchObject({ tool_calls: [{ function: { name: "lookup" } }] });
  expect(() => interpret({ ...turn, tools: [] })).toThrow("Tool not offered");
});
