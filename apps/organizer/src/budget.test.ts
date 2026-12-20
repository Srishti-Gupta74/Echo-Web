import { afterEach, expect, it, vi } from "vitest";
import { executionBudget } from "./budget";

afterEach(() => vi.useRealTimers());
it("excludes thinking time and resumes only the remaining execution time", async () => {
  vi.useFakeTimers();
  const budget = executionBudget(new AbortController().signal);
  vi.advanceTimersByTime(10000);
  await budget.decide(async () => {
    vi.advanceTimersByTime(90000);
  });
  expect(budget.deadline - Date.now()).toBe(50000);
  vi.advanceTimersByTime(49999);
  expect(budget.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(budget.signal.aborted).toBe(true);
  budget.stop();
});
it("expires unanswered prompts and retains user cancellation", async () => {
  vi.useFakeTimers();
  for (const cancelled of [false, true]) {
    const controller = new AbortController();
    const budget = executionBudget(controller.signal);
    await budget.decide(async () => {
      if (cancelled) controller.abort();
      else vi.advanceTimersByTime(300000);
    });
    expect(budget.signal.aborted).toBe(true);
    budget.stop();
  }
});
