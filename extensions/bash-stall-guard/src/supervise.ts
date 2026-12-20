import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { aborted } from "node:util";
import { isFile } from "./config.js";
import { commandEnv } from "./protocol.js";
import { observeReports, observeOutput } from "./output.js";
import type { OutputObservers } from "./output.js";
import { watchFiles } from "./checkpoints.js";
import type { Plan } from "./policy.js";
import * as Progress from "./progress.js";
import * as Monitor from "./monitor.js";

export type Outcome = Monitor.Outcome;

type Call = Parameters<BashOperations["exec"]>;

function readFailed(watch: Monitor.T, error: unknown): void {
  Monitor.dispatch(watch, {
    error: error instanceof Error ? error.message : String(error),
    kind: "read-error",
  });
}

async function observeFiles(watch: Monitor.T, cwd: string): Promise<void> {
  const failed = (error: unknown) => readFailed(watch, error);
  const ready = watchFiles({
    cwd,
    failed,
    observe: (kind, matches) => Monitor.dispatch(watch, { kind, matches }),
    points: watch.plan.checkpoints.filter(isFile),
    signal: watch.signal,
  }).catch(failed);
  await Promise.race([ready, aborted(watch.signal, watch)]);
}

function observeStreams(watch: Monitor.T): OutputObservers {
  return watch.plan.mode === "reported"
    ? observeReports(
        () => Progress.acceptsReport(watch.state),
        (matches) => Monitor.dispatch(watch, { kind: "reported", matches }),
      )
    : observeOutput(watch.plan.checkpoints, (matches) =>
        Monitor.dispatch(watch, { kind: "sample", matches }),
      );
}

export async function supervise({
  call: [command, cwd, options],
  backend,
  plan,
}: {
  call: Call;
  backend: (output: OutputObservers) => BashOperations;
  plan: Plan;
}): Promise<Outcome> {
  const watch = Monitor.start(plan, options);
  try {
    await observeFiles(watch, cwd);
    if (watch.signal.aborted) return Monitor.outcome(watch);
    const result = await backend(observeStreams(watch)).exec(command, cwd, {
      ...options,
      env: commandEnv(options.env, plan.mode === "reported"),
      signal: watch.signal,
      timeout: plan.limits.totalMs / 1000,
    });
    return Monitor.outcome(watch, result);
  } finally {
    Monitor.close(watch);
  }
}
