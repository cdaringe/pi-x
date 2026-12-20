import { Result } from "@praha/byethrow";

/** External session/provider data is untrusted, even when TypeScript callers are not. */
export function record(
  value: unknown,
): Result.Result<Record<string, unknown>, string> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Result.succeed(value as Record<string, unknown>)
    : Result.fail("expected an object");
}

export function positive(value: unknown): Result.Result<number, string> {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Result.succeed(value)
    : Result.fail("expected a finite positive number");
}
