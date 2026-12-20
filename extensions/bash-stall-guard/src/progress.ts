import { maxReports, newReports } from "./protocol.js";
import { isFile, type Checkpoint, type OutputCheckpoint } from "./config.js";
import type { Limits } from "./policy.js";

interface Watching {
  readonly idleUntil: number;
  readonly kind: "watching";
  readonly last: readonly Checkpoint[];
  readonly limits: Limits;
  readonly pending: readonly Checkpoint[];
  readonly reports: readonly string[] | undefined;
  readonly totalUntil: number;
}
export type Expired = { readonly kind: "expired"; readonly at: Watching } & (
  | { readonly reason: "idle" | "total" }
  | { readonly reason: "observation"; readonly error: string }
);
export type T = Watching | Expired;
type CheckpointEvent = {
  kind: "baseline" | "sample";
  matches: readonly Checkpoint[];
};
export type Observation =
  | { kind: "reported"; matches: readonly OutputCheckpoint[] }
  | { kind: "clock" }
  | { kind: "read-error"; error: string }
  | CheckpointEvent;

export function start({
  limits,
  checkpoints,
  acceptReports = false,
  now,
}: {
  limits: Limits;
  checkpoints: Checkpoint[];
  acceptReports?: boolean;
  now: number;
}): Watching {
  return {
    idleUntil: now + limits.idleMs,
    kind: "watching",
    last: [],
    limits,
    pending: checkpoints,
    reports: acceptReports ? [] : undefined,
    totalUntil: now + limits.totalMs,
  };
}

export const deadline = (s: Watching): number =>
  Math.min(s.idleUntil, s.totalUntil);
export const label = (points: readonly Checkpoint[]): string =>
  points.map((p) => `${isFile(p) ? p.path : p.stream}=${p.equals}`).join(", ");

function containsCheckpoint(
  points: readonly Checkpoint[],
  point: Checkpoint,
): boolean {
  return points.some((candidate) => sameCheckpoint(point, candidate));
}

function sameCheckpoint(left: Checkpoint, right: Checkpoint): boolean {
  return (
    left.equals === right.equals &&
    (isFile(left)
      ? isFile(right) && left.path === right.path
      : !isFile(right) && left.stream === right.stream)
  );
}

export const acceptsReport = (state: T): boolean =>
  state.kind === "watching" &&
  state.reports !== undefined &&
  state.reports.length < maxReports;

function renew(
  state: Watching,
  { now, last }: { now: number; last: readonly Checkpoint[] },
): Watching {
  return { ...state, idleUntil: now + state.limits.idleMs, last };
}

function reported(
  state: Watching,
  { now, matches }: { now: number; matches: readonly OutputCheckpoint[] },
): Watching {
  if (!state.reports) return state;
  const fresh = newReports(state.reports, matches);
  return fresh.length
    ? {
        ...renew(state, { last: fresh, now }),
        reports: [...state.reports, ...fresh.map((point) => point.equals)],
      }
    : state;
}

function observed(
  state: Watching,
  { now, event }: { now: number; event: CheckpointEvent },
): Watching {
  const fresh = state.pending.filter((point) =>
    containsCheckpoint(event.matches, point),
  );
  if (!fresh.length) return state;
  const pending = state.pending.filter((point) => !fresh.includes(point));
  return {
    ...(event.kind === "baseline" ? state : renew(state, { last: fresh, now })),
    pending,
  };
}

// A late observation cannot revive an expired run.
export function advance(
  state: T,
  { now, event }: { now: number; event: Observation },
): T {
  if (state.kind === "expired") return state;
  if (now >= deadline(state))
    return {
      at: state,
      kind: "expired",
      reason: state.totalUntil <= state.idleUntil ? "total" : "idle",
    };
  switch (event.kind) {
    case "clock":
      return state;
    case "read-error":
      return {
        at: state,
        error: event.error,
        kind: "expired",
        reason: "observation",
      };
    case "reported":
      return reported(state, { matches: event.matches, now });
    case "baseline":
    case "sample":
      return observed(state, { event, now });
  }
}
