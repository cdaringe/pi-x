import { Result } from "@praha/byethrow";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Drawer from "../src/drawer.js";
import * as Job from "../src/job.js";
import * as Output from "../src/output.js";
import * as Request from "../src/request.js";
import * as Tasks from "../src/tasks.js";

it("bounds output and sanitizes terminal controls", () => {
  let tail = Output.create(32);
  tail = Output.append(tail, Buffer.from("x".repeat(100)));
  tail = Output.append(tail, Buffer.from("\x1b[31mred\x1b[0m\r\x00\u202e"));
  expect(tail.bytes.length).toBeLessThanOrEqual(32);
  expect(tail.truncated).toBe(true);
  expect(Output.text(tail)).toContain("red");
  expect(Output.text(tail)).not.toMatch(/[\x1b\x00\u202e]/);
});
it.each([
  { command: " " },
  { cancel: "b1", command: "true" },
  { progress: true },
  { timeout_seconds: 1 },
  { command: "true", timeout_seconds: NaN },
  { command: "true", timeout_seconds: 0 },
  { command: "true", timeout_seconds: 1.5 },
  { command: "true", timeout_seconds: 604801 },
])("returns a typed input failure for %j", (input) => {
  const result = Request.parse(input);
  expect(Result.isFailure(result)).toBe(true);
  if (Result.isFailure(result)) expect(result.error.kind).toBe("input");
});
it("parses defaults and preserves shell whitespace", () => {
  expect(
    Result.unwrap(Request.parse({ command: " printf hi " }), undefined),
  ).toEqual({
    command: " printf hi ",
    progress: false,
    timeoutMs: 3600000,
    type: "start",
  });
  expect(Result.unwrap(Request.parse({}), undefined)).toEqual({ type: "list" });
});

