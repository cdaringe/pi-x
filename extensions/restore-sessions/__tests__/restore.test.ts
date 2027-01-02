import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { Result } from "@praha/byethrow";
import { picker } from "../src/picker.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Registry from "../src/registry.js";
import * as Terminal from "../src/terminal.js";

let cwd: string;
let store: Registry.Store;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "pi restore & 'test'-"));
  store = Registry.create(cwd);
});
afterEach(() => rmSync(cwd, { force: true, recursive: true }));

const interrupted = (id: string): Registry.T => {
  const sessionFile = join(cwd, `${id}.jsonl`);
  writeFileSync(
    sessionFile,
    `${JSON.stringify({ cwd, id, type: "session" })}\n{\"type\":\"message\"}\n`,
  );
  const item = {
    cwd,
    id,
    owner: { ...store.self, bootId: "previous" },
    sessionFile,
    updatedAt: Date.now(),
  };
  Registry.save(store, item);
  return item;
};

it("distinguishes sessions in one directory, live owners, reboots and reused PIDs", () => {
  const a = interrupted("first");
  const b = interrupted("second");
  Registry.save(store, {
    ...b,
    owner: { ...store.self, start: "older process" },
  });
  expect(
    Registry.candidates(store)
      .map((s) => s.id)
      .sort(),
  ).toEqual(["first", "second"]);
  const live = { ...a, owner: store.self };
  Registry.save(store, live);
  expect(Registry.candidates(store).map((s) => s.id)).toEqual(["second"]);
  Registry.remove(store, live);
  expect(readdirSync(store.dir)).toHaveLength(1);
});

it("ignores malformed records and unavailable, empty or replaced transcripts", () => {
  writeFileSync(join(store.dir, "broken.json"), "{");
  rmSync(interrupted("gone").sessionFile);
  writeFileSync(interrupted("empty").sessionFile, "");
  writeFileSync(
    interrupted("replaced").sessionFile,
    JSON.stringify({ cwd, id: "other", type: "session" }),
  );
  const ok = interrupted("valid");
  expect(Registry.candidates(store)).toEqual([ok]);
});

it("rechecks after the picker, suppresses concurrent launches and allows retries", async () => {
  const item = interrupted("pick");
  const launch = vi.fn(async () => Result.succeed(undefined));
  const start = () => Registry.restore(store, { item, launch });
  await Promise.all([start(), start()]);
  expect(launch).toHaveBeenCalledTimes(1);
  expect(Registry.candidates(store)).toEqual([]);
  const pending = readdirSync(store.dir).find((file) =>
    file.endsWith(".pending"),
  );
  expect(pending).toBeDefined();
  utimesSync(join(store.dir, pending ?? ""), 1, 1);
  expect(
    await Registry.restore(store, {
      item,
      launch: async () => Result.fail("no Ghostty"),
    }),
  ).toEqual(Result.fail("no Ghostty"));
  expect(Registry.candidates(store)).toEqual([item]);
  Registry.save(store, { ...item, owner: store.self });
  expect(await start()).toEqual(Result.succeed(false));
  expect(launch).toHaveBeenCalledTimes(1);
});

it.each([
  { expected: ["one", "two"], keys: ["\r"] },
  { expected: [], keys: ["\u001b"] },
  { expected: ["one"], keys: ["\u001b[B", " ", "\r"] },
  { expected: ["two"], keys: ["a", "\u001b[A", " ", "\r"] },
])("picker restores only confirmed sessions: $keys", ({ keys, expected }) => {
  const done = vi.fn();
  const sessions = [interrupted("one"), interrupted("two")];
  const component = picker(sessions, {
    done,
    keys: getKeybindings(),
    refresh: vi.fn(),
    rows: () => 7,
    style: (_, text) => text,
  });
  expect(component.render(16).every((line) => visibleWidth(line) <= 16)).toBe(
    true,
  );
  keys.forEach((key) => component.handleInput?.(key));
  expect(done).toHaveBeenCalledExactlyOnceWith(
    sessions.filter((s) => expected.includes(s.id)),
  );
});

it.each([
  ["linux", "ghostty", ["+new-window"]],
  ["darwin", "/usr/bin/open", ["-na", "Ghostty", "--args"]],
] as const)(
  "%s passes the exact session and cwd to Ghostty without a shell",
  (platform, command, prefix) => {
    const session = interrupted("test session");
    const pi = ["/path to/node", "/path to/pi"];
    expect(Terminal.ghostty(platform, { agentDir: cwd, pi, session })).toEqual({
      args: [
        ...prefix,
        `--working-directory=${cwd}`,
        "-e",
        "/usr/bin/env",
        `PI_CODING_AGENT_DIR=${cwd}`,
        ...pi,
        "--session",
        session.sessionFile,
      ],
      command,
    });
  },
);
