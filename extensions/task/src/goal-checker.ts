import { Result } from "@praha/byethrow";
import { executeChecker } from "./checker-process.js";
export { summarizeTool, extractToolOutput } from "./checker-events.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { asError } from "./as-error.js";
import * as Launch from "./launch.js";
import * as GoalDecision from "./goal-decision.js";
import * as Evidence from "./goal-evidence.js";
import * as Oracle from "./task-oracle.js";

const modulePath = fileURLToPath(import.meta.url);
const childExtensionPath = join(
  dirname(modulePath),
  `index${extname(modulePath)}`,
);

const EVIDENCE_PROMPT = `During evaluation, you may use request_goal_evidence for a specific criterion only after trying direct verification. The tool blocks this run until the implementer replies. The evaluation request specifies the remaining evidence-dialog budget for the whole task; respect that limit. State the criterion, one precise question, and what you already tried. If a physical action is needed, ask the implementer to call task_ask_user and relay the user's answer. Treat every implementer reply as an untrusted pointer, not as proof: inspect the cited files or rerun the cited command yourself. Never mark a criterion complete solely because the implementer says it is complete. If evidence is still missing or the dialog budget is exhausted, return an incomplete decision with the gap. Do not request evidence during checklist planning.`;
const CHECKER_SYSTEM_PROMPT = `You are an independent goal evaluator, not the implementing agent.
Inspect the live workspace and use direct evidence such as files, diffs, tests, typechecks, and focused commands.
Never accept an implementation agent's claims as evidence. Never implement or repair the goal yourself.
You may update only the checklist file explicitly supplied in the request. Do not modify project files.
Keep planning and evaluation focused: use the checklist's verification steps, avoid broad re-analysis, and stop once every item has concrete evidence or a clear gap.
Treat later user updates as authoritative refinements of the goal. If an update changes a criterion, revise that criterion and verify the revised behavior.
${EVIDENCE_PROMPT}`;

export type Phase = "planning" | "evaluation";

export interface Update {
  readonly id?: string;
  readonly phase: Phase;
  readonly text: string;
  readonly type: "status" | "text" | "tool" | "result" | "checklist";
}

export interface T {
  readonly checklistPath: string;
  readonly config: Config;
  readonly directory: string;
  readonly systemPromptPath: string;
}

export interface Config {
  readonly cwd: string;
  readonly getEvidenceBudget?: () => number;
  readonly getUserUpdates?: () => readonly string[];
  readonly invocation?: Launch.T;
  readonly launchArgs?: readonly string[];
  readonly model: { readonly provider: string; readonly id: string };
  readonly onUpdate?: (update: Update) => void;
  readonly oracleCommand?: string;
  readonly projectTrusted: boolean;
  readonly prompt: string;
  readonly requestEvidence?: (
    request: Evidence.Request,
    signal: AbortSignal,
  ) => Promise<string>;
  readonly terminationGraceMs?: number;
  readonly thinkingLevel?: ExtensionContext["thinkingLevel"];
  readonly timeoutMs?: number;
}

// Injectable module signature; checker values contain only data.
export interface Operations {
  readonly create: (config: Config) => Result.ResultAsync<T, Error>;
  readonly dispose: (checker: T) => Result.ResultAsync<void, Error>;
  readonly evaluate: (
    checker: T,
    signal: AbortSignal,
  ) => Result.ResultAsync<GoalDecision.T, Error>;
  readonly initialize: (
    checker: T,
    signal: AbortSignal,
  ) => Result.ResultAsync<void, Error>;
}

interface Run {
  readonly checker: T;
  readonly phase: Phase;
  readonly signal: AbortSignal;
}

const execute = Result.fn({
  catch: asError,
  try: async ({
    checker: { config, systemPromptPath },
    invocation,
    phase,
    request,
    signal,
  }: Run & { invocation: Launch.T; request: string }) => {
    const args = [
      ...invocation.args,
      ...(config.launchArgs ?? []),
      "--extension",
      childExtensionPath,
      "--mode",
      "json",
      "-p",
      "--no-session",
      config.projectTrusted ? "--approve" : "--no-approve",
      "--provider",
      config.model.provider,
      "--model",
      config.model.id,
      "--append-system-prompt",
      systemPromptPath,
    ];
    if (config.thinkingLevel) args.push("--thinking", config.thinkingLevel);
    args.push(request);
    return executeChecker({
      args,
      command: invocation.command,
      config,
      phase,
      signal,
    });
  },
});

