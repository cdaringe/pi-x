import { Result } from "@praha/byethrow";

export type Kind =
  | "input"
  | "spawn"
  | "signal"
  | "cleanup"
  | "host"
  | "aborted";
export interface T {
  readonly cause?: unknown;
  readonly kind: Kind;
  readonly message: string;
}
export const create = (kind: Kind, message: string, cause?: unknown): T => ({
  cause,
  kind,
  message,
});
export const from =
  (kind: Kind) =>
  (cause: unknown): T =>
    create(kind, cause instanceof Error ? cause.message : String(cause), cause);
export const attempt = <A>(kind: Kind, run: () => A): Result.Result<A, T> =>
  Result.try({ catch: from(kind), try: run });
export const hasCode = (error: T, code: string): boolean =>
  typeof error.cause === "object" &&
  error.cause !== null &&
  "code" in error.cause &&
  error.cause.code === code;
