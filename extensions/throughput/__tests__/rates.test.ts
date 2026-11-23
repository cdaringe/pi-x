import { describe, expect, it } from "vitest";
import { ewma, rate, summarize } from "../rates.js";

describe("throughput", () => {
  it("calculates tokens per second and rejects unusable observations", () => {
    expect(rate(100, 500)).toBe(200);
    for (const n of [0, -1, NaN, Infinity]) {
      expect(rate(100, n)).toBeUndefined();
      expect(rate(n, 100)).toBeUndefined();
    }
  });
  it("seeds then exponentially weights prior completed turns", () => {
    expect(ewma(undefined, 100)).toBe(100);
    expect(ewma(100, 200)).toBe(130);
    expect(ewma(100, undefined)).toBe(100);
    expect(ewma(100, NaN)).toBe(100);
  });
  it("keeps models and missing metrics independent", () => {
    expect(
      summarize(
        [
          { decode: 20, model: "m", pp: 100, provider: "a" },
          { decode: 999, model: "m", pp: 999, provider: "b" },
          { model: "other", pp: 999, provider: "a" },
          { model: "m", pp: 200, provider: "a" },
        ],
        "a",
        "m",
      ),
    ).toEqual({ decode: 20, pp: 130 });
    expect(summarize([], "a", "m")).toEqual({ decode: undefined, pp: undefined });
  });
});
