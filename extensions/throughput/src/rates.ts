import { Result } from "@praha/byethrow";
import { positive, record } from "./validation.js";

export interface Sample {
  decode?: number;
  model: string;
  pp?: number;
  provider: string;
}

/** Keep usable observations even if the other metric is missing or corrupt. */
export function parseSample(data: unknown): Result.Result<Sample, string> {
  return Result.pipe(
    record(data),
    Result.andThen((value) => {
      if (typeof value.provider !== "string" || typeof value.model !== "string")
        return Result.fail("sample is missing its provider/model identity");
      const pp = Result.unwrap(positive(value.pp), undefined);
      const decode = Result.unwrap(positive(value.decode), undefined);
      return pp === undefined && decode === undefined
        ? Result.fail("sample has no valid rates")
        : Result.succeed({
            decode,
            model: value.model,
            pp,
            provider: value.provider,
          });
    }),
  );
}

export function rate(tokens: number, milliseconds: number): number | undefined {
  return Result.pipe(
    positive(tokens),
    Result.andThen((count) =>
      Result.pipe(
        positive(milliseconds),
        Result.andThen((duration) => positive((count / duration) * 1000)),
      ),
    ),
    Result.unwrap(undefined),
  );
}

/** First observation seeds the EWMA; missing/invalid observations leave it unchanged. */
export function ewma(
  previous: number | undefined,
  sample: number | undefined,
): number | undefined {
  if (sample === undefined || !Number.isFinite(sample) || sample <= 0)
    return previous;
  return previous === undefined ? sample : 0.3 * sample + 0.7 * previous;
}

export function summarize(
  samples: Sample[],
  provider?: string,
  model?: string,
) {
  let pp: number | undefined;
  let decode: number | undefined;
  for (const sample of samples) {
    if (sample.provider !== provider || sample.model !== model) continue;
    pp = ewma(pp, sample.pp);
    decode = ewma(decode, sample.decode);
  }
  return { decode, pp };
}
