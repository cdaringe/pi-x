import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  matchesKey,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Result } from "@praha/byethrow";
import * as Failure from "./failure.js";
import * as Output from "./output.js";
import * as Tasks from "./tasks.js";

export interface State {
  readonly frozen?: string;
  readonly open: boolean;
  readonly scroll: number;
  readonly selected?: string;
  readonly stream: "stdout" | "stderr";
}
interface Panel {
  close?: () => void;
}
export interface T {
  readonly ctx: ExtensionContext;
  disposed: boolean;
  failure?: Failure.T;
  panel?: Panel;
  requestRender?: () => void;
  rows: number;
  state: State;
  readonly tasks: Tasks.T;
  timer?: NodeJS.Timeout;
}
const key = "background-tasks";
const streamHeaderRows = 4;
export const shortcuts = ["f8", "ctrl+alt+w"] as const;
export const createState = (): State => ({
  open: false,
  scroll: 0,
  stream: "stdout",
});
export const selected = (
  state: State,
  entries: readonly Tasks.Entry[],
): Tasks.Entry | undefined =>
  entries.find((entry) => entry.id === state.selected) ?? entries.at(-1);
export function move(
  state: State,
  entries: readonly Tasks.Entry[],
  direction: number,
): State {
  const index = entries.findIndex(
    (entry) => entry.id === selected(state, entries)?.id,
  );
  return {
    ...state,
    frozen: undefined,
    scroll: 0,
    selected: entries.length
      ? entries[(index + direction + entries.length) % entries.length].id
      : undefined,
  };
}
export function scroll(
  state: State,
  entry: Tasks.Entry | undefined,
  lines: number,
): State {
  const amount = Math.max(0, state.scroll + lines);
  return {
    ...state,
    frozen: amount
      ? (state.frozen ??
        (entry ? Output.text(entry.job.tails[state.stream]) : ""))
      : undefined,
    scroll: amount,
    selected: entry?.id ?? state.selected,
  };
}
type Style = Pick<Theme, "bold" | "fg">;
function workerRow(entry: Tasks.Entry, theme?: Style): string {
  const status = Tasks.status(entry);
  const result = entry.result;
  const [icon, tone] = result
    ? result.reason === "cancelled"
      ? (["–", "warning"] as const)
      : !result.error &&
          !result.cleanupError &&
          !result.reason &&
          result.code === 0
        ? (["✓", "success"] as const)
        : (["✗", "error"] as const)
    : status === "running"
      ? (["●", "accent"] as const)
      : (["◌", "warning"] as const);
  const color = (text: string) => theme?.fg(tone, text) ?? text;
  const id = theme?.bold(entry.id) ?? entry.id;
  const duration =
    theme?.fg("muted", Tasks.elapsed(entry)) ?? Tasks.elapsed(entry);
  return `${color(icon)} ${id}  ${color(status)} · ${duration}  ${entry.preview}`;
}
type WorkerLine = { readonly id?: string; readonly text: string };
function heading(theme?: Style): string {
  const label = "Background workers";
  return theme?.fg("accent", theme.bold(label)) ?? label;
}
function workerList(
  entries: readonly Tasks.Entry[],
  width: number,
  height: number,
  hint: string,
  theme?: Style,
  showRecent = false,
): WorkerLine[] {
  const active = entries.filter((entry) => !entry.result);
  const recent = showRecent
    ? entries.filter((entry) => entry.result).at(-1)
    : undefined;
  if (!active.length && !recent) return [];
  const muted = (text: string) => theme?.fg("muted", text) ?? text;
  const progress = active.find((entry) => entry.progress);
  const preview =
    progress && Output.text(progress.job.tails.combined).split("\n").at(-1);
  const rows: WorkerLine[] = [
    { text: `${heading(theme)}  ${muted(hint)}` },
    ...active.map((entry) => ({ id: entry.id, text: workerRow(entry, theme) })),
  ];
  if (recent) rows.push({ id: recent.id, text: workerRow(recent, theme) });
  if (preview) rows.push({ text: muted(`↳ ${progress.id}: ${preview}`) });
  return rows.slice(0, height).map((row) => ({
    ...row,
    text: truncateToWidth(row.text, width),
  }));
}
export function render(
  state: State,
  entries: readonly Tasks.Entry[],
  width: number,
  height: number,
  { theme, sidebar = false }: { theme?: Style; sidebar?: boolean } = {},
): string[] {
  if (width < 1 || height < 1) return [];
  if (!state.open)
    return workerList(
      entries,
      width,
      height,
      "/background-tasks streams",
      theme,
    ).map(({ text }) => text);
  const muted = (text: string) => theme?.fg("muted", text) ?? text;
  const entry = selected(state, entries);
  const stream =
    theme?.fg(state.stream === "stderr" ? "warning" : "accent", state.stream) ??
    state.stream;
  const position = entry
    ? ` · worker ${entries.indexOf(entry) + 1}/${entries.length}`
    : "";
  const headers = [
    sidebar
      ? heading(theme)
      : `${heading(theme)}  ${muted("/background-tasks close")}`,
    entry ? workerRow(entry, theme) : muted("No background jobs yet."),
    `${stream}${muted(`${entry?.job.tails[state.stream].truncated ? " (truncated tail)" : ""} · ${state.scroll ? "History" : entry?.result ? "Completed" : "Live"}${position}`)}`,
    muted(
      sidebar
        ? "←/→ worker · Tab stream · PgUp/PgDn"
        : "/background-tasks next|prev|stream|up|down|cancel",
    ),
  ];
  const text =
    state.frozen ?? (entry ? Output.text(entry.job.tails[state.stream]) : "");
  const lines = (text || "(no output)")
    .split("\n")
    .flatMap((line) => wrapTextWithAnsi(line, width));
  const available = Math.max(0, height - streamHeaderRows);
  const end = Math.max(
    Math.min(available, lines.length),
    lines.length - state.scroll,
  );
  return [...headers, ...lines.slice(Math.max(0, end - available), end)]
    .slice(0, height)
    .map((line) => truncateToWidth(line, width));
}
const closeLabel = "[×]";
const closeButton = (width: number) => (width >= 4 ? closeLabel : "×");
function renderSidebar(
  display: T,
  width: number,
  height: number,
  theme: Style,
): string[] {
  if (width < 1 || height < 1) return [];
  const rail = width >= 6 ? theme.fg("border", "│") + " " : "";
  const inner = width - visibleWidth(rail);
  const close = closeButton(width);
  const lines = render(
    display.state,
    Tasks.entries(display.tasks),
    inner,
    height,
    { sidebar: true, theme },
  );
  return Array.from({ length: height }, (_, row) => {
    const line = lines[row] ?? "";
    if (row === 0)
      return (
        rail +
        truncateToWidth(line, inner - close.length, "…", true) +
        theme.fg("accent", close)
      );
    return rail + truncateToWidth(line, inner, "…", true);
  });
}
function wheel(display: T, event: TuiMouseEvent) {
  if (event.type !== "wheel" || !event.wheelDelta) return;
  act(display, event.wheelDelta < 0 ? "up" : "down");
  return { handled: true };
}
function protect(display: T, action: () => void): void {
  const result = Failure.attempt("host", action);
  if (Result.isFailure(result)) display.failure = result.error;
}
export function create(ctx: ExtensionContext, tasks: Tasks.T): T {
  const display: T = {
    ctx,
    disposed: false,
    rows: 12,
    state: createState(),
    tasks,
  };
  if (ctx.mode === "tui")
    protect(display, () =>
      ctx.ui.setWidget(
        key,
        (tui) => {
          display.requestRender = () => tui.requestRender();
          let rows: WorkerLine[] = [];
          let pressed: string | undefined;
          return {
            handleMouse(event) {
              if (display.disposed || event.button !== "left") return;
              const row = rows[event.y];
              const hit =
                row && event.x >= 0 && event.x < visibleWidth(row.text)
                  ? row.id
                  : undefined;
              if (event.type === "press") {
                pressed = hit;
                if (hit) return { handled: true, render: false };
              } else if (event.type === "drag") {
                pressed = undefined;
              } else if (event.type === "click") {
                const id = pressed ?? hit;
                pressed = undefined;
                if (
                  !id ||
                  !Tasks.entries(tasks).some((entry) => entry.id === id)
                )
                  return;
                display.state = {
                  ...display.state,
                  frozen: undefined,
                  open: true,
                  scroll: 0,
                  selected: id,
                };
                openSidebar(display);
                refresh(display);
                return { handled: true };
              }
            },
            invalidate() {},
            render(width) {
              rows = workerList(
                Tasks.entries(tasks),
                width,
                Math.max(1, tui.terminal.rows - 10),
                tui.mode === "fullscreen"
                  ? "Click worker · F8 drawer"
                  : "F8 drawer",
                ctx.ui.theme,
                true,
              );
              return rows.map(({ text }) => text);
            },
          };
        },
        { placement: "belowEditor" },
      ),
    );
  return display;
}
function closeSidebar(display: T): void {
  const panel = display.panel;
  display.panel = undefined;
  display.state = {
    ...display.state,
    frozen: undefined,
    open: false,
    scroll: 0,
  };
  protect(display, () => panel?.close?.());
  refresh(display);
}
function openSidebar(display: T): void {
  if (display.disposed || display.panel) return;
  const panel: Panel = {};
  display.panel = panel;
  void Result.try({
    catch: Failure.from("host"),
    try: () =>
      display.ctx.ui.custom<void>(
        (tui, _theme, keys, done) => {
          panel.close = () => done(undefined);
          if (display.panel !== panel) panel.close();
          return {
            handleInput(data) {
              if (
                keys.matches(data, "tui.select.cancel") ||
                shortcuts.some((key) => matchesKey(data, key))
              )
                closeSidebar(display);
              else if (matchesKey(data, "left")) act(display, "prev");
              else if (matchesKey(data, "right")) act(display, "next");
              else if (matchesKey(data, "tab")) act(display, "stream");
              else if (keys.matches(data, "tui.select.pageUp"))
                act(display, "up");
              else if (keys.matches(data, "tui.select.pageDown"))
                act(display, "down");
            },
            handleMouse(event) {
              const closeWidth = closeButton(event.width).length;
              if (
                event.y === 0 &&
                event.x >= event.width - closeWidth &&
                event.x < event.width &&
                event.button === "left"
              ) {
                if (event.type === "click") closeSidebar(display);
                if (event.type === "press" || event.type === "click")
                  return { handled: true };
              }
              return wheel(display, event);
            },
            invalidate() {},
            render(width) {
              display.rows = tui.terminal.rows;
              return renderSidebar(
                display,
                width,
                display.rows,
                display.ctx.ui.theme,
              );
            },
          };
        },
        {
          overlay: true,
          overlayOptions: {
            anchor: "top-right",
            maxHeight: "100%",
            width: "45%",
          },
        },
      ),
  }).then((result) => {
    if (display.panel !== panel) return;
    display.panel = undefined;
    closeSidebar(display);
    if (Result.isFailure(result))
      protect(display, () =>
        display.ctx.ui.notify(
          `Background tasks: ${result.error.message}`,
          "error",
        ),
      );
  });
}
export function refresh(display: T): void {
  if (display.disposed || !display.ctx.hasUI) return;
  if (display.state.open) {
    const id = selected(display.state, Tasks.entries(display.tasks))?.id;
    if (id !== display.state.selected)
      display.state = {
        ...display.state,
        frozen: undefined,
        scroll: 0,
        selected: id,
      };
  }
  protect(display, () => {
    if (display.ctx.mode === "tui") display.requestRender?.();
    else
      display.ctx.ui.setWidget(
        key,
        render(display.state, Tasks.entries(display.tasks), 100, 12),
        { placement: "belowEditor" },
      );
  });
  clearTimeout(display.timer);
  display.timer = undefined;
  const active = [...display.tasks.active.values()].filter(
    (entry) => entry.report,
  );
  if (!active.length) return;
  const interval = display.state.open
    ? 100
    : display.ctx.mode === "tui"
      ? 1000
      : active.some((entry) => entry.progress)
        ? 15000
        : undefined;
  if (interval)
    display.timer = setTimeout(() => refresh(display), interval).unref();
}
export function act(
  display: T,
  action: "toggle" | "next" | "prev" | "stream" | "up" | "down",
): void {
  const entries = Tasks.entries(display.tasks);
  switch (action) {
    case "toggle":
      if (display.state.open && display.ctx.mode === "tui") {
        closeSidebar(display);
        return;
      }
      display.state = {
        ...display.state,
        frozen: undefined,
        open: !display.state.open,
        scroll: 0,
      };
      if (display.ctx.mode === "tui") openSidebar(display);
      break;
    case "next":
    case "prev":
      display.state = move(display.state, entries, action === "next" ? 1 : -1);
      break;
    case "stream":
      display.state = {
        ...display.state,
        frozen: undefined,
        scroll: 0,
        stream: display.state.stream === "stdout" ? "stderr" : "stdout",
      };
      break;
    case "up":
    case "down":
      display.state = scroll(
        display.state,
        selected(display.state, entries),
        (action === "up" ? 1 : -1) *
          Math.max(1, display.rows - streamHeaderRows),
      );
      break;
  }
  refresh(display);
}
export function clear(display: T): void {
  display.disposed = true;
  clearTimeout(display.timer);
  closeSidebar(display);
  if (display.ctx.hasUI)
    protect(display, () =>
      display.ctx.ui.setWidget(key, undefined, { placement: "belowEditor" }),
    );
}
