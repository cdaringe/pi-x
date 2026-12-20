import { Result } from "@praha/byethrow";

export interface T {
  readonly exhausted: Map<string, string>;
  readonly recoveryUntil: Map<string, number>;
  readonly running: Set<string>;
}

export interface Claim {
  readonly cwd: string;
  readonly key: string;
  readonly recovery: boolean;
}

export const create = (): T => ({
  exhausted: new Map(),
  recoveryUntil: new Map(),
  running: new Set(),
});

// Reserve before the caller's first await. A reset preserves live reservations.
export function claim(
  budget: T,
  { cwd, command }: { cwd: string; command: string },
): Result.Result<Claim, string> {
  const key = JSON.stringify([cwd, command.trim()]);
  if (budget.running.has(key))
    return Result.fail(
      "Command already running. Wait for the active call to return its result.",
    );
  const previous = budget.exhausted.get(key);
  if (previous !== undefined)
    return Result.fail(
      `Retry blocked before launch. Previous result:\n${previous.trimEnd()}`,
    );
  budget.running.add(key);
  return Result.succeed({
    cwd,
    key,
    recovery: (budget.recoveryUntil.get(cwd) ?? 0) > performance.now(),
  });
}

export function expire(
  budget: T,
  { claim, message }: { claim: Claim; message: string },
): void {
  budget.exhausted.set(claim.key, message);
  budget.recoveryUntil.set(claim.cwd, performance.now() + 60_000);
}

export function release(budget: T, claim: Claim): void {
  budget.running.delete(claim.key);
}

export function reset(budget: T): void {
  budget.exhausted.clear();
  budget.recoveryUntil.clear();
}
