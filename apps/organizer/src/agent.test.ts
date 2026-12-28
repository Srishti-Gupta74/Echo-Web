import { expect, it, vi } from "vitest";
import { investigateSources, type Run } from "./agent";
import type { Action } from "./planner";

function trial(actions: Action[]) {
  const data = { rows: [{ title: "Studio", location: "A", evidence: "Row 2" }], skipped: 0 };
  const read = vi.fn(async () => data);
  const decide = vi.fn<Run["decide"]>(async () => actions.shift() ?? { tool: "finish" });
  const run: Run = {
    goal: "Compare locations",
    reference: { label: "Reference", address: "", read },
    sources: ["Sheet", "Calendar"].map((label) => ({ label, address: "", read })),
    signal: new AbortController().signal,
    permit: async (p) => p,
    log: () => {},
    decide,
  };
  return { run, read, decide };
}
const plan = { tool: "investigate", target: "all", channel: "location" };
it("responds to unavailable sources with bounded retries and keeps raw data local", async () => {
  const { run, read, decide } = trial([
    plan,
    { tool: "read", target: "Calendar" },
    { tool: "read", target: "Sheet" },
    { tool: "retry", target: "Calendar" },
    { tool: "prepare" },
  ]);
  run.sources[1]!.read = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValue({
      rows: [{ title: "Studio", location: "Other", evidence: "Row 1" }],
      skipped: 0,
    });
  const report = await investigateSources(run);
  expect(report.draft).toBe(true);
  expect(report.results[0]?.findings[0]?.fields[0]?.result).toBe("conflict");
  expect(JSON.stringify(decide.mock.calls)).not.toContain("Studio");
  expect(read).toHaveBeenCalledTimes(3);
});
it("rejects widening, denials and invalid arguments", async () => {
  const { run, read } = trial([plan]);
  run.permit = async () => null;
  await expect(investigateSources(run)).rejects.toThrow("declined");
  expect(read).not.toHaveBeenCalled();
  await expect(
    investigateSources(
      trial([
        { ...plan, target: "Sheet" },
        { tool: "read", target: "Calendar" },
      ]).run,
    ),
  ).rejects.toThrow("Invalid");
});
it("rejects a changing reference", async () => {
  const { run } = trial([
    { ...plan, target: "Sheet" },
    { tool: "read", target: "Sheet" },
  ]);
  let n = 0;
  run.reference.read = async () => ({
    rows: [{ title: String(++n), evidence: "Row 1" }],
    skipped: 0,
  });
  await expect(investigateSources(run)).rejects.toThrow("changed");
});

it("keeps model reads inside a corrected plan", async () => {
  const { run, read } = trial([plan, { tool: "read", target: "Calendar" }]);
  run.permit = async () => ({ targets: ["Sheet"], fields: ["status"] });
  await expect(investigateSources(run)).rejects.toThrow("Invalid");
  expect(read).toHaveBeenCalledTimes(1);
});
