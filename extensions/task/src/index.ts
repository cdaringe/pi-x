import { Result } from "@praha/byethrow";
import { Key } from "@earendil-works/pi-tui";
import type {
  ExtensionAPI,
  InputEvent,
  InputEventResult,
  ToolExecutionEndEvent,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { asError } from "./as-error.js";
import * as TaskArgs from "./arguments.js";
import * as GoalChecker from "./goal-checker.js";
import * as Evidence from "./goal-evidence.js";
import * as GoalInputRoute from "./goal-input-route.js";
import * as GoalUser from "./goal-user.js";
import * as GoalStore from "./goal-store.js";
import * as GoalRoleEntry from "./goal-role-entry.js";
import * as GoalStreamDisplay from "./goal-stream-display.js";
import * as ChoicePicker from "./choice-picker.js";
import * as Launch from "./launch.js";
import * as Task from "./task.js";
import * as TaskSettings from "./task-settings.js";
import * as TaskConfigure from "./task-configure.js";
import * as TaskModeRow from "./task-mode-row.js";
import * as TaskModels from "./task-models.js";
import * as TaskSetup from "./task-setup.js";
import * as Session from "./task-session.js";

const USAGE = [
  "Task usage:",
  "  /task  (guided setup)",
  '  /task --goal "<prompt>"',
  '  /task --goal "<prompt>" --implementer-model provider/id --checker-model provider/id',
  '  /task --goal "<prompt>" -d',
  '  /task --prompt "<prompt>" --oracle "npm test" -d',
  "  /task --status",
  "  /task configure  (current task execution settings)",
  "  /task --evaluator  (toggle evaluator view; Ctrl+Alt+V, scroll with Alt+PgUp/PgDn or Ctrl+Alt+K/J)",
  "  /task --list",
  "  /task --resume [id]",
  "  /task --stop",
  "Missing inputs are prompted for interactively. -d/--defaults uses the current model for the implementer when available, and the implementer model for the checker.",
  "Goal tasks use an independent evaluator; oracle tasks use a shell command's exit code. Failures retry with exponential backoff.",
].join("\n");

export interface Options {
  readonly goalChecker?: GoalChecker.Operations;
  readonly goalStore?: GoalStore.Operations;
  // SDK hosts can explicitly provide the child process resource flags.
  readonly launchArgs?: string[];
}

interface Runtime {
  readonly checkerModule: GoalChecker.Operations;
  readonly launchArgv: string[];
  readonly launchCwd: string;
  modelRestore?: Promise<void>;
  readonly options: Options;
  readonly pi: ExtensionAPI;
  selection?: AbortController;
  startupProvider?: string;
  readonly store: GoalStore.Operations;
  task?: Session.T;
}

type Notice = Readonly<{
  message: string;
  type?: "info" | "warning" | "error";
}>;
type ActiveContext = Readonly<{ active: Session.T; ctx: ExtensionContext }>;

function notify(
  ctx: ExtensionContext,
  { message, type = "info" }: Notice,
): void {
  if (ctx.hasUI) ctx.ui.notify(message, type);
}

function showTaskMode(runtime: Runtime, { active, ctx }: ActiveContext): void {
  TaskModeRow.show(
    ctx,
    active.state,
    () => {
      if (runtime.task === active) void configure(runtime, ctx);
    },
    {
      activity: active.evidence
        ? `Implementer answering · Evaluator waiting · evidence ${active.evidenceRequests}/${active.settings.maxEvidenceRequests}`
        : undefined,
      isExpanded: () => active.display.state.checkerVisible,
      toggleEvaluator: () => {
        if (runtime.task === active) GoalStreamDisplay.toggle(active.display);
      },
      verification: active.record.oracleCommand ? "Oracle" : "Evaluator",
    },
  );
}

function showTaskRole(
  runtime: Runtime,
  { active, ctx, role }: ActiveContext & { role: GoalStreamDisplay.Role },
): void {
  if (runtime.task === active) {
    GoalInputRoute.show(ctx, GoalInputRoute.select(active));
    showTaskMode(runtime, { active, ctx });
  } else {
    GoalInputRoute.clear(ctx);
    TaskModeRow.clear(ctx);
  }
  const previous = active.display.state.active;
  if (previous === role) return;
  if (ctx.mode === "tui") {
    if (previous === "implementer" || previous === "dialog")
      GoalRoleEntry.mark(runtime.pi, {
        edge: "end",
        kind: previous === "dialog" ? "evidence" : "work",
      });
    if (role === "implementer" || role === "dialog")
      GoalRoleEntry.mark(runtime.pi, {
        edge: "start",
        kind: role === "dialog" ? "evidence" : "work",
      });
  }
  GoalStreamDisplay.showRole(active.display, role);
}

function saveRecord(
  runtime: Runtime,
  { active, ctx }: ActiveContext,
  changes: Partial<Pick<GoalStore.T, "updates" | "models" | "status">>,
): void {
  const record = GoalStore.revise(active.record, changes);
  const saved = runtime.store.write(record);
  if (Result.isSuccess(saved)) active.record = record;
  else
    notify(ctx, {
      message: `Task goal: could not save resume state — ${saved.error.message}`,
      type: "warning",
    });
}

async function restoreModel(
  runtime: Runtime,
  active: Session.T,
): Promise<boolean> {
  if (active.modelSwitch) await active.modelSwitch;
  if (active.modelSwitch && active.models.original)
    return runtime.pi.setModel(active.models.original);
  return true;
}

async function finishTask(
  runtime: Runtime,
  { active, ctx, notice }: ActiveContext & { notice: Notice },
): Promise<void> {
  try {
    if (!(await restoreModel(runtime, active)))
      notify(ctx, {
        message: "Task goal: could not restore original model",
        type: "warning",
      });
  } catch (error) {
    notify(ctx, {
      message: `Task goal: could not restore original model — ${error instanceof Error ? error.message : String(error)}`,
      type: "warning",
    });
  }
  notify(ctx, notice);
}

async function stop(
  runtime: Runtime,
  {
    active,
    ctx,
    complete = false,
    ...notice
  }: ActiveContext & Notice & { complete?: boolean },
): Promise<void> {
  if (runtime.task !== active) return;
  runtime.task = undefined;
  showTaskRole(runtime, { active, ctx, role: "none" });
  if (complete) {
    const removed = runtime.store.remove(active.record.id);
    if (Result.isFailure(removed))
      notify(ctx, {
        message: `Task goal: could not remove completed resume state — ${removed.error.message}`,
        type: "warning",
      });
  } else
    saveRecord(
      runtime,
      { active, ctx },
      { status: "paused", updates: active.userUpdates },
    );
  Session.dispose(active, runtime.checkerModule);
  const finishing = finishTask(runtime, { active, ctx, notice });
  // A new task waits for both model restoration and status cleanup.
  runtime.modelRestore = finishing;
  await finishing;
  if (runtime.modelRestore === finishing) runtime.modelRestore = undefined;
}

function resume(runtime: Runtime, { active, ctx }: ActiveContext): void {
  if (runtime.task !== active || active.state.phase !== "backoff") return;
  const prompt = Task.buildContinuation(
    active.state,
    Session.listUserUpdates(active),
  );
  Session.transition(active, Task.work(active.state));
  showTaskRole(runtime, { active, ctx, role: "implementer" });
  runtime.pi.sendUserMessage(withVerification(active, prompt));
}

function withVerification(active: Session.T, prompt: string): string {
  return active.record.oracleCommand
    ? `${prompt}\n\nCompletion is determined by the operator's oracle command (exit code 0):\n${active.record.oracleCommand}\nRun it to verify your work. Do not change the oracle definition.`
    : prompt;
}

async function requestEvidence(
  runtime: Runtime,
  {
    active,
    ctx,
    request,
    signal,
  }: ActiveContext & { request: Evidence.Request; signal: AbortSignal },
): Promise<string> {
  if (runtime.task !== active || active.state.phase !== "checking")
    return "Evidence dialog is available only during verification.";
  const answer = Session.openEvidence(active, signal);
  if (Result.isFailure(answer)) return answer.error.message;
  showTaskRole(runtime, { active, ctx, role: "dialog" });
  runtime.pi.sendUserMessage(
    [
      "The independent verifier paused its current run to request evidence.",
      `Criterion: ${request.criterion}`,
      `Question: ${request.question}`,
      `Already tried: ${request.attempted}`,
      "Answer with concrete file paths, commands, or other evidence pointers. If this requires the user to act, call task_ask_user and relay their answer. Do not modify project files during this reply. The verifier will independently check your answer; claims alone do not count.",
    ].join("\n\n"),
  );
  const response = await answer.value;
  if (runtime.task === active) {
    showTaskRole(runtime, { active, ctx, role: "evaluator" });
  }
  return response;
}

type CheckerFailure = ActiveContext & {
  readonly failed: Task.Planning | Task.Checking;
  readonly error: Error;
};

function resumeChecker(runtime: Runtime, { active, ctx }: ActiveContext): void {
  if (runtime.task !== active || active.state.phase !== "checker-retry") return;
  const resumed = Task.resumeChecker(active.state);
  Session.transition(active, resumed);
  if (resumed.phase === "checking")
    void checkWorkspace(runtime, { active, checking: resumed, ctx });
  else void initialize(runtime, { active, ctx });
}

function scheduleCheckerRetry(
  runtime: Runtime,
  { active, ctx, failed, error }: CheckerFailure,
): void {
  if (runtime.task !== active) return;
  const waiting = Task.retryChecker(failed, error, active.settings.retryMaxMs);
  Session.transition(active, waiting);
  showTaskRole(runtime, { active, ctx, role: "none" });
  notify(ctx, {
    message: `Task goal: checker ${waiting.target} failed — ${waiting.error}; retrying in ${waiting.delayMs / 1000}s`,
    type: "warning",
  });
  Session.scheduleRetry(active, () => resumeChecker(runtime, { active, ctx }));
}

async function checkWorkspace(
  runtime: Runtime,
  { active, ctx, checking }: ActiveContext & { checking: Task.Checking },
): Promise<void> {
  if (!active.checker) return;
  const config = buildCheckerConfig(runtime, { active, ctx });
  if (Result.isFailure(config))
    return stop(runtime, {
      active,
      ctx,
      message: config.error.message,
      type: "error",
    });
  // Replan only for an explicit definition change, not a missing file or an
  // evidence reply. Keep the previous config if planning fails so retries plan again.
  const previous = active.checker.config;
  const checker = { ...active.checker, config: config.value };
  const needsPlan =
    !checker.config.oracleCommand &&
    (Boolean(previous.oracleCommand) ||
      previous.prompt !== checker.config.prompt);
  showTaskRole(runtime, { active, ctx, role: "evaluator" });
  const run = Session.beginCheckerRun(active);
  const pending = Result.pipe(
    needsPlan
      ? runtime.checkerModule.initialize(checker, run.signal)
      : Result.succeed(),
    Result.andThen(() => {
      if (run.signal.aborted)
        return Result.fail(new Error("goal checker was cancelled"));
      Session.attachChecker(active, checker);
      if (active.state !== checking)
        return Result.fail(
          new Error("task definition changed during checker setup"),
        );
      return runtime.checkerModule.evaluate(checker, run.signal);
    }),
  );
  Session.trackCheckerRun(active, pending);
  const result = await pending;
  Session.finishCheckerRun(active, run.controller);
  if (
    runtime.task !== active ||
    run.signal.aborted ||
    active.state.phase !== "checking"
  )
    return;
  // Definition edits replace the phase value. Updates relayed to a blocked
  // evaluator leave it intact, so the same run can return its decision.
  if (active.state !== checking)
    return checkWorkspace(runtime, { active, checking: active.state, ctx });
  if (Result.isFailure(result))
    return scheduleCheckerRetry(runtime, {
      active,
      ctx,
      error: result.error,
      failed: checking,
    });
  if (result.value.complete)
    return stop(runtime, {
      active,
      complete: true,
      ctx,
      message: active.record.oracleCommand
        ? `Task oracle: passed after ${checking.runs} run(s)`
        : `Task goal: independently verified after ${checking.runs} run(s)`,
    });
  Session.transition(
    active,
    Task.scheduleBackoff(checking, result.value, active.settings.retryMaxMs),
  );
  showTaskRole(runtime, { active, ctx, role: "none" });
  Session.scheduleRetry(active, () => resume(runtime, { active, ctx }));
}

async function evaluate(
  runtime: Runtime,
  { active, ctx }: ActiveContext,
): Promise<void> {
  await Session.waitCheckerRun(active);
  if (runtime.task !== active) return;
  if (active.state.phase !== "working") return;
  const checking = Task.check(active.state);
  Session.transition(active, checking);
  if (!active.checker)
    return stop(runtime, {
      active,
      ctx,
      message: "Task goal: checker is unavailable",
      type: "error",
    });
  await checkWorkspace(runtime, { active, checking, ctx });
}

function checkerConfig(
  runtime: Runtime,
  {
    active,
    ctx,
    launchArgs,
    models,
    record,
  }: ActiveContext & {
    launchArgs: readonly string[];
    models: TaskModels.T;
    record: GoalStore.T;
  },
): GoalChecker.Config {
  const model = models.checker;
  return {
    cwd: ctx.cwd,
    getEvidenceBudget: () =>
      Math.max(
        0,
        active.settings.maxEvidenceRequests - active.evidenceRequests,
      ),
    getUserUpdates: () => Session.listUserUpdates(active),
    launchArgs,
    model: { id: model.id, provider: model.provider },
    onUpdate: (update) => {
      if (
        runtime.task === active &&
        (active.state.phase === "planning" || active.state.phase === "checking")
      )
        GoalStreamDisplay.update(active.display, update);
    },
    oracleCommand: record.oracleCommand,
    projectTrusted: ctx.isProjectTrusted(),
    prompt: record.prompt,
    requestEvidence: (request, signal) =>
      requestEvidence(runtime, { active, ctx, request, signal }),
    thinkingLevel: ctx.thinkingLevel,
    timeoutMs: active.settings.checkerTimeoutMs,
  };
}

function buildCheckerConfig(
  runtime: Runtime,
  {
    active,
    ctx,
    models = active.models,
    record = active.record,
  }: ActiveContext & { models?: TaskModels.T; record?: GoalStore.T },
): Result.Result<GoalChecker.Config, Error> {
  const provided = record.oracleCommand ? [] : runtime.options.launchArgs;
  const launchArgs = provided
    ? Result.succeed(provided)
    : Launch.inheritArgs({
        argv: runtime.launchArgv,
        currentProvider: models.checker.provider,
        cwd: runtime.launchCwd,
        startupProvider: runtime.startupProvider,
      });
  return Result.pipe(
    launchArgs,
    Result.andThen((launchArgs) =>
      Result.try({
        catch: asError,
        try: () =>
          checkerConfig(runtime, { active, ctx, launchArgs, models, record }),
      }),
    ),
  );
}

async function initialize(
  runtime: Runtime,
  { active, ctx }: ActiveContext,
): Promise<void> {
  showTaskRole(runtime, { active, ctx, role: "evaluator" });
  const revision = active.userRevision;
  const config = buildCheckerConfig(runtime, { active, ctx });
  if (Result.isFailure(config))
    return stop(runtime, {
      active,
      ctx,
      message: `Task goal: could not initialize checker — ${config.error.message}`,
      type: "error",
    });
  const created = active.checker
    ? Result.succeed({ ...active.checker, config: config.value })
    : await runtime.checkerModule.create(config.value);
  if (runtime.task !== active) {
    if (Result.isSuccess(created) && !active.checker)
      await runtime.checkerModule.dispose(created.value);
    return;
  }
  if (active.state.phase !== "planning") return;
  if (Result.isFailure(created))
    return scheduleCheckerRetry(runtime, {
      active,
      ctx,
      error: created.error,
      failed: active.state,
    });
  // Creation can await filesystem work while the drawer saves new settings.
  Session.attachChecker(active, created.value);
  const latestConfig = buildCheckerConfig(runtime, { active, ctx });
  if (Result.isFailure(latestConfig))
    return stop(runtime, {
      active,
      ctx,
      message: latestConfig.error.message,
      type: "error",
    });
  const checker = { ...created.value, config: latestConfig.value };
  Session.attachChecker(active, checker);
  const initialized = await runtime.checkerModule.initialize(
    checker,
    active.controller.signal,
  );
  if (runtime.task !== active || active.state.phase !== "planning") return;
  if (Result.isFailure(initialized))
    return scheduleCheckerRetry(runtime, {
      active,
      ctx,
      error: initialized.error,
      failed: active.state,
    });
  if (active.userRevision !== revision)
    return initialize(runtime, { active, ctx });
  GoalStreamDisplay.flush(active.display);
  if (!TaskModels.matches(ctx.model, active.models.implementer)) {
    active.modelSwitch = runtime.pi
      .setModel(active.models.implementer)
      .catch(() => false);
    const switched = await active.modelSwitch;
    if (runtime.task !== active) return;
    if (!switched)
      return stop(runtime, {
        active,
        ctx,
        message: `Task goal: could not switch to implementer model ${TaskModels.format(active.models.implementer)}`,
        type: "error",
      });
  }
  if (active.userRevision !== revision)
    return initialize(runtime, { active, ctx });
  if (active.resuming) {
    const checking = Task.check(Task.work(active.state));
    Session.transition(active, checking);
    return checkWorkspace(runtime, { active, checking, ctx });
  }
  const prompt = Task.buildStartPrompt(
    active.state,
    Session.listUserUpdates(active),
  );
  const images = Session.takeQueuedImages(active);
  Session.transition(active, Task.work(active.state));
  showTaskRole(runtime, { active, ctx, role: "implementer" });
  runtime.pi.sendUserMessage(
    images.length
      ? [{ text: withVerification(active, prompt), type: "text" }, ...images]
      : withVerification(active, prompt),
  );
}

function listSaved(runtime: Runtime, ctx: ExtensionContext): void {
  const listed = runtime.store.list(ctx.cwd);
  if (Result.isFailure(listed))
    return notify(ctx, {
      message: `Task goal: could not list saved goals — ${listed.error.message}`,
      type: "error",
    });
  notify(ctx, {
    message: listed.value.length
      ? `Saved goals in ${ctx.cwd}:\n${listed.value.map(GoalStore.format).join("\n")}\nUse /task --resume <id>.`
      : `Task goal: no saved goals in ${ctx.cwd}`,
  });
}

function persistSession(
  runtime: Runtime,
  options: Parameters<typeof Session.create>[0],
): Result.Result<Session.T, Error> {
  return Result.pipe(
    runtime.store.write(options.record),
    Result.map(() => Session.create(options)),
  );
}

async function resumeSaved(
  runtime: Runtime,
  { id, ctx }: { id?: string; ctx: ExtensionContext },
): Promise<void> {
  if (runtime.task)
    return notify(ctx, {
      message:
        "Task: a task is already running. Use /task --stop to end it first.",
      type: "warning",
    });
  if (runtime.selection)
    return notify(ctx, {
      message: "Task: setup or resume selection is already in progress.",
      type: "warning",
    });
  const listed = runtime.store.list(ctx.cwd);
  if (Result.isFailure(listed))
    return notify(ctx, {
      message: `Task goal: could not list saved goals — ${listed.error.message}`,
      type: "error",
    });
  const available = listed.value.filter(GoalStore.canResume);
  if (!available.length && !id)
    return notify(ctx, {
      message: "Task goal: no goals available to resume in this workspace",
    });
  const selection = new AbortController();
  runtime.selection = selection;
  if (runtime.modelRestore) await runtime.modelRestore;
  if (runtime.selection !== selection) return;
  const choice =
    !id && ctx.hasUI
      ? await ChoicePicker.choose({
          choices: available.map(GoalStore.format),
          ctx,
          searchPlaceholder: "goal text or ID",
          searchTitle: "Search goals",
          signal: selection.signal,
          title: "Resume goal",
        })
      : undefined;
  if (runtime.selection !== selection) return;
  const selected = id
    ? GoalStore.find(listed.value, id)
    : choice
      ? GoalStore.find(available, choice.slice(0, 8))
      : Result.fail(
          new Error(
            ctx.hasUI
              ? "resume cancelled"
              : "pass a task ID from /task --list to --resume",
          ),
        );
  if (Result.isFailure(selected)) {
    runtime.selection = undefined;
    return notify(ctx, {
      message: `Task goal: ${selected.error.message}`,
      type: "warning",
    });
  }
  const record = selected.value;
  if (!GoalStore.canResume(record)) {
    runtime.selection = undefined;
    return notify(ctx, {
      message: `Task goal: ${record.id.slice(0, 8)} is still running in another Pi process`,
      type: "warning",
    });
  }
  const args = {
    defaults: false,
    kind: record.oracleCommand ? "oracle" : "goal",
  } as const;
  const select = { ctx, signal: selection.signal };
  const models = await Result.pipe(
    TaskModels.choose({
      ...select,
      args: {
        ...args,
        checkerModel: record.models.checker,
        implementerModel: record.models.implementer,
      },
    }),
    Result.orElse((error) =>
      ctx.hasUI && error.message.includes("unavailable")
        ? TaskModels.choose({ ...select, args })
        : Result.fail(error),
    ),
  );
  if (runtime.selection !== selection) return;
  runtime.selection = undefined;
  if (Result.isFailure(models))
    return notify(ctx, {
      message: `Task goal: ${models.error.message}`,
      type: "warning",
    });
  const running = GoalStore.revise(record, {
    models: {
      checker: TaskModels.format(models.value.checker),
      implementer: TaskModels.format(models.value.implementer),
    },
    status: "running",
  });
  const saved = persistSession(runtime, {
    ctx,
    models: models.value,
    record: running,
    resuming: true,
  });
  if (Result.isFailure(saved))
    return notify(ctx, {
      message: `Task goal: could not save resume state — ${saved.error.message}`,
      type: "error",
    });
  const active = saved.value;
  runtime.task = active;
  notify(ctx, {
    message: record.oracleCommand
      ? "Task oracle: verifying the current workspace before implementation resumes."
      : "Task goal: resuming by rebuilding the checklist and verifying the current workspace.",
  });
  await initialize(runtime, { active, ctx });
}

function applyConfiguration(
  runtime: Runtime,
  { active, ctx }: ActiveContext,
  value: TaskConfigure.T,
): string | undefined {
  if (runtime.task !== active || active.controller.signal.aborted)
    return "This task has ended.";
  if (!TaskSettings.isValid(value.settings)) return "Invalid execution limits.";
  const prompt = value.prompt.trim();
  if (!prompt) return "Task prompt cannot be empty.";
  const oracleCommand = value.oracleCommand.trim() || undefined;
  const goalChanged =
    prompt !== active.state.prompt ||
    oracleCommand !== active.record.oracleCommand;
  const updates = goalChanged
    ? [
        ...active.userUpdates,
        "The task prompt or verification command was replaced via /task configure. Use the current goal and verification method instead of earlier versions; retain earlier updates only where compatible.",
      ]
    : active.userUpdates;
  const available = TaskModels.list(ctx, active.models.implementer);
  const implementer = available.find(
    (model) => TaskModels.format(model) === value.implementer,
  );
  const checker = [...available, active.models.checker].find(
    (model) => TaskModels.format(model) === value.checker,
  );
  if (!implementer || !checker) return "Selected model is no longer available.";
  const models = { ...active.models, checker, implementer };
  const record = GoalStore.revise(active.record, {
    models: { checker: value.checker, implementer: value.implementer },
    oracleCommand,
    prompt,
    settings: value.settings,
    updates,
  });
  const saved = Result.pipe(
    buildCheckerConfig(runtime, { active, ctx, models, record }),
    Result.mapError((error) => error.message),
    Result.andThen(() =>
      Result.pipe(
        runtime.store.write(record),
        Result.mapError((error) => `Could not save settings: ${error.message}`),
      ),
    ),
  );
  if (Result.isFailure(saved)) return saved.error;
  active.record = record;
  active.models = models;
  active.settings = { ...value.settings };
  if (goalChanged) {
    active.userUpdates = [...updates];
    active.userRevision += 1;
    active.pendingGoalPrompt = withVerification(
      active,
      `The operator updated the task. This goal supersedes earlier versions:\n\n${prompt}`,
    );
    Session.transition(active, {
      ...active.state,
      prompt,
      ...(active.state.phase === "backoff"
        ? {
            feedback:
              "The task definition changed. Work toward the current goal and verification method.",
          }
        : {}),
    });
    showTaskMode(runtime, { active, ctx });
  }
  notify(ctx, {
    message:
      "Task settings saved. Prompt and verification changes apply to upcoming work; an older verification result cannot complete the task. Models and timeout apply to subsequent runs; retry cap applies to the next delay.",
  });
}

async function configure(
  runtime: Runtime,
  ctx: ExtensionContext,
): Promise<void> {
  const active = runtime.task;
  if (!active)
    return notify(ctx, {
      message: "Task: no active goal to configure",
      type: "warning",
    });
  if (ctx.mode !== "tui")
    return notify(ctx, {
      message: "Task configuration requires the terminal UI.",
      type: "warning",
    });
  if (active.configuring) return active.configuring;
  const pending = TaskConfigure.open({
    apply: (value) => applyConfiguration(runtime, { active, ctx }, value),
    ctx,
    initial: {
      checker: TaskModels.format(active.models.checker),
      implementer: TaskModels.format(active.models.implementer),
      oracleCommand: active.record.oracleCommand ?? "",
      prompt: active.state.prompt,
      settings: active.settings,
    },
    models: [
      ...new Set(
        [
          ...TaskModels.list(ctx, active.models.implementer),
          active.models.checker,
        ].map(TaskModels.format),
      ),
    ],
    signal: active.controller.signal,
  }).catch((error: unknown) => {
    if (runtime.task === active)
      notify(ctx, {
        message: `Task configuration: ${error instanceof Error ? error.message : String(error)}`,
        type: "error",
      });
  });
  active.configuring = pending;
  await pending;
  if (active.configuring === pending) active.configuring = undefined;
}

async function start(
  runtime: Runtime,
  { args, ctx }: { args: string; ctx: ExtensionContext },
): Promise<void> {
  const input = args.trim();
  if (input === "configure" || input === "--configure")
    return configure(runtime, ctx);
  if (input === "--stop" || input === "-s") {
    if (runtime.task)
      return stop(runtime, {
        active: runtime.task,
        ctx,
        message: `Task goal: paused; resume with /task --resume ${runtime.task.record.id.slice(0, 8)}`,
      });
    if (runtime.selection) {
      runtime.selection.abort();
      runtime.selection = undefined;
      return notify(ctx, {
        message: "Task: setup or resume selection stopped",
      });
    }
    return notify(ctx, {
      message: "Task: no active goal to stop",
      type: "warning",
    });
  }
  if (input === "--status")
    return notify(ctx, {
      message: runtime.task
        ? Task.formatStatus(runtime.task.state)
        : "Task: no active goal",
    });
  if (input === "--evaluator") {
    if (!runtime.task)
      return notify(ctx, { message: "Task: no active goal", type: "warning" });
    GoalStreamDisplay.toggle(runtime.task.display);
    return;
  }
  if (input === "--list") return listSaved(runtime, ctx);
  const resume = /^--resume(?:=(\S+)|\s+(\S+))?$/.exec(input);
  if (resume) return resumeSaved(runtime, { ctx, id: resume[1] ?? resume[2] });
  if (input === "--help") return notify(ctx, { message: USAGE });
  if (runtime.task)
    return notify(ctx, {
      message:
        "Task: a task is already running. Use /task --stop to end it first.",
      type: "warning",
    });
  const parsed = TaskArgs.parse(input, { allowMissing: ctx.hasUI });
  if (Result.isFailure(parsed))
    return notify(ctx, {
      message: `Task: ${parsed.error}\n\n${USAGE}`,
      type: "warning",
    });
  if (runtime.selection)
    return notify(ctx, {
      message: "Task: setup or resume selection is already in progress.",
      type: "warning",
    });
  const selection = new AbortController();
  runtime.selection = selection;
  if (runtime.modelRestore) await runtime.modelRestore;
  if (runtime.selection !== selection) return;
  const setup = await TaskSetup.resolve({
    args: parsed.value,
    chooseVerification: !input,
    ctx,
    signal: selection.signal,
  });
  if (runtime.selection !== selection) return;
  runtime.selection = undefined;
  if (Result.isFailure(setup))
    return notify(ctx, {
      message: `Task goal: ${setup.error.message}`,
      type: "warning",
    });
  const { models, oracleCommand, prompt } = setup.value;
  const record = GoalStore.create({
    cwd: ctx.cwd,
    models: {
      checker: TaskModels.format(models.checker),
      implementer: TaskModels.format(models.implementer),
    },
    oracleCommand,
    prompt,
  });
  const saved = persistSession(runtime, { ctx, models, record });
  if (Result.isFailure(saved))
    return notify(ctx, {
      message: `Task goal: could not create resume state — ${saved.error.message}`,
      type: "error",
    });
  const active = saved.value;
  runtime.task = active;
  notify(ctx, {
    message: record.oracleCommand
      ? `Task oracle: completion requires exit code 0 from ${record.oracleCommand}. Use /task configure to adjust it.`
      : "Task goal: creating an independent verification checklist before implementation starts. Send messages to refine the goal; use /task --stop to pause it.",
  });
  await initialize(runtime, { active, ctx });
}

async function handleSettled(
  runtime: Runtime,
  { aborted, ctx }: { aborted: boolean; ctx: ExtensionContext },
): Promise<void> {
  const active = runtime.task;
  if (!active) return;
  if (aborted)
    return stop(runtime, {
      active,
      ctx,
      message: "Task goal: agent run was aborted",
      type: "warning",
    });
  if (active.evidence) return Session.closeEvidence(active);
  if (active.state.phase !== "working") return;
  await evaluate(runtime, { active, ctx });
}

function shutdown(runtime: Runtime, ctx: ExtensionContext): void {
  runtime.selection?.abort();
  runtime.selection = undefined;
  const active = runtime.task;
  runtime.task = undefined;
  GoalInputRoute.clear(ctx);
  TaskModeRow.clear(ctx);
  if (active) {
    saveRecord(
      runtime,
      { active, ctx },
      { status: "paused", updates: active.userUpdates },
    );
    Session.dispose(active, runtime.checkerModule);
  }
}

function handleInput(
  runtime: Runtime,
  { event, ctx }: { event: InputEvent; ctx: ExtensionContext },
): InputEventResult {
  const active = runtime.task;
  if (!active || event.source === "extension") return { action: "continue" };
  if (!(event.text ?? "").trim() && !event.images?.length)
    return { action: "continue" };
  Session.recordUserUpdate(
    active,
    [
      event.text,
      event.images?.length ? "User attached an image to this task." : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  saveRecord(runtime, { active, ctx }, { updates: active.userUpdates });

  const state = active.state;
  if (
    state.phase === "planning" ||
    (state.phase === "checker-retry" && state.target === "planning")
  ) {
    Session.queueImages(active, event.images ?? []);
    notify(ctx, {
      message:
        state.phase === "planning"
          ? "Task goal: update queued for the planner"
          : "Task goal: update queued for planning retry",
    });
    return { action: "handled" };
  }
  if (
    state.phase === "working" ||
    (state.phase === "checking" && active.evidence)
  )
    return { action: "continue" };
  if (state.phase === "checking") Session.cancelCheckerRun(active);
  else Session.cancelRetry(active);
  Session.transition(active, Task.steer(state));
  showTaskRole(runtime, { active, ctx, role: "implementer" });
  return { action: "continue" };
}

function recordAnswer(
  runtime: Runtime,
  {
    request,
    answer,
    ctx,
  }: { request: GoalUser.T; answer: string; ctx: ExtensionContext },
): void {
  const active = runtime.task;
  if (!active) return;
  Session.recordUserUpdate(
    active,
    `Task question: ${request.question}\n${answer}`,
  );
  saveRecord(runtime, { active, ctx }, { updates: active.userUpdates });
}

function showToolResult(runtime: Runtime, event: ToolExecutionEndEvent): void {
  if (!runtime.task) return;
  const output = GoalChecker.extractToolOutput(event.result);
  if (output || event.isError)
    GoalStreamDisplay.showWorkerTool(
      runtime.task.display,
      `${event.isError ? "✗ " : "  "}${output || "Tool failed"}`,
    );
}

// Pi's extension loader discovers this module through its default export.
export default function registerTaskExtension(
  pi: ExtensionAPI,
  options: Options = {},
): void {
  if (process.env.PI_TASK_GOAL_CHILD === "1") return Evidence.register(pi);
  GoalRoleEntry.register(pi);
  const runtime: Runtime = {
    checkerModule: options.goalChecker ?? GoalChecker,
    launchArgv: process.argv.slice(2),
    launchCwd: process.cwd(),
    options,
    pi,
    store: options.goalStore ?? GoalStore.createOperations(),
  };
  GoalUser.register(pi, {
    getTaskSignal: () => runtime.task?.controller.signal,
    recordAnswer: (request, answer, ctx) =>
      recordAnswer(runtime, { answer, ctx, request }),
  });
  pi.on("session_start", (event, ctx) => {
    // Remove the legacy footer slots; taskmode is now the single status row.
    if (ctx.hasUI) {
      ctx.ui.setStatus("task", undefined);
      ctx.ui.setStatus("task-roles", undefined);
    }
    if (event.reason === "startup")
      runtime.startupProvider ??= ctx.model?.provider;
  });
  pi.on("input", (event, ctx) => handleInput(runtime, { ctx, event }));
  pi.on("before_agent_start", async (_event, ctx) => {
    const active = runtime.task;
    if (!active) return;
    if (!TaskModels.matches(ctx.model, active.models.implementer)) {
      // Model edits are staged until the next implementing/evidence run.
      active.modelSwitch = pi
        .setModel(active.models.implementer)
        .catch(() => false);
      const switched = await active.modelSwitch;
      if (runtime.task !== active) return;
      if (!switched) {
        ctx.abort();
        await stop(runtime, {
          active,
          ctx,
          message: "Task: could not apply implementer model",
          type: "error",
        });
        return;
      }
    }
    const content = active.pendingGoalPrompt;
    active.pendingGoalPrompt = undefined;
    if (content)
      return {
        message: { content, customType: "task-goal-update", display: false },
      };
  });
  pi.on("agent_end", (event) => {
    if (runtime.task?.evidence)
      Session.recordEvidence(runtime.task, event.messages);
  });
  pi.on("message_update", (event) => {
    if (runtime.task && event.assistantMessageEvent.type === "text_delta")
      GoalStreamDisplay.showWorkerText(
        runtime.task.display,
        event.assistantMessageEvent.delta,
      );
  });
  pi.on("tool_execution_start", (event) => {
    if (runtime.task)
      GoalStreamDisplay.showWorkerTool(
        runtime.task.display,
        `→ ${GoalChecker.summarizeTool(event.toolName, event.args)}`,
      );
  });
  pi.on("tool_execution_end", (event) => showToolResult(runtime, event));
  pi.on("agent_settled", (event, ctx) => {
    // The checker may wait for a new main-agent turn; do not block this event.
    void handleSettled(runtime, { aborted: event.aborted, ctx });
  });
  pi.on("session_shutdown", (_event, ctx) => shutdown(runtime, ctx));
  pi.registerCommand("task", {
    description:
      "Start a guided task or pass flags. /task configure opens settings; /task --help for syntax.",
    getArgumentCompletions: (prefix) => {
      const values = [
        "configure",
        "--goal",
        "--oracle",
        "--implementer-model",
        "--checker-model",
        "--defaults",
        "--status",
        "--evaluator",
        "--list",
        "--resume",
        "--stop",
        "--help",
      ];
      const items = values
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ label: value, value }));
      return items.length ? items : null;
    },
    handler: (args, ctx) => start(runtime, { args, ctx }),
  });
  pi.registerShortcut(Key.ctrlAlt("v"), {
    description: "Toggle goal evaluator detail",
    handler: (ctx) => start(runtime, { args: "--evaluator", ctx }),
  });
  pi.registerShortcut(Key.ctrlAlt("k"), {
    description: "Scroll goal actor view up",
    handler: () => {
      if (runtime.task) GoalStreamDisplay.scroll(runtime.task.display, 10);
    },
  });
  pi.registerShortcut(Key.ctrlAlt("j"), {
    description: "Scroll goal actor view down",
    handler: () => {
      if (runtime.task) GoalStreamDisplay.scroll(runtime.task.display, -10);
    },
  });
  pi.registerShortcut(Key.alt("pageUp"), {
    description: "Page goal actor view up",
    handler: () => {
      if (runtime.task)
        GoalStreamDisplay.scrollPage(runtime.task.display, "up");
    },
  });
  pi.registerShortcut(Key.alt("pageDown"), {
    description: "Page goal actor view down",
    handler: () => {
      if (runtime.task)
        GoalStreamDisplay.scrollPage(runtime.task.display, "down");
    },
  });
}
