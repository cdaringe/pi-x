import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import { asError } from "./as-error.js";
import type * as TaskArgs from "./arguments.js";
import * as TaskModels from "./task-models.js";
import * as PromptEditor from "./task-prompt-editor.js";

interface Config {
  readonly args: TaskArgs.Draft;
  readonly chooseVerification: boolean;
  readonly ctx: ExtensionContext;
  readonly signal: AbortSignal;
}

const EVALUATOR = "Independent evaluator (AI checklist)";
const ORACLE = "Oracle command (exit code)";
const cancelled = () => new Error("task setup cancelled");

type TextDialog = Pick<Config, "ctx" | "signal"> & {
  readonly title: string;
  readonly hint: string;
};

function editText({ ctx, signal, title }: TextDialog) {
  return ctx.ui.custom<string | undefined>((tui, theme, keybindings, done) =>
    PromptEditor.create({
      done,
      keybindings,
      prompt: "",
      signal,
      theme,
      title,
      tui,
    }),
  );
}

async function requireText(dialog: TextDialog): Promise<string> {
  const { ctx, signal, title, hint } = dialog;
  if (!ctx.hasUI) throw new Error(`${title} is required`);
  while (true) {
    signal.throwIfAborted();
    const text = await (ctx.mode === "tui"
      ? editText(dialog)
      : ctx.ui.input(`${title} (required)`, hint, { signal }));
    signal.throwIfAborted();
    if (text === undefined) throw cancelled();
    const trimmed = text.trim();
    if (trimmed) return trimmed;
  }
}

const fill = Result.fn({
  catch: asError,
  try: async ({ args, chooseVerification, ctx, signal }: Config) => {
    signal.throwIfAborted();
    let kind = args.kind;
    if (chooseVerification) {
      const method = await ctx.ui.select(
        "How should the task be verified?",
        [EVALUATOR, ORACLE],
        { signal },
      );
      if (method !== EVALUATOR && method !== ORACLE) throw cancelled();
      kind = method === ORACLE ? "oracle" : "goal";
    }
    const prompt =
      args.prompt ??
      (await requireText({
        ctx,
        hint: "Describe the work and what counts as done",
        signal,
        title: "Task prompt",
      }));
    const oracleCommand =
      kind === "oracle"
        ? (args.oracleCommand ??
          (await requireText({
            ctx,
            hint: "A shell command such as npm test",
            signal,
            title: "Oracle command",
          })))
        : undefined;
    signal.throwIfAborted();
    return { ...args, kind, oracleCommand, prompt };
  },
});

export function resolve(config: Config) {
  const { ctx, signal } = config;
  return Result.pipe(
    fill(config),
    Result.bind("models", (args) => TaskModels.choose({ args, ctx, signal })),
  );
}
