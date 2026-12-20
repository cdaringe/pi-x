import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  SelectList,
  truncateToWidth,
  visibleWidth,
  type Component,
  type Focusable,
  type TUI,
  type KeybindingsManager,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import * as ChoicePicker from "./choice-picker.js";
import * as Settings from "./task-settings.js";
import * as PromptEditor from "./task-prompt-editor.js";

export interface T {
  readonly checker: string;
  readonly implementer: string;
  readonly oracleCommand: string;
  readonly prompt: string;
  readonly settings: Settings.T;
}

interface Config {
  // Synchronous commit: return an error to keep the drawer open.
  readonly apply: (value: T) => string | undefined;
  readonly ctx: ExtensionContext;
  readonly initial: T;
  readonly models: readonly string[];
  readonly signal: AbortSignal;
}

interface View {
  readonly done: () => void;
  readonly keybindings: KeybindingsManager;
  readonly theme: ExtensionContext["ui"]["theme"];
  readonly tui: TUI;
}

type TextField = "prompt" | "oracleCommand";
type Field =
  | TextField
  | "verification"
  | "implementer"
  | "checker"
  | keyof Settings.T;
const EVALUATOR = "Evaluator";
const ORACLE = "Oracle";

function fieldsFor(oracle: boolean): Field[] {
  return [
    "prompt",
    "verification",
    ...(oracle ? (["oracleCommand"] as const) : []),
    "implementer",
    ...(oracle ? [] : (["checker"] as const)),
    "checkerTimeoutMs",
    "retryMaxMs",
    ...(oracle ? [] : (["maxEvidenceRequests"] as const)),
  ];
}

const labels: Record<Field, string> = {
  checker: "Checker model",
  checkerTimeoutMs: "Verify timeout (minutes)",
  implementer: "Implementer model",
  maxEvidenceRequests: "Evidence requests",
  oracleCommand: "Oracle command",
  prompt: "Task prompt",
  retryMaxMs: "Retry delay cap (seconds)",
  verification: "Verification method",
};
const presets = {
  checkerTimeoutMs: [1, 2, 5, 10, 20, 30, 60],
  maxEvidenceRequests: [0, 1, 3, 5, 10, 20],
  retryMaxMs: [1, 2, 5, 10, 30, 60, 120, 300],
};
const scale = (field: keyof Settings.T) =>
  field === "checkerTimeoutMs" ? 60_000 : field === "retryMaxMs" ? 1000 : 1;
function valueOf(draft: T, field: Field): string {
  switch (field) {
    case "verification":
      return draft.oracleCommand ? ORACLE : EVALUATOR;
    case "prompt":
    case "oracleCommand":
      return draft[field].replace(/\s+/g, " ");
    case "implementer":
    case "checker":
      return draft[field];
    default:
      return String(draft.settings[field] / scale(field));
  }
}

