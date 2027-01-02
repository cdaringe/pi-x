import { homedir } from "node:os";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type KeybindingsManager,
  matchesKey,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type * as Registry from "./registry.js";

const label = ({ cwd, name, id }: Registry.T): string => {
  const home = homedir();
  const path =
    cwd === home || cwd.startsWith(`${home}/`)
      ? `~${cwd.slice(home.length)}`
      : cwd;
  return `${name || id.slice(-10)}  ${path}`.replace(/\p{Cc}/gu, " ");
};

type View = {
  keys: Pick<KeybindingsManager, "matches">;
  done: (sessions: Registry.T[]) => void;
  rows: () => number;
  refresh: () => void;
  style: (color: "accent" | "dim", text: string) => string;
};

export const picker = (sessions: Registry.T[], view: View): Component => {
  let cursor = 0;
  let selected = new Set(sessions);
  const { keys, done, style } = view;
  return {
    handleInput(data) {
      if (keys.matches(data, "tui.select.cancel")) return done([]);
      if (keys.matches(data, "tui.select.confirm"))
        return done(sessions.filter((s) => selected.has(s)));
      if (keys.matches(data, "tui.select.down"))
        cursor = (cursor + 1) % sessions.length;
      else if (keys.matches(data, "tui.select.up"))
        cursor = (cursor + sessions.length - 1) % sessions.length;
      else if (matchesKey(data, "space")) {
        const item = sessions[cursor];
        if (!selected.delete(item)) selected.add(item);
      } else if (matchesKey(data, "a") || matchesKey(data, "shift+a")) {
        selected = new Set(selected.size === sessions.length ? [] : sessions);
      } else return;
      view.refresh();
    },
    invalidate() {},
    render(width) {
      const count = Math.max(1, Math.min(12, view.rows() - 6));
      const offset = Math.max(
        0,
        Math.min(cursor - Math.floor(count / 2), sessions.length - count),
      );
      return [
        style(
          "accent",
          `Restore sessions in Ghostty · ${selected.size}/${sessions.length}`,
        ),
        ...sessions.slice(offset, offset + count).map((item, i) => {
          const row = `[${selected.has(item) ? "✓" : " "}] ${label(item)}`;
          return i + offset === cursor
            ? style("accent", `› ${row}`)
            : `  ${row}`;
        }),
        style(
          "dim",
          "↑↓ move · Space toggle · A all/none · Enter restore · Esc cancel",
        ),
      ].map((line) => truncateToWidth(line, width));
    },
  };
};

export const choose = (
  ui: ExtensionContext["ui"],
  sessions: Registry.T[],
): Promise<Registry.T[]> =>
  ui.custom<Registry.T[]>((tui, theme, keys, done) =>
    picker(sessions, {
      done,
      keys,
      refresh: () => tui.requestRender(),
      rows: () => tui.terminal.rows,
      style: (color, text) => theme.fg(color, text),
    }),
  );
