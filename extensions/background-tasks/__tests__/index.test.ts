import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  SessionManager,
  SettingsManager,
  type AgentSessionRuntime,
  type CreateAgentSessionRuntimeFactory,
  type ExtensionUIContext,
  type ExtensionContext,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import {
  matchesKey,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import backgroundTasks from "../src/index.js";

let cwd: string;
let runtime: AgentSessionRuntime | undefined;
const errors: unknown[] = [];
const setWidget = vi.fn<ExtensionUIContext["setWidget"]>();
const confirm = vi.fn<ExtensionUIContext["confirm"]>();
const custom = vi.fn<ExtensionUIContext["custom"]>();
const notify = vi.fn<ExtensionUIContext["notify"]>();
const ui = new Proxy(
  {
    confirm,
    custom,
    notify,
    setStatus: () => {},
    setWidget,
    theme: {
      bold: (text: string) => text,
      fg: (_: string, text: string) => text,
    },
  },
  {
    get: (obj, key) => (key in obj ? obj[key as keyof typeof obj] : () => {}),
  },
) as unknown as ExtensionUIContext;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "background-session-"));
  errors.length = 0;
  vi.resetAllMocks();
});
afterEach(async () => {
  await runtime?.dispose();
  runtime = undefined;
  await rm(cwd, { force: true, recursive: true });
  expect(errors).toEqual([]);
});
async function harness(
  mode: ExtensionContext["mode"] = "rpc",
  extra?: ExtensionFactory,
) {
  const faux = fauxProvider();
  const factory: CreateAgentSessionRuntimeFactory = async ({
    cwd,
    sessionManager,
    sessionStartEvent,
  }) => {
    const services = await createAgentSessionServices({
      agentDir: join(cwd, "agent"),
      cwd,
      resourceLoaderOptions: {
        extensionFactories: [
          (pi) => pi.registerProvider(faux.provider),
          backgroundTasks,
          ...(extra ? [extra] : []),
        ],
        noContextFiles: true,
        noExtensions: true,
        noPromptTemplates: true,
        noSkills: true,
        noThemes: true,
      },
      settingsManager: SettingsManager.inMemory({
        compaction: { enabled: false },
        retry: { enabled: false },
      }),
    });
    return {
      ...(await createAgentSessionFromServices({
        model: faux.getModel(),
        services,
        sessionManager,
        sessionStartEvent,
      })),
      diagnostics: services.diagnostics,
      services,
    };
  };
  const host = await createAgentSessionRuntime(factory, {
    agentDir: join(cwd, "agent"),
    cwd,
    sessionManager: SessionManager.inMemory(cwd),
  });
  runtime = host;
  const bind = () =>
    host.session.bindExtensions({
      mode,
      onError: (error) => errors.push(error),
      uiContext: ui,
    });
  host.setRebindSession(bind);
  await bind();
  const session = host.session;
  const notices = () =>
    session.sessionManager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "custom_message" &&
          entry.customType === "background-tasks",
      );
  const start = async (command: string, progress = false) => {
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("background_tasks", { command, progress }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("I started it."),
      fauxAssistantMessage("The job finished."),
    ]);
    await session.prompt("Start a job.");
  };
  const toggle = (key: "ctrl+alt+w" | "f8" = "ctrl+alt+w") => {
    const runner = session.extensionRunner;
    return runner.getShortcuts({}).get(key)!.handler(runner.createContext());
  };
  return { faux, host, notices, session, start, toggle };
}
function mountTui() {
  const factory = setWidget.mock.calls.find(
    ([key, value]) => key === "background-tasks" && typeof value === "function",
  )?.[1];
  if (typeof factory !== "function")
    throw new Error("Worker widget not installed");
  const terminal = { rows: 30 };
  const requestRender = vi.fn();
  const tui = {
    mode: "fullscreen",
    requestRender,
    terminal,
  } as unknown as Parameters<typeof factory>[0];
  const widget = factory(tui, ui.theme);
  const closed = vi.fn();
  let panel: Component | undefined;
  custom.mockImplementation(
    (factory) =>
      new Promise((resolve, reject) => {
        const keys = {
          matches: (data: string, action: string) =>
            action === "tui.select.cancel" && matchesKey(data, "escape"),
        } as Parameters<typeof factory>[2];
        void Promise.resolve(
          factory(tui, ui.theme, keys, (value) => {
            closed();
            panel = undefined;
            resolve(value);
          }),
        ).then((value) => {
          panel = value;
        }, reject);
      }),
  );
  return { closed, panel: () => panel, requestRender, terminal, widget };
}
function mouse(
  x: number,
  y: number,
  type: TuiMouseEvent["type"] = "click",
  button: TuiMouseEvent["button"] = "left",
  width = 100,
): TuiMouseEvent {
  return {
    alt: false,
    button,
    ctrl: false,
    height: 30,
    screenX: x,
    screenY: y,
    shift: false,
    type,
    width,
    x,
    y,
  };
}
async function childPid() {
  let pid = 0;
  await vi.waitFor(async () => {
    pid = Number(await readFile(join(cwd, "pid"), "utf8"));
    expect(pid).toBeGreaterThan(0);
  });
  return pid;
}

