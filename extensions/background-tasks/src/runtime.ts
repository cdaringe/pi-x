import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import * as Drawer from "./drawer.js";
import * as Failure from "./failure.js";
import * as Request from "./request.js";
import * as Tasks from "./tasks.js";

export interface T {
  cleanup?: Result.ResultAsync<void, Failure.T>;
  confirming: boolean;
  readonly ctx: ExtensionContext;
  readonly dialogs: AbortController;
  readonly drawer: Drawer.T;
  readonly exitCleanup: () => void;
  readonly pi: ExtensionAPI;
  stopped: boolean;
  readonly tasks: Tasks.T;
  wake?: NodeJS.Timeout;
}
export function create(pi: ExtensionAPI, ctx: ExtensionContext): T {
  const tasks = Tasks.create();
  const runtime: T = {
    confirming: false,
    ctx,
    dialogs: new AbortController(),
    drawer: Drawer.create(ctx, tasks),
    exitCleanup: () => Tasks.killAll(tasks),
    pi,
    stopped: false,
    tasks,
  };
  process.once("exit", runtime.exitCleanup);
  return runtime;
}
export function schedule(runtime: T, delay = 0): void {
  if (
    runtime.stopped ||
    runtime.confirming ||
    runtime.wake ||
    !runtime.tasks.notices.length
  )
    return;
  runtime.wake = setTimeout(() => {
    runtime.wake = undefined;
    if (runtime.stopped || runtime.confirming || !runtime.tasks.notices.length)
      return;
    const sent = Failure.attempt("host", () => {
      if (!runtime.ctx.isIdle()) return false;
      const batch = [...runtime.tasks.notices];
      runtime.pi.sendMessage(
        {
          content: batch.map((notice) => notice.content).join("\n\n"),
          customType: "background-tasks",
          details: { summaries: batch.map((notice) => notice.summary) },
          display: true,
        },
        { triggerTurn: true },
      );
      runtime.tasks.notices.splice(0, batch.length);
      return true;
    });
    if (Result.isFailure(sent)) {
      // A disposed host must not leave workers running or a retry timer alive.
      void stop(runtime).then((result) =>
        report(runtime, Result.isFailure(result) ? result.error : sent.error),
      );
    } else if (!sent.value) schedule(runtime, 1000);
  }, delay).unref();
}
function changed(runtime: T): void {
  Drawer.refresh(runtime.drawer);
  schedule(runtime);
}
export function report(runtime: T, error: Failure.T): void {
  const reported = Failure.attempt("host", () =>
    runtime.ctx.ui.notify(`Background tasks: ${error.message}`, "error"),
  );
  if (Result.isFailure(reported)) {
    // stderr is the final diagnostic sink when the UI host has disappeared.
    console.error(`background-tasks: ${error.message}`);
  }
}
export function stop(runtime: T): Result.ResultAsync<void, Failure.T> {
  if (runtime.cleanup) return runtime.cleanup;
  runtime.stopped = true;
  clearTimeout(runtime.wake);
  runtime.wake = undefined;
  runtime.dialogs.abort();
  Drawer.clear(runtime.drawer);
  runtime.cleanup = Tasks.stop(runtime.tasks).then((result) => {
    // Keep exit cleanup installed if processes could not be reaped.
    if (!runtime.tasks.active.size) process.off("exit", runtime.exitCleanup);
    return result;
  });
  return runtime.cleanup;
}
export async function execute(
  runtime: T,
  input: Request.Input,
  cwd: string,
  signal?: AbortSignal,
): Result.ResultAsync<string, Failure.T> {
  if (runtime.stopped || signal?.aborted)
    return Result.fail(
      Failure.create(
        "aborted",
        "Background tasks are inactive or launch was cancelled",
      ),
    );
  return Result.pipe(
    Request.parse(input),
    Result.andThen(async (request): Result.ResultAsync<string, Failure.T> => {
      switch (request.type) {
        case "list": {
          const rows = [...runtime.tasks.active.values()]
            .filter((entry) => entry.report)
            .map(Tasks.row);
          if (runtime.tasks.notices.length)
            rows.push(
              `${runtime.tasks.notices.length} completed; results will arrive when idle.`,
            );
          return Result.succeed(
            rows.join("\n") || "No active background jobs.",
          );
        }
        case "cancel": {
          const result = Tasks.cancel(runtime.tasks, request.id);
          changed(runtime);
          return Result.pipe(
            result,
            Result.map((cancelled) =>
              cancelled
                ? `Cancellation requested for ${request.id}.`
                : `Job ${request.id} is already stopping or finishing.`,
            ),
          );
        }
        case "start":
          return Result.pipe(
            await Tasks.start(
              runtime.tasks,
              request,
              cwd,
              () => changed(runtime),
              signal,
            ),
            Result.map(
              (entry) =>
                `Started background job ${entry.id}. Pi will deliver the result when idle; no need to poll. Inspect streams with /background-tasks${runtime.ctx.mode === "tui" ? ", F8, or by clicking a worker in fullscreen Pi" : ""}.`,
            ),
          );
      }
    }),
  );
}
export async function command(runtime: T, args: string): Promise<void> {
  if (runtime.stopped || !runtime.ctx.hasUI) return;
  const [action = "toggle", id, ...extra] = args
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (
    ["toggle", "next", "prev", "stream", "up", "down"].includes(action) &&
    !id
  ) {
    Drawer.act(runtime.drawer, action as Parameters<typeof Drawer.act>[1]);
    return;
  }
  if (action !== "cancel" || extra.length) {
    report(
      runtime,
      Failure.create(
        "input",
        "Use /background-tasks [next|prev|stream|up|down|cancel [id]]",
      ),
    );
    return;
  }
  if (runtime.confirming) return;
  const entry = id
    ? runtime.tasks.active.get(id)
    : Drawer.selected(runtime.drawer.state, Tasks.entries(runtime.tasks));
  if (!entry || !runtime.tasks.active.has(entry.id)) {
    report(
      runtime,
      Failure.create("input", "Select a running background job to cancel"),
    );
    return;
  }
  runtime.confirming = true;
  const confirmed = await Result.try({
    catch: Failure.from("host"),
    try: () =>
      runtime.ctx.ui.confirm("Cancel background job?", Tasks.row(entry), {
        signal: runtime.dialogs.signal,
        timeout: 30000,
      }),
  });
  runtime.confirming = false;
  if (Result.isFailure(confirmed)) report(runtime, confirmed.error);
  else if (
    confirmed.value &&
    !runtime.stopped &&
    runtime.tasks.active.get(entry.id) === entry
  ) {
    const cancelled = Tasks.cancel(runtime.tasks, entry.id);
    if (Result.isFailure(cancelled)) report(runtime, cancelled.error);
  }
  changed(runtime);
}
