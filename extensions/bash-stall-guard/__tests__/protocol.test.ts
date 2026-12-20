import { expect, test } from "vitest";
import { commandEnv, example, isReport } from "../src/protocol.js";
import { defaults, guidance, plan } from "../src/policy.js";
import * as Progress from "../src/progress.js";
import type { OutputCheckpoint } from "../src/config.js";

const request = { command: "build", cwd: "/tmp", recovery: false };
test("exposes the convention to tools and the model only as a default source", () => {
  const rule = { ...request, checkpoints: [{ equals: "done", path: "phase" }] };
  expect(plan(request, { limits: defaults, rules: [] }).mode).toBe("reported");
  expect(plan(request, { limits: defaults, rules: [rule] }).mode).toBe(
    "configured",
  );
  expect(
    plan({ ...request, recovery: true }, { limits: defaults, rules: [] }).mode,
  ).toBe("diagnostic");
  expect(
    commandEnv({ PI_BASH_STALL_GUARD_PROTOCOL: "1", TEST: "ok" }, false),
  ).toEqual({
    TEST: "ok",
  });
  expect(guidance(defaults)).toContain(example);
});

test.each([
  "still working",
  "PI_CHECKPOINT retry-123",
  " PI_CHECKPOINT built",
  "PI_CHECKPOINT ",
  "PI_CHECKPOINT built twice",
])("ordinary or malformed output cannot renew: %s", (line) => {
  expect(isReport(line)).toBe(false);
});

test("three distinct names share one budget across both streams", () => {
  const initial = Progress.start({
    acceptReports: true,
    checkpoints: [],
    limits: defaults,
    now: 0,
  });
  const send = (state: Progress.T, point: OutputCheckpoint) =>
    Progress.advance(state, {
      event: { kind: "reported", matches: [point] },
      now: 1,
    });
  const report = { equals: "PI_CHECKPOINT built", stream: "stdout" } as const;
  const first = send(initial, report);
  expect(send(first, { ...report, stream: "stderr" })).toBe(first);
  const second = send(first, { ...report, equals: "PI_CHECKPOINT tested" });
  const third = send(second, { ...report, equals: "PI_CHECKPOINT packaged" });
  expect(third).toMatchObject({
    reports: [
      "PI_CHECKPOINT built",
      "PI_CHECKPOINT tested",
      "PI_CHECKPOINT packaged",
    ],
  });
  expect(send(third, { ...report, equals: "PI_CHECKPOINT fourth" })).toBe(
    third,
  );
  expect(
    Progress.advance(initial, {
      event: { kind: "reported", matches: [report] },
      now: defaults.idleMs,
    }),
  ).toMatchObject({
    kind: "expired",
  });
});
