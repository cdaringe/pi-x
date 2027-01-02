import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  SessionManager,
  SettingsManager,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished, vi } from "vitest";
import checkpoint from "../src/index.js";

const setup = async ({
  extra,
  project = (root: string) => {
    writeFileSync(join(root, "AGENTS.md"), "initial project rules");
    return root;
  },
  random = () => 0,
}: {
  extra?: ExtensionFactory;
  project?: (root: string) => string;
  random?: () => number;
} = {}) => {
  const root = mkdtempSync(join(tmpdir(), "alignment-"));
  const cwd = project(root);
  const agentDir = mkdtempSync(join(tmpdir(), "agent-"));
  const rules = join(cwd, "AGENTS.md");
  const global = join(agentDir, "AGENTS.md");
  writeFileSync(global, "initial global rules");
  const faux = fauxProvider();
  const services = await createAgentSessionServices({
    agentDir,
    cwd,
    resourceLoaderOptions: {
      extensionFactories: [
        (pi) => pi.registerProvider(faux.provider),
        ...(extra ? [extra] : []),
        (pi) => checkpoint(pi, random),
      ],
      noExtensions: true,
      noPromptTemplates: true,
      noSkills: true,
      noThemes: true,
    },
    settingsManager: SettingsManager.inMemory({
      compaction: { enabled: false },
      retry: { enabled: false },
    }),
  });
  const { session } = await createAgentSessionFromServices({
    model: faux.getModel(),
    services,
    sessionManager: SessionManager.inMemory(cwd),
  });
  const errors: unknown[] = [];
  onTestFinished(() => {
    session.dispose();
    for (const dir of [root, agentDir])
      rmSync(dir, { force: true, recursive: true });
    expect(errors).toEqual([]);
  });
  await session.bindExtensions({
    mode: "print",
    onError: (error) => errors.push(error),
  });
  const results = () => session.messages.filter((m) => m.role === "toolResult");
  return { cwd, faux, global, results, rules, session };
};

const batch = (...paths: string[]) =>
  fauxAssistantMessage(
    paths.map((path) => fauxToolCall("write", { content: "done", path })),
    { stopReason: "toolUse" },
  );
const done = () => fauxAssistantMessage("finished");

it("holds the whole first batch, permits a revised action and resets on a new user request", async () => {
  const { cwd, rules, global, faux, session, results } = await setup();
  faux.setResponses([
    batch("wrong.js", "sibling.js"),
    batch("right.ts"),
    batch("more.ts"),
    done(),
    done(),
    batch("later.js"),
    done(),
  ]);
  await session.prompt("Implement a feature");
  expect(existsSync(join(cwd, "wrong.js"))).toBe(false);
  expect(existsSync(join(cwd, "sibling.js"))).toBe(false);
  expect(readFileSync(join(cwd, "right.ts"), "utf8")).toBe("done");
  expect(readFileSync(join(cwd, "more.ts"), "utf8")).toBe("done");
  const [first, sibling] = results();
  expect(first?.content).toEqual([
    {
      text: expect.stringMatching(/^Alignment checkpoint\./),
      type: "text",
    },
  ]);
  for (const text of [rules, global, "If the action complies, issue it again"])
    expect(JSON.stringify(first?.content)).toContain(text);
  expect(sibling?.content).toEqual([
    {
      text: "Held with the same alignment checkpoint. This call did not run.",
      type: "text",
    },
  ]);
  await session.prompt("Text only");
  expect(faux.state.callCount).toBe(5);
  await session.prompt("Another task");
  expect(results().map((result) => result.isError)).toEqual([
    true,
    true,
    false,
    false,
    true,
  ]);
});

it.each([
  { blocked: true, marker: "directory", repoRules: true },
  { blocked: true, marker: "file", repoRules: true },
  { blocked: false, marker: "directory", repoRules: false },
  { blocked: false, marker: "none", repoRules: true },
])(
  "scopes nested checks to the nearest repo: %o",
  async ({ marker, repoRules, blocked }) => {
    const { faux, session, results } = await setup({
      project: (root) => {
        const repo = join(root, "repo");
        const cwd = join(repo, "src");
        mkdirSync(cwd, { recursive: true });
        writeFileSync(join(root, "AGENTS.md"), "outside rules");
        if (marker === "directory") mkdirSync(join(repo, ".git"));
        if (marker === "file")
          writeFileSync(join(repo, ".git"), "gitdir: ../metadata");
        if (repoRules) writeFileSync(join(repo, "AGENTS.md"), "repo rules");
        else writeFileSync(join(repo, "CLAUDE.md"), "other context");
        return cwd;
      },
    });
    faux.setResponses([batch("first", "sibling"), done()]);
    await session.prompt("Work");
    expect(results().map((result) => result.isError)).toEqual([
      blocked,
      blocked,
    ]);
  },
);

