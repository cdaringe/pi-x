import { Result } from "@praha/byethrow";
import { expect, it } from "vitest";
import * as Oracle from "../src/task-oracle.js";
import * as Checker from "../src/goal-checker.js";
import * as Args from "../src/arguments.js";

it("parses oracle tasks with an explicit prompt and rejects ambiguous configuration", () => {
  expect(
    Args.parse(
      '--prompt "fix tests" --oracle "npm test && npm run typecheck" -d',
    ),
  ).toEqual(
    Result.succeed({
      checkerModel: undefined,
      defaults: true,
      implementerModel: undefined,
      kind: "oracle",
      oracleCommand: "npm test && npm run typecheck",
      prompt: "fix tests",
    }),
  );
  for (const args of [
    '--goal fix --oracle ""',
    "--goal fix --oracle true --oracle false",
    "--goal fix --oracle true --checker-model a/b",
    "--goal one --prompt two",
  ])
    expect(Result.isFailure(Args.parse(args))).toBe(true);
});

const run = (
  command: string,
  timeoutMs = 2000,
  signal = new AbortController().signal,
) => Oracle.evaluate({ command, cwd: process.cwd(), signal, timeoutMs });

it.skipIf(process.platform === "win32")(
  "uses the shell exit code, not completion claims, and includes stdout/stderr",
  async () => {
    const pass = await run("printf success; exit 0");
    expect(Result.isSuccess(pass) && pass.value.complete).toBe(true);
    const fail = await run(
      "printf 'all done'; printf 'test failed' >&2; exit 3",
    );
    expect(Result.isSuccess(fail) && fail.value).toMatchObject({
      complete: false,
      feedback: expect.stringContaining("Oracle exited 3"),
    });
    if (Result.isSuccess(fail))
      expect(fail.value.feedback).toContain("test failed");
  },
);

it.skipIf(process.platform === "win32")(
  "bounds output and fails a timed-out oracle",
  async () => {
    const result = await run("yes output | head -c 100000; exit 1");
    expect(Result.isSuccess(result) && result.value.feedback).toContain(
      "truncated to last 32 KiB",
    );
    if (Result.isSuccess(result))
      expect(result.value.feedback.length).toBeLessThan(34000);
    const timedOut = await run("sleep 10", 30);
    expect(Result.isSuccess(timedOut) && timedOut.value).toMatchObject({
      complete: false,
      feedback: expect.stringContaining("timed out"),
    });
  },
);

it.skipIf(process.platform === "win32")(
  "cancels the shell and its child instead of reporting completion",
  async () => {
    const controller = new AbortController();
    const pending = run("sleep 10", 2000, controller.signal);
    controller.abort();
    expect(Result.isFailure(await pending)).toBe(true);
    expect(Result.isFailure(await run("exit 0", 2000, controller.signal))).toBe(
      true,
    );
  },
);

it.skipIf(process.platform === "win32")(
  "runs oracle verification without invoking a planner or model process",
  async () => {
    const updates: Checker.Update[] = [];
    const created = await Checker.create({
      cwd: process.cwd(),
      invocation: { args: [], command: "/does/not/exist" },
      model: { id: "unused", provider: "unused" },
      onUpdate: (update) => updates.push(update),
      oracleCommand: "printf verified",
      projectTrusted: false,
      prompt: "make it pass",
    });
    if (Result.isFailure(created)) throw created.error;
    try {
      const signal = new AbortController().signal;
      expect(await Checker.initialize(created.value, signal)).toEqual(
        Result.succeed(undefined),
      );
      const evaluated = await Checker.evaluate(created.value, signal);
      expect(Result.isSuccess(evaluated) && evaluated.value.complete).toBe(
        true,
      );
      expect(updates.some(({ text }) => text.includes("verified"))).toBe(true);
    } finally {
      await Checker.dispose(created.value);
    }
  },
);
