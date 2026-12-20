import type { Request as EvidenceRequest } from "../src/goal-evidence.js";
import { getKeybindings } from "@earendil-works/pi-tui";
import { once } from "node:events";
import { Result } from "@praha/byethrow";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import taskExtension from "../src/index.js";
import * as GoalChecker from "../src/goal-checker.js";
import * as GoalStore from "../src/goal-store.js";
import * as TaskConfigure from "../src/task-configure.js";
import * as TaskSettings from "../src/task-settings.js";

async function afterAbort<T>(signal: AbortSignal, value: T): Promise<T> {
  await once(signal, "abort");
  return value;
}

type EventHandler = (event: any, ctx: ExtensionContext) => unknown;

type ChoiceFactory = (...args: any[]) => any;
async function chooseFirst(
  context: ExtensionContext,
  factory: ChoiceFactory,
): Promise<string | undefined> {
  let selected: string | undefined;
  const component = await factory(
    { requestRender: vi.fn(), terminal: { rows: 24 } },
    context.ui.theme,
    {
      matches: (data: string, action: string) =>
        data === "\r" && action === "tui.select.confirm",
    },
    (value: string | undefined) => {
      selected = value;
    },
  );
  component.render(100);
  component.handleInput("\r");
  component.dispose?.();
  return selected;
}
async function dispatch(
  handlers: EventHandler[],
  { event, context }: { event: unknown; context: ExtensionContext },
): Promise<void> {
  for (const handler of handlers) await handler(event, context);
  await vi.advanceTimersByTimeAsync(0);
}
type Records = Map<string, GoalStore.T>;
function listRecords(records: Records, cwd: string) {
  return Result.succeed(
    [...records.values()].filter((record) => record.cwd === cwd),
  );
}
function writeRecord(records: Records, record: GoalStore.T) {
  records.set(record.id, record);
  return Result.succeed(undefined);
}
function removeRecord(records: Records, id: string) {
  records.delete(id);
  return Result.succeed(undefined);
}
function selectModel(
  context: ExtensionContext,
  model: NonNullable<ExtensionContext["model"]>,
): boolean {
  context.model = model;
  return true;
}
interface EvidenceFixture {
  answer?: string;
  feedback?: string;
  request: EvidenceRequest;
}
async function evaluateEvidence(
  fixture: EvidenceFixture,
  [checker, signal]: Parameters<GoalChecker.Operations["evaluate"]>,
) {
  const answer = await checker.config.requestEvidence!(fixture.request, signal);
  fixture.answer = answer;
  return Result.succeed({
    complete: false,
    feedback: fixture.feedback ?? answer,
  });
}
function registerHandler(
  handlers: Map<string, EventHandler[]>,
  { name, handler }: { name: string; handler: EventHandler },
) {
  handlers.set(name, [...(handlers.get(name) ?? []), handler]);
  return vi.fn();
}
async function restoreModelAfter(
  ready: Promise<void>,
  {
    context,
    model,
  }: {
    context: ExtensionContext;
    model: NonNullable<ExtensionContext["model"]>;
  },
) {
  await ready;
  return selectModel(context, model);
}

function createHarness(
  options: Parameters<typeof taskExtension>[1] = {},
  models = [
    { id: "model", provider: "test" },
    { id: "fast", provider: "impl" },
    { id: "thorough", provider: "audit" },
  ],
) {
  const handlers = new Map<string, EventHandler[]>();
  const registeredTools = new Map<string, any>();
  const records = new Map<string, GoalStore.T>();
  const goalStore: GoalStore.Operations = options.goalStore ?? {
    list: vi.fn((cwd) => listRecords(records, cwd)),
    remove: vi.fn((id) => removeRecord(records, id)),
    write: vi.fn((record) => writeRecord(records, record)),
  };
  let command:
    | {
        handler: (args: string, ctx: ExtensionContext) => Promise<void>;
      }
    | undefined;
  const sendUserMessage = vi.fn();
  const appendEntry = vi.fn();
  const select = vi.fn(
    async (_title: string, choices: string[]): Promise<string | undefined> =>
      choices[0],
  );
  let context: ExtensionContext;
  const custom = vi.fn((factory: ChoiceFactory) =>
    chooseFirst(context, factory),
  );
  const setModel = vi.fn(
    async (model: NonNullable<ExtensionContext["model"]>) =>
      selectModel(context, model),
  );

  const pi = {
    appendEntry,
    on: (name: string, handler: EventHandler) =>
      registerHandler(handlers, { handler, name }),
    registerCommand: (_name: string, registered: typeof command) => {
      command = registered;
    },
    registerEntryRenderer: vi.fn(),
    registerShortcut: vi.fn(),
    registerTool: (tool: { name: string }) =>
      registeredTools.set(tool.name, tool),
    sendUserMessage,
    setModel,
  } as unknown as ExtensionAPI;

  taskExtension(pi, { ...options, goalStore });

  const notify = vi.fn();
  const input = vi.fn(
    async (
      _title: string,
      _hint?: string,
      _options?: { signal?: AbortSignal },
    ): Promise<string | undefined> => "done",
  );
  const confirm = vi.fn(
    async (
      _title: string,
      _message: string,
      _options?: { signal?: AbortSignal },
    ) => true,
  );
  const setStatus = vi.fn();
  const setWidget = vi.fn();
  context = {
    cwd: "/workspace",
    hasUI: true,
    isProjectTrusted: () => true,
    mode: "tui",
    model: models[0],
    modelRegistry: { getAvailable: () => models },
    scopedModels: [],
    thinkingLevel: "medium",
    ui: {
      confirm,
      custom,
      input,
      notify,
      select,
      setStatus,
      setWidget,
      theme: {
        fg: (_color: string, text: string) => text,
        style: (text: string) => text,
      },
    },
  } as unknown as ExtensionContext;

  const emit = (name: string, event: unknown = {}) =>
    dispatch(handlers.get(name) ?? [], { context, event });
  return {
    appendEntry,
    command: (args: string) => command!.handler(args, context),
    confirm,
    context,
    custom,
    emit,
    goalStore,
    input,
    notify,
    records,
    select,
    sendUserMessage,
    setModel,
    setStatus,
    setWidget,
    tool: (name: string) => registeredTools.get(name),
  };
}

function renderTaskMode(harness: ReturnType<typeof createHarness>): string {
  const call = harness.setWidget.mock.calls
    .filter(
      ([name, value]) => name === "task-mode" && typeof value === "function",
    )
    .at(-1);
  return call
    ? call[1]({}, harness.context.ui.theme).render(240).join("\n")
    : "";
}

