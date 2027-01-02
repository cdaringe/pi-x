import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import restoreSessions from "../src/index.js";

it("registers interactive sessions only, follows renames and reloads, and distinguishes signals from quit", async ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "pi-lifecycle-"));
  const dir = join(cwd, "restore-sessions");
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", {
    configurable: true,
    value: true,
  });
  vi.stubEnv("PI_CODING_AGENT_DIR", cwd);
  vi.stubEnv("PI_WEB_SESSION", undefined);
  vi.stubEnv("PI_SUBAGENT_CHILD", undefined);
  onTestFinished(() => {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
    vi.unstubAllEnvs();
    rmSync(cwd, { force: true, recursive: true });
  });
  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({
    agentDir: cwd,
    cwd,
    extensionFactories: [restoreSessions],
    noContextFiles: true,
    noExtensions: true,
    noPromptTemplates: true,
    noSkills: true,
    noThemes: true,
    settingsManager,
  });
  await resourceLoader.reload();
  const sessionManager = SessionManager.create(cwd, join(cwd, "history"));
  sessionManager.appendMessage({
    content: "Test",
    role: "user",
    timestamp: Date.now(),
  });
  const { session } = await createAgentSession({
    agentDir: cwd,
    cwd,
    resourceLoader,
    sessionManager,
    settingsManager,
  });
  const before = process.listeners("SIGHUP");
  const emit = session.extensionRunner.emit.bind(session.extensionRunner);
  const quit = () => emit({ reason: "quit", type: "session_shutdown" });
  onTestFinished(async () => {
    await quit();
    session.dispose();
  });
  await session.bindExtensions({ mode: "rpc" });
  expect(readdirSync(cwd)).not.toContain("restore-sessions");
  await session.bindExtensions({ mode: "tui" });
  const [file] = readdirSync(dir);
  sessionManager.appendSessionInfo("Renamed");
  await emit({ name: "Renamed", type: "session_info_changed" });
  expect(JSON.parse(readFileSync(join(dir, file), "utf8"))).toMatchObject({
    cwd,
    name: "Renamed",
    sessionFile: sessionManager.getSessionFile(),
  });
  await emit({ reason: "reload", type: "session_shutdown" });
  expect(readdirSync(dir)).toEqual([file]);
  expect(process.listeners("SIGHUP")).toEqual(before);
  await emit({ reason: "reload", type: "session_start" });
  // Invoke just this extension's listener, never signal the test runner.
  const interrupt = process
    .listeners("SIGHUP")
    .find((fn) => !before.includes(fn));
  expect(interrupt).toBeDefined();
  interrupt?.("SIGHUP");
  await quit();
  expect(readdirSync(dir)).toEqual([file]);
  await emit({ reason: "startup", type: "session_start" });
  await quit();
  expect(readdirSync(dir)).toEqual([]);
});
