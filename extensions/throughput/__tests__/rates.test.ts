import { expect, it } from "vitest";
import { Result } from "@praha/byethrow";
import { ewma, parseSample, rate, summarize } from "../src/rates.js";

it("calculates tokens per second and rejects unusable observations", () => {
  expect(rate(100, 500)).toBe(200);
  expect(rate(Number.MAX_VALUE, Number.MAX_VALUE)).toBe(1000);
  expect(rate(Number.MAX_VALUE, Number.MIN_VALUE)).toBeUndefined();
  expect(rate(Number.MIN_VALUE, Number.MAX_VALUE)).toBeUndefined();
  for (const n of [0, -1, NaN, Infinity]) {
    expect(rate(100, n)).toBeUndefined();
    expect(rate(n, 100)).toBeUndefined();
  }
});
it("parses untrusted samples without losing a valid partial metric", () => {
  for (const value of [
    null,
    [],
    "sample",
    {},
    { model: "m", pp: Infinity, provider: "a" },
  ])
    expect(Result.isFailure(parseSample(value))).toBe(true);
  expect(
    parseSample({ decode: 25, model: "m", pp: "100", provider: "a" }),
  ).toEqual(
    Result.succeed({ decode: 25, model: "m", pp: undefined, provider: "a" }),
  );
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
  expect(summarize([], "a", "m")).toEqual({
    decode: undefined,
    pp: undefined,
  });
});