it("halves the chance only after a block and makes one decision per batch", async () => {
  const random = vi
    .fn(() => 0.125)
    .mockReturnValueOnce(0.5)
    .mockReturnValueOnce(0.49)
    .mockReturnValueOnce(0.25)
    .mockReturnValueOnce(0.24);
  const { faux, session, results } = await setup({ random });
  const checks = [
    ["first", true],
    ["skip at 50%", false],
    ["block at 50%", true],
    ["skip at 25%", false],
    ["block at 25%", true],
    ["skip at 12.5%", false],
  ] as const;
  faux.setResponses([
    done(),
    ...checks.flatMap((_, index) => [
      batch(`${index}-a`, `${index}-b`),
      done(),
    ]),
  ]);
  await session.prompt("Text only");
  expect(random).not.toHaveBeenCalled();
  for (const [prompt] of checks) await session.prompt(prompt);
  expect(results().map((result) => result.isError)).toEqual(
    checks.flatMap(([, blocked]) => [blocked, blocked]),
  );
  expect(random).toHaveBeenCalledTimes(checks.length - 1);
});

it("refreshes changed instructions even when the batch passes", async () => {
  const random = vi.fn(() => 0).mockReturnValueOnce(0.5);
  const { rules, faux, session, results } = await setup({ random });
  faux.setResponses([
    batch("first"),
    () => {
      writeFileSync(rules, "changed rules");
      return batch("passes", "sibling");
    },
    ({ messages }) => {
      expect(getCurrentSystemPrompt(messages)).toContain("changed rules");
      return batch("continues");
    },
    done(),
  ]);
  await session.prompt("Work");
  expect(results().map((result) => result.isError)).toEqual([
    true,
    false,
    false,
    false,
  ]);
  expect(random).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  "refreshes both rule sources and rechecks mid-run changes (forced prompt: %s)",
  async (forced) => {
    const { rules, global, faux, session, results } = await setup({
      extra: (pi) => {
        if (forced)
          pi.on("before_agent_start", (event) => ({
            systemPrompt: `${event.systemPrompt}\nCLM guidance`,
          }));
      },
    });
    writeFileSync(global, "new global rules");
    writeFileSync(rules, "new project rules");
    const prompts: string[] = [];
    faux.setResponses([
      ({ messages }) => {
        prompts.push(getCurrentSystemPrompt(messages));
        return batch("first");
      },
      () => {
        writeFileSync(rules, "updated $& rules");
        return batch("stale");
      },
      ({ messages }) => {
        prompts.push(
          forced
            ? JSON.stringify(messages.at(-1))
            : getCurrentSystemPrompt(messages),
        );
        return batch("revised");
      },
      done(),
    ]);
    await session.prompt("Work");
    expect(prompts[0]).toContain("new global rules");
    expect(prompts[0]).toContain("new project rules");
    expect(prompts[1]).toContain("updated $& rules");
    expect(prompts[1]).not.toContain("new project rules");
    if (forced) {
      expect(prompts[0]).toContain("CLM guidance");
      expect(prompts[1]).toContain("Updated instructions");
    }
    expect(results().map((result) => result.isError)).toEqual([
      true,
      true,
      false,
    ]);
  },
);

it("does not rearm after native compaction", async () => {
  const { session, faux, results } = await setup();
  faux.setResponses([
    batch("first"),
    batch("ok"),
    async () => {
      await session.extensionRunner.emit({
        compactionEntry: {
          firstKeptEntryId: "c",
          id: "c",
          parentId: null,
          summary: "Earlier work",
          timestamp: new Date().toISOString(),
          tokensBefore: 1234,
          type: "compaction",
        },
        fromExtension: false,
        reason: "threshold",
        type: "session_compact",
        willRetry: false,
      });
      return batch("after-compaction");
    },
    done(),
  ]);
  await session.prompt("Work");
  expect(results().map((result) => result.isError)).toEqual([
    true,
    false,
    false,
  ]);
});

it("does not rearm on a new CLM revision", async () => {
  const { session, faux, results } = await setup({
    extra: (pi) => {
      pi.on("turn_end", ({ turnIndex }) => {
        if (turnIndex === 1)
          pi.appendEntry("live-context-state", {
            enabled: true,
            lastOutcome: { kind: "applied" },
            revision: 1,
            version: 1,
          });
      });
    },
  });
  faux.setResponses([batch("first"), batch("ok"), batch("after-edit"), done()]);
  await session.prompt("Work");
  expect(results().map((result) => result.isError)).toEqual([
    true,
    false,
    false,
  ]);
});
