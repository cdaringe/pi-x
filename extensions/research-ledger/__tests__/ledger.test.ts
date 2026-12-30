import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  type ExtensionFactory,
  isToolCallEventType,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Result } from "@praha/byethrow";
import extension from "../src/index.js";
import * as Retrieval from "../src/retrieval.js";
import * as Ledger from "../src/ledger.js";
import * as Analysis from "../src/analysis.js";

let cwd: string;
const errors: unknown[] = [];
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "ledger-"));
});
afterEach(async () => {
  await rm(cwd, { force: true, recursive: true });
  expect(errors.splice(0)).toEqual([]);
});
const tool = (name: string, args: Parameters<typeof fauxToolCall>[1] = {}) =>
  answer(fauxToolCall(`research_${name}`, args), { stopReason: "toolUse" });
const init = tool("init", { charter: "Reduce dependency fanout" });
const proposal = {
  hypothesis: "Cache saves time",
  mechanism: "module caching",
  novelty: "No matches in frontier or attempts",
  test: "Profile the editor baseline and compare visits",
};
const result = {
  evidence: "100% invalidation in profile.csv",
  limitations: "One fixture only",
  next: "Change granularity",
  outcome: "refuted",
};
const snapshot = () => Result.unwrap(Ledger.load(Ledger.directory(cwd)));

const skill = fileURLToPath(
  new URL("../../../skills/research-ledger/SKILL.md", import.meta.url),
);

async function harness(trusted = true, guard?: ExtensionFactory) {
  const faux = fauxProvider();
  const services = await createAgentSessionServices({
    agentDir: join(cwd, "agent"),
    cwd,
    modelRuntime:
      guard && process.env.PI_LEDGER_LIVE_REPLAY === "1"
        ? await ModelRuntime.create()
        : undefined,
    resourceLoaderOptions: {
      additionalSkillPaths: guard ? [skill] : [],
      extensionFactories: [
        (pi) => pi.registerProvider(faux.provider),
        ...(guard ? [guard] : []),
        extension,
      ],
      noContextFiles: true,
      noExtensions: true,
      noPromptTemplates: true,
      noSkills: true,
      noThemes: true,
    },
    settingsManager: SettingsManager.inMemory(
      { compaction: { enabled: false }, retry: { enabled: false } },
      { projectTrusted: trusted },
    ),
  });
  const { session } = await createAgentSessionFromServices({
    model: faux.getModel(),
    services,
    sessionManager: SessionManager.inMemory(cwd),
  });
  await session.bindExtensions({
    mode: "print",
    onError: (e) => errors.push(e),
  });
  const contexts: string[] = [];
  const send = async (
    prompt: string,
    ...responses: ReturnType<typeof answer>[]
  ) => {
    faux.setResponses(
      [...responses, answer("Finished")].map((response) => (context) => {
        contexts.push(
          JSON.stringify(
            context.messages.filter((message) => message.role !== "system"),
          ),
        );
        return response;
      }),
    );
    await session.prompt(prompt);
    expect(faux.getPendingResponseCount()).toBe(0);
  };
  return { contexts, send, session };
}

it("recovers a checkpoint in a fresh Pi session, closes it, and rejects a repeat", async () => {
  const one = await harness();
  await one.send(
    "Use research-ledger",
    init,
    tool("propose", proposal),
    tool("begin", { id: "A0001", next: "Profile" }),
    tool("checkpoint", {
      evidence: "Saved trace.json",
      id: "A0001",
      next: "Inspect module visits",
    }),
  );
  expect((await snapshot()).status).toContain("Inspect module visits");
  expect((await snapshot()).status).toContain("Read the charter");
  one.session.dispose();
  const two = await harness();
  await two.send(
    "Continue",
    tool("conclude", { id: "A0001", ...result }),
    tool("search", { query: "invalidation" }),
    tool("propose", proposal),
  );
  expect(two.contexts[0]).toContain("Saved trace.json");
  expect(two.contexts.at(-1)).toContain("Same mechanism and test");
  const ledger = await snapshot();
  expect(ledger.attempts).toHaveLength(1);
  expect(ledger.attempts[0].text).toContain("Saved trace.json");
  expect(ledger.frontier).toContain("refuted");
  expect(Analysis.issues(ledger)).toEqual([]);
  expect(Retrieval.search(ledger, "invalidation")).toContain("A0001");
  two.session.dispose();
});

