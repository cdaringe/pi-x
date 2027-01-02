import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import type * as Registry from "./registry.js";

export const ghostty = (
  platform: "linux" | "darwin",
  input: {
    session: Registry.T;
    agentDir: string;
    pi: string[];
  },
): { command: string; args: string[] } => {
  const args = [
    `--working-directory=${input.session.cwd}`,
    "-e",
    "/usr/bin/env",
    `PI_CODING_AGENT_DIR=${input.agentDir}`,
    ...input.pi,
    "--session",
    input.session.sessionFile,
  ];
  return platform === "darwin"
    ? { args: ["-na", "Ghostty", "--args", ...args], command: "/usr/bin/open" }
    : { args: ["+new-window", ...args], command: "ghostty" };
};

export const launch = async (
  session: Registry.T,
  options: {
    exec: ExtensionAPI["exec"];
    agentDir: string;
  },
): Promise<Result.Result<void, string>> => {
  if (process.platform !== "linux" && process.platform !== "darwin")
    return Result.fail("Ghostty restore requires Linux or macOS.");
  // A GUI-launched Ghostty may not have the shell's Node version manager on PATH.
  const { command, args } = ghostty(process.platform, {
    agentDir: options.agentDir,
    pi: [process.execPath, process.argv[1]],
    session,
  });
  const launched = await Result.try({
    catch: String,
    try: () =>
      options.exec(command, args, { cwd: session.cwd, timeout: 10000 }),
  });
  if (Result.isFailure(launched)) return launched;
  const { code, stderr } = launched.value;
  return code === 0
    ? Result.succeed(undefined)
    : Result.fail(stderr.trim() || `${command} exited with code ${code}`);
};
