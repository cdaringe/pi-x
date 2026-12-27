import { Result } from "@praha/byethrow";
import { expect, it } from "vitest";
import * as Attempt from "../src/attempt.js";
import * as Proposal from "../src/proposal.js";
import * as Retrieval from "../src/retrieval.js";

const record = (id: string, title: string) =>
  Attempt.parse(`attempts/${id}.md`, `# ${id} — ${title}\nState: proposed`);

it("ranks by the local corpus, not a fixed vocabulary or repetition", () => {
  const left = record("A0001", "cache cache cache");
  const right = record("A0002", "fanout");
  const top = (extra: string) =>
    Retrieval.attempts(
      [left, right, record("A0003", extra)],
      "cache fanout cache",
    )[0];
  expect(top("cache")).toBe(right);
  expect(top("fanout")).toBe(left);
  expect(Retrieval.attempts([left], "cache")).toEqual([left]);
  expect(Retrieval.attempts([left], "   ")).toEqual([]);
});

it.each(["not", "test", "x", "C++", "C#", "検証"])(
  "keeps %s searchable as a distinct term",
  (term) => {
    const row = record("A0001", term);
    expect(
      Retrieval.attempts([record("A0002", "context C"), row], term),
    ).toEqual([row]);
  },
);

it("finds an earlier checkpoint but ignores the word test in the template", () => {
  const row = Attempt.parse(
    "attempts/A0001.md",
    [
      "# A0001 — caching",
      "Test, baseline, success and stop conditions: compare counts",
      "Observations and evidence: test fixture changed",
      "Observations and evidence: retried",
    ].join("\n"),
  );
  const other = Attempt.parse(
    "attempts/A0002.md",
    "# A0002 — index\nTest, baseline, success and stop conditions: compare counts",
  );
  expect(Retrieval.attempts([other, row], "test")).toEqual([row]);
});

it("requires the same replication evidence regardless of corpus size", () => {
  const input = {
    hypothesis: "Fewer reads",
    mechanism: "module cache",
    novelty: "first run",
    test: "visits < 10",
  };
  const prior = Result.unwrap(Proposal.create([], input)).after;
  const repeat = {
    ...input,
    mechanism: "Module   Cache",
    novelty: "A0001 with new trace",
  };
  const larger = [prior, record("A0002", "module cache")];
  expect(Proposal.create(larger, repeat)).toEqual(
    Proposal.create([prior], repeat),
  );
  expect(Result.isFailure(Proposal.create(larger, repeat))).toBe(true);
  expect(
    Result.isSuccess(
      Proposal.create(larger, { ...repeat, replication: "Corrected fixture" }),
    ),
  ).toBe(true);
  expect(
    Result.isSuccess(
      Proposal.create(larger, { ...repeat, test: "visits > 10" }),
    ),
  ).toBe(true);
});