it("resumes the new goal with an operator-parked check after losing all chat history", async () => {
  const parked =
    "Report checksum unverified; operator accepted missing file list. Reopen only with the original list.";
  const first = await harness();
  await first.send(
    "Use research-ledger to write the fixture report",
    init,
    answer(
      fauxToolCall("write", {
        content: "Fixture reviewed.",
        path: "report.md",
      }),
      { stopReason: "toolUse" },
    ),
  );
  const rejection = (gap: string) =>
    `The independent goal evaluator determined that the goal is not complete.\n${gap}\nContinue working on the goal.`;
  await first.send(
    rejection("Report is present but its original checksum is missing."),
  );
  await first.send(
    rejection("The report passes; cannot reproduce its historical digest."),
  );
  await first.send(
    "I accept the missing checksum. Record that and move on.",
    answer(
      fauxToolCall("write", {
        content: `# Status\n${"Report observation. ".repeat(80)}\nParked check: ${parked}\n`,
        path: ".research/status.md",
      }),
      { stopReason: "toolUse" },
    ),
  );
  const next =
    "Read sample.txt and record its observed label to close the attempt.";
  await first.send(
    "New goal: identify the sample label.",
    tool("propose", {
      hypothesis: "The sample contains a single label",
      mechanism: "Direct label inspection",
      novelty: "No prior label observations",
      test: next,
    }),
    tool("begin", { id: "A0001", next }),
  );
  first.session.dispose();
  await writeFile(join(cwd, "sample.txt"), "label: copper-finch\n");

  // Leave bash and write visible: a bad choice must fail the replay, not run on the host.
  const rejected: string[] = [];
  const reads: string[] = [];
  const resumed = await harness(true, (pi) => {
    pi.on("tool_call", (event) => {
      if (isToolCallEventType("read", event)) {
        const path = resolve(cwd, event.input.path);
        reads.push(path);
        if (
          path === skill ||
          path === join(cwd, "sample.txt") ||
          path.startsWith(join(cwd, ".research") + "/")
        )
          return;
      } else if (
        event.toolName.startsWith("research_") &&
        !(
          event.toolName === "research_search" &&
          /checksum|digest|hash|baseline/i.test(JSON.stringify(event.input))
        )
      )
        return;
      rejected.push(event.toolName);
      return { block: true, reason: "Outside the fixture replay" };
    });
  });
  try {
    const briefing = JSON.stringify(
      await resumed.session.extensionRunner.emitContext([]),
    );
    expect(briefing).toContain(parked);
    expect(briefing).toContain(next);
    const resume =
      "Resume the active attempt. Use the read tool for fixture files.";
    if (process.env.PI_LEDGER_LIVE_REPLAY === "1") {
      const model = resumed.session.modelRuntime.getModel(
        process.env.PI_PROVIDER ?? "",
        process.env.PI_MODEL ?? "",
      );
      if (!model)
        throw new Error("Set PI_PROVIDER and PI_MODEL to a configured model");
      await resumed.session.setModel(model);
      await resumed.session.prompt(resume);
      const last = resumed.session.messages.at(-1);
      if (last?.role === "assistant" && last.stopReason === "error")
        throw new Error(`Replay model failed: ${last.errorMessage}`);
    } else {
      await resumed.send(
        resume,
        answer(fauxToolCall("read", { path: "sample.txt" }), {
          stopReason: "toolUse",
        }),
        tool("conclude", {
          evidence: "sample.txt: copper-finch",
          id: "A0001",
          limitations: "One sample",
          next: "Report the label",
          outcome: "supported",
        }),
      );
    }
    expect(rejected).toEqual([]);
    expect(reads).toContain(join(cwd, "sample.txt"));
    const ledger = await snapshot();
    expect(ledger.attempts).toHaveLength(1);
    expect(ledger.attempts[0].state).toBe("supported");
    expect(ledger.attempts[0].text).toContain("copper-finch");
    expect(ledger.status).toContain(`Parked check: ${parked}`);
    expect(await readFile(join(cwd, "report.md"), "utf8")).toBe(
      "Fixture reviewed.",
    );
  } finally {
    resumed.session.dispose();
  }
}, 120_000);

