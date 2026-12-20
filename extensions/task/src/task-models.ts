import { Result } from "@praha/byethrow";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { asError } from "./as-error.js";
import type * as TaskArgs from "./arguments.js";
import * as ChoicePicker from "./choice-picker.js";

type Model = NonNullable<ExtensionContext["model"]>;

export interface T {
  readonly checker: Model;
  readonly implementer: Model;
  readonly original?: Model;
}

export const format = (model: Model): string => `${model.provider}/${model.id}`;

export const matches = (left: Model | undefined, right: Model): boolean =>
  left?.provider === right.provider && left.id === right.id;

export function list(
  ctx: ExtensionContext,
  preferred?: Model,
): readonly Model[] {
  const available = ctx.scopedModels.length
    ? ctx.scopedModels.map(({ model }) => model)
    : ctx.modelRegistry.getAvailable();
  return [
    ...new Map(
      [preferred, ...available]
        .filter((model): model is Model => model !== undefined)
        .map((model) => [format(model), model]),
    ).values(),
  ];
}

async function chooseOne({
  ctx,
  role,
  reference,
  preferred,
  defaults,
  signal,
}: {
  ctx: ExtensionContext;
  role: "implementer" | "checker";
  reference?: string;
  preferred?: Model;
  defaults: boolean;
  signal: AbortSignal;
}): Promise<Result.Result<Model, Error>> {
  const models = list(ctx, preferred);
  if (reference) {
    const chosen = models.find((model) => format(model) === reference);
    return chosen
      ? Result.succeed(chosen)
      : Result.fail(
          new Error(
            `${role} model ${JSON.stringify(reference)} is unavailable`,
          ),
        );
  }
  if (defaults && preferred) return Result.succeed(preferred);
  if (!ctx.hasUI)
    return Result.fail(
      new Error(
        defaults
          ? `no default ${role} model is available; pass --${role}-model`
          : `select a ${role} model with --${role}-model or pass -d`,
      ),
    );
  const choices = models.map(format);
  if (!choices.length)
    return Result.fail(new Error(`no ${role} models are available`));
  return Result.pipe(
    pickModel({
      choices,
      ctx,
      searchPlaceholder: "provider/model",
      searchTitle: "Search model IDs",
      signal,
      title: preferred
        ? `Select ${role} model (default: ${format(preferred)})`
        : `Select ${role} model`,
    }),
    Result.andThen((choice) => {
      const chosen = models.find((model) => format(model) === choice);
      return chosen
        ? Result.succeed(chosen)
        : Result.fail(new Error("model selection cancelled"));
    }),
  );
}

const pickModel = Result.fn({ catch: asError, try: ChoicePicker.choose });

export function choose({
  args,
  ctx,
  signal,
}: {
  args: Pick<
    TaskArgs.Draft,
    "checkerModel" | "defaults" | "implementerModel" | "kind"
  >;
  ctx: ExtensionContext;
  signal: AbortSignal;
}): Result.ResultAsync<T, Error> {
  const selection = { ctx, defaults: args.defaults, signal };
  return Result.pipe(
    chooseOne({
      ...selection,
      preferred: ctx.model,
      reference: args.implementerModel,
      role: "implementer",
    }),
    Result.map((implementer) => ({ implementer })),
    Result.bind("checker", ({ implementer }) =>
      args.kind === "oracle"
        ? Result.succeed(implementer)
        : chooseOne({
            ...selection,
            preferred: implementer,
            reference: args.checkerModel,
            role: "checker",
          }),
    ),
    Result.map((models) => ({ ...models, original: ctx.model })),
  );
}
