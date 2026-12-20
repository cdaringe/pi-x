/// <reference lib="es2024.promise" />
import { spawn, type ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { Result } from "@praha/byethrow";
import { asError } from "./as-error.js";
import type { Config, Phase } from "./goal-checker.js";
import * as Evidence from "./goal-evidence.js";
import * as GoalRunOutput from "./goal-run-output.js";
import { updateFor } from "./checker-events.js";

interface Invocation {
  args: string[];
  command: string;
  config: Config;
  phase: Phase;
  signal: AbortSignal;
}
interface Run extends Invocation {
  child: ChildProcess;
  controller: AbortController;
  escalation?: NodeJS.Timeout;
  failure?: Error;
  listeners: AbortController;
  output: GoalRunOutput.T;
  pending: string;
  reject: (error: Error) => void;
  remainingMs: number;
  resolve: (text: string) => void;
  settled: boolean;
  startedAt: number;
  stderr: string;
  stderrStream: Readable;
  stdout: Readable;
  timeout?: NodeJS.Timeout;
}
const timeoutMs = (config: Config) => config.timeoutMs ?? 600_000;

function finish(run: Run): void {
  run.settled = true;
  run.controller.abort();
  run.listeners.abort();
  clearTimeout(run.timeout);
  clearTimeout(run.escalation);
}

function rejectRun(run: Run, error: Error): void {
  run.reject(
    new Error(
      error.message + (run.stderr ? "\nChecker stderr:\n" + run.stderr : ""),
    ),
  );
}

// Descendants can hold the pipes open after the checker exits.
function forceClose(run: Run): void {
  if (run.child.exitCode === null) run.child.kill("SIGKILL");
  if (run.settled) return;
  finish(run);
  run.stdout.destroy();
  run.stderrStream.destroy();
  rejectRun(run, run.failure ?? new Error("goal checker did not close"));
}

function terminate(run: Run, error: Error): void {
  if (run.settled) return;
  run.failure = error;
  run.controller.abort();
  if (run.child.exitCode === null && !run.child.killed)
    run.child.kill("SIGTERM");
  run.escalation ??= setTimeout(
    forceClose,
    run.config.terminationGraceMs ?? 5000,
    run,
  );
}

function expire(run: Run): void {
  terminate(
    run,
    new Error(
      "goal checker timed out after " + timeoutMs(run.config) / 1000 + "s",
    ),
  );
}

function resumeTimer(run: Run): void {
  if (run.settled || run.timeout) return;
  if (run.remainingMs <= 0) return expire(run);
  run.startedAt = Date.now();
  run.timeout = setTimeout(expire, run.remainingMs, run);
}

function pauseTimer(run: Run): void {
  if (!run.timeout) return;
  clearTimeout(run.timeout);
  run.timeout = undefined;
  run.remainingMs = Math.max(0, run.remainingMs - (Date.now() - run.startedAt));
}

async function evidenceAnswer(
  run: Run,
  request: Evidence.Request,
): Promise<string> {
  try {
    const signal = AbortSignal.any([run.signal, run.controller.signal]);
    return (
      (await run.config.requestEvidence?.(request, signal)) ??
      "No implementer channel is available. Treat this criterion as unresolved."
    );
  } catch (error) {
    return asError(error).message;
  }
}

async function replyToEvidence(run: Run, value: unknown): Promise<void> {
  const request = Evidence.parseRequest(value);
  if (!request) return;
  pauseTimer(run);
  try {
    const answer = await evidenceAnswer(run, request);
    if (run.child.connected)
      run.child.send(Evidence.reply(request, answer), (error) => {
        if (error) terminate(run, error);
      });
  } catch (error) {
    terminate(run, asError(error));
  } finally {
    resumeTimer(run);
  }
}

function processLine(run: Run, line: string): void {
  if (!line.trim()) return;
  try {
    const event = JSON.parse(line);
    run.output = GoalRunOutput.accept(run.output, event);
    const update = event && updateFor(event, run.phase);
    if (update) run.config.onUpdate?.(update);
  } catch (error) {
    if (run.failure) return;
    run.failure = asError(error);
    if (!run.settled) terminate(run, run.failure);
  }
}

function consume(run: Run, chunk: string): void {
  const lines = (run.pending + chunk).split("\n");
  run.pending = lines.pop() ?? "";
  for (const line of lines) processLine(run, line);
}

function closed(
  run: Run,
  { code, signal }: { code: number | null; signal: NodeJS.Signals | null },
): void {
  if (run.settled) return;
  finish(run);
  processLine(run, run.pending);
  if (run.failure) return rejectRun(run, run.failure);
  if (code !== 0)
    return rejectRun(
      run,
      new Error(
        `goal checker exited with code ${code} (signal ${signal ?? "none"})`,
      ),
    );
  const result = GoalRunOutput.finish(run.output);
  if (Result.isFailure(result)) return rejectRun(run, result.error);
  run.config.onUpdate?.({ phase: run.phase, text: "Finished", type: "status" });
  run.resolve(result.value);
}

function listen(run: Run): void {
  run.stdout.setEncoding("utf8").on("data", (chunk) => consume(run, chunk));
  run.stderrStream.setEncoding("utf8").on("data", (chunk) => {
    run.stderr = (run.stderr + chunk).slice(-16 * 1024);
  });
  run.child.on("message", (value) => void replyToEvidence(run, value));
  run.child.once("error", (error) => {
    run.failure = error;
  });
  run.child.once("close", (code, signal) => closed(run, { code, signal }));
  run.signal.addEventListener(
    "abort",
    () => terminate(run, new Error("goal checker was cancelled")),
    { once: true, signal: run.listeners.signal },
  );
  if (run.signal.aborted)
    terminate(run, new Error("goal checker was cancelled"));
  else resumeTimer(run);
}

export function executeChecker(invocation: Invocation): Promise<string> {
  const child = spawn(invocation.command, invocation.args, {
    cwd: invocation.config.cwd,
    env: { ...process.env, PI_TASK_GOAL_CHILD: "1" },
    shell: false,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const { stdout, stderr } = child;
  if (!stdout || !stderr)
    throw new Error("goal checker output pipes are unavailable");
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  listen({
    ...invocation,
    child,
    controller: new AbortController(),
    listeners: new AbortController(),
    output: GoalRunOutput.create(),
    pending: "",
    reject,
    remainingMs: timeoutMs(invocation.config),
    resolve,
    settled: false,
    startedAt: Date.now(),
    stderr: "",
    stderrStream: stderr,
    stdout,
  });
  return promise;
}
