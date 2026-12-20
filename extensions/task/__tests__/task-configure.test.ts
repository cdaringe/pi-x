import {
  getKeybindings,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import * as Configure from "../src/task-configure.js";
import * as Settings from "../src/task-settings.js";
import * as Row from "../src/task-mode-row.js";
import * as Task from "../src/task.js";

const theme = {
  fg: (_color: string, text: string) => text,
  style: vi.fn((text: string, _options: unknown) => text),
};
const mouse = (x: number, y: number, type = "click") =>
  ({ button: "left", height: 24, type, width: 80, x, y }) as TuiMouseEvent;
function harness(oracleCommand = "") {
  const controller = new AbortController();
  const terminal = { rows: 24 };
  const tui = { requestRender: vi.fn(), terminal };
  let component: Component & { dispose?(): void };
  const apply = vi.fn<Parameters<typeof Configure.open>[0]["apply"]>(
    () => undefined,
  );
  const custom = vi.fn(
    (factory: (...args: any[]) => typeof component, _options?: unknown) =>
      new Promise<void>((resolve) => {
        component = factory(tui, theme, getKeybindings(), () => {
          component.dispose?.();
          resolve();
        });
      }),
  );
  const ctx = { mode: "tui", ui: { custom } } as unknown as ExtensionContext;
  const pending = Configure.open({
    apply,
    ctx,
    initial: {
      checker: "test/a",
      implementer: "test/a",
      oracleCommand,
      prompt: "Original task",
      settings: Settings.defaults,
    },
    models: ["test/a", "test/b"],
    signal: controller.signal,
  });
  return {
    apply,
    component: component!,
    controller,
    custom,
    pending,
    terminal,
  };
}
const key = (h: ReturnType<typeof harness>, data: string) =>
  h.component.handleInput!(data);
const down = (h: ReturnType<typeof harness>, count: number) => {
  for (let i = 0; i < count; i++) key(h, "\u001b[B");
};

it("opens a right drawer, edits a model, and commits only on Apply", async () => {
  const h = harness();
  expect(h.custom.mock.calls[0][1]).toMatchObject({
    overlay: true,
    overlayOptions: { anchor: "top-right", maxHeight: "100%" },
  });
  expect(h.component.render(80).join("\n")).toContain("Task configuration");
  down(h, 2);
  key(h, "\r"); // implementer picker
  key(h, "b");
  key(h, "\r");
  expect(h.apply).not.toHaveBeenCalled();
  expect(h.component.render(80).join("\n")).toMatch(
    /Implementer model {2,}test\/b/,
  );
  down(h, 5);
  key(h, "\r");
  await h.pending;
  expect(h.apply).toHaveBeenCalledWith({
    checker: "test/a",
    implementer: "test/b",
    oracleCommand: "",
    prompt: "Original task",
    settings: Settings.defaults,
  });
});

it("edits numeric limits and retains the drawer on a save failure", async () => {
  const h = harness();
  down(h, 4);
  key(h, "\r");
  key(h, "2");
  key(h, "\r");
  down(h, 3);
  h.apply.mockReturnValueOnce("disk full");
  key(h, "\r");
  expect(h.component.render(80).join("\n")).toContain("disk full");
  expect(h.apply.mock.calls[0][0].settings.checkerTimeoutMs).toBe(120_000);
  key(h, "\r");
  await h.pending;
});

it("supports mouse selection, resize, cancel, and task abort without applying", async () => {
  const h = harness();
  h.component.render(80);
  h.component.handleMouse!(mouse(5, 6));
  expect(h.component.render(80).join("\n")).toContain("Filter:");
  for (const rows of [8, 24, 40]) {
    h.terminal.rows = rows;
    for (const width of [1, 12, 48, 100]) {
      const lines = h.component.render(width);
      expect(lines.length).toBe(rows);
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
  }
  h.controller.abort();
  await h.pending;
  expect(h.apply).not.toHaveBeenCalled();
  const cancelled = harness();
  key(cancelled, "\u001b");
  await cancelled.pending;
  expect(cancelled.apply).not.toHaveBeenCalled();
});

it("renders a task-mode row with a gear hit target and command fallback", () => {
  const configure = vi.fn();
  let expanded = false;
  const toggleEvaluator = vi.fn(() => {
    expanded = !expanded;
  });
  const setWidget = vi.fn();
  const ctx = {
    hasUI: true,
    mode: "tui",
    ui: { setWidget },
  } as unknown as ExtensionContext;
  Row.show(ctx, Task.create({ prompt: "fix checkout" }), configure, {
    isExpanded: () => expanded,
    toggleEvaluator,
  });
  const component: Component = setWidget.mock.calls[0][1]({}, theme);
  expect(component.render(80)[0]).toContain("taskmode ❯");
  expect(theme.style).toHaveBeenCalledWith(" taskmode ", {
    bold: true,
    fg: "accent",
    inverse: true,
  });
  expect(component.render(80)[0]).toContain("⚙");
  const collapsed = component.render(80)[0];
  expect(collapsed).toContain("▸ Evaluator");
  const evaluatorX = collapsed.indexOf("Evaluator");
  component.handleMouse!(mouse(evaluatorX, 0, "press"));
  component.handleMouse!(mouse(evaluatorX, 0, "release"));
  component.handleMouse!(mouse(evaluatorX, 0));
  expect(toggleEvaluator).toHaveBeenCalledTimes(1);
  expect(component.render(80)[0]).toContain("▾ Evaluator");
  expect(configure).not.toHaveBeenCalled();
  component.handleMouse!(mouse(evaluatorX, 0));
  expect(component.render(80)[0]).toContain("▸ Evaluator");
  component.handleMouse!(mouse(1, 0));
  expect(configure).not.toHaveBeenCalled();
  component.handleMouse!(mouse(79, 0, "press"));
  component.handleMouse!(mouse(79, 0, "click"));
  expect(configure).toHaveBeenCalledTimes(1);
  for (const width of [1, 10, 24])
    expect(visibleWidth(component.render(width)[0])).toBeLessThanOrEqual(width);
  Row.show(ctx, Task.work(Task.create({ prompt: "fix checkout" })), configure);
  const working = setWidget.mock.calls.at(-1)![1]({}, theme) as Component;
  expect(working.render(120)[0]).toContain("Implementing · attempt 1");
  Row.clear(ctx);
  expect(setWidget).toHaveBeenLastCalledWith("task-mode", undefined);
});

it("aligns labels and values in columns and shows only the current method's settings", async () => {
  const evaluator = harness();
  const oracle = harness("npm test");
  for (const width of [48, 80]) {
    for (const h of [evaluator, oracle]) {
      const lines = h.component.render(width);
      const row = (label: string) =>
        lines.find((line) => line.includes(label)) ?? "";
      const col = row("Task prompt").indexOf("Original task");
      expect(col).toBeGreaterThan(4);
      expect(row("Implementer model").indexOf("test/a")).toBe(col);
      expect(row("Verify timeout (minutes)").indexOf("10")).toBe(col);
      if (h === oracle) {
        expect(row("Verification method").indexOf("Oracle")).toBe(col);
        expect(row("Oracle command").indexOf("npm test")).toBe(col);
        expect(row("Checker model")).toBe("");
        expect(row("Evidence requests")).toBe("");
      } else {
        expect(row("Verification method").indexOf("Evaluator")).toBe(col);
        expect(row("Checker model").indexOf("test/a")).toBe(col);
        expect(row("Evidence requests").indexOf("5")).toBe(col);
        expect(row("Oracle command")).toBe("");
      }
    }
  }
  for (const h of [evaluator, oracle]) {
    key(h, "\u001b");
    await h.pending;
  }
});

it("accepts multiline drafts with Enter and switches to oracle only with a command", async () => {
  const h = harness();
  key(h, "\r");
  key(h, "\u0001"); // home
  key(h, "\u000b"); // kill line
  key(h, "new goal");
  key(h, "\u001b[13;2u"); // Shift+Enter inserts a newline.
  key(h, "second line");
  key(h, "\r");
  down(h, 1); // verification method
  const chooseOracle = () => {
    key(h, "\r");
    down(h, 1);
    key(h, "\r");
  };
  chooseOracle();
  key(h, "\r");
  expect(h.component.render(80).join("\n")).toContain(
    "Oracle command cannot be empty.",
  );
  key(h, "\u001b");
  expect(h.component.render(80).join("\n")).toContain("Checker model");
  chooseOracle();
  key(h, "npm test");
  key(h, "\r");
  expect(h.apply).not.toHaveBeenCalled();
  expect(h.component.render(80).join("\n")).not.toContain("Checker model");
  down(h, 5);
  key(h, "\r");
  await h.pending;
  expect(h.apply.mock.calls[0][0]).toMatchObject({
    oracleCommand: "npm test",
    prompt: "new goal\nsecond line",
  });
});

it("can edit the oracle command and return to evaluator settings without losing their values", async () => {
  const h = harness("npm test");
  down(h, 2);
  key(h, "\r");
  key(h, "\u0001");
  key(h, "\u000b");
  key(h, "pnpm test");
  key(h, "\r");
  expect(h.component.render(80).join("\n")).toMatch(
    /Oracle command {2,}pnpm test/,
  );
  key(h, "\u001b[A"); // verification method
  key(h, "\r");
  key(h, "\u001b[A"); // independent evaluator
  key(h, "\r");
  expect(h.component.render(80).join("\n")).not.toContain("Oracle command");
  down(h, 6);
  key(h, "\r");
  await h.pending;
  expect(h.apply).toHaveBeenCalledExactlyOnceWith({
    checker: "test/a",
    implementer: "test/a",
    oracleCommand: "",
    prompt: "Original task",
    settings: Settings.defaults,
  });
});

it("rejects an empty prompt and lets Escape discard a prompt draft", async () => {
  const h = harness();
  key(h, "\r");
  key(h, "\u0001");
  key(h, "\u000b");
  key(h, "\r");
  expect(h.component.render(100).join("\n")).toContain(
    "Task prompt cannot be empty",
  );
  key(h, "\u001b");
  down(h, 7);
  key(h, "\r");
  await h.pending;
  expect(h.apply.mock.calls[0][0].prompt).toBe("Original task");
});

it("validates persisted settings rather than accepting unbounded or malformed values", () => {
  expect(Settings.isValid(Settings.defaults)).toBe(true);
  for (const checkerTimeoutMs of [0, -1, NaN, Infinity, "60000", 3_600_001])
    expect(Settings.isValid({ ...Settings.defaults, checkerTimeoutMs })).toBe(
      false,
    );
  expect(
    Settings.isValid({ ...Settings.defaults, maxEvidenceRequests: 0 }),
  ).toBe(true);
  expect(
    Settings.isValid({ ...Settings.defaults, maxEvidenceRequests: 21 }),
  ).toBe(false);
});
