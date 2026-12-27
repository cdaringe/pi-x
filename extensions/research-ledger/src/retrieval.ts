import * as Attempt from "./attempt.js";
import type * as Ledger from "./ledger.js";
import * as Text from "./text.js";

interface Document<T> {
  readonly primary?: ReadonlySet<string>;
  readonly terms: ReadonlySet<string>;
  readonly value: T;
}

// Positive, smoothed inverse document frequency. A term contributes once per
// document: repeating boilerplate in checkpoints cannot increase its score.
function rank<T>(documents: Document<T>[], query: string): T[] {
  const weights = [...Text.terms(query)].map((term) => {
    const frequency = documents.filter((doc) => doc.terms.has(term)).length;
    return {
      term,
      weight: Math.log((documents.length + 1) / (frequency + 0.5)),
    };
  });
  const score = (doc: Document<T>) =>
    weights.reduce(
      (total, { term, weight }) =>
        total +
        weight * (doc.primary?.has(term) ? 2 : doc.terms.has(term) ? 1 : 0),
      0,
    );
  return documents
    .map((doc) => ({ score: score(doc), value: doc.value }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.value);
}

const document = (row: Attempt.T): Document<Attempt.T> => ({
  primary: Text.terms(`${row.title} ${row.mechanism} ${Attempt.question(row)}`),
  terms: Text.terms(Attempt.searchable(row)),
  value: row,
});

export const attempts = (
  rows: readonly Attempt.T[],
  query: string,
): Attempt.T[] => rank(rows.map(document), query);

const notes = (ledger: Ledger.T): Document<string>[] =>
  (["frontier", "knowledge", "strategy"] as const).flatMap((name) =>
    ledger[name]
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => ({
        terms: Text.terms(line),
        value: `${name}.md: ${Text.clip(line, 220)}`,
      })),
  );

export const search = (ledger: Ledger.T, query: string): string =>
  [
    ...attempts(ledger.attempts, query).slice(0, 8).map(Attempt.summary),
    ...rank(notes(ledger), query).slice(0, 12),
  ].join("\n") ||
  "No lexical matches. Try aliases and check source coverage; absence is not novelty.";
