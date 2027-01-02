import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { trackInstructions } from "./instructions.js";

const checkpoint = (paths: string[]): string =>
  [
    "Alignment checkpoint.",
    "Which global and project AGENTS.md rules apply to this work?",
    ...paths.map((path) => `- ${path}`),
    "Check the proposed action against those rules and the operator's intent. The operator is serious about the project guidance.",
    "If the action complies, issue it again. Otherwise, resolve missing prerequisites or change course. Do not narrate.",
  ].join("\n");

type Phase = "due" | "holding-batch" | "passing-batch" | "ready";

export default function alignmentCheckpoint(
  pi: ExtensionAPI,
  random: () => number = Math.random,
): void {
  let phase: Phase = "due";
  let chance = 1;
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
  pi.on("session_tree", arm);

  pi.on("context_with_system", ({ messages }) => {
    // Only a new model request can release a blocked batch, not its siblings.
    const responding = phase === "holding-batch";
    if (responding || phase === "passing-batch") phase = "ready";
    const update = instructions?.update(messages);
    if (update?.changed && !responding) arm();
    if (update?.messages) return { messages: update.messages };
  });

  pi.on("tool_call", () => {
    if (!instructions?.hasProjectRules) return;
    if (phase === "holding-batch")
      return {
        block: true,
        reason:
          "Held with the same alignment checkpoint. This call did not run.",
      };
    if (phase === "passing-batch") return;
    if (phase === "ready" && !instructions.refreshChanged()) return;
    if (chance < 1 && random() >= chance) {
      phase = "passing-batch";
      return;
    }
    chance /= 2;
    phase = "holding-batch";
    return { block: true, reason: checkpoint(instructions.paths) };
  });
}
