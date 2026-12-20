import {
  Input,
  Key,
  matchesKey,
  SelectList,
  truncateToWidth,
  type SelectItem,
  type TUI,
  type KeybindingsManager,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type Theme = ExtensionContext["ui"]["theme"];

export interface Config {
  readonly choices: readonly string[];
  readonly ctx: ExtensionContext;
  readonly reservedRows?: number;
  readonly searchPlaceholder?: string;
  readonly searchTitle?: string;
  readonly selected?: string;
  readonly signal: AbortSignal;
  readonly title: string;
}

const fitRows = (
  terminalRows: number,
  choiceCount: number,
  reservedRows = 7,
): number => Math.max(1, Math.min(choiceCount, terminalRows - reservedRows));

const filterChoices = (
  choices: readonly string[],
  query: string,
): readonly string[] =>
  choices.filter((choice) =>
    choice.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );

function createList({
  choices,
  done,
  theme,
  visible,
}: {
  choices: readonly string[];
  done: (value: string | undefined) => void;
  theme: Theme;
  visible: number;
}): SelectList {
  const items: SelectItem[] = choices.map((value) => ({ label: value, value }));
  const list = new SelectList(items, visible, {
    description: (text) => theme.fg("muted", text),
    noMatch: () => theme.fg("warning", "  No matching choices"),
    scrollInfo: (text) => theme.fg("dim", text),
    selectedPrefix: (text) => theme.fg("accent", text),
    selectedText: (text) => theme.fg("accent", text),
  });
  list.onSelect = (item) => done(item.value);
  list.onCancel = () => done(undefined);
  return list;
}

interface PickerView {
  done: (value: string | undefined) => void;
  keybindings: KeybindingsManager;
  theme: Theme;
  tui: TUI;
}
interface Picker extends PickerView {
  config: Config;
  filtered: readonly string[];
  input: Input;
  list: SelectList;
  visible: number;
}

function selection(
  choices: readonly string[],
  view: PickerView,
  reservedRows?: number,
) {
  const visible = fitRows(view.tui.terminal.rows, choices.length, reservedRows);
  return {
    filtered: choices,
    list: createList({ choices, done: view.done, theme: view.theme, visible }),
    visible,
  };
}

function rebuild(
  picker: Picker,
  { query, selected }: { query: string; selected?: string },
): void {
  Object.assign(
    picker,
    selection(
      filterChoices(picker.config.choices, query),
      picker,
      picker.config.reservedRows,
    ),
  );
  if (selected)
    picker.list.setSelectedIndex(
      Math.max(0, picker.filtered.indexOf(selected)),
    );
}

function handleInput(picker: Picker, data: string): void {
  const {
    config: { signal },
    input,
    tui,
    keybindings,
    done,
    list,
    filtered,
    visible,
  } = picker;
  if (signal.aborted) return;
  if (keybindings.matches(data, "tui.select.cancel")) {
    if (matchesKey(data, Key.escape) && input.getValue()) {
      input.setValue("");
      rebuild(picker, { query: "" });
      tui.requestRender();
    } else done(undefined);
    return;
  }
  if (
    keybindings.matches(data, "tui.select.pageUp") ||
    keybindings.matches(data, "tui.select.pageDown")
  ) {
    const selected = list.getSelectedItem()?.value;
    const current = selected ? filtered.indexOf(selected) : 0;
    const step = keybindings.matches(data, "tui.select.pageDown")
      ? visible
      : -visible;
    list.setSelectedIndex(
      Math.max(0, Math.min(filtered.length - 1, current + step)),
    );
    tui.requestRender();
    return;
  }
  if (
    keybindings.matches(data, "tui.select.up") ||
    keybindings.matches(data, "tui.select.down") ||
    keybindings.matches(data, "tui.select.confirm")
  ) {
    list.handleInput(data);
    tui.requestRender();
    return;
  }
  const previous = input.getValue();
  input.handleInput(data);
  if (input.getValue() !== previous)
    rebuild(picker, { query: input.getValue() });
  tui.requestRender();
}

function handleMouse({ list, tui }: Picker, event: TuiMouseEvent) {
  if (event.y < 2) return;
  const result = list.handleMouse({ ...event, y: event.y - 2 });
  if (result?.render) tui.requestRender();
  return result;
}

function renderPicker(picker: Picker, width: number): string[] {
  const {
    tui,
    theme,
    config: { choices, title },
    filtered,
    visible,
    input,
  } = picker;
  if (width < 1) return [];
  const nextVisible = fitRows(
    tui.terminal.rows,
    filtered.length,
    picker.config.reservedRows,
  );
  if (nextVisible !== visible)
    rebuild(picker, {
      query: input.getValue(),
      selected: picker.list.getSelectedItem()?.value,
    });
  const count =
    filtered.length === choices.length
      ? `${choices.length} choices`
      : `${filtered.length}/${choices.length} matches`;
  return [
    truncateToWidth(theme.fg("accent", `${title} · ${count}`), width),
    ...input.render(width).map((line) => truncateToWidth(line, width)),
    ...picker.list.render(width),
    truncateToWidth(
      theme.fg(
        "dim",
        "↑↓ scroll · PgUp/PgDn jump · Enter select · Esc clear/close",
      ),
      width,
    ),
  ];
}

function invalidate({ input, list }: Picker): void {
  input.invalidate();
  list.invalidate();
}

export function createComponent(config: Config, view: PickerView) {
  const { searchPlaceholder, searchTitle, signal, choices } = config;
  const { theme, done } = view;
  const input = new Input({
    placeholder: searchPlaceholder ?? "type to filter",
    placeholderStyle: (text) => theme.fg("dim", text),
    prompt: `${searchTitle ?? "Filter"}: `,
  });
  input.focused = true;

  const picker: Picker = {
    config,
    ...view,
    input,
    ...selection(choices, view, config.reservedRows),
  };
  if (config.selected)
    picker.list.setSelectedIndex(Math.max(0, choices.indexOf(config.selected)));
  const cancel = () => done(undefined);
  signal.addEventListener("abort", cancel, { once: true });
  return {
    dispose: () => signal.removeEventListener("abort", cancel),
    get focused() {
      return input.focused;
    },
    set focused(value: boolean) {
      input.focused = value;
    },
    handleInput: (data: string) => handleInput(picker, data),
    handleMouse: (event: TuiMouseEvent) => handleMouse(picker, event),
    invalidate: () => invalidate(picker),
    render: (width: number) => renderPicker(picker, width),
  };
}

function chooseTerminal(config: Config): Promise<string | undefined> {
  return config.ctx.ui.custom<string | undefined>(
    (tui, theme, keybindings, done) =>
      createComponent(config, { done, keybindings, theme, tui }),
  );
}

export function choose(config: Config): Promise<string | undefined> {
  if (config.signal.aborted) return Promise.resolve(undefined);
  return config.ctx.mode === "tui"
    ? chooseTerminal(config)
    : config.ctx.ui.select(config.title, [...config.choices], {
        signal: config.signal,
      });
}
