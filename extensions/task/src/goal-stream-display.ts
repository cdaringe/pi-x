import {
  Markdown,
  type TUI,
  type TuiMouseEvent,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { MarkdownTheme } from "@earendil-works/pi-tui";
import type * as GoalChecker from "./goal-checker.js";

type Part = Readonly<{
  id?: string;
  text: string;
  type: "line" | "result" | "text";
}>;
export type Role = "none" | "implementer" | "evaluator" | "dialog";
type Theme = Pick<ExtensionContext["ui"]["theme"], "fg">;

export interface State {
  readonly active: Role;
  readonly checkerVisible: boolean;
  readonly frame: number;
  readonly history?: Readonly<{
    parts: readonly Part[];
    workerParts: readonly Part[];
  }>;
  readonly parts: readonly Part[];
  readonly phase: GoalChecker.Phase;
  readonly scroll: number;
  readonly workerParts: readonly Part[];
}

// Timer and render callback belong to the UI boundary; state transitions stay pure.
export interface T {
  animation?: ReturnType<typeof setInterval>;
  readonly ctx: ExtensionContext;
  requestRender?: () => void;
  state: State;
  timer?: ReturnType<typeof setTimeout>;
  viewportRows?: number;
}

const key = "task-goal-stream";
const frames = ["◐", "◓", "◑", "◒"];
const MAX_PARTS = 120;

export const createState = (): State => ({
  active: "none",
  checkerVisible: false,
  frame: 0,
  history: undefined,
  parts: [],
  phase: "planning",
  scroll: 0,
  workerParts: [],
});

function handleScroll(display: T, event: TuiMouseEvent) {
  if (event.type !== "wheel" || !event.wheelDelta) return;
  scroll(display, -event.wheelDelta);
  return { handled: true };
}

interface Viewport {
  theme: Theme;
  tui: TUI;
}

function renderWidget(
  display: T,
  { tui, theme, width }: Viewport & { width: number },
) {
  if (!display.state.checkerVisible) return [];
  display.viewportRows = Math.max(4, tui.terminal.rows - 12);
  return render({
    height: display.viewportRows,
    markdownTheme: getMarkdownTheme(),
    mouseWheel: tui.mode === "fullscreen",
    state: display.state,
    theme,
    width,
  });
}

function widget(display: T, { tui, theme }: Viewport) {
  display.requestRender = () => tui.requestRender();
  return {
    handleMouse: (event: TuiMouseEvent) => {
      if (!display.state.checkerVisible) return;
      if (event.y === 0 && event.button === "left") {
        if (event.type === "click") toggle(display);
        if (
          event.type === "press" ||
          event.type === "click" ||
          event.type === "release"
        )
          return { handled: true };
      }
      return handleScroll(display, event);
    },
    invalidate: () => undefined,
    render: (width: number) => renderWidget(display, { theme, tui, width }),
  };
}

export function create(ctx: ExtensionContext): T {
  const display: T = { ctx, state: createState() };
  if (ctx.mode === "tui")
    ctx.ui.setWidget(key, (tui, theme) => widget(display, { theme, tui }));
  return display;
}

function appendText(parts: readonly Part[], text: string): readonly Part[] {
  const last = parts.at(-1);
  return last?.type === "text"
    ? [
        ...parts.slice(0, -1),
        { text: (last.text + text).slice(-12000), type: "text" },
      ]
    : [...parts, { text: text.slice(-12000), type: "text" as const }].slice(
        -MAX_PARTS,
      );
}

function recordToolOutput(
  parts: readonly Part[],
  update: GoalChecker.Update,
): readonly Part[] {
  const part: Part = {
    ...(update.id ? { id: update.id } : {}),
    text: update.text,
    type: "result",
  };
  const index = update.id
    ? parts.findIndex((item) => item.id === update.id)
    : -1;
  return index < 0
    ? [...parts, part].slice(-MAX_PARTS)
    : parts.map((item, position) => (position === index ? part : item));
}

function updatedParts(
  parts: readonly Part[],
  update: GoalChecker.Update,
): readonly Part[] {
  const { text } = update;
  switch (update.type) {
    case "text":
      return appendText(parts, text);
    case "tool":
      return [...parts, { text: "→ " + text, type: "line" as const }].slice(
        -MAX_PARTS,
      );
    case "result":
      return recordToolOutput(parts, update);
    case "checklist":
      return [
        ...parts,
        { text: "Checklist:", type: "line" as const },
        { text, type: "text" as const },
      ].slice(-MAX_PARTS);
    case "status":
      return [...parts, { text: text + "…", type: "line" as const }].slice(
        -MAX_PARTS,
      );
  }
}

export function applyUpdate(state: State, update: GoalChecker.Update): State {
  const parts: readonly Part[] =
    update.phase === state.phase
      ? state.parts
      : [...state.parts, { text: "", type: "line" }];
  return { ...state, parts: updatedParts(parts, update), phase: update.phase };
}

export const focus = (state: State, active: Role): State => ({
  ...state,
  active,
  checkerVisible:
    state.checkerVisible && (active === "evaluator" || active === "dialog"),
  frame: 0,
  history: undefined,
  scroll: 0,
  workerParts:
    (active === "implementer" && state.active !== "implementer") ||
    (active === "dialog" && state.active !== "dialog")
      ? []
      : state.workerParts,
});

export const recordWorkerText = (state: State, text: string): State => ({
  ...state,
  workerParts: appendText(state.workerParts, text).slice(-MAX_PARTS),
});

const recordWorkerTool = (state: State, text: string): State => ({
  ...state,
  workerParts: [...state.workerParts, { text, type: "line" as const }].slice(
    -MAX_PARTS,
  ),
});

export function moveScroll(state: State, lines: number): State {
  const scroll = Math.max(0, state.scroll + lines);
  return {
    ...state,
    history: scroll
      ? (state.history ?? {
          parts: state.parts,
          workerParts: state.workerParts,
        })
      : undefined,
    scroll,
  };
}

const toggleEvaluator = (state: State): State => ({
  ...state,
  checkerVisible: !state.checkerVisible,
  // Reopening the pane starts at the live tail, not the old scroll position.
  history: undefined,
  scroll: 0,
});

function renderPart(
  part: Part,
  { width, markdownTheme }: { width: number; markdownTheme?: MarkdownTheme },
): string[] {
  const columns = Math.max(1, width);
  return part.type === "text" && markdownTheme
    ? new Markdown(part.text, 0, 0, markdownTheme).render(columns)
    : part.text.split("\n").flatMap((line) => wrapTextWithAnsi(line, columns));
}

function renderLines({
  height,
  markdownTheme,
  parts,
  scroll,
  width,
}: {
  height: number;
  markdownTheme?: MarkdownTheme;
  parts: readonly Part[];
  scroll: number;
  width: number;
}): string[] {
  const lines = parts.flatMap((part) =>
    renderPart(part, { markdownTheme, width }),
  );
  const end = Math.max(Math.min(height, lines.length), lines.length - scroll);
  return lines.slice(Math.max(0, end - height), end);
}

function renderPanel({
  active,
  height,
  markdownTheme,
  parts,
  state,
  theme,
  title,
  width,
}: {
  active: boolean;
  height: number;
  markdownTheme?: MarkdownTheme;
  parts: readonly Part[];
  state: State;
  theme: Theme;
  title: string;
  width: number;
}): string[] {
  if (height < 1) return [];
  const indicator = active ? `${frames[state.frame % frames.length]} ` : "○ ";
  const color = active
    ? title === "Implementer"
      ? "success"
      : "accent"
    : "muted";
  const heading = theme.fg(color, `${indicator}${title}`);
  const lines = renderLines({
    height: height - 1,
    markdownTheme,
    parts,
    scroll: state.scroll,
    width,
  });
  return Array.from({ length: height }, (_, index) =>
    index === 0 ? heading : (lines[index - 1] ?? ""),
  );
}

function renderColumns({
  height,
  markdownTheme,
  state,
  theme,
  width,
}: {
  height: number;
  markdownTheme?: MarkdownTheme;
  state: State;
  theme: Theme;
  width: number;
}): string[] {
  const divider = " │ ";
  const leftWidth = Math.floor((width - visibleWidth(divider)) / 2);
  const rightWidth = width - leftWidth - visibleWidth(divider);
  const left = renderPanel({
    active: true,
    height,
    markdownTheme,
    parts: state.history?.workerParts ?? state.workerParts,
    state,
    theme,
    title: "Implementer",
    width: leftWidth,
  });
  const right = renderPanel({
    active: false,
    height,
    markdownTheme,
    parts: state.history?.parts ?? state.parts,
    state,
    theme,
    title: "Evaluator",
    width: rightWidth,
  });
  return Array.from(
    { length: Math.max(left.length, right.length) },
    (_, index) =>
      `${truncateToWidth(left[index] ?? "", leftWidth, "", true)}${theme.fg("muted", divider)}${right[index] ?? ""}`,
  );
}

function renderDialog({
  heading,
  height,
  markdownTheme,
  state,
  theme,
  width,
}: Parameters<typeof renderColumns>[0] & { heading: string }): string[] {
  const layout = { height: height - 1, markdownTheme, state, theme, width };
  const leftHeight = Math.floor(layout.height / 2);
  return [
    heading,
    ...(width >= 72
      ? renderColumns(layout)
      : [
          ...renderPanel({
            ...layout,
            active: true,
            height: leftHeight,
            parts: state.history?.workerParts ?? state.workerParts,
            title: "Implementer",
          }),
          ...renderPanel({
            ...layout,
            active: false,
            height: layout.height - leftHeight,
            parts: state.history?.parts ?? state.parts,
            title: "Evaluator",
          }),
        ]),
  ];
}

export function render({
  height,
  markdownTheme,
  mouseWheel = false,
  toggleHint = "Ctrl+Alt+V",
  state,
  theme,
  width,
}: {
  height: number;
  markdownTheme?: MarkdownTheme;
  mouseWheel?: boolean;
  toggleHint?: string;
  state: State;
  theme: Theme;
  width: number;
}): string[] {
  if (!state.checkerVisible || width < 3 || height < 2) return [];

  const activity =
    state.active === "implementer" || state.active === "none"
      ? `Evaluator idle · ${state.scroll ? "History" : "last run"}`
      : state.scroll
        ? "History"
        : "Live";
  const heading = theme.fg(
    "muted",
    `${activity} · ${mouseWheel ? "Wheel / " : ""}Alt+PgUp/PgDn page · ${toggleHint} collapse`,
  );
  const dialog = state.active === "dialog";
  const title = dialog
    ? theme.fg(
        "muted",
        "Evidence exchange · Implementer answering · Evaluator waiting",
      )
    : heading;
  const padding = width >= 5 ? " " : "";
  const inner = width - 2 - 2 * padding.length;
  const layout = {
    height: height - 2,
    markdownTheme,
    state,
    theme,
    width: inner,
  };
  const body = dialog
    ? renderDialog({ ...layout, heading })
    : renderPanel({
        ...layout,
        active: state.active === "evaluator",
        parts: state.history?.parts ?? state.parts,
        title: "Evaluator",
      });
  const border = (text: string) => theme.fg("border", text);
  const side = border("│");
  const label = truncateToWidth(title, Math.max(0, width - 6), "…");
  const top = label ? `${border("─ ")}${label} ` : "";
  return [
    border("╭") + top + border("─".repeat(width - 2 - visibleWidth(top)) + "╮"),
    ...Array.from(
      { length: layout.height },
      (_, index) =>
        side +
        padding +
        truncateToWidth(body[index] ?? "", inner, "", true) +
        padding +
        side,
    ),
    border("╰" + "─".repeat(width - 2) + "╯"),
  ];
}

function tick(display: T): void {
  display.state = {
    ...display.state,
    frame: display.state.frame + 1,
  };
  display.requestRender?.();
}

function animate(display: T): void {
  clearInterval(display.animation);
  display.animation = undefined;
  if (
    display.ctx.mode !== "tui" ||
    !display.state.checkerVisible ||
    (display.state.active !== "evaluator" && display.state.active !== "dialog")
  )
    return;
  display.animation = setInterval(tick, 120, display);
  display.animation.unref?.();
}

export function flush(display: T): void {
  clearTimeout(display.timer);
  display.timer = undefined;
  if (!display.ctx.hasUI) return;
  if (display.ctx.mode === "tui") display.requestRender?.();
  else {
    const lines = render({
      height: 10,
      state: display.state,
      theme: display.ctx.ui.theme,
      toggleHint: "/task --evaluator",
      width: 80,
    });
    display.ctx.ui.setWidget(key, lines.length ? lines : undefined);
  }
}

export function showRole(display: T, role: Role): void {
  if (!display.ctx.hasUI || display.state.active === role) return;
  display.state = focus(display.state, role);
  animate(display);
  flush(display);
}

function scheduleFlush(display: T): void {
  if (!display.state.checkerVisible || display.timer) return;
  display.timer = setTimeout(flush, 40, display);
  display.timer.unref?.();
}

export function showWorkerText(display: T, text: string): void {
  if (!display.ctx.hasUI || display.state.active !== "dialog") return;
  display.state = recordWorkerText(display.state, text);
  scheduleFlush(display);
}

export function showWorkerTool(display: T, text: string): void {
  if (!display.ctx.hasUI || display.state.active !== "dialog") return;
  display.state = recordWorkerTool(display.state, text);
  scheduleFlush(display);
}

export function scroll(display: T, lines: number): void {
  if (!display.ctx.hasUI || !display.state.checkerVisible) return;
  display.state = moveScroll(display.state, lines);
  flush(display);
}

export function scrollPage(display: T, direction: "down" | "up"): void {
  const lines = Math.max(1, (display.viewportRows ?? 12) - 4);
  scroll(display, direction === "up" ? lines : -lines);
}

export function update(display: T, update: GoalChecker.Update): void {
  if (!display.ctx.hasUI) return;
  display.state = applyUpdate(display.state, update);
  if (update.type === "checklist" && display.state.checkerVisible)
    return flush(display);
  scheduleFlush(display);
}

export function toggle(display: T): void {
  if (!display.ctx.hasUI) return;
  display.state = toggleEvaluator(display.state);
  animate(display);
  flush(display);
}

export function clear(display: T): void {
  clearTimeout(display.timer);
  clearInterval(display.animation);
  display.timer = undefined;
  display.animation = undefined;
  if (display.ctx.hasUI) {
    display.ctx.ui.setWidget(key, undefined);
  }
}
