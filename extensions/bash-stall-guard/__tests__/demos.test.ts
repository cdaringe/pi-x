import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Checkpoint } from "../src/config.js";
import { bashStallGuard } from "../src/operations.js";

const limits = { idleMs: 500, totalMs: 4000 };
const checkpoints = ["compiled", "tested", "packaged"].map((equals) => ({
  equals,
  path: "phase",
}));
let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "pi-bash-stall-guard-demo-"));
});
afterEach(async () => {
  await rm(cwd, { force: true, recursive: true });
});

interface RunOptions {
  signal?: AbortSignal;
  timeout?: number;
}
async function runScenario(
  {
    command,
    guard,
  }: { command: string; guard: ReturnType<typeof bashStallGuard> },
  options: RunOptions = {},
) {
  const started = performance.now();
  const chunks: Buffer[] = [];
  const { exitCode } = await guard.operations.exec(command, cwd, {
    onData: (chunk) => chunks.push(chunk),
    ...options,
  });
  const output = Buffer.concat(chunks).toString();
  if (process.env.PI_BASH_STALL_GUARD_DEMOS) {
    const tail = output.trim().split("\n").filter(Boolean).slice(-5).join("\n");
    process.stdout.write(
      `$ ${command}\n${tail}\nexit ${exitCode} in ${Math.round(performance.now() - started)} ms\n`,
    );
  }
  return { exitCode, output };
}

function scenario(
  command: string,
  {
    totalMs = limits.totalMs,
    milestones = checkpoints,
  }: { totalMs?: number; milestones?: Checkpoint[] } = {},
) {
  const guard = bashStallGuard({
    limits: { ...limits, totalMs },
    rules: [{ checkpoints: milestones, command, cwd }],
  });
  return (options?: RunOptions) => runScenario({ command, guard }, options);
}

const noise = 'while :; do echo "still working $((++i))"; sleep .04; done';
const healthy =
  'for phase in compiled tested packaged; do sleep .23; echo "$phase" > phase; done; sleep .2; echo done';

test.each([
  {
    code: 0,
    command: "echo hello",
    name: "quick success returns its output",
    text: "hello",
  },
  {
    code: 17,
    command: "echo broken >&2; exit 17",
    name: "early failure returns stderr and its own exit code",
    text: "broken",
  },
  {
    code: 124,
    command: "sleep 60",
    name: "silent hang with a requested 600s timeout stops at the idle deadline",
    text: "no new checkpoint",
  },
  {
    code: 124,
    command: noise,
    name: "changing heartbeat text earns zero extensions",
    text: "Last checkpoint: none",
  },
  {
    code: 0,
    command: healthy,
    name: "three observed phases keep a healthy job alive",
    text: "confirmed phase=packaged",
  },
  {
    code: 124,
    command: `echo compiled > phase; ${noise}`,
    name: "a repeated phase cannot keep a stalled job alive",
    text: "Last checkpoint: phase=compiled",
  },
  {
    code: 124,
    command: healthy,
    name: "a healthy job still hits the total cap",
    text: "total limit 640ms",
    totalMs: 640,
  },
])("$name", async ({ command, code, text, totalMs }) => {
  const result = await scenario(command, { totalMs })({ timeout: 600 });
  expect(result.exitCode).toBe(code);
  expect(result.output).toContain(text);
});

test("a checkpoint present before launch earns zero extensions", async () => {
  await writeFile(join(cwd, "phase"), "tested");
  expect((await scenario(noise)()).output).toContain("Last checkpoint: none");
});

test("a second attempt with a larger timeout is rejected before spawn", async () => {
  const run = scenario("echo launched; sleep 60");
  expect((await run()).exitCode).toBe(124);
  const retry = await run({ timeout: 900 });
  expect(retry.exitCode).toBe(125);
  expect(retry.output).toContain("Still waiting for: phase=compiled");
  expect(retry.output).not.toContain("launched");
});

test("timeout | tail and a detached child are reclaimed together", async () => {
  const run = scenario(
    "timeout 560 setsid sh -c 'echo $$ > child.pid; exec sleep 60' | tail -45",
  );
  expect((await run()).exitCode).toBe(124);
  const pid = (await readFile(join(cwd, "child.pid"), "utf8")).trim();
  // A zombie can remain until the OS reaps it. It has already stopped executing.
  const status = await readFile(`/proc/${pid}/status`, "utf8").catch(
    () => "State: Z",
  );
  expect(status).toMatch(/State:\s+Z/);
});

test("user cancellation returns immediately and permits another attempt", async () => {
  const run = scenario("sleep 60");
  await expect(run({ signal: AbortSignal.timeout(120) })).rejects.toThrow(
    "aborted",
  );
  expect((await run({ timeout: 0.15 })).output).toContain("total limit 150ms");
});

