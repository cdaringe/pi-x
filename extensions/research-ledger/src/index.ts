import { resolve, sep } from "node:path";
import {
  isToolCallEventType,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import * as Ledger from "./ledger.js";
import * as Session from "./session.js";
import * as Tools from "./tools.js";

export default function researchLedger(pi: ExtensionAPI): void {
  let state = Session.initial;
  const invalidate = () => {
    state = Session.invalidate(state);
  };
  async function activate(ctx: ExtensionContext): Promise<void> {
    if (state.registered || !ctx.isProjectTrusted()) return;
    if (
      !Session.requested(state) &&
      !(await Result.unwrap(Ledger.exists(Ledger.directory(ctx.cwd)), false))
    )
      return;
    Tools.register(pi, () => state);
    state = { ...state, registered: true };
  }
  pi.on("session_start", (_event, ctx) => activate(ctx));
  pi.on("session_compact", () => {
    state = {
      ...Session.invalidate(state),
      compactions: state.compactions + 1,
    };
  });
  pi.on("session_tree", invalidate);
  pi.on("model_select", invalidate);
  pi.on("before_agent_start", (event, ctx) => {
    state = Session.start(
      state,
      event.messageType === "user" ? event.prompt : "",
    );
    return activate(ctx);
  });

  // Transient: reattach after pruning without accumulating copies in the session.
  pi.on("context", async (event, ctx) => {
    if (!state.registered || !ctx.isProjectTrusted()) return;
    if (state.brief === undefined) {
      const ledger = await Ledger.load(Ledger.directory(ctx.cwd));
      state = Result.isSuccess(ledger)
        ? Session.refresh(state, ledger.value)
        : {
            ...state,
            activeId: undefined,
            brief: `Research ledger unavailable: ${ledger.error}`,
            due: undefined,
          };
    }
    return {
      messages: [
        ...event.messages,
        {
          content: Session.reminder(state),
          customType: "research-ledger",
          display: false,
          role: "custom",
          timestamp: Date.now(),
        },
      ],
    };
  });

  pi.on("tool_call", (event, ctx) => {
    if (!state.registered || !ctx.isProjectTrusted()) return;
    if (
      !isToolCallEventType("edit", event) &&
      !isToolCallEventType("write", event)
    )
      return;
    if (
      resolve(ctx.cwd, event.input.path).startsWith(
        Ledger.directory(ctx.cwd) + sep,
      )
    )
      return invalidate();
    const reason = Session.editBlock(state);
    return reason ? { block: true, reason } : undefined;
  });
  pi.on("tool_execution_end", (event) => {
    state = Session.toolFinished(state, event);
  });
  pi.on("agent_before_settle", (event) => {
    const action = Session.beforeSettle(state);
    if (!action || event.continue) return;
    state = { ...state, continued: true };
    return {
      continue: true,
      entries: [
        ...event.entries,
        {
          content: action,
          customType: "research-ledger-reminder",
          display: false,
          type: "custom_message",
        },
      ],
    };
  });
}
