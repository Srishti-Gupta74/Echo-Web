import { expect, it, vi } from "vitest";
import { type Decide, investigateSources, type Run } from "./agent";
import type { Action } from "./planner";
import { CheckError } from "./transport";

function trial(actions: Action[]) {
  const data = { rows: [{ title: "Studio", location: "A", evidence: "Row 2" }], skipped: 0 };
  const read = vi.fn(async () => data);
  const decide = vi.fn<Decide>(async () => actions.shift() ?? { tool: "finish" });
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
const plan: Action = { tool: "investigate", target: "all", fields: ["location"] };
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

it("plans issue-specific follow-ups and drafts without giving the model event text", async () => {
  const { run, read, decide } = trial([
    { ...plan, fields: ["title", "start", "end", "location", "status"] },
    { tool: "read", target: "Sheet" },
    { tool: "read", target: "Calendar" },
  ]);
  const other = vi.fn().mockResolvedValue({
    rows: [{ title: "Studio", location: "B", evidence: "Feed" }],
    skipped: 0,
  });
  run.sources[1]!.read = other;
  const previous = await investigateSources(run);
  read.mockClear();
  other.mockClear();
  decide.mockResolvedValueOnce({ tool: "prepare" });
  const draft = await investigateSources({ ...run, previous });
  expect(draft).toMatchObject({ draft: true, view: "conflicts", checked: previous.checked });
  expect(read).not.toHaveBeenCalled();
  expect(other).not.toHaveBeenCalled();
  decide
    .mockResolvedValueOnce({ tool: "recheck", target: "conflicts" })
    .mockResolvedValueOnce({ tool: "read", target: "Calendar" });
  const permit = vi.fn<Run["permit"]>(async (p) => p);
  const fresh = await investigateSources({ ...run, previous, permit });
  expect(permit.mock.calls[0]?.[0]).toEqual({ targets: ["Calendar"], fields: ["location"] });
  expect(read).toHaveBeenCalledTimes(2);
  expect(other).toHaveBeenCalledTimes(1);
  expect(fresh.results.map((r) => r.label)).toEqual(["Calendar"]);
  expect(JSON.stringify(decide.mock.calls)).not.toContain("Studio");
});
it("requires new permission for failed reads and rejects unsupported follow-ups", async () => {
  const { run, read, decide } = trial([
    plan,
    { tool: "read", target: "Sheet" },
    { tool: "read", target: "Calendar" },
  ]);
  run.sources[1]!.read = vi.fn().mockRejectedValue(Error());
  const previous = await investigateSources(run);
  read.mockClear();
  decide.mockResolvedValueOnce({ tool: "recheck", target: "unavailable" });
  const permit = vi.fn<Run["permit"]>(async () => null);
  await expect(investigateSources({ ...run, previous, permit })).rejects.toThrow("declined");
  expect(permit.mock.calls[0]?.[0]?.targets).toEqual(["Calendar"]);
  for (const action of [{ tool: "recheck", target: "conflicts" }, { tool: "prepare" }]) {
    decide.mockResolvedValueOnce(action);
    await expect(investigateSources({ ...run, previous })).rejects.toThrow("Invalid");
  }
  expect(read).not.toHaveBeenCalled();
});

it("retains confirmed evidence without reading another source after a planner outage", async () => {
  const { run, decide, read } = trial([]);
  decide
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ tool: "read", target: "Sheet" })
    .mockRejectedValueOnce(new CheckError("offline"));
  const remaining = vi.fn();
  run.sources[1]!.read = remaining;
  const previous = await investigateSources(run);
  expect(previous).toMatchObject({
    interrupted: true,
    draft: false,
    results: [
      { label: "Sheet", findings: [{ fields: [{ result: "match" }] }] },
      { label: "Calendar", at: null, failure: "Not read because planning stopped" },
    ],
  });
  expect(remaining).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(3);
  decide.mockResolvedValueOnce({ tool: "recheck", target: "unavailable" });
  const permit = vi.fn<Run["permit"]>(async () => null);
  await expect(investigateSources({ ...run, previous, permit })).rejects.toThrow("declined");
  expect(permit.mock.calls[0]?.[0]).toEqual({ targets: ["Calendar"], fields: ["location"] });
  expect(remaining).not.toHaveBeenCalled();
});

it("cannot salvage unconfirmed evidence or continue a cancelled check", async () => {
  for (const cancel of [true, false]) {
    const { run, decide } = trial([]);
    const controller = new AbortController();
    const reference = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ title: "Studio", evidence: "A" }], skipped: 0 })
      .mockResolvedValueOnce({ rows: [{ title: "Changed", evidence: "A" }], skipped: 0 });
    run.reference.read = reference;
    decide
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce({ tool: "read", target: "Sheet" })
      .mockImplementationOnce(async () => {
        if (cancel) controller.abort();
        throw new CheckError("offline");
      });
    await expect(investigateSources({ ...run, signal: controller.signal })).rejects.toThrow(
      cancel ? /abort/i : /changed/,
    );
    expect(reference).toHaveBeenCalledTimes(cancel ? 1 : 2);
  }
});

it("requires an explicit manual scope and never retries on its own", async () => {
  const { run, read, decide } = trial([]);
  const failed = vi.fn().mockRejectedValue(Error());
  run.sources[1]!.read = failed;
  run.decide = null;
  const permit = vi.fn<Run["permit"]>(async () => null);
  await expect(investigateSources({ ...run, permit })).rejects.toThrow("declined");
  expect(permit.mock.calls[0]?.[0]).toEqual({ targets: [], fields: [] });
  await expect(investigateSources(run)).rejects.toThrow("Invalid fields");
  expect(read).not.toHaveBeenCalled();
  run.permit = async () => ({ targets: ["Calendar"], fields: ["location"] });
  const report = await investigateSources(run);
  expect(report.results).toMatchObject([
    { label: "Calendar", failure: "Unavailable or unsupported data" },
  ]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(decide).not.toHaveBeenCalled();
});
it("requires an explicit selection after clarification and keeps a refusal read-free", async () => {
  const { run, read } = trial([{ tool: "clarify", clarification: "fields" }]);
  const permit = vi.fn<Run["permit"]>(async () => null);
  run.permit = permit;
  await expect(investigateSources(run)).rejects.toThrow("declined");
  expect(permit).toHaveBeenCalledWith(
    { targets: [], fields: [] },
    expect.any(AbortSignal),
    "fields",
  );
  expect(read).not.toHaveBeenCalled();
});

it("stops unrelated requests without offering a read", async () => {
  const { run, read } = trial([{ tool: "clarify" }]);
  run.permit = vi.fn();
  await expect(investigateSources(run)).rejects.toThrow("Specify");
  expect(run.permit).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});