test("rewording a stalled command activates the short diagnostic window", async () => {
  const { operations } = bashStallGuard({
    limits: { ...limits, idleMs: 15_000 },
    rules: [],
  });
  const chunks: Buffer[] = [];
  const onData = (chunk: Buffer) => {
    chunks.push(chunk);
  };
  expect(
    (await operations.exec("sleep 60", cwd, { onData, timeout: 0.15 }))
      .exitCode,
  ).toBe(124);
  expect(
    (await operations.exec("timeout 600 sleep 60 | tail -45", cwd, { onData }))
      .exitCode,
  ).toBe(124);
  expect(Buffer.concat(chunks).toString()).toContain(
    "no new checkpoint for 3s",
  );
});

test("a verified output file renews a live job behind a silent tail pipeline", async () => {
  const command =
    "{ sleep .3; printf 'beta\\nalpha\\nbeta\\n' | sort -u > hosts; sleep .3; cat hosts; } | tail -45";
  const rule = {
    checkpoints: [{ equals: "alpha\nbeta", path: "hosts" }],
    command,
    cwd,
  };
  const { operations } = bashStallGuard({ limits, rules: [rule] });
  const chunks: Buffer[] = [];
  const result = await operations.exec(command, cwd, {
    onData: (chunk) => chunks.push(chunk),
  });
  expect(result.exitCode).toBe(0);
  expect(Buffer.concat(chunks).toString()).toContain(
    "[bash-stall-guard] confirmed hosts=alpha\nbeta\nalpha\nbeta",
  );
});

test("stdout, a file, and stderr each renew a live command's window", async () => {
  const command =
    "sleep .25; echo ASSOCIATED; sleep .25; echo ready > phase; sleep .25; echo SYNCED >&2; sleep .25";
  const run = scenario(command, {
    milestones: [
      { equals: "ASSOCIATED", stream: "stdout" },
      { equals: "ready", path: "phase" },
      { equals: "SYNCED", stream: "stderr" },
    ],
  });
  const result = await run();
  expect(result.exitCode).toBe(0);
  expect(result.output).toMatch(
    /ASSOCIATED\n\n\[bash-stall-guard\] confirmed stdout=ASSOCIATED/,
  );
  expect(result.output).toContain("confirmed phase=ready");
  expect(result.output).toMatch(
    /SYNCED\n\n\[bash-stall-guard\] confirmed stderr=SYNCED/,
  );
});

test("repeating a configured output line earns one renewal", async () => {
  const run = scenario("while :; do echo READY; sleep .04; done", {
    milestones: [{ equals: "READY", stream: "stdout" }],
  });
  const result = await run();
  expect(result.exitCode).toBe(124);
  expect(result.output.match(/confirmed stdout=READY/g)).toHaveLength(1);
  expect(result.output).toContain(
    "no new checkpoint for 500ms. Last checkpoint: stdout=READY",
  );
});

test("a tool can report a completed step without a rule, and repeated reports cannot keep it alive", async () => {
  const { operations } = bashStallGuard({ limits, rules: [] });
  const chunks: Buffer[] = [];
  const onData = (chunk: Buffer) => chunks.push(chunk);
  const script = [
    'test "$PI_BASH_STALL_GUARD_PROTOCOL" = 1 || exit 17',
    'sleep .3 && printf "PI_CHECKPOINT tests-passed\\n" >&2',
    "sleep .3 && echo FINISHED",
  ].join(" && ");
  expect((await operations.exec(script, cwd, { onData })).exitCode).toBe(0);
  const loop =
    "while :; do echo 'PI_CHECKPOINT tests-passed'; echo 'PI_CHECKPOINT tests-passed' >&2; sleep .03; done";
  expect((await operations.exec(loop, cwd, { onData })).exitCode).toBe(124);
  expect(
    Buffer.concat(chunks)
      .toString()
      .match(/\[bash-stall-guard\] reported /g),
  ).toHaveLength(2);
});

test("reset preserves an in-flight claim and completion releases it", async () => {
  const guard = bashStallGuard({ limits, rules: [] });
  const command = "exit 124";
  const first = runScenario({ command, guard });
  guard.reset();
  const duplicate = await runScenario({ command, guard });
  expect(duplicate).toMatchObject({
    exitCode: 125,
    output: expect.stringContaining("already running"),
  });
  expect(await first).toMatchObject({ exitCode: 124, output: "" });
  expect(await runScenario({ command, guard })).toMatchObject({
    exitCode: 124,
    output: "",
  });
});
