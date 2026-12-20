import { keyHint, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Result } from "@praha/byethrow";
import * as Drawer from "./drawer.js";
import * as Failure from "./failure.js";
import * as Request from "./request.js";
import * as Runtime from "./runtime.js";

export default function backgroundTasks(pi: ExtensionAPI): void {
  if (process.platform === "win32") return;
  let current: Runtime.T | undefined;
  pi.registerMessageRenderer<{ summaries: string[] }>(
    "background-tasks",
    (message, options, theme) => {
      if (options.expanded || typeof message.content !== "string")
        return undefined;
      const summaries =
        message.details?.summaries ?? message.content.split("\n", 1);
      const hint =
        message.content === summaries.join("\n\n")
          ? ""
          : ` (${keyHint("app.tools.expand", "to expand")})`;
      return new Text(
        theme.fg("customMessageText", summaries.join("\n")) + hint,
        options.outputPad,
        0,
        (line) => theme.bg("customMessageBg", line),
      );
    },
  );
  pi.registerCommand("background-tasks", {
    description:
      "Toggle the background worker drawer; next/prev, stream, up/down, cancel [id]",
    handler: async (args) => {
      if (current) await Runtime.command(current, args);
    },
  });
  for (const shortcut of Drawer.shortcuts) {
    pi.registerShortcut(shortcut, {
      description: "Toggle background worker stream drawer",
      handler: async () => {
        if (current) await Runtime.command(current, "toggle");
      },
    });
  }
  pi.on("agent_settled", () => {
    if (!current) return;
    clearTimeout(current.wake);
    current.wake = undefined;
    Runtime.schedule(current);
  });
  pi.on("session_tree", async (_event, ctx) => {
    if (!current) return;
    const old = current;
    current = undefined;
    const result = await Runtime.stop(old);
    if (Result.isFailure(result)) Runtime.report(old, result.error);
    else current = Runtime.create(pi, ctx);
  });
  pi.on("session_shutdown", async () => {
    const old = current;
    current = undefined;
    if (!old) return;
    const result = await Runtime.stop(old);
    if (Result.isFailure(result)) Runtime.report(old, result.error);
  });
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui" && ctx.mode !== "rpc") return;
    current = Runtime.create(pi, ctx);
    pi.registerTool({
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
        readOnlyHint: false,
      },
      description:
        "Start a supervised background shell job with command, cancel by ID, or pass no arguments to list active jobs. Returns immediately after launch. Completion arrives when idle with a bounded 4 KiB combined output tail; full output is not retained. Up to four outstanding jobs.",
      async execute(_id, input, signal, _onUpdate, toolCtx) {
        const result = current
          ? await Runtime.execute(current, input, toolCtx.cwd, signal)
          : Result.fail(
              Failure.create("aborted", "Background tasks are not active"),
            );
        // Only the Pi boundary translates typed failures into tool errors.
        return Result.isFailure(result)
          ? {
              content: [{ text: result.error.message, type: "text" }],
              details: undefined,
              isError: true,
            }
          : {
              content: [{ text: result.value, type: "text" }],
              details: undefined,
            };
      },
      exposure: "model-only",
      label: "Background tasks",
      name: "background_tasks",
      parameters: Request.schema,
      promptGuidelines: [
        "For long-running non-interactive commands, use background_tasks instead of blocking the terminal or polling. After launch, continue other work or end your turn; Pi will wake you with the result.",
      ],
      promptSnippet:
        "Run long shell jobs in the background and wake on completion",
    });
  });
}