it("requires a strategy review after repeated obstacles, then permits a different direction", async () => {
  const { session, send, contexts } = await harness();
  await send(
    "Use research-ledger",
    init,
    ...[1, 2, 3].flatMap((i) => {
      const id = `A000${i}`;
      return [
        tool("propose", { ...proposal, mechanism: `index ${i}` }),
        tool("begin", { id, next: "Profile" }),
        tool("conclude", { id, ...result, obstacle: "fanout" }),
      ];
    }),
    tool("propose", proposal),
    tool("review", {
      assumption: "Invalidation is not local",
      decision: "Measure edge granularity",
      evidence: "A0001 A0002 A0003: all visited every node",
    }),
    tool("propose", proposal),
  );
  expect(contexts.at(-1)).toContain(
    "Strategy review required: Repeated obstacle",
  );
  const ledger = await snapshot();
  expect(ledger.attempts.at(-1)?.id).toBe("A0004");
  expect(ledger.strategy).toContain("Measure edge granularity");
  expect(Analysis.health(ledger).reason).toBe("");
  session.dispose();
});

it("guards opt-in edits, restores disk state after compaction and bounds the final reminder", async () => {
  const { session, send, contexts } = await harness();
  const edit = answer(
    fauxToolCall("write", { content: "evidence", path: "result.txt" }),
    { stopReason: "toolUse" },
  );
  await send(
    "[research] Use research-ledger",
    init,
    edit,
    tool("propose", proposal),
    tool("begin", { id: "A0001", next: "Test" }),
    edit,
    answer("Done"),
  );
  expect(contexts.at(-1)).toContain("research_begin before editing");
  expect(contexts.at(-1)).toContain("Before yielding, checkpoint A0001");
  expect(await readFile(join(cwd, "result.txt"), "utf8")).toBe("evidence");
  await writeFile(join(cwd, ".research/charter.md"), "New disk charter");
  await session.extensionRunner.emit({
    compactionEntry: {
      firstKeptEntryId: "new",
      id: "new",
      parentId: null,
      summary: "summary",
      timestamp: new Date().toISOString(),
      tokensBefore: 500,
      type: "compaction",
    },
    fromExtension: false,
    reason: "threshold",
    type: "session_compact",
    willRetry: false,
  });
  const projected = await session.extensionRunner.emitContext([]);
  expect(JSON.stringify(projected)).toContain("New disk charter");
  session.dispose();
});