function create(
  config: Config,
  view: View,
): Component & Focusable & { dispose(): void } {
  const { tui, theme, keybindings, done } = view;
  let draft: T = {
    ...config.initial,
    settings: { ...config.initial.settings },
  };
  let selected = "prompt";
  let error = "";
  let child:
    | ReturnType<typeof ChoicePicker.createComponent>
    | ReturnType<typeof PromptEditor.create>
    | undefined;
  let focused = true;
  let list: SelectList;
  let visible = 0;

  const rebuild = () => {
    visible = Math.max(1, tui.terminal.rows - 9);
    const fields = fieldsFor(Boolean(draft.oracleCommand));
    const values = new Map<string, string>(
      fields.map((field) => [field, valueOf(draft, field)]),
    );
    const widestLabel = Math.max(
      ...fields.map((field) => visibleWidth(labels[field])),
    );
    list = new SelectList(
      [
        ...fields.map((value) => ({ label: labels[value], value })),
        { label: "✓ Apply changes", value: "apply" },
        { label: "Cancel", value: "cancel" },
      ],
      visible,
      {
        description: (s) => theme.fg("muted", s),
        noMatch: () => "",
        scrollInfo: (s) => theme.fg("dim", s),
        selectedPrefix: (s) => theme.fg("accent", s),
        selectedText: (s) => theme.fg("accent", s),
      },
      {
        // Keep room for the value even when the drawer is narrower than its usual minimum.
        truncatePrimary: ({ item, maxWidth, text }) => {
          const value = values.get(item.value);
          if (value === undefined || maxWidth < 4)
            return truncateToWidth(text, maxWidth);
          const labelWidth = Math.min(
            widestLabel,
            Math.floor(((maxWidth - 2) * 2) / 3),
          );
          return (
            truncateToWidth(text, labelWidth, "…", true) +
            "  " +
            truncateToWidth(value, maxWidth - labelWidth - 2)
          );
        },
      },
    );
    list.setSelectedIndex(
      Math.max(0, [...fields, "apply", "cancel"].indexOf(selected)),
    );
    list.onCancel = done;
    list.onSelect = ({ value }) => activate(value);
  };
  const onEdit = (commit: (value: string) => void) => (value?: string) => {
    child?.dispose();
    child = undefined;
    if (value !== undefined) {
      error = "";
      commit(value);
    }
    rebuild();
    tui.requestRender();
  };
  const editText = (field: TextField) => {
    child = PromptEditor.create({
      ...view,
      done: onEdit((text) => {
        draft = { ...draft, [field]: text };
      }),
      prompt: draft[field],
      title: labels[field],
    });
    child.focused = focused;
  };
  const pick = (
    field: Field,
    choices: readonly string[],
    commit: (choice: string) => void,
  ) => {
    child = ChoicePicker.createComponent(
      {
        choices,
        ctx: config.ctx,
        reservedRows: 12,
        selected: valueOf(draft, field),
        signal: config.signal,
        title: labels[field],
      },
      { ...view, done: onEdit(commit) },
    );
    child.focused = focused;
  };
  const activate = (value: string) => {
    selected = value;
    if (value === "cancel") return done();
    if (value === "apply") {
      error = config.apply(draft) ?? "";
      if (!error) done();
      return;
    }
    const field = value as Field;
    switch (field) {
      case "prompt":
      case "oracleCommand":
        return editText(field);
      case "verification":
        return pick(field, [EVALUATOR, ORACLE], (choice) => {
          if (choice === EVALUATOR) draft = { ...draft, oracleCommand: "" };
          else if (!draft.oracleCommand) editText("oracleCommand");
        });
      case "implementer":
      case "checker":
        return pick(field, config.models, (choice) => {
          draft = { ...draft, [field]: choice };
        });
      default: {
        const choices = [
          ...new Set([...presets[field].map(String), valueOf(draft, field)]),
        ];
        return pick(field, choices, (choice) => {
          draft = {
            ...draft,
            settings: {
              ...draft.settings,
              [field]: Number(choice) * scale(field),
            },
          };
        });
      }
    }
  };
  rebuild();
  const cancel = () => done();
  config.signal.addEventListener("abort", cancel, { once: true });
  if (config.signal.aborted) queueMicrotask(cancel);

  return {
    dispose() {
      config.signal.removeEventListener("abort", cancel);
      child?.dispose();
    },
    get focused() {
      return focused;
    },
    set focused(value) {
      focused = value;
      if (child) child.focused = value;
    },
    handleInput(data) {
      if (config.signal.aborted) return;
      if (child) child.handleInput(data);
      else if (keybindings.matches(data, "tui.select.cancel")) done();
      else {
        list.handleInput(data);
        selected = list.getSelectedItem()?.value ?? selected;
      }
      tui.requestRender();
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.x < 2 || event.y < 4 || event.y >= event.height - 3) return;
      const target = child ?? list;
      const result = target.handleMouse?.({
        ...event,
        height: Math.max(1, event.height - 7),
        width: Math.max(1, event.width - 4),
        x: event.x - 2,
        y: event.y - 4,
      });
      if (!child) selected = list.getSelectedItem()?.value ?? selected;
      tui.requestRender();
      return result;
    },
    invalidate() {
      list.invalidate();
      child?.invalidate();
    },
    render(width) {
      const height = Math.max(1, tui.terminal.rows);
      if (width < 1) return [];
      if (visible !== Math.max(1, height - 9)) rebuild();
      const inner = Math.max(1, width - 4);
      const body = (child ?? list).render(inner);
      const content = [
        theme.fg("accent", "⚙ Task configuration"),
        theme.fg("dim", "Apply to upcoming work; active checks keep running."),
        "",
        ...body,
      ];
      const rows = [
        theme.fg("border", "╭" + "─".repeat(Math.max(0, width - 2)) + "╮"),
        ...Array.from(
          { length: Math.max(0, height - 4) },
          (_, i) =>
            theme.fg("border", "│ ") +
            truncateToWidth(content[i] ?? "", inner, "", true) +
            theme.fg("border", " │"),
        ),
        theme.fg(
          error ? "error" : "dim",
          error || "↑↓ navigate · Enter select · Esc cancel",
        ),
        theme.fg("dim", "Changes are saved only with Apply changes."),
        theme.fg("border", "╰" + "─".repeat(Math.max(0, width - 2)) + "╯"),
      ];
      return rows
        .slice(0, height)
        .map((line) => truncateToWidth(line, width, "", true));
    },
  };
}

export async function open(config: Config): Promise<void> {
  if (config.signal.aborted) return;
  await config.ctx.ui.custom<void>(
    (tui, theme, keybindings, done) =>
      create(config, { done, keybindings, theme, tui }),
    {
      overlay: true,
      overlayOptions: {
        anchor: "top-right",
        margin: 0,
        maxHeight: "100%",
        minWidth: 48,
        width: "55%",
      },
    },
  );
}