beforeEach(() => {
  initTheme("dark", false);
  vi.restoreAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function createCheckerValue(config: GoalChecker.Config): GoalChecker.T {
  return {
    checklistPath: "/scratch/checklist.md",
    config,
    directory: "/scratch",
    systemPromptPath: "/scratch/system.md",
  };
}

const planningFinished = () => Result.succeed(undefined);

function createChecker(): GoalChecker.Operations {
  return {
    create: vi.fn(async (config) => Result.succeed(createCheckerValue(config))),
    dispose: vi.fn().mockResolvedValue(Result.succeed(undefined)),
    evaluate: vi
      .fn()
      .mockResolvedValue(
        Result.succeed({ complete: false, feedback: "Tests still fail." }),
      ),
    initialize: vi.fn().mockResolvedValue(Result.succeed(undefined)),
  };
}

it("rejects completion against an old prompt and uses the replacement in verification, continuation, and resume", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.command('--goal "old goal" -d');
  const old =
    Promise.withResolvers<
      Awaited<ReturnType<GoalChecker.Operations["evaluate"]>>
    >();
  vi.mocked(checker.evaluate).mockReturnValueOnce(old.promise);
  await h.emit("agent_settled", { aborted: false });
  vi.spyOn(TaskConfigure, "open").mockImplementation(
    async ({ initial, apply }) => {
      expect(
        apply({ ...initial, prompt: "new goal\nwith new criteria" }),
      ).toBeUndefined();
    },
  );
  await h.command("configure");
  old.resolve(Result.succeed({ complete: true, feedback: "old goal passed" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(h.records.size).toBe(1);
  expect(vi.mocked(checker.evaluate).mock.calls[1][0].config.prompt).toBe(
    "new goal\nwith new criteria",
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.sendUserMessage.mock.calls.at(-1)![0]).toContain(
    "new goal\nwith new criteria",
  );
  await h.command("--stop");
  const record = [...h.records.values()][0];
  expect(record.prompt).toBe("new goal\nwith new criteria");
  const nextChecker = createChecker();
  const next = createHarness({
    goalChecker: nextChecker,
    goalStore: h.goalStore,
    launchArgs: [],
  });
  await next.command(`--resume ${record.id}`);
  expect(vi.mocked(nextChecker.create).mock.calls[0][0].prompt).toBe(
    record.prompt,
  );
  await next.command("--stop");
});

it("creates oracle tasks without a checker picker and persists the operator command", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.command('--prompt "fix tests" --oracle "npm test"');
  expect(h.custom).toHaveBeenCalledTimes(1); // implementer only
  expect(vi.mocked(checker.create).mock.calls[0][0].oracleCommand).toBe(
    "npm test",
  );
  expect(h.sendUserMessage.mock.calls[0][0]).toContain("exit code 0");
  expect(h.sendUserMessage.mock.calls[0][0]).toContain("npm test");
  await h.command("--stop");
  expect([...h.records.values()][0].oracleCommand).toBe("npm test");
});

it("does not accept an old oracle result after its command changes", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.command('--goal "fix it" --oracle "true" -d');
  const old =
    Promise.withResolvers<
      Awaited<ReturnType<GoalChecker.Operations["evaluate"]>>
    >();
  vi.mocked(checker.evaluate).mockReturnValueOnce(old.promise);
  await h.emit("agent_settled", { aborted: false });
  vi.spyOn(TaskConfigure, "open").mockImplementation(
    async ({ initial, apply }) => {
      expect(apply({ ...initial, oracleCommand: "npm test" })).toBeUndefined();
    },
  );
  await h.command("configure");
  old.resolve(Result.succeed({ complete: true, feedback: "passed" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(h.records.size).toBe(1);
  expect(
    vi.mocked(checker.evaluate).mock.calls[1][0].config.oracleCommand,
  ).toBe("npm test");
  await h.command("--stop");
});

it("plans before verifying an oracle task switched to evaluator mode, retrying failed planning", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: ["--offline"] });
  await h.command('--goal "fix it" --oracle "true" -d');
  expect(vi.mocked(checker.create).mock.calls[0][0].launchArgs).toEqual([]);
  vi.spyOn(TaskConfigure, "open").mockImplementation(
    async ({ initial, apply }) => {
      expect(apply({ ...initial, oracleCommand: "" })).toBeUndefined();
    },
  );
  await h.command("configure");
  vi.mocked(checker.initialize).mockResolvedValueOnce(
    Result.fail(new Error("could not plan")),
  );

  await h.emit("agent_settled", { aborted: false });
  expect(checker.initialize).toHaveBeenCalledTimes(2);
  expect(checker.evaluate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(checker.initialize).toHaveBeenCalledTimes(3);
  expect(checker.evaluate).toHaveBeenCalledOnce();
  expect(vi.mocked(checker.evaluate).mock.calls[0][0].config).toMatchObject({
    launchArgs: ["--offline"],
    oracleCommand: undefined,
  });
  expect(h.sendUserMessage).toHaveBeenCalledOnce();
  await h.command("--stop");
});

it("configures the current task, stages models, persists limits, and restores the original model", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.command('--goal "configure me" -d');
  const settings = {
    checkerTimeoutMs: 120_000,
    maxEvidenceRequests: 0,
    retryMaxMs: 1000,
  };
  vi.spyOn(TaskConfigure, "open").mockImplementation(async ({ apply }) => {
    expect(
      apply({
        checker: "audit/thorough",
        implementer: "impl/fast",
        oracleCommand: "",
        prompt: "configure me",
        settings,
      }),
    ).toBeUndefined();
  });
  await h.command("configure");
  expect(h.sendUserMessage).toHaveBeenCalledTimes(1);
  expect(h.setModel).not.toHaveBeenCalled();
  await h.emit("before_agent_start");
  expect(h.setModel).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "fast" }),
  );
  await h.emit("agent_settled", { aborted: false });
  const evaluated = vi.mocked(checker.evaluate).mock.calls[0][0];
  expect(evaluated.config.model).toEqual({ id: "thorough", provider: "audit" });
  expect(evaluated.config.timeoutMs).toBe(120_000);
  expect(evaluated.config.getEvidenceBudget!()).toBe(0);
  // Verify the limit is enforced, not merely advertised to the checker.
  vi.mocked(checker.evaluate).mockImplementationOnce(async (value, signal) => {
    const answer = await value.config.requestEvidence!(
      {
        attempted: "tests",
        criterion: "test",
        id: "blocked",
        question: "evidence?",
        type: "task_evidence_request",
      },
      signal,
    );
    expect(answer).toContain("0-request evidence dialog limit");
    return Result.succeed({ complete: false, feedback: "gap" });
  });
  await vi.advanceTimersByTimeAsync(1000);
  await h.emit("agent_settled", { aborted: false });
  expect(h.sendUserMessage).toHaveBeenCalledTimes(2);
  await h.command("--stop");
  expect(h.setModel).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "model" }),
  );
  const record = [...h.records.values()][0];
  expect(record.settings).toEqual(settings);
  const nextChecker = createChecker();
  const next = createHarness({
    goalChecker: nextChecker,
    goalStore: h.goalStore,
    launchArgs: [],
  });
  await next.command(`--resume ${record.id}`);
  expect(vi.mocked(nextChecker.create).mock.calls[0][0].timeoutMs).toBe(
    120_000,
  );
  await next.command("--stop");
});