const stores: Tasks.T[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map(Tasks.stop));
});
function store() {
  const tasks = Tasks.create();
  stores.push(tasks);
  return tasks;
}
async function start(
  tasks: Tasks.T,
  command = "exec sleep 60",
  signal?: AbortSignal,
) {
  return Tasks.start(
    tasks,
    { command, progress: false, timeoutMs: 5000, type: "start" },
    process.cwd(),
    () => {},
    signal,
  );
}
function value<A, E>(result: Result.Result<A, E>): A {
  if (Result.isFailure(result)) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe.skipIf(process.platform === "win32")("task state and drawer", () => {
  it("limits outstanding work including undelivered notices", async () => {
    const tasks = store();
    for (let index = 0; index < 4; index++) {
      const entry = value(await start(tasks, "true"));
      await entry.job.done;
    }
    expect(tasks.notices).toHaveLength(4);
    expect(Result.isFailure(await start(tasks))).toBe(true);
    tasks.notices.length = 0;
    expect(Result.isSuccess(await start(tasks))).toBe(true);
  });
  it("reserves capacity synchronously for parallel launches", async () => {
    const tasks = store();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => start(tasks)),
    );
    expect(results.filter(Result.isSuccess)).toHaveLength(4);
    expect(results.filter(Result.isFailure)).toHaveLength(1);
  });
  it("rejects pre-aborted launches and suppresses completion on launch abort", async () => {
    const tasks = store();
    expect(
      Result.isFailure(await start(tasks, "true", AbortSignal.abort())),
    ).toBe(true);
    expect(tasks.active.size).toBe(0);
    const controller = new AbortController();
    const pending = start(tasks, "exec sleep 60", controller.signal);
    controller.abort();
    expect(Result.isFailure(await pending)).toBe(true);
    await Promise.all(
      [...tasks.active.values()].map((entry) => entry.job.done),
    );
    expect(tasks.notices).toHaveLength(0);
  });
  it("returns spawn failures without completion notices", async () => {
    const tasks = store();
    const result = await Tasks.start(
      tasks,
      { command: "true", progress: false, timeoutMs: 1000, type: "start" },
      "/nonexistent/pi-x-background-test",
      () => {},
    );
    expect(Result.isFailure(result)).toBe(true);
    await Promise.all(
      [...tasks.active.values()].map((entry) => entry.job.done),
    );
    expect(tasks.notices).toHaveLength(0);
  });
  it("captures separate streams, freezes scrollback, and renders bounded rows", async () => {
    const tasks = store();
    const entry = value(
      await start(
        tasks,
        "printf 'one\ntwo\nthree\n四\n'; printf 'oops' >&2; exec sleep 60",
      ),
    );
    await vi.waitFor(() =>
      expect(Output.text(entry.job.tails.stderr)).toBe("oops"),
    );
    let state: Drawer.State = { ...Drawer.createState(), open: true };
    expect(Drawer.render(state, [entry], 120, 12).join("\n")).toContain(
      "three",
    );
    state = Drawer.scroll(state, entry, 2);
    entry.job.tails.stdout = Output.append(
      entry.job.tails.stdout,
      Buffer.from("new output"),
    );
    expect(Drawer.render(state, [entry], 120, 12).join("\n")).not.toContain(
      "new output",
    );
    state = Drawer.scroll(state, entry, -2);
    expect(Drawer.render(state, [entry], 120, 12).join("\n")).toContain(
      "new output",
    );
    expect(
      Drawer.render({ ...state, stream: "stderr" }, [entry], 120, 12).join(
        "\n",
      ),
    ).toContain("oops");
    for (const width of [1, 8, 40, 120]) {
      const lines = Drawer.render(state, [entry], width, 6);
      expect(lines.length).toBeLessThanOrEqual(6);
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
    expect(Drawer.render(state, [entry], 0, 0)).toEqual([]);
    expect(Result.isSuccess(Job.cancel(entry.job))).toBe(true);
    await entry.job.done;
    expect(Tasks.entries(tasks)).toHaveLength(1);
    expect(
      Drawer.render(state, Tasks.entries(tasks), 120, 12).join("\n"),
    ).toContain("cancelled");
  });
  it("styles outstanding rows and distinguishes successful and failed workers", async () => {
    const tasks = store();
    const running = value(await start(tasks));
    const passed = value(await start(tasks, "true"));
    await passed.job.done;
    const failed = value(await start(tasks, "exit 2"));
    await failed.job.done;
    const colors = { accent: 36, error: 31, muted: 90, success: 32 };
    const theme: NonNullable<Parameters<typeof Drawer.render>[4]>["theme"] = {
      bold: (text) => `\x1b[1m${text}\x1b[22m`,
      fg: (tone, text) =>
        `\x1b[${colors[tone as keyof typeof colors] ?? 39}m${text}\x1b[39m`,
    };
    const entries = Tasks.entries(tasks);
    const view = (id?: string, width = 100) =>
      Drawer.render(
        { ...Drawer.createState(), open: !!id, selected: id },
        entries,
        width,
        8,
        { theme },
      );
    expect(view()[1]).toContain(`\x1b[1m${running.id}\x1b[22m`);
    expect(view()).toHaveLength(2);
    expect(view(passed.id)[1]).toContain("\x1b[32m✓");
    expect(view(failed.id)[1]).toContain("\x1b[31m✗");
    expect(view(failed.id, 18).every((line) => visibleWidth(line) <= 18)).toBe(
      true,
    );
  });
  it("keeps only twelve recent jobs and stops without stale history", async () => {
    const tasks = store();
    for (let index = 0; index < 14; index++) {
      const entry = value(await start(tasks, "true"));
      await entry.job.done;
      tasks.notices.length = 0;
    }
    expect(tasks.history).toHaveLength(12);
    expect(tasks.history[0].id).toBe("b3");
    const before = Tasks.entries(tasks);
    const state = Drawer.move(
      { ...Drawer.createState(), selected: "b14" },
      before,
      1,
    );
    expect(state.selected).toBe("b3");
    await Tasks.stop(tasks);
    expect(Tasks.entries(tasks)).toEqual([]);
    expect(Result.isFailure(await start(tasks))).toBe(true);
  });
  it("turns signal permission errors into typed failures", async () => {
    const tasks = store();
    const entry = value(await start(tasks));
    const kill = vi.spyOn(process, "kill").mockImplementationOnce(() => {
      throw Object.assign(new Error("denied"), { code: "EPERM" });
    });
    const result = Tasks.cancel(tasks, entry.id);
    kill.mockRestore();
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) expect(result.error.kind).toBe("signal");
  });
});
