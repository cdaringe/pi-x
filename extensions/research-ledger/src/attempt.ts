import { Result } from "@praha/byethrow";
import * as Text from "./text.js";

export const outcomes = [
  "supported",
  "refuted",
  "inconclusive",
  "blocked",
] as const;
export const states: readonly string[] = ["proposed", "active", ...outcomes];

export interface T {
  readonly file: string;
  readonly historical: boolean;
  readonly id: string;
  readonly mechanism: string;
  readonly state: string;
  readonly text: string;
  readonly title: string;
  readonly updated: string;
}

const labels = {
  evidence: "Observations and evidence",
  limits: "Interpretation and limits",
  mechanism: "Mechanism and assumptions",
  next: "Reopen if / next action",
  novelty: "Closest attempts and material difference",
  question: "Question and prediction",
  test: "Test, baseline, success and stop conditions",
} as const;

const prefixes = Object.values(labels).map((label) => `${label}:`);
// Index authored values, including earlier checkpoints, not the template prompts.
export const searchable = (row: T): string =>
  row.text
    .split(/\r?\n/)
    .map((line) => {
      const prefix = prefixes.find((value) => line.startsWith(value));
      return prefix ? line.slice(prefix.length) : line;
    })
    .join("\n");

export const parse = (file: string, text: string): T => ({
  file,
  historical: Text.field(text, "Origin") === "retrospective",
  id: /^attempts\/(A\d{4,})(?:-|\.)/.exec(file)?.[1] ?? "",
  mechanism: Text.field(text, labels.mechanism),
  state: Text.field(text, "State"),
  text,
  title: text.split("\n", 1)[0].replace(/^#\s+/, "").trim(),
  updated: Text.field(text, "Updated"),
});

export const ids = (text: string): string[] => text.match(/\bA\d{4,}\b/g) ?? [];
export const active = (row: T): boolean => row.state === "active";
export const closed = (row: T): boolean =>
  !active(row) && row.state !== "proposed";
export const question = (row: T): string =>
  Text.field(row.text, labels.question);
export const test = (row: T): string => Text.field(row.text, labels.test);
export const novelty = (row: T): string => Text.field(row.text, labels.novelty);
export const evidence = (row: T): string =>
  Text.field(row.text, labels.evidence);
export const limits = (row: T): string => Text.field(row.text, labels.limits);
export const next = (row: T): string => Text.field(row.text, labels.next);

export const summary = (row: T): string =>
  [
    `${row.file} (${row.state}) ${Text.clip(row.title, 130)}: ${Text.clip(evidence(row) || question(row), 240)}`,
    `limits: ${Text.clip(limits(row), 170)}`,
    `next: ${Text.clip(next(row), 140)}`,
  ].join("; ");

export type Event =
  | { kind: "begin"; id: string; next: string }
  | { kind: "checkpoint"; id: string; next: string; evidence: string }
  | {
      kind: "conclude";
      id: string;
      next: string;
      evidence: string;
      outcome: (typeof outcomes)[number];
      limitations: string;
      obstacle?: string;
    };

export interface Change {
  readonly after: T;
  readonly before?: T;
}

export function transition({
  attempts,
  event,
  updated,
}: {
  attempts: readonly T[];
  event: Event;
  updated: string;
}): Result.Result<Change, string> {
  const before = attempts.find((row) => row.id === event.id);
  const expected = event.kind === "begin" ? "proposed" : "active";
  if (!before || before.historical || before.state !== expected)
    return Result.fail(
      `Expected a live ${expected} attempt: ${event.id}. Check research_frontier; use research_sync for stale pointers.`,
    );
  const state = event.kind === "conclude" ? event.outcome : "active";
  const lines = [
    before.text.trimEnd().replace(/^State:.*$/m, `State: ${state}`),
    `\nUpdated: ${updated}`,
    ...(event.kind === "begin"
      ? []
      : [`${labels.evidence}: ${event.evidence}`]),
    ...(event.kind === "conclude"
      ? [
          `${labels.limits}: ${event.limitations}`,
          `Obstacle: ${event.obstacle ?? ""}`,
        ]
      : []),
    `${labels.next}: ${event.next}`,
    "",
  ];
  return Result.succeed({
    after: parse(before.file, lines.join("\n")),
    before,
  });
}
