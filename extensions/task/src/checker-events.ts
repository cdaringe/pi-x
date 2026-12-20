import type { Update, Phase } from "./goal-checker.js";

export function summarizeTool(name: string, args: unknown): string {
  const input = args as Record<string, unknown> | undefined;
  let detail = "";
  if (name === "bash" && typeof input?.command === "string")
    detail = `$ ${input.command}`;
  else if (typeof input?.path === "string") detail = `${name} ${input.path}`;
  else if (typeof input?.file_path === "string")
    detail = `${name} ${input.file_path}`;
  else {
    try {
      detail = `${name} ${JSON.stringify(args ?? {})}`;
    } catch {
      detail = name;
    }
  }
  return detail.length > 240 ? `${detail.slice(0, 239)}…` : detail;
}

export function extractToolOutput(result: unknown): string {
  if (
    typeof result !== "object" ||
    result === null ||
    !("content" in result) ||
    !Array.isArray(result.content)
  )
    return "";
  const output = result.content
    .filter(
      (part): part is { text: string } =>
        typeof part === "object" &&
        part !== null &&
        "text" in part &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
  return output.length > 12000
    ? `${output.slice(0, 12000)}\n… output truncated in actor view`
    : output;
}

interface CheckerEvent {
  args?: unknown;
  assistantMessageEvent?: { type?: string; delta?: string };
  isError?: boolean;
  partialResult?: unknown;
  result?: unknown;
  toolCallId?: string;
  toolName?: string;
  type?: string;
}

export function updateFor(
  event: CheckerEvent,
  phase: Phase,
): Update | undefined {
  switch (event.type) {
    case "message_update": {
      const message = event.assistantMessageEvent;
      if (
        message?.type === "text_delta" &&
        typeof message.delta === "string" &&
        message.delta
      )
        return { phase, text: message.delta, type: "text" };
      return;
    }
    case "tool_execution_start":
      if (typeof event.toolName === "string")
        return {
          phase,
          text: summarizeTool(event.toolName, event.args),
          type: "tool",
        };
      return;
    case "tool_execution_update":
    case "tool_execution_end": {
      const final = event.type === "tool_execution_end";
      const text = extractToolOutput(
        final ? event.result : event.partialResult,
      );
      const failed = final && event.isError;
      if (text || failed)
        return {
          id: event.toolCallId,
          phase,
          text: (failed ? "✗ " : "  ") + (text || "Tool failed"),
          type: "result",
        };
    }
  }
}
