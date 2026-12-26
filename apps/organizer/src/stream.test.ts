import { expect, it } from "vitest";
import { streamedCompletion } from "./stream";

function frame(delta: unknown) {
  return `data: ${JSON.stringify({ choices: [{ delta }] })}\r\n\r\n`;
}
const first = frame({
  tool_calls: [
    {
      index: 0,
      id: "one",
      type: "function",
      function: { name: "schedule", arguments: '{"request":' },
    },
  ],
});
const last = frame({ tool_calls: [{ index: 0, function: { arguments: '"Read"}' } }] });
const done = "data: [DONE]\n\n";

it("assembles a streamed tool call before dispatch", () => {
  const result = streamedCompletion(first + last + done);
  expect(result.choices[0]?.message.tool_calls[0]?.function).toEqual({
    name: "schedule",
    arguments: '{"request":"Read"}',
  });
});
it("rejects a truncated stream", () => {
  expect(() => streamedCompletion(first + last)).toThrow("Incomplete");
});
it("rejects a second call in the same turn", () => {
  expect(() => streamedCompletion(first + first.replace("one", "two") + done)).toThrow();
});
it("rejects a provider length limit even with a terminator", () => {
  const limited = 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n';
  expect(() => streamedCompletion(first + last + limited + done)).toThrow();
});

it("rejects extra choices or data after the end of a response", () => {
  const stop = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n';
  expect(() => streamedCompletion(stop + first + done)).toThrow();
  expect(() => streamedCompletion(first + last + done + first)).toThrow();
  expect(() =>
    streamedCompletion(stop.replace('"delta"', '"index":1,"delta"') + done),
  ).toThrow();
  expect(() => streamedCompletion(stop + 'data: {"choices":[]}\n\n' + done)).not.toThrow();
});
