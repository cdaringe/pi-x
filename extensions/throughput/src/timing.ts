import { Result } from "@praha/byethrow";
import { parseSample, rate, type Sample } from "./rates.js";
import { positive, record } from "./validation.js";

type Identity = { provider: string; model: string };
type Message = Identity & {
  stopReason: string;
  usage: { input: number; cacheWrite: number; output: number };
};

/** llama.cpp-compatible timings; do not guess at other providers' schemas. */
export function serverRates(
  data: unknown,
): Pick<Sample, "pp" | "decode"> | undefined {
  return Result.pipe(
    record(data),
    Result.andThen((value) => record(value.timings)),
    Result.map((timings) => ({
      decode: Result.unwrap(positive(timings.predicted_per_second), undefined),
      pp: Result.unwrap(positive(timings.prompt_per_second), undefined),
    })),
    Result.unwrap(undefined),
  );
}

export class Timing {
  private request?: {
    start: number;
    response?: number;
    first?: number;
    last?: number;
    identity?: Identity;
    server?: Pick<Sample, "pp" | "decode">;
  };
  reset() {
    this.request = undefined;
  }
  start(now: number) {
    this.request = { start: now };
  }
  response(now: number, status: number) {
    if (status >= 400) this.reset();
    else if (this.request) this.request.response = now;
  }
  bind(identity: Identity) {
    const r = this.request;
    if (!r) return;
    if (
      r.identity &&
      (r.identity.provider !== identity.provider ||
        r.identity.model !== identity.model)
    ) {
      this.reset();
      return;
    }
    r.identity = identity;
  }
  raw(identity: Identity, data: unknown) {
    const r = this.request;
    if (
      !r ||
      (r.identity &&
        (r.identity.provider !== identity.provider ||
          r.identity.model !== identity.model))
    )
      return;
    r.identity = identity;
    const rates = serverRates(data);
    if (rates)
      r.server = {
        ...r.server,
        ...Object.fromEntries(
          Object.entries(rates).filter(([, v]) => v !== undefined),
        ),
      };
  }
  chunk(now: number, identity: Identity) {
    const r = this.request;
    if (
      !r ||
      !r.identity ||
      r.identity.provider !== identity.provider ||
      r.identity.model !== identity.model
    )
      return;
    r.first ??= now;
    r.last = now;
  }
  finish(message: Message): Sample | undefined {
    const r = this.request;
    this.reset();
    if (
      !r?.identity ||
      r.identity.provider !== message.provider ||
      r.identity.model !== message.model ||
      message.stopReason === "error" ||
      message.stopReason === "aborted"
    )
      return;
    // Conservative fallback includes first-chunk generation, rather than counting its
    // tokens over an interval that excludes it. It includes prefill/network latency.
    const pp =
      r.server?.pp ??
      (r.first === undefined
        ? undefined
        : rate(
            message.usage.input + message.usage.cacheWrite,
            r.first - r.start,
          ));
    const decode =
      r.server?.decode ??
      (r.last === undefined
        ? undefined
        : rate(message.usage.output, r.last - (r.response ?? r.start)));
    return Result.unwrap(
      parseSample({
        decode,
        model: message.model,
        pp,
        provider: message.provider,
      }),
      undefined,
    );
  }
}
