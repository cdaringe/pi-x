import { expect, test } from "vitest";
import { report } from "../src/recovery.js";
import { Result } from "@praha/byethrow";
import * as Config from "../src/config.js";
import { guidance, plan } from "../src/policy.js";
import { advance, start } from "../src/progress.js";
import { example, isReport, maxReports } from "../src/protocol.js";

const checkpoint = { equals: "ready", path: "status" };
const rule = {
  checkpoints: [checkpoint],
  command: "build",
  cwd: "/project",
  windowMs: 750,
};

test.each([
  { command: "test", idle: 15000, prompt: "15s", value: {} },
  { command: "build", idle: 1000, prompt: "1s", value: { windowMs: 1000 } },
  { command: "build", idle: 750, prompt: "15s", value: [rule] },
  {
    command: "build",
    idle: 750,
    prompt: "1s",
    value: { rules: [rule], windowMs: 1000 },
  },
])(
  "policy for $command uses idle=$idle and prompt default=$prompt",
  ({ value, command, idle, prompt }) => {
    const config = Result.unwrap(Config.parse(value));
    expect(guidance(config.limits)).toContain(`window of ${prompt} `);
    const policy = plan({ command, cwd: "/project", recovery: false }, config);
    expect(policy.limits.idleMs).toBe(idle);
    const state = advance(start({ ...policy, now: 0 }), {
      event: { kind: "clock" },
      now: idle,
    });
    if (state.kind !== "expired")
      throw new Error("Expected expiration at the configured window");
    expect(report(state, policy.mode)).toContain(
      `no new checkpoint for ${idle % 1000 ? idle + "ms" : idle / 1000 + "s"}`,
    );
  },
);

test.each([0, -1, 1.5, 300001, "15000", null])(
  "invalid window %j is rejected",
  (windowMs) => {
    expect(Result.isFailure(Config.parse({ windowMs }))).toBe(true);
  },
);

test("guidance supplies a valid example and bounded, actionable constraints", () => {
  const text = guidance({ idleMs: 8000, totalMs: 300000 });
  expect(text).toContain("window of 8s");
  expect(text).toContain("total cap 300s");
  expect(text).toContain(example);
  expect(isReport("PI_CHECKPOINT tests-passed")).toBe(true);
  expect(text).toContain(`first ${maxReports} distinct names`);
  expect(text).toContain("a marker after a slow step is too late");
  expect(text).toContain("at most 3s, without renewals");
  expect(text).toContain("/bash-stall-guard-reset");
  expect(text).toContain("Never evade the block");
  expect(text.split(/\s+/).length).toBeLessThan(280);
});

test("first-step stall advice explains why an end marker is insufficient", () => {
  const policy = plan(
    { command: "build", cwd: "/project", recovery: false },
    Result.unwrap(Config.parse({})),
  );
  const state = advance(start({ ...policy, now: 0 }), {
    event: { kind: "clock" },
    now: policy.limits.idleMs,
  });
  if (state.kind !== "expired") throw new Error("Expected expiration");
  expect(report(state, policy.mode)).toContain("before the window expires");
  expect(report(state, policy.mode)).toContain("Do not add heartbeat markers");
});

const initial = () =>
  start({
    checkpoints: [checkpoint],
    limits: { idleMs: 100, totalMs: 180 },
    now: 0,
  });
const sample = { kind: "sample", matches: [checkpoint] } as const;

test("a checkpoint delivered at the deadline cannot renew an expired run", () => {
  expect(advance(initial(), { event: sample, now: 100 })).toMatchObject({
    kind: "expired",
    reason: "idle",
  });
});

test("a repeated checkpoint preserves the deadline and the absolute cap wins after renewal", () => {
  const renewed = advance(initial(), { event: sample, now: 90 });
  expect(renewed).toMatchObject({
    idleUntil: 190,
    kind: "watching",
    pending: [],
  });
  expect(advance(renewed, { event: sample, now: 120 })).toBe(renewed);
  expect(advance(renewed, { event: sample, now: 180 })).toMatchObject({
    kind: "expired",
    reason: "total",
  });
});

test("validates checkpoint uniqueness across key order and counts Unicode code points", () => {
  const parse = (checkpoints: unknown[]) =>
    Result.isSuccess(Config.parse([{ ...rule, checkpoints }]));
  expect(
    parse([
      checkpoint,
      Object.fromEntries(Object.entries(checkpoint).reverse()),
    ]),
  ).toBe(false);
  expect(parse([{ equals: "🌲".repeat(1024), path: checkpoint.path }])).toBe(
    true,
  );
  expect(parse([{ equals: "🌲".repeat(1025), path: checkpoint.path }])).toBe(
    false,
  );
});
