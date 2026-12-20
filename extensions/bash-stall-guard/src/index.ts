import { join } from "node:path";
import {
  createBashToolDefinition,
  getAgentDir,
  type BashOperations,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { guidance } from "./policy.js";
import { Result } from "@praha/byethrow";
import * as Config from "./config.js";
import * as GuardError from "./error.js";
import { bashStallGuard } from "./operations.js";
import { valueOrElse } from "./value-or-else.js";

type BashStallGuard = ReturnType<typeof bashStallGuard>;
interface BashSetup {
  exec: BashOperations["exec"];
  instruction: string;
  reset?: () => void;
}

function createSessionGuard(
  pi: ExtensionAPI,
  config: Config.T,
): BashStallGuard {
  const { shellPath, shellCommandPrefix: prefix } = pi.getSettings();
  return bashStallGuard({ ...config, prefix, shellPath });
}

function disabledBash(error: Error): BashSetup {
  return { exec: () => Promise.reject(error), instruction: error.message };
}

function sessionBash(pi: ExtensionAPI, config: Config.T): BashSetup {
  let current: BashStallGuard | undefined;
  pi.on("session_start", () => {
    current = undefined;
  });
  return {
    // Pi resolves effective shell settings after extension registration.
    exec: (...args) =>
      (current ??= createSessionGuard(pi, config)).operations.exec(...args),
    instruction: guidance(config.limits),
    reset: () => current?.reset(),
  };
}

function checkOwner(
  pi: ExtensionAPI,
  { toolName, description }: { toolName: string; description: string },
) {
  if (toolName !== "bash") return;
  const owner = pi.getAllTools().find((tool) => tool.name === "bash");
  if (owner?.description !== description) {
    return {
      block: true,
      reason:
        "Another extension owns Bash. Load Bash Stall Guard as the sole Bash override to run supervised commands.",
    };
  }
}

function resetRetries(setup: BashSetup, ctx: ExtensionContext): void {
  setup.reset?.();
  ctx.ui.notify("Bash Stall Guard retry block cleared.", "info");
}

export default function register(pi: ExtensionAPI): void {
  const cwd = process.cwd();
  const path = join(getAgentDir(), "bash-stall-guard.json");
  const setup = Result.pipe(
    Config.read(path),
    Result.map((config) => sessionBash(pi, config)),
    Result.mapError((detail) => GuardError.invalidConfig(path, detail)),
    valueOrElse(disabledBash),
  );
  const tool = createBashToolDefinition(cwd, {
    operations: { exec: setup.exec },
  });
  const description = `${tool.description} Bash Stall Guard requires timely verified checkpoints for long jobs; see the Bash guidelines.`;
  pi.registerTool({
    ...tool,
    description,
    promptGuidelines: [...(tool.promptGuidelines ?? []), setup.instruction],
  });
  pi.on("tool_call", ({ toolName }) =>
    checkOwner(pi, { description, toolName }),
  );
  pi.registerCommand("bash-stall-guard-reset", {
    description: "Allow stalled commands to run again after investigation",
    handler: async (_args, ctx) => resetRetries(setup, ctx),
  });
}
