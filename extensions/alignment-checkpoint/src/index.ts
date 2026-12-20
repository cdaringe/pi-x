import type {
  ExtensionAPI,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { trackInstructions } from "./instructions.js";

const checkpoint = (paths: string[]): string =>
  [
    "Alignment checkpoint.",
    "Which global and project AGENTS.md rules apply to this work?",
    ...paths.map((path) => `- ${path}`),
    "Check the proposed action against those rules and the operator's intent. The operator is serious about the project guidance.",
    "If the action complies, issue it again. Otherwise, resolve missing prerequisites or change course. Do not narrate.",
  ].join("\n");

// pi-clm persists an incremented revision for applied edits and resets, but
// not for rejected edits. Inspect only the active branch, never the mirror.
const clmRevision = (branch: SessionEntry[]): number => {
  const entry = branch
    .slice()
    .reverse()
    .find(
      (item) =>
        item.type === "custom" && item.customType === "live-context-state",
    );
  const data = entry?.type === "custom" ? entry.data : undefined;
  return data &&
    typeof data === "object" &&
    "revision" in data &&
    typeof data.revision === "number"
    ? data.revision
    : 0;
};

type Phase = "due" | "holding-batch" | "ready";

export default function alignmentCheckpoint(pi: ExtensionAPI): void {
  let phase: Phase = "due";
  let revision = 0;
  let instructions: ReturnType<typeof trackInstructions> | undefined;
  const arm = () => {
    phase = "due";
  };

  pi.on("before_agent_start", (event) => {
    instructions = trackInstructions(event.systemPromptOptions);
    if (event.messageType === "user") arm();
  });
  pi.on("message_end", ({ message }) => {
    // Also covers steering and follow-ups delivered inside a running request.
    if (message.role === "user") arm();
  });
  pi.on("session_compact", arm);
  pi.on("session_tree", arm);

  pi.on("context_with_system", ({ messages }, ctx) => {
    // Only a new model request can release a blocked batch, not its siblings.
    const responding = phase === "holding-batch";
    if (responding) phase = "ready";
    const next = clmRevision(ctx.sessionManager.getBranch());
    if (revision !== next) arm();
    revision = next;
    const update = instructions?.update(messages);
    if (update?.changed && !responding) arm();
    if (update?.messages) return { messages: update.messages };
  });

  pi.on("tool_call", () => {
    if (phase === "holding-batch")
      return {
        block: true,
        reason:
          "Held with the same alignment checkpoint. This call did not run.",
      };
    if (phase === "ready" && !instructions?.changed()) return;
    phase = "holding-batch";
    return { block: true, reason: checkpoint(instructions?.paths ?? []) };
  });
}
