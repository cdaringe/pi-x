import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  truncateToWidth,
  type KeybindingsManager,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";

// Editing here changes only the draft, not the task.
export function create({
  prompt,
  tui,
  theme,
  keybindings,
  done,
  title = "Task prompt",
  signal,
}: {
  title?: string;
  prompt: string;
  tui: TUI;
  theme: ExtensionContext["ui"]["theme"];
  keybindings: KeybindingsManager;
  done: (value?: string) => void;
  signal?: AbortSignal;
}) {
  const editor = new Editor(tui, {
    borderColor: (text) => theme.fg("border", text),
    selectList: {
      description: (text) => theme.fg("muted", text),
      noMatch: () => "",
      scrollInfo: (text) => theme.fg("dim", text),
      selectedPrefix: (text) => theme.fg("accent", text),
      selectedText: (text) => theme.fg("accent", text),
    },
  });
  editor.setText(prompt);
  let error = "";
  const cancel = () => done();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) queueMicrotask(cancel);
  return {
    dispose() {
      signal?.removeEventListener("abort", cancel);
    },
    get focused() {
      return editor.focused;
    },
    set focused(value: boolean) {
      editor.focused = value;
    },
    handleInput(data: string) {
      if (signal?.aborted) return;
      if (keybindings.matches(data, "tui.select.cancel")) return cancel();
      // Legacy terminals may match Ctrl+J as both newline and Enter.
      if (
        keybindings.matches(data, "tui.input.submit") &&
        !keybindings.matches(data, "tui.input.newLine")
      ) {
        const value = editor.getExpandedText().trim();
        if (!value) error = `${title} cannot be empty.`;
        else done(value);
      } else {
        error = "";
        editor.handleInput(data);
      }
      tui.requestRender();
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.y < 2) return;
      return editor.handleMouse({
        ...event,
        height: Math.max(1, event.height - 2),
        y: event.y - 2,
      });
    },
    invalidate() {
      editor.invalidate();
    },
    render(width: number) {
      return [
        theme.fg("accent", title),
        theme.fg(
          error ? "error" : "dim",
          error || "Enter submit · Shift+Enter/Ctrl+J newline · Esc back",
        ),
        ...editor.render(width),
      ].map((line) => truncateToWidth(line, width));
    },
  };
}