describe.skipIf(process.platform === "win32")(
  "background-tasks with Pi",
  () => {
    it("returns immediately, leaves Pi available, and wakes exactly once", async () => {
      const { session, faux, start, notices } = await harness();
      expect(session.systemPrompt).toContain(
        "Pi will wake you with the result",
      );
      await start(
        "while [ ! -e release ]; do sleep 0.02; done; printf 'work done'; exit 7",
      );
      expect(notices()).toHaveLength(0);
      await session.prompt("Another request while that runs.");
      expect(faux.state.callCount).toBe(3);
      faux.setResponses([fauxAssistantMessage("Finished.")]);
      await writeFile(join(cwd, "release"), "");
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await session.waitForIdle();
      expect(notices()[0]).toMatchObject({
        content: expect.stringMatching(/exit code 7[\s\S]*work done/),
      });
      expect(faux.state.callCount).toBe(4);
    });
    it("lists and cancels through the model tool", async () => {
      const { session, start, notices, faux } = await harness();
      await start("printf '%s' \"$$\" > pid; exec sleep 60", true);
      const pid = await childPid();
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall("background_tasks", {}), {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage(
          fauxToolCall("background_tasks", { cancel: "b1" }),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Cancellation requested."),
        fauxAssistantMessage("Stopped."),
      ]);
      await session.prompt("List and cancel.");
      const results = session.messages.filter(
        (message) => message.role === "toolResult",
      );
      expect(results.at(-2)?.content).toEqual([
        { text: expect.stringContaining("b1 [running"), type: "text" },
      ]);
      expect(results.at(-1)?.content).toEqual([
        { text: "Cancellation requested for b1.", type: "text" },
      ]);
      await vi.waitFor(() =>
        expect(notices()[0]).toMatchObject({
          content: expect.stringContaining("b1 cancelled"),
        }),
      );
      await session.waitForIdle();
      expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    });
    it("shows live stdout/stderr and completed output without model progress messages", async () => {
      const { session, start, faux, notices, toggle } = await harness();
      await start(
        "printf 'first output'; printf 'error output' >&2; while [ ! -e release ]; do sleep 0.02; done; printf ' finished'",
      );
      await toggle();
      await vi.waitFor(() =>
        expect(setWidget.mock.calls.at(-1)?.[1]).toEqual(
          expect.arrayContaining(["first output"]),
        ),
      );
      expect(faux.state.callCount).toBe(2);
      expect(notices()).toHaveLength(0);
      await session.prompt("/background-tasks stream");
      expect(setWidget.mock.calls.at(-1)?.[1]).toEqual(
        expect.arrayContaining(["error output"]),
      );
      await session.prompt("/background-tasks stream");
      await writeFile(join(cwd, "release"), "");
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await session.waitForIdle();
      expect(setWidget.mock.calls.at(-1)?.[1]).toEqual(
        expect.arrayContaining(["first output finished"]),
      );
      expect(faux.state.callCount).toBe(3); // Drawer does not defer completion.
    });
    it("toggles a right-edge drawer and preserves live streams and keyboard controls", async () => {
      const { session, start, faux, toggle, host } = await harness("tui");
      const tui = mountTui();
      await start("printf 'worker one'; exec sleep 60");
      await start(
        "printf 'worker two'; printf 'error stream' >&2; exec sleep 60",
      );
      await toggle("f8");
      expect(custom.mock.calls[0]?.[1]).toMatchObject({
        overlay: true,
        overlayOptions: {
          anchor: "top-right",
          maxHeight: "100%",
          width: "45%",
        },
      });
      const lines = (width = 45) => tui.panel()?.render(width) ?? [];
      const text = () => lines().join("\n");
      await vi.waitFor(() => expect(text()).toContain("\n│ worker two "));
      expect(lines()[0]).toMatch(/^│ Background workers.*\[×\]$/);
      expect(lines()).toHaveLength(30);
      tui.terminal.rows = 18;
      for (const width of [1, 4, 5, 20, 100]) {
        expect(lines(width)).toHaveLength(18);
        expect(lines(width).every((line) => visibleWidth(line) === width)).toBe(
          true,
        );
      }
      tui.panel()!.handleInput?.("\x1b[D");
      expect(text()).toContain("\n│ worker one ");
      tui.panel()!.handleInput?.("\x1b[C");
      tui.panel()!.handleInput?.("\t");
      expect(text()).toContain("\n│ error stream ");
      const previous = tui.requestRender.mock.calls.length;
      await vi.waitFor(() =>
        expect(tui.requestRender.mock.calls.length).toBeGreaterThan(previous),
      );
      expect(faux.state.callCount).toBe(4);
      tui.panel()!.handleInput?.("\x1b");
      expect(tui.closed).toHaveBeenCalledTimes(1);
      await session.prompt("/background-tasks");
      expect(custom).toHaveBeenCalledTimes(2);
      await toggle();
      expect(tui.closed).toHaveBeenCalledTimes(2);
      await toggle();
      await host.dispose();
      runtime = undefined;
      expect(tui.closed).toHaveBeenCalledTimes(3);
    });
    it("opens the clicked worker directly and can still open it after completion", async () => {
      const { start, faux, notices, session } = await harness("tui");
      const { widget, panel, closed } = mountTui();
      await start(
        "printf 'worker one'; while [ ! -e release ]; do sleep 0.02; done; printf ' finished'",
      );
      await start("printf 'worker two'; exec sleep 60");
      const list = () => widget.render(100);
      const click = (x: number, y: number) => {
        widget.handleMouse?.(mouse(x, y, "press"));
        return widget.handleMouse?.(mouse(x, y));
      };
      expect(list()[0]).toContain("Click worker");
      expect(list()[1]).toContain("b1");
      expect(list()[2]).toContain("b2");
      click(2, 0); // Heading is not a worker.
      click(99, 2); // Empty space to the right of the shorter row.
      widget.handleMouse?.(mouse(2, 1, "click", "right"));
      expect(custom).not.toHaveBeenCalled();
      expect(click(2, 1)).toMatchObject({ handled: true });
      const text = () => panel()?.render(45).join("\n") ?? "";
      await vi.waitFor(() => expect(text()).toContain("\n│ worker one "));
      expect(click(2, 2)).toMatchObject({ handled: true });
      expect(text()).toContain("\n│ worker two ");
      expect(custom).toHaveBeenCalledTimes(1);
      expect(faux.state.callCount).toBe(4);
      // Completion moves b1 down the list. Finish the click on the worker
      // that was pressed, not the worker that takes its row.
      widget.handleMouse?.(mouse(2, 1, "press"));
      faux.setResponses([fauxAssistantMessage("Finished.")]);
      await writeFile(join(cwd, "release"), "");
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await session.waitForIdle();
      expect(list()[2]).toMatch(/b1\s+finished/);
      widget.handleMouse?.(mouse(2, 1));
      expect(text()).toContain("\n│ worker one finished ");
      expect(closed).not.toHaveBeenCalled();
      panel()?.handleMouse?.(mouse(44, 0, "press", "left", 45));
      panel()?.handleMouse?.(mouse(44, 0, "click", "left", 45));
      expect(closed).toHaveBeenCalledTimes(1);
      expect(list()[2]).toMatch(/b1\s+finished/);
      click(2, 2);
      await vi.waitFor(() =>
        expect(text()).toContain("\n│ worker one finished "),
      );
      expect(faux.state.callCount).toBe(5);
    });
    it("requires human confirmation and ignores a completed selection", async () => {
      const { session, start, notices } = await harness();
      await start(
        "printf '%s' \"$$\" > pid; while [ ! -e release ]; do sleep 0.02; done",
      );
      const pid = await childPid();
      confirm.mockResolvedValueOnce(false);
      await session.prompt("/background-tasks cancel b1");
      expect(() => process.kill(pid, 0)).not.toThrow();
      confirm.mockImplementationOnce(async () => {
        await writeFile(join(cwd, "release"), "");
        await vi.waitFor(() =>
          expect(() => process.kill(pid, 0)).toThrow("ESRCH"),
        );
        expect(notices()).toHaveLength(0);
        return true;
      });
      await session.prompt("/background-tasks cancel b1");
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await session.waitForIdle();
      expect(notify).not.toHaveBeenCalled();
    });
    it("holds completion until a busy foreground run settles", async () => {
      let unblock!: () => void;
      const hold = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      let entered = false;
      const { session, start, notices } = await harness("rpc", (pi) => {
        pi.on("before_agent_start", async (event) => {
          if (event.messageType === "user" && event.prompt === "hold") {
            entered = true;
            await hold;
          }
        });
      });
      await start(
        "printf '%s' \"$$\" > pid; while [ ! -e release ]; do sleep 0.02; done",
      );
      const pid = await childPid();
      const foreground = session.prompt("hold");
      try {
        await vi.waitFor(() => expect(entered).toBe(true));
        await writeFile(join(cwd, "release"), "");
        await vi.waitFor(() =>
          expect(() => process.kill(pid, 0)).toThrow("ESRCH"),
        );
        expect(notices()).toHaveLength(0);
      } finally {
        unblock();
        await foreground;
      }
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await session.waitForIdle();
    });
    it.each(["reload", "tree", "new", "quit"] as const)(
      "reaps jobs on %s without stale notices",
      async (operation) => {
        const { session, host, start, notices, faux } = await harness();
        await start("printf '%s' \"$$\" > pid; exec sleep 60");
        const pid = await childPid();
        if (operation === "reload") {
          await session.reload();
          expect(session.getActiveToolNames()).toContain("background_tasks");
        }
        if (operation === "new")
          expect((await host.newSession()).cancelled).toBe(false);
        if (operation === "quit") {
          await host.dispose();
          runtime = undefined;
        }
        if (operation === "tree") {
          const user = session.sessionManager
            .getBranch()
            .find(
              (entry) =>
                entry.type === "message" && entry.message.role === "user",
            );
          expect(await session.navigateTree(user!.id)).toMatchObject({
            cancelled: false,
          });
        }
        expect(() => process.kill(pid, 0)).toThrow("ESRCH");
        expect(notices()).toHaveLength(0);
        expect(faux.state.callCount).toBe(2);
      },
    );
    it("reports validation as a tool error without launching work", async () => {
      const { session, faux, notices } = await harness();
      faux.setResponses([
        fauxAssistantMessage(
          fauxToolCall("background_tasks", { command: " " }),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Invalid command."),
      ]);
      await session.prompt("Try an invalid launch.");
      expect(
        session.messages.find((message) => message.role === "toolResult"),
      ).toMatchObject({
        content: [{ text: "Specify a non-empty command", type: "text" }],
        isError: true,
      });
      expect(notices()).toHaveLength(0);
    });
    it("still reaps workers if the widget host throws", async () => {
      const { host, start } = await harness();
      setWidget.mockImplementation(() => {
        throw new Error("disposed widget");
      });
      await start("printf '%s' \"$$\" > pid; exec sleep 60");
      const pid = await childPid();
      await host.dispose();
      runtime = undefined;
      expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    });
    it.each(["print", "json"] as const)(
      "does not expose jobs in %s mode",
      async (mode) => {
        const { session } = await harness(mode);
        expect(session.getActiveToolNames()).not.toContain("background_tasks");
      },
    );
  },
);