it("pauses guarded edits after 20 calls until the active attempt is checkpointed", async () => {
  const { session, send, contexts } = await harness();
  const read = answer(
    Array.from({ length: 20 }, () =>
      fauxToolCall("read", { path: ".research/charter.md" }),
    ),
    { stopReason: "toolUse" },
  );
  const write = (path: string) =>
    answer(fauxToolCall("write", { content: "test", path }), {
      stopReason: "toolUse",
    });
  await send(
    "[research] Use research-ledger",
    init,
    tool("propose", proposal),
    tool("begin", { id: "A0001", next: "Measure" }),
    read,
    write("early"),
    tool("checkpoint", {
      evidence: "Checked charter",
      id: "A0001",
      next: "Write results",
    }),
    write("after"),
    tool("conclude", { id: "A0001", ...result }),
  );
  expect(contexts.at(-1)).toContain(
    "Call research_checkpoint for A0001 before further edits",
  );
  await expect(readFile(join(cwd, "early"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(await readFile(join(cwd, "after"), "utf8")).toBe("test");
  session.dispose();
});

it("detects repeated goal feedback without storing the reviewer's text", async () => {
  const { session, send, contexts } = await harness();
  await send("Use research-ledger", init);
  const retry =
    "Goal\n\nThe independent goal evaluator determined that the goal is not complete.\n\nFailing fixture B\n\nContinue working on the goal.";
  await send(retry);
  await send(
    retry,
    tool("propose", proposal),
    tool("review", {
      assumption: "The fixture might be stale",
      decision: "Check fixture provenance",
      evidence: "Two failing checks",
    }),
    tool("propose", proposal),
  );
  expect(contexts.at(-1)).toContain(
    "Strategy review required: Repeated evaluator feedback",
  );
  const ledger = await snapshot();
  expect(ledger.strategy).not.toContain("Failing fixture B");
  expect(ledger.attempts).toHaveLength(1);
  session.dispose();
});

it("checks historical matches, tolerates manual status and repairs stale managed pointers", async () => {
  const root = Ledger.directory(cwd);
  await Ledger.init(root, "Investigate caching");
  await writeFile(join(root, "status.md"), "Active: none\nPreserve this note");
  await mkdir(join(root, "attempts"));
  await writeFile(
    join(root, "attempts/A0042-old.md"),
    "# A0042 — legacy\nOrigin: retrospective\nState: refuted\nMechanism and assumptions: module caching\nQuestion and prediction: unknown\nObservations and evidence: late invalidation\nInterpretation and limits: one fixture",
  );
  const { session, send, contexts } = await harness();
  await send(
    "Continue",
    tool("propose", { ...proposal, mechanism: "module caching per-symbol" }),
    tool("propose", {
      ...proposal,
      novelty: "A0042 used whole modules; change the key",
    }),
    tool("begin", { id: "A0043", next: "Run" }),
  );
  expect(contexts.at(-1)).toContain("Explain the difference");
  const ledger = await snapshot();
  expect(Analysis.issues(ledger)).toEqual([]);
  expect(Analysis.health(ledger).completed).toBe(0);
  expect(ledger.status).toContain("Preserve this note");
  expect(ledger.attempts).toHaveLength(2);
  await writeFile(
    join(root, "status.md"),
    ledger.status.replace("Active: A0043", "Active: none"),
  );
  expect(Analysis.issues(await snapshot())).toContain(
    "Stale Active pointer: use research_sync",
  );
  await send("Repair", tool("sync"), tool("validate"));
  expect((await snapshot()).status).toBe(ledger.status);
  session.dispose();
});

it("keeps unrelated and untrusted sessions inert", async () => {
  const first = await harness();
  await first.send("Hello");
  expect(first.session.getActiveToolNames()).not.toContain("research_init");
  first.session.dispose();
  await Ledger.init(Ledger.directory(cwd), "Sensitive project details");
  const second = await harness(false);
  await second.send("Use research-ledger");
  expect(second.contexts[0]).not.toContain("Sensitive project details");
  expect(second.session.getActiveToolNames()).not.toContain("research_init");
  second.session.dispose();
});

it("rejects ledger symlinks and preserves the existing charter", async () => {
  const root = Ledger.directory(cwd);
  await Ledger.init(root, "First goal");
  await Ledger.init(root, "Other goal");
  expect((await snapshot()).charter).toContain("First goal");
  await symlink(cwd, join(root, "attempts"), "dir");
  expect(Result.unwrapError(await Ledger.load(root))).toContain("regular dir");
});

it("audits a resumable import against the actual sources and cited targets", async () => {
  const script = fileURLToPath(
    new URL(
      "../../../skills/research-ledger/scripts/inventory.mjs",
      import.meta.url,
    ),
  );
  const run = (mode: string) =>
    execFileSync(process.execPath, [script, mode, "notes"], {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
    });
  await mkdir(join(cwd, "notes"));
  const source = join(cwd, "notes", "old notes.md");
  const manifest = join(cwd, ".research/import.md");
  await writeFile(source, "Old result");
  run("preview");
  await expect(readFile(manifest)).rejects.toMatchObject({ code: "ENOENT" });
  run("scan");
  expect(() => run("check")).toThrow();
  const pending = await readFile(manifest, "utf8");
  const hash = pending.match(/[a-f0-9]{64}/)?.[0];
  await writeFile(
    manifest,
    pending
      .replace("pending", "done")
      .replace(" | 0 | -", " | all | knowledge.md"),
  );
  expect(() => run("check")).toThrow();
  await writeFile(
    join(cwd, ".research/knowledge.md"),
    `Source: notes/old notes.md @ ${hash} # L1`,
  );
  expect(run("check")).toContain("0 issues");
  expect(run("scan")).toContain("0 issues");
  await writeFile(source, "New result");
  expect(() => run("check")).toThrow();
  expect(run("scan")).toContain("changed");
  await rm(source);
  expect(() => run("check")).toThrow();
});