it("does not mutate a running checker config or restart work when settings change", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  const result =
    Promise.withResolvers<
      Awaited<ReturnType<GoalChecker.Operations["evaluate"]>>
    >();
  vi.mocked(checker.evaluate).mockReturnValueOnce(result.promise);
  await h.command('--goal "ongoing check" -d');
  await h.emit("agent_settled", { aborted: false });
  const running = vi.mocked(checker.evaluate).mock.calls[0][0];
  vi.spyOn(TaskConfigure, "open").mockImplementation(
    async ({ initial, apply }) => {
      expect(
        apply({
          ...initial,
          checker: "audit/thorough",
          settings: { ...initial.settings, checkerTimeoutMs: 60_000 },
        }),
      ).toBeUndefined();
    },
  );
  await h.command("configure");
  expect(running.config.model).toEqual({ id: "model", provider: "test" });
  expect(running.config.timeoutMs).toBe(600_000);
  expect(h.sendUserMessage).toHaveBeenCalledTimes(1);
  result.resolve(
    Result.succeed({ complete: false, feedback: "still incomplete" }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  await h.emit("agent_settled", { aborted: false });
  expect(vi.mocked(checker.evaluate).mock.calls[1][0].config.timeoutMs).toBe(
    60_000,
  );
  await h.command("--stop");
});

it("opens configuration from the gear only once and closes it when the task stops", async () => {
  const h = createHarness({ goalChecker: createChecker(), launchArgs: [] });
  const open = vi
    .spyOn(TaskConfigure, "open")
    .mockImplementation(
      ({ signal }) =>
        new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        ),
    );
  await h.command("configure");
  expect(open).not.toHaveBeenCalled();
  await h.command('--goal "mode row" -d');
  const factory = h.setWidget.mock.calls.find(
    ([name, content]) => name === "task-mode" && typeof content === "function",
  )![1];
  const row = factory({}, h.context.ui.theme);
  row.render(80);
  row.handleMouse({ button: "left", type: "click", x: 79, y: 0 });
  const duplicate = h.command("configure");
  expect(open).toHaveBeenCalledTimes(1);
  await h.command("--stop");
  await duplicate;
  const closed = open.mock.calls[0][0];
  expect(closed.signal.aborted).toBe(true);
  expect(closed.apply(closed.initial)).toBe("This task has ended.");
  expect(h.setWidget).toHaveBeenCalledWith("task-mode", undefined);
  await h.command("configure");
  expect(open).toHaveBeenCalledTimes(1);
});

it("leaves execution settings unchanged when saving fails and rejects non-TUI configuration", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.command('--goal "save failure" -d');
  vi.mocked(h.goalStore.write).mockReturnValueOnce(
    Result.fail(new Error("disk full")),
  );
  const open = vi
    .spyOn(TaskConfigure, "open")
    .mockImplementation(async ({ initial, apply }) => {
      expect(
        apply({
          ...initial,
          settings: { ...TaskSettings.defaults, checkerTimeoutMs: 60_000 },
        }),
      ).toContain("disk full");
    });
  await h.command("configure");
  await h.emit("agent_settled", { aborted: false });
  expect(vi.mocked(checker.evaluate).mock.calls[0][0].config.timeoutMs).toBe(
    600_000,
  );
  Object.assign(h.context, { mode: "rpc" });
  await h.command("configure");
  expect(open).toHaveBeenCalledTimes(1);
  expect(h.notify).toHaveBeenCalledWith(
    "Task configuration requires the terminal UI.",
    "warning",
  );
  await h.command("--stop");
});

it("lists a stopped goal and resumes it in a later Pi session with fresh verification", async () => {
  const first = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  await first.command('--goal "program device" -d');
  await first.emit("input", {
    source: "interactive",
    text: "Use USB port 2",
  });
  await first.command("--stop");
  const record = [...first.records.values()][0];
  expect(record?.status).toBe("paused");
  expect(record?.updates).toEqual(["Use USB port 2"]);
  await first.command("--list");
  expect(first.notify).toHaveBeenLastCalledWith(
    expect.stringContaining(record!.id.slice(0, 8)),
    "info",
  );

  const checker = createChecker();
  vi.mocked(checker.evaluate).mockResolvedValue(
    Result.succeed({ complete: true, feedback: "Verified." }),
  );
  const second = createHarness({
    goalChecker: checker,
    goalStore: first.goalStore,
    launchArgs: [],
  });
  await second.command(`--resume ${record!.id.slice(0, 8)}`);
  expect(checker.initialize).toHaveBeenCalledOnce();
  expect(checker.evaluate).toHaveBeenCalledOnce();
  expect(
    vi.mocked(checker.create).mock.calls[0]?.[0].getUserUpdates?.(),
  ).toEqual(["Use USB port 2"]);
  expect(second.sendUserMessage).not.toHaveBeenCalled();
  expect(first.records.size).toBe(0);
});

it("shows a resume picker and sends the latest gaps when the goal remains incomplete", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.command("--stop");
  await harness.command("--resume");
  expect(harness.custom).toHaveBeenCalledOnce();
  expect(checker.evaluate).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(harness.sendUserMessage).toHaveBeenCalledWith(
    expect.stringContaining("Tests still fail."),
  );
  await harness.command("--stop");
});

it("reselects models when a saved model is no longer available", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  const record = GoalStore.revise(
    GoalStore.create({
      cwd: "/workspace",
      models: { checker: "gone/model", implementer: "gone/model" },
      prompt: "program device",
    }),
    { status: "paused" },
  );
  harness.goalStore.write(record);
  await harness.command(`--resume ${record.id.slice(0, 8)}`);
  expect(harness.custom).toHaveBeenCalledTimes(2);
  expect([...harness.records.values()][0]?.models).toEqual({
    checker: "test/model",
    implementer: "test/model",
  });
  await harness.command("--stop");
});

it.each(["start", "resume"] as const)(
  "does not %s a goal if its state cannot be saved",
  async (action) => {
    const checker = createChecker();
    const harness = createHarness({ goalChecker: checker, launchArgs: [] });
    const record = GoalStore.revise(
      GoalStore.create({
        cwd: "/workspace",
        models: { checker: "test/model", implementer: "test/model" },
        prompt: "program device",
      }),
      { status: "paused" },
    );
    harness.goalStore.write(record);
    vi.mocked(harness.goalStore.write).mockReturnValueOnce(
      Result.fail(new Error("disk full")),
    );

    await harness.command(
      action === "start"
        ? '--goal "program device" -d'
        : `--resume ${record.id}`,
    );

    expect(harness.notify).toHaveBeenLastCalledWith(
      `Task goal: could not ${action === "start" ? "create" : "save"} resume state — disk full`,
      "error",
    );
    expect(checker.create).not.toHaveBeenCalled();
    expect(harness.sendUserMessage).not.toHaveBeenCalled();
    expect(harness.records.get(record.id)).toEqual(record);
    await harness.command("--status");
    expect(harness.notify).toHaveBeenLastCalledWith(
      "Task: no active goal",
      "info",
    );
  },
);

it("does not resume a goal owned by a live Pi process", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  const record = GoalStore.create({
    cwd: "/workspace",
    models: { checker: "test/model", implementer: "test/model" },
    prompt: "program device",
  });
  harness.goalStore.write(record);
  await harness.command(`--resume ${record.id.slice(0, 8)}`);
  expect(harness.notify).toHaveBeenLastCalledWith(
    expect.stringContaining("still running"),
    "warning",
  );
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
});

it("keeps ordinary user messages in the active goal and passes them to the checker", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.emit("input", {
    source: "interactive",
    text: "The device uses USB port 2",
  });
  expect(checker.dispose).not.toHaveBeenCalled();
  expect(harness.sendUserMessage).toHaveBeenCalledOnce();
  const config = vi.mocked(checker.create).mock.calls[0]?.[0];
  expect(config?.getUserUpdates?.()).toEqual(["The device uses USB port 2"]);
  await harness.command("--stop");
});

it("lets the implementer pause for a user action", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  await harness.command('--goal "program device" -d');
  const tool = harness.tool("task_ask_user");
  const result = await tool.execute(
    "call",
    { kind: "confirm", question: "Turn the device on, then confirm." },
    new AbortController().signal,
    undefined,
    harness.context,
  );
  expect(harness.confirm).toHaveBeenCalledWith(
    "Goal task needs your action",
    "Turn the device on, then confirm.",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(result.content[0].text).toContain("User confirmed");
  await harness.command("--stop");
});

