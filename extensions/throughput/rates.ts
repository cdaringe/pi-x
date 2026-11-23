export interface Sample {
  decode?: number;
  model: string;
  pp?: number;
  provider: string;
}

export function rate(tokens: number, milliseconds: number): number | undefined {
  if (!Number.isFinite(tokens) || !Number.isFinite(milliseconds) || tokens <= 0 || milliseconds <= 0) return undefined;
  return (tokens * 1000) / milliseconds;
}

/** First observation seeds the EWMA; missing/invalid observations leave it unchanged. */
export function ewma(previous: number | undefined, sample: number | undefined): number | undefined {
  if (sample === undefined || !Number.isFinite(sample) || sample <= 0) return previous;
  return previous === undefined ? sample : 0.3 * sample + 0.7 * previous;
}

export function summarize(samples: Sample[], provider?: string, model?: string) {
  let pp: number | undefined;
  let decode: number | undefined;
  for (const sample of samples) {
    if (sample.provider !== provider || sample.model !== model) continue;
    pp = ewma(pp, sample.pp);
    decode = ewma(decode, sample.decode);
  }
  return { decode, pp };
}
