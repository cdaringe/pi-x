import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { Result } from "@praha/byethrow";
import * as Failure from "./failure.js";
import * as Output from "./output.js";

export type StopReason = "cancelled" | "timed out";
export interface Exit {
  readonly cleanupError?: Failure.T;
  readonly code: number | null;
  readonly error?: Failure.T;
  readonly output: string;
  readonly reason?: StopReason;
  readonly signal: NodeJS.Signals | null;
  readonly truncated: boolean;
}
export interface T {
  readonly child: Pick<
    ChildProcessWithoutNullStreams,
    "pid" | "stdout" | "stderr"
  >;
  cleanupError?: Failure.T;
  closed: boolean;
  deadline?: NodeJS.Timeout;
  readonly done: Promise<Exit>;
  drain?: NodeJS.Timeout;
  error?: Failure.T;
  escalation?: NodeJS.Timeout;
  exited: boolean;
  groupGone: boolean;
  reason?: StopReason;
  readonly started: Result.ResultAsync<void, Failure.T>;
  tails: { combined: Output.T; stdout: Output.T; stderr: Output.T };
}

export function kill(
  job: T,
  signal: "SIGTERM" | "SIGKILL" = "SIGKILL",
): Result.Result<void, Failure.T> {
  if (!job.child.pid || job.groupGone) return Result.succeed();
  const result = Failure.attempt("signal", () =>
    process.kill(-job.child.pid!, signal),
  );
  if (Result.isFailure(result)) {
    if (Failure.hasCode(result.error, "ESRCH")) {
      job.groupGone = true;
      return Result.succeed();
    }
    job.cleanupError = result.error;
    return result;
  }
  job.groupGone = signal === "SIGKILL";
  return Result.succeed();
}
export function cancel(
  job: T,
  reason: StopReason = "cancelled",
): Result.Result<boolean, Failure.T> {
  if (job.exited || job.closed || job.reason || job.error)
    return Result.succeed(false);
  job.reason = reason;
  clearTimeout(job.deadline);
  const result = kill(job, "SIGTERM");
  job.escalation = setTimeout(() => kill(job), 750);
  return Result.pipe(
    result,
    Result.map(() => true),
  );
}
export const state = (job: T): string =>
  job.closed
    ? "finished"
    : job.exited || job.error
      ? "finishing"
      : job.reason
        ? "stopping"
        : "running";
const output = (job: T): string => Output.text(job.tails.combined);

/** Unix process group, not a detached service. The direct child is always reaped. */
export function create(
  command: string,
  cwd: string,
  timeoutMs: number,
): Result.Result<T, Failure.T> {
  const spawned = Failure.attempt("spawn", () =>
    spawn("/bin/sh", ["-c", command], {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  return Result.pipe(
    spawned,
    Result.map((child) => {
      let started!: (value: Result.Result<void, Failure.T>) => void;
      let done!: (value: Exit) => void;
      const job: T = {
        child,
        closed: false,
        done: new Promise((resolve) => {
          done = resolve;
        }),
        exited: false,
        groupGone: false,
        started: new Promise((resolve) => {
          started = resolve;
        }),
        tails: {
          combined: Output.create(4096),
          stderr: Output.create(32768),
          stdout: Output.create(32768),
        },
      };
      child.once("spawn", () => started(Result.succeed()));
      child.on("error", (cause) => {
        job.error = Failure.from("spawn")(cause);
        started(Result.fail(job.error));
      });
      for (const stream of ["stdout", "stderr"] as const) {
        child[stream].on("data", (chunk: Buffer) => {
          job.tails[stream] = Output.append(job.tails[stream], chunk);
          job.tails.combined = Output.append(job.tails.combined, chunk);
        });
        child[stream].on("error", () => {
          job.tails[stream] = { ...job.tails[stream], truncated: true };
          job.tails.combined = { ...job.tails.combined, truncated: true };
        });
      }
      child.once("exit", () => {
        job.exited = true;
        clearTimeout(job.deadline);
        clearTimeout(job.escalation);
        // Even a successful shell may leave `cmd &` behind holding the pipes.
        kill(job);
        job.drain = setTimeout(() => {
          for (const stream of ["combined", "stdout", "stderr"] as const)
            job.tails[stream] = { ...job.tails[stream], truncated: true };
          child.stdout.destroy();
          child.stderr.destroy();
        }, 250);
      });
      child.once("close", (code, signal) => {
        job.closed = true;
        clearTimeout(job.deadline);
        clearTimeout(job.escalation);
        clearTimeout(job.drain);
        done({
          cleanupError: job.cleanupError,
          code,
          error: job.error,
          output: output(job),
          reason: job.reason,
          signal,
          truncated: job.tails.combined.truncated,
        });
      });
      job.deadline = setTimeout(() => cancel(job, "timed out"), timeoutMs);
      return job;
    }),
  );
}