it("returns a user's text answer to the current implementing run", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  await harness.command('--goal "program device" -d');
  const tool = harness.tool("task_ask_user");
  const result = await tool.execute(
    "call",
    {
      hint: "/dev/ttyUSB0",
      kind: "input",
      question: "Which serial port is the device on?",
    },
    new AbortController().signal,
    undefined,
    harness.context,
  );
  expect(harness.input).toHaveBeenCalledWith(
    "Which serial port is the device on?",
    "/dev/ttyUSB0",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(result.content[0].text).toBe("User replied: done");
  expect([...harness.records.values()][0]?.updates).toEqual([
    "Task question: Which serial port is the device on?\nUser replied: done",
  ]);
  await harness.command("--stop");
});

it("cancels a pending user dialog when the goal stops", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  await harness.command('--goal "program device" -d');
  harness.confirm.mockImplementationOnce((_title, _message, options) =>
    afterAbort(options!.signal!, false),
  );
  const pending = harness
    .tool("task_ask_user")
    .execute(
      "power",
      { kind: "confirm", question: "Turn on the device, then confirm." },
      new AbortController().signal,
      undefined,
      harness.context,
    );
  await harness.command("--stop");
  const result = await pending;
  expect(result.content[0].text).toContain("stopped while waiting");
});

