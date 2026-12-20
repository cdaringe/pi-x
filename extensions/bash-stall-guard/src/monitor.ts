import type { BashOperations } from "@earendil-works/pi-coding-agent";
import type { Plan } from "./policy.js";
import { report } from "./recovery.js";
import * as Progress from "./progress.js";
import * as GuardError from "./error.js";
type Call = Parameters<BashOperations["exec"]>;
type Exit = Awaited<ReturnType<BashOperations["exec"]>>;
export type Outcome =
  | { kind: "finished"; result: Exit }
  | { kind: "expired"; message: string };
export interface T {
  controller: AbortController;
  options: Call[2];
  plan: Plan;
  signal: AbortSignal;
  state: Progress.T;
  timer?: NodeJS.Timeout;
}

function arm(watch: T, due: number): void {
  clearTimeout(watch.timer);
  watch.timer = setTimeout(
    dispatch,
    Math.max(1, Math.ceil(due - performance.now())),
    watch,
    { kind: "clock" },
  );
}

export function dispatch(watch: T, event: Progress.Observation): void {
  if (watch.signal.aborted || watch.state.kind === "expired") return;
  const previous = watch.state;
  const state = Progress.advance(previous, {
    event,
    now: performance.now(),
  });
  watch.state = state;
  if (state.kind === "expired") return watch.controller.abort();
  if (state.last !== previous.last)
    watch.options.onData(
      Buffer.from(
        `\n[bash-stall-guard] ${event.kind === "reported" ? "reported" : "confirmed"} ${Progress.label(state.last)}\n`,
      ),
    );
  if (event.kind === "clock" || state.idleUntil !== previous.idleUntil)
    arm(watch, Progress.deadline(state));
}

export function start(plan: Plan, options: Call[2]): T {
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([controller.signal, options.signal])
    : controller.signal;
  const state = Progress.start({
    ...plan,
    acceptReports: plan.mode === "reported",
    now: performance.now(),
  });
  const watch = { controller, options, plan, signal, state };
  arm(watch, Progress.deadline(state));
  return watch;
}

export function close(watch: T): void {
  clearTimeout(watch.timer);
  watch.controller.abort();
}

export function outcome(watch: T, result?: Exit): Outcome {
  dispatch(watch, { kind: "clock" });
  if (watch.state.kind === "expired")
    return { kind: "expired", message: report(watch.state, watch.plan.mode) };
  if (watch.signal.aborted || !result) throw GuardError.aborted();
  return { kind: "finished", result };
}
