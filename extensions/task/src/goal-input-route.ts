import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type * as Session from "./task-session.js";

export type T =
  | "goal-update"
  | "implementer"
  | "implementer-backoff"
  | "implementer-checking"
  | "implementer-evidence"
  | "implementer-retry";

const key = "task-input-route";

export function select(session: Pick<Session.T, "evidence" | "state">): T {
  if (session.evidence) return "implementer-evidence";
  switch (session.state.phase) {
    case "planning":
      return "goal-update";
    case "working":
      return "implementer";
    case "checking":
      return "implementer-checking";
    case "backoff":
      return "implementer-backoff";
    case "checker-retry":
      return session.state.target === "planning"
        ? "goal-update"
        : "implementer-retry";
  }
}

const descriptions = {
  "goal-update": {
    detail: "queued for the planner",
    recipient: "You → Goal update",
  },
  implementer: {
    detail: "main Pi conversation",
    recipient: "You → Implementer",
  },
  "implementer-backoff": {
    detail: "sending resumes work now",
    recipient: "You → Implementer",
  },
  "implementer-checking": {
    detail: "sending interrupts evaluator verification",
    recipient: "You → Implementer",
  },
  "implementer-evidence": {
    detail: "evaluator waits for the implementer's evidence reply",
    recipient: "You → Implementer",
  },
  "implementer-retry": {
    detail: "sending cancels the evaluator retry",
    recipient: "You → Implementer",
  },
} satisfies Record<T, { detail: string; recipient: string }>;

export function show(ctx: ExtensionContext, route: T): void {
  if (!ctx.hasUI) return;
  const { detail, recipient } = descriptions[route];
  const label = `${ctx.ui.theme.fg("accent", recipient)}${ctx.ui.theme.fg("muted", ` · ${detail}`)}`;
  if (ctx.mode === "tui")
    ctx.ui.setWidget(key, [label], { placement: "belowEditor" });
  else ctx.ui.setStatus(key, label);
}

export function clear(ctx: ExtensionContext): void {
  if (!ctx.hasUI) return;
  if (ctx.mode === "tui") ctx.ui.setWidget(key, undefined);
  else ctx.ui.setStatus(key, undefined);
}