it("invalidates a checker result when the user adds information during verification", async () => {
  const checker = createChecker();
  const prior =
    Promise.withResolvers<
      Result.Result<{ complete: true; feedback: string }, Error>
    >();
  vi.mocked(checker.evaluate)
    .mockImplementationOnce(() => prior.promise)
    .mockResolvedValueOnce(
      Result.succeed({ complete: true, feedback: "Verified new goal" }),
    );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.emit("agent_settled", { aborted: false });
  const signal = vi.mocked(checker.evaluate).mock.calls[0]?.[1];
  await harness.emit("input", {
    source: "interactive",
    text: "Use firmware version 3",
  });
  expect(signal?.aborted).toBe(true);
  prior.resolve(Result.succeed({ complete: true, feedback: "Old result" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(checker.dispose).not.toHaveBeenCalled();
  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledTimes(2);
  expect(checker.dispose).toHaveBeenCalledOnce();
});

it("queues updates during planning and replans before implementation starts", async () => {
  const checker = createChecker();
  const planning = Promise.withResolvers<void>();
  vi.mocked(checker.initialize)
    .mockImplementationOnce(() => planning.promise.then(planningFinished))
    .mockResolvedValueOnce(Result.succeed(undefined));
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  const starting = harness.command('--goal "program device" -d');
  await vi.advanceTimersByTimeAsync(0);
  await harness.emit("input", {
    source: "interactive",
    text: "Use firmware version 3",
  });
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
  planning.resolve();
  await starting;
  expect(checker.initialize).toHaveBeenCalledTimes(2);
  expect(harness.sendUserMessage).toHaveBeenCalledWith(
    expect.stringContaining("User update: Use firmware version 3"),
  );
  await harness.command("--stop");
});

it("delivers images received during planning to the first implementing turn", async () => {
  const checker = createChecker();
  const planning = Promise.withResolvers<void>();
  vi.mocked(checker.initialize).mockImplementationOnce(() =>
    planning.promise.then(planningFinished),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  const starting = harness.command('--goal "program device" -d');
  await vi.advanceTimersByTimeAsync(0);
  const image = {
    data: "encoded-image",
    mimeType: "image/png",
    type: "image",
  };
  await harness.emit("input", {
    images: [image],
    source: "interactive",
    text: "This is the wiring",
  });
  planning.resolve();
  await starting;
  expect(harness.sendUserMessage).toHaveBeenCalledWith([
    expect.objectContaining({
      text: expect.stringContaining("This is the wiring"),
      type: "text",
    }),
    image,
  ]);
  await harness.command("--stop");
});

it("cancels backoff when the user steers the goal", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.emit("agent_settled", { aborted: false });
  await harness.emit("input", {
    source: "interactive",
    text: "Use USB port 2",
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(harness.sendUserMessage).toHaveBeenCalledOnce();
  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledTimes(2);
  await harness.command("--stop");
});

it("passes a new user update through a blocked evidence dialog", async () => {
  const checker = createChecker();
  const evidence: EvidenceFixture = {
    feedback: "Need direct proof",
    request: {
      attempted: "Checked device status",
      criterion: "Device ready",
      id: "one",
      question: "Is it powered on?",
      type: "task_evidence_request",
    },
  };
  vi.mocked(checker.evaluate).mockImplementation((...call) =>
    evaluateEvidence(evidence, call),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.emit("agent_settled", { aborted: false });
  const widget = harness.setWidget.mock.calls[0]?.[1](
    { mode: "fullscreen", requestRender: vi.fn(), terminal: { rows: 40 } },
    harness.context.ui.theme,
  );
  expect(renderTaskMode(harness)).toContain(
    "Implementer answering · Evaluator waiting",
  );
  expect(harness.setWidget).toHaveBeenCalledWith(
    "task-input-route",
    [
      expect.stringContaining(
        "You → Implementer · evaluator waits for the implementer's evidence reply",
      ),
    ],
    { placement: "belowEditor" },
  );
  expect(widget.render(100)).toEqual([]);
  await harness.emit("message_update", {
    assistantMessageEvent: {
      delta: "Checking the device",
      type: "text_delta",
    },
  });
  await harness.emit("tool_execution_start", {
    args: { command: "device status" },
    toolName: "bash",
  });
  await harness.emit("tool_execution_end", {
    isError: false,
    result: { content: [{ text: "Device ready", type: "text" }] },
  });
  await vi.advanceTimersByTimeAsync(840);
  expect(widget.render(100)).toEqual([]);
  await harness.command("--evaluator");
  const dialog = widget.render(100);
  expect(dialog[0]).toContain("Evidence exchange");
  expect(dialog[2]).toContain("Implementer");
  expect(dialog[2]).toContain("Evaluator");
  expect(dialog.join("\n")).toContain("Checking the device");
  expect(widget.render(100).join("\n")).toContain("Device ready");
  await harness.emit("input", {
    source: "interactive",
    text: "I turned it on",
  });
  await harness.emit("agent_end", {
    messages: [{ content: "The device is now on", role: "assistant" }],
  });
  await harness.emit("agent_settled", { aborted: false });
  expect(evidence.answer).toContain("The device is now on");
  expect(evidence.answer).toContain(
    "Authoritative user update during this dialog: I turned it on",
  );
  expect(checker.evaluate).toHaveBeenCalledOnce();
  await harness.command("--stop");
});

it("lets the verifier request a user action through the implementer without restarting its check", async () => {
  const checker = createChecker();
  const evidence: EvidenceFixture = {
    feedback: "Need a fresh device query",
    request: {
      attempted: "Queried the device and got no response",
      criterion: "Device powered on",
      id: "power",
      question: "Is the device on?",
      type: "task_evidence_request",
    },
  };
  vi.mocked(checker.evaluate).mockImplementation((...call) =>
    evaluateEvidence(evidence, call),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "program device" -d');
  await harness.emit("agent_settled", { aborted: false });
  expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
    expect.stringContaining("Is the device on?"),
  );
  const answer = await harness
    .tool("task_ask_user")
    .execute(
      "power",
      { kind: "confirm", question: "Turn on the device, then confirm." },
      new AbortController().signal,
      undefined,
      harness.context,
    );
  await harness.emit("agent_end", {
    messages: [{ content: answer.content, role: "assistant" }],
  });
  await harness.emit("agent_settled", { aborted: false });
  expect(evidence.answer).toContain(
    "User confirmed: Turn on the device, then confirm.",
  );
  expect(checker.evaluate).toHaveBeenCalledOnce();
  await harness.command("--stop");
});

async function collectEvidence(
  answers: string[],
  { value, signal }: { value: GoalChecker.T; signal: AbortSignal },
) {
  for (const index of Array(6).keys()) {
    answers.push(
      await value.config.requestEvidence!(
        {
          attempted: "Inspected the workspace",
          criterion: `Criterion ${index + 1}`,
          id: String(index),
          question: `Where is evidence ${index + 1}?`,
          type: "task_evidence_request",
        },
        signal,
      ),
    );
  }
  return Result.succeed({ complete: false, feedback: "Still unverified" });
}
it("relays up to five evidence dialogs within the current checker evaluation", async () => {
  const checker = createChecker();
  const answers: string[] = [];
  vi.mocked(checker.evaluate).mockImplementation((value, signal) =>
    collectEvidence(answers, { signal, value }),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests" -d');
  await harness.emit("agent_settled", { aborted: false });
  for (const index of Array(5).keys()) {
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.sendUserMessage).toHaveBeenCalledTimes(index + 2);
    expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
      expect.stringContaining(`Where is evidence ${index + 1}?`),
    );
    await harness.emit("agent_end", {
      messages: [
        {
          content: [{ text: `src/file${index}.ts`, type: "text" }],
          role: "assistant",
        },
      ],
    });
    await harness.emit("agent_settled", { aborted: false });
  }
  await vi.advanceTimersByTimeAsync(0);
  expect(checker.evaluate).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(6);
  expect(answers.slice(0, 5)).toEqual(
    Array.from({ length: 5 }, (_, index) => `src/file${index}.ts`),
  );
  expect(answers[5]).toContain("5-request evidence dialog limit");
  await harness.emit("session_shutdown");
});

it("cancels a blocked evidence dialog without starting another run", async () => {
  const checker = createChecker();
  const evidence: EvidenceFixture = {
    request: {
      attempted: "Inspected test directories",
      criterion: "Run tests",
      id: "one",
      question: "Where is the test?",
      type: "task_evidence_request",
    },
  };
  vi.mocked(checker.evaluate).mockImplementation((...call) =>
    evaluateEvidence(evidence, call),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests" -d');
  await harness.emit("agent_settled", { aborted: false });
  await vi.advanceTimersByTimeAsync(0);
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(2);
  await harness.command("--stop");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(checker.evaluate).toHaveBeenCalledOnce();
  expect(checker.dispose).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(2);
});

it("uses separate checker and implementer models, then restores the session model", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command(
    '--goal "fix tests" --implementer-model impl/fast --checker-model audit/thorough',
  );
  expect(harness.select).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({
      model: { id: "thorough", provider: "audit" },
    }),
  );
  expect(harness.setModel).toHaveBeenCalledWith({
    id: "fast",
    provider: "impl",
  });
  expect(harness.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("fix tests"),
  );
  await harness.command("--stop");
  expect(harness.setModel).toHaveBeenLastCalledWith({
    id: "model",
    provider: "test",
  });
});

it("restores the prior model after independent verification completes", async () => {
  const checker = createChecker();
  vi.mocked(checker.evaluate).mockResolvedValueOnce(
    Result.succeed({ complete: true, feedback: "Verified." }),
  );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command(
    '--goal "fix tests" --implementer-model impl/fast --checker-model audit/thorough',
  );
  await harness.emit("agent_settled", { aborted: false });
  expect(harness.setModel.mock.calls.map(([model]) => model.id)).toEqual([
    "fast",
    "model",
  ]);
});

it("does not send work when switching to the implementer model fails", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  harness.setModel.mockResolvedValueOnce(false);
  await harness.command('--goal "fix tests" --implementer-model impl/fast -d');
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
  expect(checker.dispose).toHaveBeenCalledOnce();
  expect(harness.notify).toHaveBeenLastCalledWith(
    "Task goal: could not switch to implementer model impl/fast",
    "error",
  );
});

it("waits for the prior model to be restored before starting another task", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "first" --implementer-model impl/fast -d');
  const restore = Promise.withResolvers<void>();
  harness.setModel.mockImplementationOnce((model) =>
    restoreModelAfter(restore.promise, { context: harness.context, model }),
  );
  const stopping = harness.command("--stop");
  await vi.advanceTimersByTimeAsync(0);
  const starting = harness.command('--goal "second" -d');
  expect(checker.create).toHaveBeenCalledTimes(1);
  restore.resolve();
  await stopping;
  await starting;
  expect(checker.create).toHaveBeenCalledTimes(2);
  expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
    expect.stringContaining("second"),
  );
  await harness.emit("session_shutdown");
});

it("opens guided setup for bare /task and accepts a multiline goal in the terminal UI", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  h.custom.mockImplementationOnce(async (factory) => {
    let answer: string | undefined;
    const editor = factory(
      { requestRender: vi.fn(), terminal: { rows: 24 } },
      h.context.ui.theme,
      getKeybindings(),
      (value: string | undefined) => {
        answer = value;
      },
    );
    editor.handleInput("\r"); // Enter rejects a blank draft.
    expect(editor.render(80).join("\n")).toContain(
      "Task prompt cannot be empty.",
    );
    expect(h.records.size).toBe(0);
    for (const key of ["Fix the tests", "\n", "Keep coverage", "\r"])
      editor.handleInput(key);
    editor.dispose();
    return answer;
  });
  await h.command("");
  expect(h.select).toHaveBeenCalledExactlyOnceWith(
    "How should the task be verified?",
    [
      expect.stringContaining("Independent evaluator"),
      expect.stringContaining("Oracle command"),
    ],
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(h.custom).toHaveBeenCalledTimes(3); // Prompt and both model pickers.
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: "Fix the tests\nKeep coverage" }),
  );
  await h.emit("session_shutdown");
});

it("lets an RPC client choose oracle mode and fills only its required fields", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  h.context.mode = "rpc";
  h.select.mockImplementationOnce(async (_title, choices) => choices[1]);
  h.input
    .mockResolvedValueOnce("   ")
    .mockResolvedValueOnce(" fix tests ")
    .mockResolvedValueOnce(" npm test ");
  await h.command("");
  expect(h.input.mock.calls.map(([title]) => title)).toEqual([
    "Task prompt (required)",
    "Task prompt (required)",
    "Oracle command (required)",
  ]);
  expect(h.select.mock.calls.map(([title]) => title)).toEqual([
    "How should the task be verified?",
    "Select implementer model (default: test/model)",
  ]);
  expect(h.custom).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({ oracleCommand: "npm test", prompt: "fix tests" }),
  );
  await h.emit("session_shutdown");
});

