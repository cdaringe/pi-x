import { StringEnum } from "@earendil-works/pi-ai";
import {
  withFileMutationQueue,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import { Type, type Static, type TSchema } from "typebox";
import * as Analysis from "./analysis.js";
import * as Attempt from "./attempt.js";
import * as Ledger from "./ledger.js";
import * as Retrieval from "./retrieval.js";
import type * as Session from "./session.js";
import * as Text from "./text.js";
import * as Workflow from "./workflow.js";

const line = (description: string) =>
  Type.String({
    description,
    maxLength: 1600,
    minLength: 1,
    pattern: "^(?!.*<!--)(?=.*\\S)[^\\r\\n]+$",
  });
const id = Type.String({ pattern: "^A[0-9]{4,}$" });
const next = line("Next concrete test, stopping point or reopening condition");
const evidence = line(
  "Observation with reproducible command, revision, artifact or source location",
);

type Command<S extends TSchema> = {
  readonly name: string;
  readonly description: string;
  readonly parameters: S;
} & (
  | {
      readonly mode: "init";
      readonly run: (
        root: string,
        input: Static<S>,
      ) => Result.ResultAsync<string, string>;
    }
  | {
      readonly mode: "inspect" | "update" | "start";
      readonly run: (
        ledger: Ledger.T,
        input: Static<S>,
      ) => Result.ResultMaybeAsync<string, string>;
    }
);

function execute<S extends TSchema>({
  command,
  root,
  input,
  session,
}: {
  command: Command<S>;
  root: string;
  input: Static<S>;
  session: Session.T;
}): Result.ResultAsync<string, string> {
  if (command.mode === "init") return command.run(root, input);
  return Result.pipe(
    Ledger.load(root),
    Result.andThen((ledger) =>
      command.mode === "inspect"
        ? Result.succeed(ledger)
        : Analysis.validate(ledger),
    ),
    Result.andThen((ledger) =>
      command.mode === "start"
        ? Workflow.allowNew(ledger, session.reviewReason)
        : Result.succeed(ledger),
    ),
    Result.andThen((ledger) => command.run(ledger, input)),
  );
}

const response = (result: Result.Result<string, string>) => ({
  content: [
    {
      text: Text.clip(
        Result.isSuccess(result) ? result.value : result.error,
        10000,
      ),
      type: "text" as const,
    },
  ],
  details: undefined,
  isError: Result.isFailure(result),
});

export function register(pi: ExtensionAPI, session: () => Session.T): void {
  const tool = <S extends TSchema>(command: Command<S>): void =>
    pi.registerTool({
      description: `${command.description} Output capped at 10k characters.`,
      async execute(_call, input, signal, _update, ctx) {
        if (!ctx.isProjectTrusted())
          return response(
            Result.fail("Research tools require a trusted project."),
          );
        const root = Ledger.directory(ctx.cwd);
        return withFileMutationQueue(root, async () =>
          response(
            signal?.aborted
              ? Result.fail("Cancelled")
              : await execute({ command, input, root, session: session() }),
          ),
        );
      },
      executionMode: "sequential",
      label: `Research: ${command.name}`,
      name: `research_${command.name}`,
      parameters: command.parameters,
    });
  tool({
    description:
      "Initialize .research/ for an authorized research goal. Never replace an existing charter.",
    mode: "init",
    name: "init",
    parameters: Type.Object({
      charter: line("User objective, success test and constraints"),
    }),
    run: (root, { charter }) => Ledger.init(root, charter),
  });
  tool({
    description:
      "Retrieve prior attempts, failure symptoms, frontier, strategy and knowledge by keywords. Use aliases too.",
    mode: "inspect",
    name: "search",
    parameters: Type.Object({ query: line("Mechanism, symptom or A ID") }),
    run: (ledger, { query }) => Result.succeed(Retrieval.search(ledger, query)),
  });
  tool({
    description: "Read current briefing, metrics and approach map.",
    mode: "inspect",
    name: "frontier",
    parameters: Type.Object({}),
    run: (ledger) =>
      Result.succeed(
        `${Analysis.briefing(ledger, "")}\n${session().calls} calls since checkpoint. ${session().reviewReason}\n${ledger.frontier}`,
      ),
  });
  tool({
    description:
      "Check ledger structure, IDs and pointers. For source coverage also run the skill's inventory check.",
    mode: "inspect",
    name: "validate",
    parameters: Type.Object({}),
    run: (ledger) =>
      Result.pipe(
        Analysis.validate(ledger),
        Result.map(
          (valid) => `Structure OK. ${Analysis.health(valid).metrics}`,
        ),
      ),
  });
  tool({
    description:
      "Rebuild managed status and frontier sections after interrupted writes.",
    mode: "inspect",
    name: "sync",
    parameters: Type.Object({}),
    run: Ledger.sync,
  });
  tool({
    description:
      "Record a new hypothesis after searching. Inspect returned matches before beginning.",
    mode: "start",
    name: "propose",
    parameters: Type.Object({
      hypothesis: line("Question and falsifiable prediction"),
      mechanism: line("Stable approach name, aliases and assumptions"),
      novelty: line(
        "Cite the nearest A IDs and material difference, or describe search scope if no match",
      ),
      replication: Type.Optional(
        line(
          "Only for a deliberate repeat: unresolved evidence and why repeating would resolve it",
        ),
      ),
      test: line("Test, baseline, success and stop conditions"),
    }),
    run: Workflow.propose,
  });
  tool({
    description: "Activate one proposed ID after the novelty check.",
    mode: "start",
    name: "begin",
    parameters: Type.Object({ id, next }),
    run: (ledger, input) =>
      Workflow.transition(ledger, { ...input, kind: "begin" }),
  });
  tool({
    description: "Persist an observation and next step for the active ID.",
    mode: "update",
    name: "checkpoint",
    parameters: Type.Object({ evidence, id, next }),
    run: (ledger, input) =>
      Workflow.transition(ledger, { ...input, kind: "checkpoint" }),
  });
  tool({
    description:
      "Close the active attempt. Include evidence even for negative results.",
    mode: "update",
    name: "conclude",
    parameters: Type.Object({
      evidence,
      id,
      limitations: line("Interpretation, scope and what remains open"),
      next,
      obstacle: Type.Optional(line("Stable name for recurring blocker")),
      outcome: StringEnum(Attempt.outcomes),
    }),
    run: (ledger, input) =>
      Workflow.transition(ledger, { ...input, kind: "conclude" }),
  });
  tool({
    description:
      "Record a strategy review: cite recent IDs, challenge a shared assumption and select a distinguishing test. Does not change the goal.",
    mode: "update",
    name: "review",
    parameters: Type.Object({
      assumption: line("Assumption to challenge and alternative explanation"),
      decision: line(
        "Change of direction or justified continuation and next discriminating test",
      ),
      evidence,
    }),
    run: (ledger, input) =>
      Workflow.review({ input, ledger, trigger: session().reviewReason }),
  });
}
