import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Result } from "@praha/byethrow";
import { z } from "zod";
import { defaults, type Limits } from "./policy.js";

const windowMs = z.int().min(1).max(defaults.totalMs).optional();
// The config limit counts Unicode code points, including multiline file values.
const expectedValue = z
  .string()
  .regex(/^.{1,1024}$/su, "Expected 1–1024 characters");
const file = z.looseObject({
  equals: expectedValue,
  path: z.string().min(1),
  stream: z.never().optional(),
});
const output = z.strictObject({
  equals: expectedValue.regex(/^[^\r\n]+$/, "Expected a single output line"),
  stream: z.enum(["stdout", "stderr"]),
});
const checkpoint = z.union([file, output]);

function distinctCheckpoints(points: Checkpoint[]): boolean {
  for (const [index, point] of points.entries()) {
    if (
      points
        .slice(0, index)
        .some((previous) => isDeepStrictEqual(point, previous))
    )
      return false;
  }
  return true;
}

const checkpoints = z
  .array(checkpoint)
  .min(1)
  .max(32, { abort: true })
  .refine(distinctCheckpoints, "Expected distinct checkpoints");
const rules = z.array(
  z.looseObject({
    checkpoints,
    command: z.string().min(1),
    cwd: z.string().startsWith("/"),
    windowMs,
  }),
);
const settings = z.strictObject({ rules: rules.optional(), windowMs });
export type Checkpoint = z.infer<typeof checkpoint>;
export type FileCheckpoint = z.infer<typeof file>;
export type OutputCheckpoint = z.infer<typeof output>;
export const isFile = (point: Checkpoint): point is FileCheckpoint =>
  "path" in point;
export type Rules = z.infer<typeof rules>;

export interface T {
  readonly limits: Limits;
  readonly rules: Rules;
}

export function parse(value: unknown): Result.Result<T, string> {
  const parsed = settings.safeParse(
    Array.isArray(value) ? { rules: value } : value,
  );
  if (!parsed.success) return Result.fail(z.prettifyError(parsed.error));
  return Result.succeed({
    limits: { ...defaults, idleMs: parsed.data.windowMs ?? defaults.idleMs },
    rules: parsed.data.rules ?? [],
  });
}

function readText(path: string): Result.Result<string, string> {
  try {
    return Result.succeed(readFileSync(path, "utf8"));
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT"
      ? Result.succeed("{}")
      : Result.fail(String(error));
  }
}

const decodeJson = Result.fn({
  catch: String,
  try: (text: string): unknown => JSON.parse(text),
});

export const read = (path: string): Result.Result<T, string> =>
  Result.pipe(
    readText(path),
    Result.andThen(decodeJson),
    Result.andThen(parse),
  );