it("asks for a missing oracle command without replacing supplied values", async () => {
  const h = createHarness({ goalChecker: createChecker(), launchArgs: [] });
  h.context.mode = "rpc";
  h.input.mockResolvedValueOnce("npm test");
  await h.command('--goal "fix tests" --oracle --implementer-model impl/fast');
  expect(h.select).not.toHaveBeenCalled();
  expect(h.input).toHaveBeenCalledExactlyOnceWith(
    "Oracle command (required)",
    expect.any(String),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect([...h.records.values()][0]).toMatchObject({
    models: { checker: "impl/fast", implementer: "impl/fast" },
    oracleCommand: "npm test",
    prompt: "fix tests",
  });
  await h.emit("session_shutdown");
});

it("falls back to the model picker with -d if there is no current model", async () => {
  const h = createHarness({ goalChecker: createChecker(), launchArgs: [] });
  h.context.mode = "rpc";
  h.context.model = undefined;
  h.input.mockResolvedValueOnce("fix tests");
  h.select.mockResolvedValueOnce("impl/fast");
  await h.command("--goal -d");
  expect(h.select).toHaveBeenCalledExactlyOnceWith(
    "Select implementer model",
    expect.any(Array),
    expect.anything(),
  );
  expect([...h.records.values()][0].models).toEqual({
    checker: "impl/fast",
    implementer: "impl/fast",
  });
  await h.emit("session_shutdown");
});

it("leaves nothing saved when the user dismisses setup", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  h.context.mode = "rpc";
  h.input.mockResolvedValueOnce(undefined);
  await h.command("--goal -d");
  expect(h.records.size).toBe(0);
  expect(checker.create).not.toHaveBeenCalled();
  expect(h.sendUserMessage).not.toHaveBeenCalled();
  expect(h.select).not.toHaveBeenCalled();
  expect(h.notify).toHaveBeenLastCalledWith(
    "Task goal: task setup cancelled",
    "warning",
  );
  await h.command('--goal "next task" -d');
  expect(checker.create).toHaveBeenCalledOnce();
  await h.emit("session_shutdown");
});

it("aborts setup on stop and ignores a late dialog response", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  h.context.mode = "rpc";
  const reply = Promise.withResolvers<string>();
  h.input.mockReturnValueOnce(reply.promise);
  const starting = h.command("--goal");
  const signal = h.input.mock.calls[0][2]?.signal;
  await h.command('--goal "overlapping task" -d');
  expect(h.records.size).toBe(0);
  await h.command("--stop");
  expect(signal?.aborted).toBe(true);
  await h.command('--goal "replacement task" -d');
  reply.resolve("stopped task");
  await starting;
  expect(h.select).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledOnce();
  expect([...h.records.values()][0].prompt).toBe("replacement task");
  await h.emit("session_shutdown");
});

it("does not prompt or start incomplete commands in a headless session", async () => {
  const checker = createChecker();
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  h.context.hasUI = false;
  h.context.mode = "print";
  for (const args of ["", "-d", "--goal work --oracle -d"])
    await h.command(args);
  expect(h.custom).not.toHaveBeenCalled();
  expect(h.input).not.toHaveBeenCalled();
  expect(h.select).not.toHaveBeenCalled();
  expect(checker.create).not.toHaveBeenCalled();
  expect(h.records.size).toBe(0);
});

it("asks for both omitted models in interactive mode", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  harness.context.mode = "rpc";
  harness.select
    .mockResolvedValueOnce("impl/fast")
    .mockResolvedValueOnce("audit/thorough");
  await harness.command('--goal "fix tests"');
  expect(harness.select).toHaveBeenCalledTimes(2);
  expect(harness.select).toHaveBeenNthCalledWith(
    1,
    "Select implementer model (default: test/model)",
    ["test/model", "impl/fast", "audit/thorough"],
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(harness.select).toHaveBeenNthCalledWith(
    2,
    "Select checker model (default: impl/fast)",
    ["impl/fast", "test/model", "audit/thorough"],
    expect.anything(),
  );
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({
      model: { id: "thorough", provider: "audit" },
    }),
  );
  await harness.emit("session_shutdown");
});

it("passes the full model catalog to an RPC selector", async () => {
  const models = [
    { id: "base", provider: "test" },
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `model${index + 1}`,
      provider: "test",
    })),
  ];
  const harness = createHarness(
    { goalChecker: createChecker(), launchArgs: [] },
    models,
  );
  harness.context.mode = "rpc";
  harness.select.mockResolvedValueOnce("test/model7");
  await harness.command('--goal "fix tests" --checker-model test/base');
  expect(harness.select).toHaveBeenCalledOnce();
  expect(harness.select.mock.calls[0]?.[1]).toHaveLength(13);
  expect(harness.select.mock.calls[0]?.[1]).toContain("test/model7");
  expect(harness.setModel).toHaveBeenCalledWith({
    id: "model7",
    provider: "test",
  });
  await harness.command("--stop");
});

it("lets an RPC client choose a distant model directly", async () => {
  const models = [
    { id: "base", provider: "test" },
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `model${index + 1}`,
      provider: "test",
    })),
  ];
  const harness = createHarness(
    { goalChecker: createChecker(), launchArgs: [] },
    models,
  );
  harness.context.mode = "rpc";
  harness.select.mockResolvedValueOnce("test/model12");
  await harness.command('--goal "fix tests" --checker-model test/base');
  expect(harness.input).not.toHaveBeenCalled();
  expect(harness.select).toHaveBeenCalledOnce();
  expect(harness.setModel).toHaveBeenCalledWith({
    id: "model12",
    provider: "test",
  });
  await harness.command("--stop");
});

it("uses the chosen implementer for omitted checker model with -d", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests" --implementer-model impl/fast -d');
  expect(harness.select).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({ model: { id: "fast", provider: "impl" } }),
  );
  await harness.emit("session_shutdown");
});

it("uses the current model for both roles with -d", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests" -d');
  expect(harness.select).not.toHaveBeenCalled();
  expect(harness.setModel).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({ model: { id: "model", provider: "test" } }),
  );
  await harness.emit("session_shutdown");
});

it("does not start when model selection is cancelled", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  harness.context.mode = "rpc";
  harness.select.mockResolvedValueOnce(undefined);
  await harness.command('--goal "fix tests"');
  expect(checker.create).not.toHaveBeenCalled();
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
  expect(harness.notify).toHaveBeenLastCalledWith(
    "Task goal: model selection cancelled",
    "warning",
  );
});

it("requires explicit model choices or -d without an interactive UI", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  harness.context.hasUI = false;
  harness.context.mode = "print";
  await harness.command('--goal "fix tests"');
  expect(checker.create).not.toHaveBeenCalled();
  expect(harness.select).not.toHaveBeenCalled();
  await harness.command('--goal "fix tests" -d');
  expect(checker.create).toHaveBeenCalledOnce();
  await harness.emit("session_shutdown");
});

it("accepts both explicit models without an interactive UI", async () => {
  const checker = createChecker();
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  harness.context.hasUI = false;
  harness.context.mode = "print";
  await harness.command(
    '--goal "fix tests" --implementer-model impl/fast --checker-model audit/thorough',
  );
  expect(harness.select).not.toHaveBeenCalled();
  expect(checker.create).toHaveBeenCalledWith(
    expect.objectContaining({
      model: { id: "thorough", provider: "audit" },
    }),
  );
  expect(harness.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("fix tests"),
  );
  await harness.emit("session_shutdown");
});

