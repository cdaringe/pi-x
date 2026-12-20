import { example, maxReports } from "./protocol.js";
import type { T as Config, Checkpoint } from "./config.js";

export interface Limits {
  readonly idleMs: number;
  readonly totalMs: number;
}
export const defaults: Limits = { idleMs: 15_000, totalMs: 300_000 };
export const duration = (ms: number): string =>
  ms % 1000 ? `${ms}ms` : `${ms / 1000}s`;

export function guidance(limits: Limits): string {
  return [
    `Bash must finish or reach a new checkpoint within its window of ${duration(limits.idleMs)} by default; total cap ${duration(limits.totalMs)}. A larger tool timeout cannot extend either limit. Avoid timeout/tail wrappers.`,
    `When Bash sets PI_BASH_STALL_GUARD_PROTOCOL=1, emit a full, flushed stdout/stderr line after verified work: \`${example}\`. Ordinary output is not a checkpoint.`,
    `Names: 1–64 lowercase letters with single hyphens between words. Only the first ${maxReports} distinct names count, once across both streams; a batch renews only once. No timer/heartbeat/retry-loop markers.`,
    "Each step must fit the window: a marker after a slow step is too late. Split into smaller foreground calls, instrument real intermediate milestones, or ask for a longer configured window; do not fabricate progress. Background children are stopped when the call ends.",
    "Configured rules match exact cwd and trimmed command; wrappers change the match. Their checkpoints replace protocol markers.",
    "After a guard stop (124), inspect the suggested log/result before repeating side effects. For 60s, unconfigured calls in that cwd get at most 3s, without renewals. On 125, wait if already running; if retry-blocked, investigate and ask the user for /bash-stall-guard-reset. Never evade the block by rewriting the command.",
  ].join(" ");
}

interface Request {
  readonly command: string;
  readonly cwd: string;
  readonly recovery: boolean;
  readonly timeout?: number;
}
export interface Plan {
  readonly checkpoints: Checkpoint[];
  readonly limits: Limits;
  readonly mode: "reported" | "configured" | "diagnostic";
}
export function plan(request: Request, policy: Config): Plan {
  const rule = policy.rules.find(
    (entry) =>
      entry.cwd === request.cwd && entry.command === request.command.trim(),
  );
  const mode = rule
    ? "configured"
    : request.recovery
      ? "diagnostic"
      : "reported";
  const idleMs =
    rule?.windowMs ??
    Math.min(policy.limits.idleMs, mode === "diagnostic" ? 3000 : Infinity);
  const totalMs = Math.min(
    policy.limits.totalMs,
    (request.timeout ?? Infinity) * 1000,
  );
  return {
    checkpoints: rule?.checkpoints ?? [],
    limits: { ...policy.limits, idleMs, totalMs },
    mode,
  };
}
