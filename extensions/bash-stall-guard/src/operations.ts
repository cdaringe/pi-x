import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import type * as Config from "./config.js";
import * as GuardError from "./error.js";
import * as Policy from "./policy.js";
import * as RetryBudget from "./retry-budget.js";
import { scopedShell } from "./scope.js";
import { supervise } from "./supervise.js";
import { valueOrElse } from "./value-or-else.js";

interface Options {
  limits?: Policy.Limits;
  prefix?: string;
  rules: Config.Rules;
  shellPath?: string;
}

interface Guard {
  policy: Config.T;
  prefix?: string;
  retries: RetryBudget.T;
  shellPath?: string;
}

type Call = Parameters<BashOperations["exec"]>;
type Exit = Awaited<ReturnType<BashOperations["exec"]>>;

function log(options: Call[2], text: string): void {
  options.onData(Buffer.from(text));
}

function blocked(options: Call[2], reason: string): Exit {
  log(options, `[bash-stall-guard] ${reason}\n`);
  return { exitCode: 125 };
}

async function runClaim(
  guard: Guard,
  {
    call: [command, cwd, options],
    claim,
  }: { call: Call; claim: RetryBudget.Claim },
): Promise<Exit> {
  const plan = Policy.plan(
    { command, cwd, recovery: claim.recovery, timeout: options.timeout },
    guard.policy,
  );
  if (plan.mode === "diagnostic")
    log(
      options,
      `[bash-stall-guard] Diagnostic window: ${Policy.duration(plan.limits.idleMs)} after a recent stall.\n`,
    );
  const outcome = await supervise({
    backend: (output) => scopedShell({ output, shellPath: guard.shellPath }),
    call: [
      guard.prefix ? `${guard.prefix}\n${command}` : command,
      cwd,
      options,
    ],
    plan,
  });
  if (outcome.kind === "finished") return outcome.result;
  RetryBudget.expire(guard.retries, { claim, message: outcome.message });
  log(options, `\n${outcome.message}`);
  return { exitCode: 124 };
}

async function execute(guard: Guard, call: Call): Promise<Exit> {
  const [command, cwd, options] = call;
  const { timeout } = options;
  if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0))
    throw GuardError.invalidTimeout();
  return Result.pipe(
    RetryBudget.claim(guard.retries, { command, cwd }),
    Result.map((claim) =>
      runClaim(guard, { call, claim }).finally(() =>
        RetryBudget.release(guard.retries, claim),
      ),
    ),
    valueOrElse((reason: string) => blocked(options, reason)),
  );
}

export function bashStallGuard({
  limits = Policy.defaults,
  rules,
  prefix,
  shellPath,
}: Options): { operations: BashOperations; reset: () => void } {
  const retries = RetryBudget.create();
  const guard = { policy: { limits, rules }, prefix, retries, shellPath };
  return {
    operations: { exec: (...call) => execute(guard, call) },
    reset: () => RetryBudget.reset(retries),
  };
}
