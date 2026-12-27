import { Result } from "@praha/byethrow";
import * as Attempt from "./attempt.js";
import * as Text from "./text.js";

export interface T {
  readonly hypothesis: string;
  readonly mechanism: string;
  readonly novelty: string;
  readonly replication?: string;
  readonly test: string;
}

// This pairwise check must not depend on the rest of the corpus. Overlap
// requests a citation; only an exact repeat requires a replication rationale.
const similar = (left: string, right: string): boolean => {
  const a = Text.terms(left);
  const b = Text.terms(right);
  const overlap = [...a].filter((term) => b.has(term)).length;
  return (
    Text.normalize(left) === Text.normalize(right) ||
    (overlap >= 2 && (2 * overlap) / (a.size + b.size) >= 0.6)
  );
};

const comparable = (value: string): string =>
  value.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");

function check(rows: readonly Attempt.T[], input: T): Result.Result<T, string> {
  const cited = Attempt.ids(input.novelty);
  const unknown = cited.filter((id) => !rows.some((row) => row.id === id));
  const related = rows.filter((row) => similar(row.mechanism, input.mechanism));
  const duplicate = related.find(
    (row) =>
      comparable(row.mechanism) === comparable(input.mechanism) &&
      comparable(Attempt.test(row)) === comparable(input.test),
  );
  if (unknown.length)
    return Result.fail(`Unknown prior IDs: ${unknown.join(", ")}`);
  if (duplicate && (!input.replication || !cited.includes(duplicate.id)))
    return Result.fail(
      `Same mechanism and test. Resume the proposal or cite ${duplicate.id} with a replication rationale. ${Attempt.summary(duplicate)}`,
    );
  return related.length && !related.some((row) => cited.includes(row.id))
    ? Result.fail(
        `Explain the difference from a previous test of this mechanism:\n${related.slice(-3).map(Attempt.summary).join("\n")}`,
      )
    : Result.succeed(input);
}

const render = (id: string, input: T): Attempt.T =>
  Attempt.parse(
    `attempts/${id}.md`,
    [
      `# ${id} — ${input.mechanism}`,
      "State: proposed",
      `Question and prediction: ${input.hypothesis}`,
      `Mechanism and assumptions: ${input.mechanism}`,
      `Closest attempts and material difference: ${input.novelty}`,
      `Test, baseline, success and stop conditions: ${input.test}`,
      ...(input.replication ? [`Replication: ${input.replication}`] : []),
      "",
    ].join("\n"),
  );

export const create = (
  rows: readonly Attempt.T[],
  input: T,
): Result.Result<Attempt.Change, string> =>
  Result.pipe(
    check(rows, input),
    Result.map((checked) => ({
      after: render(
        `A${String(Number(rows.at(-1)?.id.slice(1) || 0) + 1).padStart(4, "0")}`,
        checked,
      ),
    })),
  );