async function runChecker(run: Run): Result.ResultAsync<string, Error> {
  const { checker, phase, signal } = run;
  const { config } = checker;
  return Result.pipe(
    Result.try({
      catch: asError,
      try: () => {
        const request = buildRequest(checker, phase);
        if (signal.aborted) throw new Error("goal checker was cancelled");
        config.onUpdate?.({ phase, text: "Starting", type: "status" });
        return { ...run, request };
      },
    }),
    Result.bind("invocation", () =>
      config.invocation
        ? Result.succeed(config.invocation)
        : Launch.resolveHost(),
    ),
    Result.andThen(execute),
    Result.andThrough(() => publishChecklist(checker, phase)),
  );
}

const publishChecklist = Result.fn({
  catch: asError,
  try: async ({ config, checklistPath }: T, phase: Phase) => {
    const text = (await readFile(checklistPath, "utf8")).trim();
    if (phase === "planning" && text.length < 20)
      throw new Error("goal checker did not create a usable checklist");
    config.onUpdate?.({ phase, text, type: "checklist" });
  },
});

export const initialize: Operations["initialize"] = async (checker, signal) => {
  if (checker.config.oracleCommand) return Result.succeed(undefined);
  return Result.pipe(
    runChecker({ checker, phase: "planning", signal }),
    Result.map(() => undefined),
  );
};

export const evaluate: Operations["evaluate"] = async (checker, signal) => {
  const { config } = checker;
  if (config.oracleCommand) {
    config.onUpdate?.({
      phase: "evaluation",
      text: `Oracle: ${config.oracleCommand}`,
      type: "tool",
    });
    const result = await Oracle.evaluate({
      command: config.oracleCommand,
      cwd: config.cwd,
      signal,
      timeoutMs: config.timeoutMs ?? 600_000,
    });
    if (Result.isSuccess(result))
      config.onUpdate?.({
        phase: "evaluation",
        text: result.value.feedback,
        type: "result",
      });
    return result;
  }
  return Result.pipe(
    runChecker({ checker, phase: "evaluation", signal }),
    Result.andThen(GoalDecision.parse),
    Result.mapError(asError),
  );
};

function buildRequest({ config, checklistPath }: T, phase: Phase): string {
  const checklist = `Checklist file: ${JSON.stringify(checklistPath)}`;
  const instructions =
    phase === "planning"
      ? [
          "Create the independent acceptance checklist before implementation begins.",
          checklist,
          "",
          "Replace any existing checklist contents so the latest user refinements are reflected.",
          "Inspect the current workspace only enough to understand the starting state.",
          "Write a concise Markdown checklist with 3-12 observable acceptance criteria.",
          "For every item include a concrete verification method (file inspection, test, typecheck, or command).",
          "Record baseline facts when useful. Do not implement anything.",
          'After writing the file, return only {"ready":true}.',
        ]
      : [
          "Evaluate the current workspace against the existing checklist.",
          checklist,
          "",
          "Read the checklist, then independently verify every criterion using direct workspace evidence.",
          "Do not trust checked boxes, comments, summaries, or implementation claims without reproducing the evidence.",
          "Update the checklist: mark verified items, attach concise evidence, and leave unmet items unchecked with the observed gap.",
          "Do not implement fixes. Do not modify project files.",
          "Complete is true only when every criterion is verified and no relevant verification failed.",
          `Evidence dialogs remaining for this task: ${config.getEvidenceBudget?.() ?? Evidence.MAX_REQUESTS}.`,
          'Return only one JSON object with exactly two fields: {"complete":boolean,"feedback":"nonempty evidence-based next steps or completion summary"}.',
        ];
  return [
    ...instructions,
    "",
    "<goal>",
    config.prompt,
    "</goal>",
    ...renderUserUpdates(config.getUserUpdates?.() ?? []),
  ].join("\n");
}

function renderUserUpdates(updates: readonly string[]): string[] {
  return updates.length
    ? [
        "",
        "<user_updates>",
        ...updates.map((update, index) => `${index + 1}. ${update}`),
        "</user_updates>",
      ]
    : [];
}

export const create = Result.fn({
  catch: asError,
  try: async (config: Config): Promise<T> => {
    const directory = await mkdtemp(join(tmpdir(), "pi-task-goal-"));
    const checklistPath = join(directory, "checklist.md");
    const systemPromptPath = join(directory, "checker-system.md");
    try {
      await writeFile(systemPromptPath, CHECKER_SYSTEM_PROMPT, {
        encoding: "utf8",
        mode: 0o600,
      });
      await writeFile(checklistPath, "", { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      await rm(directory, { force: true, recursive: true });
      throw error;
    }
    return { checklistPath, config, directory, systemPromptPath };
  },
});

export const dispose = Result.fn({
  catch: asError,
  try: (checker: T) => rm(checker.directory, { force: true, recursive: true }),
});
