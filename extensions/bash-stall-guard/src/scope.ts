import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:os";
import { defaults } from "./policy.js";
import { once } from "node:events";
import { promisify } from "node:util";
import {
  getShellConfig,
  type BashOperations,
} from "@earendil-works/pi-coding-agent";

import type { OutputObservers } from "./output.js";

const exec = promisify(execFile);

async function stop(unit: string): Promise<void> {
  try {
    await exec("systemctl", ["--user", "stop", unit], { timeout: 3000 });
  } catch (error) {
    // --collect removes the scope as soon as its last process exits.
    if (!(error instanceof Error && "code" in error && error.code === 5))
      throw error;
  }
}

interface Shell {
  output: OutputObservers;
  shellPath?: string;
}

async function execute(
  { output, shellPath }: Shell,
  [command, cwd, { env, onData, signal, timeout }]: Parameters<
    BashOperations["exec"]
  >,
) {
  signal?.throwIfAborted();
  const unit = `pi-bash-stall-guard-${randomUUID()}.scope`;
  const shell = getShellConfig(shellPath);
  const child = spawn(
    "systemd-run",
    [
      "--user",
      "--scope",
      "--quiet",
      "--collect",
      "--expand-environment=no",
      "--unit",
      unit,
      // Backup if the Pi process disappears before it can cancel the command.
      `--property=RuntimeMaxSec=${Math.ceil(timeout ?? defaults.totalMs / 1000) + 1}s`,
      "--property=TimeoutStopSec=1s",
      "--",
      shell.shell,
      ...shell.args,
      command,
    ],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  for (const stream of ["stdout", "stderr"] as const) {
    const observer = output[stream];
    if (observer)
      child[stream].on("data", observer.data).once("end", observer.end);
  }
  // Terminate the launcher first. At exit, stop all descendants in the scope,
  // including nested timeout groups and children that still hold output pipes.
  const cancel = () => child.kill("SIGKILL");
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const [[code, termination]] = await Promise.all([
      once(child, "close"),
      once(child, "exit").then(() => stop(unit)),
    ]);
    return {
      exitCode:
        typeof code === "number"
          ? code
          : 128 + (constants.signals[termination as NodeJS.Signals] ?? 0),
    };
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export function scopedShell(shell: Shell): BashOperations {
  return { exec: (...call) => execute(shell, call) };
}
