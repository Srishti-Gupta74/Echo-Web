import { expect, it } from "vitest";
import { sample, summarize } from "./samples";

it("reports nearest ranks for successes and counts every failed attempt", () => {
  expect(summarize([300, 100, 200], 1, 500)).toEqual({
    attempts: 4,
    failures: 1,
    errorRate: 0.25,
    successesPerSecond: 6,
    medianMs: 200,
    p95Ms: 300,
    maxMs: 300,
  });
  expect(summarize([], 2, 500)).toMatchObject({ failures: 2, errorRate: 1, p95Ms: null });
});
it("limits simultaneous work and continues after individual failures", async () => {
  let active = 0,
    peak = 0;
  const result = await sample(11, 3, async (index) => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (index % 2) throw Error();
  });
  expect(peak).toBe(3);
  expect(result).toMatchObject({ attempts: 11, failures: 5 });
  await expect(sample(500, 50, async () => {})).rejects.toThrow();
});
