import { spawn } from "node:child_process";
import { Result } from "@praha/byethrow";
import { asError } from "./as-error.js";
import type * as GoalDecision from "./goal-decision.js";

interface Config {
  readonly command: string;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}

// The operator supplies this shell command, not the model. Run it without a TTY,
// bound output, and own the process group so stop/timeout also kills descendants.
async function run({
  command,
  cwd,
  timeoutMs,
  signal,
}: Config): Promise<GoalDecision.T> {
  if (signal.aborted) throw new Error("Oracle cancelled");
  return new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    const child = spawn(
      windows ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh",
      windows ? ["/d", "/s", "/c", command] : ["-c", command],
      {
        cwd,
        detached: !windows,
        env: { ...process.env, PI_TASK_ORACLE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = Buffer.alloc(0);
    let truncated = false;
    let timedOut = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    const kill = (force: boolean) => {
      try {
        if (!windows && child.pid)
          process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM");
        else child.kill(force ? "SIGKILL" : "SIGTERM");
      } catch {
        /* Already exited. */
      }
    };
    const terminate = () => {
      kill(false);
      if (!escalation) escalation = setTimeout(() => kill(true), 250);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    const append = (chunk: Buffer) => {
      const combined = Buffer.concat([output, chunk]);
      truncated ||= combined.length > 32_768;
      output = combined.subarray(Math.max(0, combined.length - 32_768));
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    signal.addEventListener("abort", terminate, { once: true });
    if (signal.aborted) terminate();
    const cleanup = () => {
      clearTimeout(timeout);
      clearTimeout(escalation);
      signal.removeEventListener("abort", terminate);
      // Do not leave background descendants behind after the oracle shell exits.
      if (!windows) kill(true);
    };
    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code, exitSignal) => {
      cleanup();
      if (signal.aborted) return reject(new Error("Oracle cancelled"));
      const complete = !timedOut && code === 0;
      resolve({
        complete,
        feedback: [
          `Oracle command: ${command}`,
          timedOut
            ? `Oracle timed out after ${timeoutMs / 1000}s.`
            : `Oracle exited ${code ?? exitSignal ?? "without an exit code"}.`,
          truncated ? "Output (truncated to last 32 KiB):" : "Output:",
          output.toString("utf8").trim() || "(no output)",
          complete
            ? "The operator's completion command passed."
            : "The oracle has not passed. Fix the underlying problem and rerun the command; do not change the oracle definition.",
        ].join("\n"),
      });
    });
  });
}

export const evaluate = Result.fn({ catch: asError, try: run });