it("buffers planning and verification output and streams it only in the expanded pane", async () => {
  const checker = createChecker();
  const planned =
    Promise.withResolvers<
      Awaited<ReturnType<GoalChecker.Operations["initialize"]>>
    >();
  const evaluated =
    Promise.withResolvers<
      Awaited<ReturnType<GoalChecker.Operations["evaluate"]>>
    >();
  vi.mocked(checker.initialize).mockReturnValueOnce(planned.promise);
  vi.mocked(checker.evaluate).mockReturnValueOnce(evaluated.promise);
  const h = createHarness({ goalChecker: checker, launchArgs: [] });
  await h.emit("session_start", { reason: "startup" });
  const start = h.command('--goal "stream activity" -d');
  await vi.advanceTimersByTimeAsync(0);
  const factory = h.setWidget.mock.calls.find(
    ([name]) => name === "task-goal-stream",
  )![1];
  const requestRender = vi.fn();
  const widget = factory(
    { mode: "fullscreen", requestRender, terminal: { rows: 40 } },
    h.context.ui.theme,
  );
  vi.mocked(checker.initialize).mock.calls[0][0].config.onUpdate?.({
    phase: "planning",
    text: "Inspecting acceptance criteria",
    type: "text",
  });
  await vi.advanceTimersByTimeAsync(120);
  expect(requestRender).not.toHaveBeenCalled();
  expect(widget.render(120)).toEqual([]);
  expect(
    widget.handleMouse({ button: "left", type: "click", x: 4, y: 0 }),
  ).toBeUndefined();
  await h.command("--evaluator");
  expect(requestRender).toHaveBeenCalled();
  expect(widget.render(120).join("\n")).toContain(
    "Inspecting acceptance criteria",
  );
  planned.resolve(Result.succeed(undefined));
  await start;
  expect(widget.render(120)).toEqual([]);
  await h.emit("agent_settled", { aborted: false });
  const update = vi.mocked(checker.evaluate).mock.calls[0][0].config.onUpdate!;
  update({ phase: "evaluation", text: "$ npm test", type: "tool" });
  update({
    id: "test",
    phase: "evaluation",
    text: "Running integration tests",
    type: "result",
  });
  expect(widget.render(120)).toEqual([]);
  const modeFactory = h.setWidget.mock.calls
    .filter(
      ([name, content]) =>
        name === "task-mode" && typeof content === "function",
    )
    .at(-1)![1];
  const mode = modeFactory({}, h.context.ui.theme);
  const evaluatorX = mode.render(120)[0].indexOf("Evaluator");
  mode.handleMouse({ button: "left", type: "click", x: evaluatorX, y: 0 });
  const pane = widget.render(120);
  expect(pane).toHaveLength(28);
  expect(pane[0]).toMatch(/^╭.*╮$/);
  expect(pane.at(-1)).toMatch(/^╰─+╯$/);
  expect(pane.join("\n")).toContain("Running integration tests");
  expect(mode.render(120)[0]).toContain("▾ Evaluator");
  requestRender.mockClear();
  update({
    id: "test",
    phase: "evaluation",
    text: "42 tests passed",
    type: "result",
  });
  await vi.advanceTimersByTimeAsync(40);
  expect(requestRender).toHaveBeenCalled();
  expect(widget.render(120).join("\n")).toContain("42 tests passed");
  expect(widget.render(120).join("\n")).not.toContain(
    "Running integration tests",
  );
  // The top border collapses the pane; ordinary output clicks do not.
  widget.handleMouse({ button: "left", type: "click", x: 4, y: 3 });
  expect(widget.render(120)).toHaveLength(28);
  widget.handleMouse({ button: "left", type: "press", x: 4, y: 0 });
  expect(widget.render(120)).toHaveLength(28);
  widget.handleMouse({ button: "left", type: "click", x: 4, y: 0 });
  expect(widget.render(120)).toEqual([]);
  expect(mode.render(120)[0]).toContain("▸ Evaluator");
  update({ phase: "evaluation", text: "Checking coverage", type: "text" });
  expect(widget.render(120)).toEqual([]);
  await h.command("--evaluator");
  expect(widget.render(120).join("\n")).toContain("Checking coverage");
  await h.command("--evaluator");
  expect(widget.render(120)).toEqual([]);
  expect(h.setStatus.mock.calls.every(([, text]) => text === undefined)).toBe(
    true,
  );
  await h.command("--stop");
  evaluated.resolve(Result.succeed({ complete: true, feedback: "passed" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(h.setWidget).toHaveBeenCalledWith("task-goal-stream", undefined);
});

async function publishChecklist({ config }: GoalChecker.T) {
  config.onUpdate?.({
    phase: "planning",
    text: "Inspecting the repository…",
    type: "text",
  });
  config.onUpdate?.({
    phase: "planning",
    text: "# Checklist\n- [ ] Run integration tests",
    type: "checklist",
  });

  return Result.succeed(undefined);
}
it("initializes a goal checker before starting and uses its independent decision", async () => {
  const checker = createChecker();
  vi.mocked(checker.initialize).mockImplementation(publishChecklist);
  vi.mocked(checker.evaluate)
    .mockResolvedValueOnce(
      Result.succeed({
        complete: false,
        feedback: "The integration test still fails.",
      }),
    )
    .mockResolvedValueOnce(
      Result.succeed({ complete: true, feedback: "All checks pass." }),
    );
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });

  await harness.command('--goal "implement checkout"');
  expect(checker.initialize).toHaveBeenCalledBefore(harness.sendUserMessage);
  expect(checker.evaluate).not.toHaveBeenCalled();
  expect(checker.dispose).not.toHaveBeenCalled();
  expect(harness.appendEntry).toHaveBeenCalledWith(
    "task-implementer-boundary",
    {
      edge: "start",
      kind: "work",
    },
  );
  expect(harness.setWidget).toHaveBeenCalledWith(
    "task-goal-stream",
    expect.any(Function),
  );
  expect(harness.setWidget).toHaveBeenCalledWith(
    "task-input-route",
    [expect.stringContaining("You → Goal update · queued for the planner")],
    { placement: "belowEditor" },
  );
  expect(harness.setWidget).toHaveBeenCalledWith(
    "task-input-route",
    [expect.stringContaining("You → Implementer · main Pi conversation")],
    { placement: "belowEditor" },
  );
  const widget = harness.setWidget.mock.calls[0]?.[1](
    { mode: "fullscreen", requestRender: vi.fn(), terminal: { rows: 40 } },
    harness.context.ui.theme,
  );
  expect(widget.render(120)).toEqual([]);
  expect(renderTaskMode(harness)).toContain("Implementing · attempt 1");
  expect(widget.handleMouse({ type: "wheel", wheelDelta: -3 })).toBeUndefined();
  await harness.emit("tool_execution_start", { toolName: "read" });
  expect(widget.render(120)).toEqual([]);
  vi.mocked(checker.create).mock.calls[0]?.[0].onUpdate?.({
    phase: "evaluation",
    text: "stale evaluator event",
    type: "text",
  });

  await harness.command("--evaluator");
  expect(widget.render(120)).toHaveLength(28);
  expect(widget.render(120)[0]).toContain("Wheel");
  expect(widget.render(120).join("\n")).toContain("Run integration tests");
  expect(widget.render(120).join("\n")).not.toContain("stale evaluator event");
  expect(widget.handleMouse({ type: "wheel", wheelDelta: -3 })).toEqual({
    handled: true,
  });
  expect(widget.render(120)[0]).toContain("History");
  expect(widget.handleMouse({ type: "wheel", wheelDelta: 3 })).toEqual({
    handled: true,
  });
  expect(widget.render(120)[0]).toContain("Evaluator idle · last run");

  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledTimes(1);
  expect(widget.render(120)).toEqual([]);
  expect(renderTaskMode(harness)).toContain("Waiting 1s before attempt 2");
  expect(renderTaskMode(harness)).toContain("▸ Evaluator");
  expect(harness.appendEntry).toHaveBeenCalledWith(
    "task-implementer-boundary",
    {
      edge: "end",
      kind: "work",
    },
  );
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(renderTaskMode(harness)).toContain("Implementing · attempt 2");
  expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
    expect.stringContaining("The integration test still fails."),
  );

  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledTimes(2);
  expect(checker.dispose).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(0);
  expect(harness.notify).toHaveBeenLastCalledWith(
    "Task goal: independently verified after 2 run(s)",
    "info",
  );
  expect(harness.setWidget).toHaveBeenCalledWith("task-input-route", undefined);
});

