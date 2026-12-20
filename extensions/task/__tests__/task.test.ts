import { expect, it } from "vitest";
import * as Task from "../src/task.js";

it("transitions without mutating earlier states or retaining stale retry feedback", () => {
  const planning = Object.freeze(Task.create({ prompt: "fix checkout" }));
  const working = Object.freeze(Task.work(planning));
  const checking = Object.freeze(Task.check(working));
  const waiting = Object.freeze(
    Task.scheduleBackoff(checking, {
      complete: false,
      feedback: "Payment test fails.",
    }),
  );
  const resumed = Task.work(waiting);

  expect([planning, working, checking, waiting].map(Task.formatStatus)).toEqual(
    [
      "↻ task goal planning",
      "↻ task implementing · attempt 1",
      "↻ task goal checking (1)",
      "↻ task goal retrying in 1s (1)",
    ],
  );
  expect(resumed).toEqual({
    checkerAttempts: 0,
    phase: "working",
    prompt: "fix checkout",
    runs: 1,
  });
  expect(Task.check(resumed).runs).toBe(2);
  expect(Task.buildContinuation(waiting)).toContain("Payment test fails.");
});

it("uses the configured delay cap for both unmet goals and checker failures", () => {
  const checking = {
    ...Task.check(Task.work(Task.create({ prompt: "fix it" }))),
    checkerAttempts: 10,
    runs: 10,
  };
  expect(
    Task.scheduleBackoff(checking, { complete: false, feedback: "gap" }, 2000)
      .delayMs,
  ).toBe(2000);
  expect(Task.retryChecker(checking, new Error("failed"), 3000).delayMs).toBe(
    3000,
  );
});

it("bounds evaluator feedback without truncating the original goal", () => {
  const prompt = "p".repeat(9000);
  const waiting = Task.scheduleBackoff(
    Task.check(Task.work(Task.create({ prompt }))),
    {
      complete: false,
      feedback: "x".repeat(8100) + "remaining gap",
    },
  );
  const continuation = Task.buildContinuation(waiting);
  expect(continuation.startsWith(prompt)).toBe(true);
  expect(continuation).toContain("truncated 113 chars");
  expect(continuation).toContain("remaining gap");
});

interface RetryHistory {
  delays: number[];
  state: Task.Checking;
}
function retry({ state, delays }: RetryHistory): RetryHistory {
  const waiting = Task.retryChecker(state, new Error("checker exited"));
  const resumed = Task.resumeChecker(waiting);
  if (resumed.phase !== "checking")
    throw new Error("expected a checking retry");
  return { delays: [...delays, waiting.delayMs], state: resumed };
}
it("caps repeated checker failures and preserves the phase being retried", () => {
  const initial = Task.check(
    Task.work(Task.create({ prompt: "fix checkout" })),
  );
  const retries = Array.from({ length: 9 }).reduce<RetryHistory>(retry, {
    delays: [],
    state: initial,
  });
  expect(retries.delays).toEqual([
    1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
  ]);
  expect(retries.state.runs).toBe(1);
});
