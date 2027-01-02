import {
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import * as Picker from "./picker.js";
import * as Registry from "./registry.js";
import * as Terminal from "./terminal.js";

const interactive = (ctx: ExtensionContext): boolean =>
  ctx.mode === "tui" &&
  !!process.stdin.isTTY &&
  !process.env.PI_SUBAGENT_CHILD &&
  !process.env.PI_WEB_SESSION &&
  (process.platform === "linux" || process.platform === "darwin");

const restore = async (
  ctx: ExtensionContext,
  options: { store: Registry.Store; exec: ExtensionAPI["exec"] },
): Promise<void> => {
  const { store, exec } = options;
  const sessions = Registry.candidates(store);
  if (!sessions.length)
    return ctx.ui.notify("No interrupted Pi sessions to restore.", "info");
  const selected = await Picker.choose(ctx.ui, sessions);
  if (!selected.length) return;
  const results = await Promise.all(
    selected.map((item) =>
      Registry.restore(store, {
        item,
        launch: (session) =>
          Terminal.launch(session, { agentDir: getAgentDir(), exec }),
      }),
    ),
  );
  const errors = results.filter(Result.isFailure).map((result) => result.error);
  const requested = results.filter((result) =>
    Result.unwrap(result, false),
  ).length;
  ctx.ui.notify(
    [
      `Requested ${requested}/${selected.length} Ghostty windows.`,
      ...new Set(errors),
    ].join("\n"),
    errors.length ? "error" : "info",
  );
};

export default function restoreSessions(pi: ExtensionAPI): void {
  let store: Registry.Store | undefined;
  let registration: Registry.T | undefined;
  let interrupted = false;
  const markInterrupted = () => {
    interrupted = true;
  };
  const register = (ctx: ExtensionContext): void => {
    const sessionFile = ctx.sessionManager.getSessionFile();
    if (!store || !sessionFile) return;
    registration = {
      cwd: ctx.cwd,
      id: ctx.sessionManager.getSessionId(),
      name: ctx.sessionManager.getSessionName(),
      owner: store.self,
      sessionFile,
      updatedAt: Date.now(),
    };
    Registry.save(store, registration);
  };

  pi.on("session_start", (_, ctx) => {
    if (!interactive(ctx)) return;
    store = Registry.create(getAgentDir());
    // Pi reports both signals as "quit". Mark them before Pi's own handlers run.
    process.prependListener("SIGHUP", markInterrupted);
    process.prependListener("SIGTERM", markInterrupted);
    register(ctx);
  });
  pi.on("session_info_changed", (_, ctx) => register(ctx));
  pi.on("message_end", (event, ctx) => {
    if (event.message.role === "user") register(ctx);
  });
  pi.on("session_shutdown", ({ reason }) => {
    process.off("SIGHUP", markInterrupted);
    process.off("SIGTERM", markInterrupted);
    if (store && registration && reason !== "reload" && !interrupted)
      Registry.remove(store, registration);
    store = undefined;
    registration = undefined;
    interrupted = false;
  });
  pi.registerCommand("restore-sessions", {
    description: "Reopen interrupted Pi sessions in Ghostty",
    handler: async (_, ctx) => {
      if (!store || !interactive(ctx))
        return ctx.ui.notify(
          "Run /restore-sessions in a Linux or macOS Pi terminal.",
          "warning",
        );
      await restore(ctx, { exec: pi.exec, store });
    },
  });
}