it("backs off exponentially up to 60 seconds and keeps continuing", async () => {
  const checker = createChecker();
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });
  await harness.command('--goal "fix tests"');

  for (const [index, delay] of [
    1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000,
  ].entries()) {
    await harness.emit("agent_settled", { aborted: false });
    expect(renderTaskMode(harness)).toContain(
      `Waiting ${delay / 1000}s before attempt ${index + 2}`,
    );
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(harness.sendUserMessage).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.sendUserMessage).toHaveBeenCalledTimes(index + 2);
    expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
      expect.stringContaining("Tests still fail."),
    );
  }
  await harness.emit("session_shutdown");
});

it.each(["stop", "session_shutdown"])(
  "cancels pending retries on %s",
  async (event) => {
    const checker = createChecker();
    const harness = createHarness({
      goalChecker: checker,
      launchArgs: [],
    });
    await harness.command('--goal "fix tests"');
    await harness.emit("agent_settled", { aborted: false });
    if (event === "stop") await harness.command("--stop");
    else await harness.emit("session_shutdown");
    await vi.advanceTimersByTimeAsync(60000);
    expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
    expect(checker.dispose).toHaveBeenCalledOnce();
    expect([...harness.records.values()][0]?.status).toBe("paused");
  },
);

it("ignores extension input and duplicate settled events during backoff", async () => {
  const checker = createChecker();
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });
  await harness.command('--goal "fix tests"');
  await harness.emit("input", { source: "extension" });
  await harness.emit("agent_settled", { aborted: false });
  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(2);
  await harness.emit("session_shutdown");
});

it("stops an active evaluation without scheduling a retry", async () => {
  const checker = createChecker();
  vi.mocked(checker.evaluate).mockImplementation((_checker, signal) =>
    afterAbort(
      signal,
      Result.succeed({ complete: false, feedback: "Cancelled" }),
    ),
  );
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });
  await harness.command('--goal "fix tests"');
  const settling = harness.emit("agent_settled", { aborted: false });
  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).toHaveBeenCalledOnce();
  await harness.command("--stop");
  await settling;
  await vi.advanceTimersByTimeAsync(60000);
  expect(vi.mocked(checker.evaluate).mock.calls[0][1].aborted).toBe(true);
  expect(harness.notify).toHaveBeenCalledWith(
    expect.stringContaining("Task goal: paused; resume with /task --resume "),
    "info",
  );
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
});

it("does not evaluate an unrelated settled event during planning", async () => {
  const checker = createChecker();
  const planning = Promise.withResolvers<void>();
  vi.mocked(checker.initialize).mockImplementation(() =>
    planning.promise.then(planningFinished),
  );
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });
  const starting = harness.command('--goal "fix tests"');
  await vi.advanceTimersByTimeAsync(0);
  await harness.emit("agent_settled", { aborted: false });
  expect(checker.evaluate).not.toHaveBeenCalled();
  await harness.command("--stop");
  planning.resolve();
  await starting;
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
});

it("starts a replacement task with fresh backoff and cancels the old retry", async () => {
  const harness = createHarness({
    goalChecker: createChecker(),
    launchArgs: [],
  });
  await harness.command('--goal "old goal"');
  await harness.emit("agent_settled", { aborted: false });
  await harness.command("--stop");
  await harness.command('--goal "new goal"');
  await harness.emit("agent_settled", { aborted: false });
  await vi.advanceTimersByTimeAsync(1000);
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(3);
  expect(harness.sendUserMessage).toHaveBeenLastCalledWith(
    expect.stringContaining("new goal"),
  );
  await harness.emit("session_shutdown");
});

it("stops on an aborted agent run", async () => {
  const checker = createChecker();
  const harness = createHarness({
    goalChecker: checker,
    launchArgs: [],
  });
  await harness.command('--goal "fix tests"');
  await harness.emit("agent_settled", { aborted: true });
  await vi.advanceTimersByTimeAsync(60000);
  expect(checker.evaluate).not.toHaveBeenCalled();
  expect(checker.dispose).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
});

it("retries failed evaluations without another implementing run", async () => {
  const checker = createChecker();
  vi.mocked(checker.evaluate)
    .mockResolvedValueOnce(Result.fail(new Error("checker exited")))
    .mockResolvedValueOnce(Result.fail(new Error("checker timed out")))
    .mockResolvedValueOnce(
      Result.succeed({ complete: true, feedback: "Verified." }),
    );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests"');
  await harness.emit("agent_settled", { aborted: false });
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
  expect(renderTaskMode(harness)).toContain("Verification retry in 1s");
  await vi.advanceTimersByTimeAsync(1000);
  expect(checker.evaluate).toHaveBeenCalledTimes(2);
  expect(renderTaskMode(harness)).toContain("Verification retry in 2s");
  await vi.advanceTimersByTimeAsync(2000);
  expect(checker.evaluate).toHaveBeenCalledTimes(3);
  expect(harness.sendUserMessage).toHaveBeenCalledTimes(1);
  expect(harness.notify).toHaveBeenLastCalledWith(
    "Task goal: independently verified after 1 run(s)",
    "info",
  );
  expect(checker.dispose).toHaveBeenCalledOnce();
});

it("retries planning failures before sending work to the implementing agent", async () => {
  const checker = createChecker();
  vi.mocked(checker.initialize)
    .mockResolvedValueOnce(Result.fail(new Error("planner exited")))
    .mockResolvedValueOnce(Result.succeed(undefined));
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests"');
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
  expect(renderTaskMode(harness)).toContain("Verification retry in 1s");
  await vi.advanceTimersByTimeAsync(1000);
  expect(checker.initialize).toHaveBeenCalledTimes(2);
  expect(checker.create).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("fix tests"),
  );
  await harness.emit("session_shutdown");
});

it("retries checker creation and cancels a pending retry on user input", async () => {
  const checker = createChecker();
  vi.mocked(checker.create)
    .mockResolvedValueOnce(Result.fail(new Error("spawn failed")))
    .mockImplementation(async (config) =>
      Result.succeed(createCheckerValue(config)),
    );
  const harness = createHarness({ goalChecker: checker, launchArgs: [] });
  await harness.command('--goal "fix tests"');
  await harness.command("--stop");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(checker.create).toHaveBeenCalledOnce();
  expect(harness.sendUserMessage).not.toHaveBeenCalled();
});
