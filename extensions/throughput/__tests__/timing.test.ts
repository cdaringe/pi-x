import { expect, it } from "vitest";
import { Timing, serverRates } from "../src/timing.js";

const identity = { model: "m", provider: "local" };
const message = {
  ...identity,
  stopReason: "stop",
  usage: { cacheWrite: 20, input: 80, output: 50 },
};
function request() {
  const timing = new Timing();
  timing.start(0);
  timing.bind(identity);
  return timing;
}

it("uses server timings, including buffered responses", () => {
  const t = request();
  t.raw(identity, {
    timings: { predicted_per_second: 60, prompt_per_second: 1000 },
  });
  expect(t.finish(message)).toEqual({ ...identity, decode: 60, pp: 1000 });
});
it("validates provider timings", () => {
  expect(serverRates(null)).toBeUndefined();
  expect(
    serverRates({
      timings: { predicted_per_second: Infinity, prompt_per_second: "100" },
    }),
  ).toEqual({
    decode: undefined,
    pp: undefined,
  });
});
it("merges partial server timings without replacing good rates with invalid data", () => {
  const t = request();
  t.raw(identity, { timings: { prompt_per_second: 1000 } });
  t.raw(identity, {
    timings: { predicted_per_second: 60, prompt_per_second: -1 },
  });
  t.raw(identity, { timings: [] });
  expect(t.finish(message)).toEqual({ ...identity, decode: 60, pp: 1000 });
});

it("includes first chunk generation in the conservative fallback", () => {
  const t = request();
  t.response(500, 200);
  t.chunk(1000, identity);
  t.chunk(2500, identity);
  expect(t.finish(message)).toEqual({ ...identity, decode: 25, pp: 100 });
});
it("handles single-chunk streams without an infinite decode rate", () => {
  const t = request();
  t.chunk(1000, identity);
  expect(t.finish(message)).toEqual({ ...identity, decode: 50, pp: 100 });
});
it("ignores missing hooks, zero tokens, and zero intervals", () => {
  const t = new Timing();
  t.bind(identity);
  t.chunk(1000, identity);
  expect(t.finish(message)).toBeUndefined();
  t.start(0);
  t.bind(identity);
  t.chunk(0, identity);
  expect(t.finish(message)).toBeUndefined();
  t.start(0);
  t.bind(identity);
  t.chunk(1000, identity);
  expect(
    t.finish({ ...message, usage: { cacheWrite: 0, input: 0, output: 0 } }),
  ).toBeUndefined();
});
it("resets for retries and excludes failed or aborted turns", () => {
  const t = request();
  t.raw(identity, { timings: { predicted_per_second: 999 } });
  t.response(10, 429);
  expect(t.finish(message)).toBeUndefined();
  t.start(1000);
  t.bind(identity);
  t.chunk(2000, identity);
  expect(t.finish(message)?.decode).toBe(50);
  expect(t.finish(message)).toBeUndefined();
  for (const stopReason of ["error", "aborted"]) {
    t.start(0);
    t.bind(identity);
    t.chunk(1000, identity);
    expect(t.finish({ ...message, stopReason })).toBeUndefined();
  }
});
it("does not mix models or carry timing across turns", () => {
  const t = request();
  t.raw(
    { ...identity, model: "other" },
    { timings: { predicted_per_second: 999 } },
  );
  t.chunk(1000, { ...identity, model: "other" });
  expect(t.finish(message)).toBeUndefined();
  t.start(0);
  t.bind(identity);
  t.chunk(1000, identity);
  t.reset();
  expect(t.finish(message)).toBeUndefined();
});
