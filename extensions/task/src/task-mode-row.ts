import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  visibleWidth,
  type Component,
} from "@earendil-works/pi-tui";
import * as Task from "./task.js";

const key = "task-mode";

interface Controls {
  readonly activity?: string;
  readonly isExpanded?: () => boolean;
  readonly toggleEvaluator?: () => void;
  readonly verification?: string;
}

export function show(
  ctx: ExtensionContext,
  task: Task.T,
  configure: () => void,
  {
    verification = "Evaluator",
    activity,
    isExpanded,
    toggleEvaluator,
  }: Controls = {},
): void {
  if (!ctx.hasUI) return;
  const phase =
    task.phase === "working"
      ? `Implementing · attempt ${task.runs + 1}`
      : task.phase === "planning"
        ? "Preparing task"
        : task.phase === "checking"
          ? `Verifying · attempt ${task.runs}`
          : task.phase === "backoff"
            ? `Waiting ${task.delayMs / 1000}s before attempt ${task.runs + 1}`
            : `Verification retry in ${task.delayMs / 1000}s`;
  const detail = `${activity ?? phase} · ${task.prompt.replace(/\s+/g, " ")}`;
  if (ctx.mode !== "tui") {
    ctx.ui.setWidget(key, [
      `taskmode ❯ ${detail} · ${verification}: /task --evaluator · ⚙ /task configure`,
    ]);
    return;
  }
  ctx.ui.setWidget(key, (_tui, theme): Component => {
    let gearStart = 0;
    let evaluatorStart = 0;
    let columns = 0;
    return {
      handleMouse(event) {
        if (
          event.button !== "left" ||
          event.y !== 0 ||
          event.x < evaluatorStart ||
          event.x >= columns
        )
          return;
        if (event.type === "click") {
          if (event.x >= gearStart) configure();
          else toggleEvaluator?.();
        }
        if (
          event.type === "click" ||
          event.type === "press" ||
          event.type === "release"
        )
          return { handled: true };
      },
      invalidate() {},
      render(width) {
        columns = width;
        if (width < 1) return [];
        const gear = truncateToWidth(" ⚙ ", width, "");
        const arrow = isExpanded?.() ? "▾" : "▸";
        const evaluator = toggleEvaluator
          ? truncateToWidth(
              width >= 48 ? ` ${arrow} ${verification} ` : ` ${arrow} `,
              Math.max(0, width - visibleWidth(gear)),
              "",
            )
          : "";
        const control = evaluator + gear;
        gearStart = width - visibleWidth(gear);
        evaluatorStart = gearStart - visibleWidth(evaluator);
        const badge =
          theme.style(" taskmode ", {
            bold: true,
            fg: "accent",
            inverse: true,
          }) + theme.fg("accent", "❯");
        const left = truncateToWidth(
          badge + theme.fg("muted", ` ${detail}`),
          Math.max(0, evaluatorStart - 1),
          "",
          true,
        );
        return [
          left +
            " ".repeat(Math.max(0, evaluatorStart - visibleWidth(left))) +
            theme.fg("accent", control),
        ];
      },
    };
  });
}

export function clear(ctx: ExtensionContext): void {
  if (ctx.hasUI) ctx.ui.setWidget(key, undefined);
}
