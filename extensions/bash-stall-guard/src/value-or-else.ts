import { Result } from "@praha/byethrow";

export const valueOrElse =
  <Failure, Fallback>(recover: (error: Failure) => Fallback) =>
  <Value>(result: Result.Result<Value, Failure>): Value | Fallback =>
    Result.isSuccess(result) ? result.value : recover(result.error);
