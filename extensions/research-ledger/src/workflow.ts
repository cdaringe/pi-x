import { Result } from "@praha/byethrow";
import * as Analysis from "./analysis.js";
import * as Attempt from "./attempt.js";
import * as Ledger from "./ledger.js";
import * as Proposal from "./proposal.js";
import * as Retrieval from "./retrieval.js";

export const allowNew = (
  ledger: Ledger.T,
  reviewReason: string,
): Result.Result<Ledger.T, string> => {
  const current = Ledger.active(ledger);
  const reason = reviewReason || Analysis.health(ledger).reason;
  if (current) return Result.fail(`Resume ${current.id} first.`);
  return reason
    ? Result.fail(`Strategy review required: ${reason}. Use research_review.`)
    : Result.succeed(ledger);
};

export const propose = (
  ledger: Ledger.T,
  input: Proposal.T,
): Result.ResultAsync<string, string> =>
  Result.pipe(
    Proposal.create(ledger.attempts, input),
    Result.andThrough((change) => Ledger.save(ledger, change)),
    Result.map(({ after }) =>
      [
        `Proposed ${after.id}. Inspect prior work before research_begin.`,
        ...Retrieval.attempts(
          ledger.attempts,
          `${input.mechanism} ${input.hypothesis}`,
        )
          .slice(0, 3)
          .map(Attempt.summary),
      ].join("\n"),
    ),
  );

const report = (ledger: Ledger.T): Result.ResultAsync<string, string> => {
  const { reason } = Analysis.health(ledger);
  return Result.pipe(
    Ledger.sync(ledger),
    Result.map((status) =>
      reason ? `${status}\nCall research_review: ${reason}.` : status,
    ),
  );
};

// Save the authoritative attempt before publishing either derived view.
export const transition = (
  ledger: Ledger.T,
  event: Attempt.Event,
): Result.ResultAsync<string, string> =>
  Result.pipe(
    Attempt.transition({
      attempts: ledger.attempts,
      event,
      updated: new Date().toISOString(),
    }),
    Result.andThrough((change) => Ledger.save(ledger, change)),
    Result.map(({ after }) => ({
      ...ledger,
      attempts: ledger.attempts.map((row) =>
        row.id === after.id ? after : row,
      ),
    })),
    Result.andThen(report),
  );

interface Review {
  readonly assumption: string;
  readonly decision: string;
  readonly evidence: string;
}

export function review({
  ledger,
  input,
  trigger,
}: {
  ledger: Ledger.T;
  input: Review;
  trigger: string;
}): Result.ResultMaybeAsync<string, string> {
  const { recent, completed, reason } = Analysis.health(ledger);
  const cited = Attempt.ids(input.evidence);
  const missing = recent
    .slice(-3)
    .map((row) => row.id)
    .filter((id) => !cited.includes(id));
  return missing.length
    ? Result.fail(`Cite recent attempts: ${missing.join(", ")}`)
    : Ledger.review(
        ledger,
        [
          `Trigger: ${trigger || reason || "strategy check"}`,
          `Evidence: ${input.evidence}`,
          `Assumption: ${input.assumption}`,
          `Decision: ${input.decision}`,
          `Completed count: ${completed}`,
        ].join("\n"),
      );
}
