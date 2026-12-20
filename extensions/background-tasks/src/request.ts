import { Result } from "@praha/byethrow";
import { Type, type Static } from "typebox";
import * as Failure from "./failure.js";

export const schema = Type.Object({
  cancel: Type.Optional(
    Type.String({ description: "ID of a running background job to cancel." }),
  ),
  command: Type.Optional(
    Type.String({
      description: "Non-interactive /bin/sh command in the current directory.",
    }),
  ),
  progress: Type.Optional(
    Type.Boolean({
      description:
        "Show a compact output preview every 15s without waking the model. The drawer always has live streams.",
    }),
  ),
  timeout_seconds: Type.Optional(
    Type.Integer({
      description: "Maximum runtime; defaults to one hour.",
      maximum: 604800,
      minimum: 1,
    }),
  ),
});
export type Input = Static<typeof schema>;
export type T =
  | { readonly type: "list" }
  | { readonly type: "cancel"; readonly id: string }
  | {
      readonly type: "start";
      readonly command: string;
      readonly timeoutMs: number;
      readonly progress: boolean;
    };
export function parse(input: Input): Result.Result<T, Failure.T> {
  const fail = (message: string) =>
    Result.fail(Failure.create("input", message));
  if (input.command !== undefined && input.cancel !== undefined)
    return fail("Specify command or cancel, not both");
  if (input.command === undefined) {
    if (input.timeout_seconds !== undefined || input.progress !== undefined)
      return fail("timeout_seconds and progress require a command");
    return Result.succeed(
      input.cancel === undefined
        ? { type: "list" }
        : { id: input.cancel, type: "cancel" },
    );
  }
  if (!input.command.trim()) return fail("Specify a non-empty command");
  const seconds = input.timeout_seconds ?? 3600;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 604800)
    return fail("timeout_seconds must be an integer between 1 and 604800");
  return Result.succeed({
    command: input.command,
    progress: input.progress ?? false,
    timeoutMs: seconds * 1000,
    type: "start",
  });
}
