import { join } from "node:path";
import { Result } from "@praha/byethrow";
import * as Attempt from "./attempt.js";
import * as Files from "./files.js";
import * as Text from "./text.js";

export interface T {
  readonly attempts: readonly Attempt.T[];
  readonly charter: string;
  readonly frontier: string;
  readonly knowledge: string;
  readonly root: string;
  readonly status: string;
  readonly strategy: string;
}

export const directory = (cwd: string): string => join(cwd, ".research");
export const active = (ledger: T): Attempt.T | undefined =>
  ledger.attempts.find(Attempt.active);
// A proposal can be tested after another proposal with a higher ID.
export const liveAttempts = (ledger: T): Attempt.T[] =>
  ledger.attempts
    .filter((row) => !row.historical && row.state !== "proposed")
    .sort((a, b) => a.updated.localeCompare(b.updated));

export const exists = (root: string): Result.ResultAsync<boolean, string> =>
  Result.pipe(
    Files.exists(root, "dir"),
    Result.andThen((found) =>
      found
        ? Files.exists(join(root, "charter.md"), "file")
        : Result.succeed(false),
    ),
  );

// Result.sequence invokes the callback one batch at a time. Only the reads
// inside a batch run concurrently, even for a large imported notebook.
const batches = (names: string[], size = 32): string[][] =>
  Array.from({ length: Math.ceil(names.length / size) }, (_, index) =>
    names.slice(index * size, (index + 1) * size),
  );

const records = (root: string): Result.ResultAsync<Attempt.T[], string> => {
  const dir = join(root, "attempts");
  const read = (name: string) =>
    Result.pipe(
      Files.read(join(dir, name)),
      Result.map((text) => Attempt.parse(`attempts/${name}`, text)),
    );
  return Result.pipe(
    Files.markdown(dir),
    Result.map(batches),
    Result.andThen((groups) =>
      Result.sequence(groups, (group) => Result.sequence(group.map(read))),
    ),
    Result.map((groups) =>
      groups
        .flat()
        .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))),
    ),
  );
};

export const load = (root: string): Result.ResultAsync<T, string> =>
  Result.pipe(
    exists(root),
    Result.andThen((found) =>
      found
        ? Result.sequence({
            attempts: records(root),
            charter: Files.read(join(root, "charter.md")),
            frontier: Files.read(join(root, "frontier.md")),
            knowledge: Files.read(join(root, "knowledge.md")),
            root: Result.succeed(root),
            status: Files.read(join(root, "status.md")),
            strategy: Files.read(join(root, "strategy.md")),
          })
        : Result.fail("No .research/charter.md. Use research_init first."),
    ),
  );

export function init(
  root: string,
  charter: string,
): Result.ResultAsync<string, string> {
  const seed = (name: string, body: string) =>
    Files.change(join(root, name), (text) => Result.succeed(text || body));
  return Result.pipe(
    Files.ensure(root),
    Result.andThen(() =>
      seed("charter.md", `# Charter\n\n${charter.trim()}\n`),
    ),
    Result.andThen(() =>
      seed(
        "status.md",
        "# Status\n\nRead the charter and active attempt. Search the frontier and attempts by mechanism and symptom before proposing. Record evidence, limits and next action before yielding.\n",
      ),
    ),
    Result.andThen(() =>
      seed(
        "frontier.md",
        "# Frontier\n\nApproach and aliases | Scope and reason | Evidence | Next test or reopen condition\n",
      ),
    ),
    Result.map(
      () =>
        "Ready: .research/. Existing records and charter preserved. Check research_frontier.",
    ),
  );
}

export const save = (
  ledger: T,
  { before, after }: Attempt.Change,
): Result.ResultAsync<void, string> =>
  Result.pipe(
    Files.ensure(join(ledger.root, "attempts")),
    Result.andThen(() =>
      Files.change(join(ledger.root, after.file), (current) =>
        current === (before?.text ?? "")
          ? Result.succeed(after.text)
          : Result.fail("Attempt changed on disk; reread it first."),
      ),
    ),
  );

const start = "<!-- research-ledger -->";
const end = "<!-- /research-ledger -->";
export const pointer = (ledger: T): string =>
  Text.field(
    ledger.status.split(start)[1]?.split(end)[0] ?? ledger.status,
    "Active",
  );

function section(text: string, body: string): Result.Result<string, string> {
  const block = `${start}\n${body}\n${end}`;
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 && j < 0) return Result.succeed(`${block}\n\n${text}`);
  return i < 0 ||
    j < i ||
    text.lastIndexOf(start) !== i ||
    text.lastIndexOf(end) !== j
    ? Result.fail(
        "Malformed research-ledger markers. Repair the section before retrying.",
      )
    : Result.succeed(text.slice(0, i) + block + text.slice(j + end.length));
}

const frontier = (live: Attempt.T[]): string => {
  const latest = new Map(live.map((row) => [row.mechanism, row]));
  return [
    "## Latest test per mechanism (not a verdict on the whole approach)",
    ...Array.from(
      latest.values(),
      (row) =>
        `${row.mechanism} | ${row.state} | ${row.id} | ${Attempt.next(row)}`,
    ),
  ].join("\n");
};

const status = (current: Attempt.T): string =>
  [
    `Active: ${Attempt.active(current) ? current.id : "none"}`,
    `${current.title} (${current.state}) — ${current.file}`,
    `Latest: ${Attempt.evidence(current) || "not measured"}`,
    `Next: ${Attempt.next(current)}`,
  ].join("\n");

export async function sync(ledger: T): Result.ResultAsync<string, string> {
  const live = liveAttempts(ledger);
  const current = active(ledger) ?? live.at(-1);
  if (!current) return Result.succeed("No live attempt.");
  const brief = status(current);
  return Result.pipe(
    Files.change(join(ledger.root, "frontier.md"), (text) =>
      section(text, frontier(live)),
    ),
    Result.andThen(() =>
      Files.change(join(ledger.root, "status.md"), (text) =>
        section(
          text.includes(start)
            ? text
            : text.replace(/^Active: (?:none|A\d{4,})\s*$/gm, ""),
          brief,
        ),
      ),
    ),
    Result.map(() => brief),
  );
}

export const review = (
  ledger: T,
  body: string,
): Result.ResultAsync<string, string> =>
  Result.pipe(
    Files.change(join(ledger.root, "strategy.md"), (text) =>
      Result.succeed(
        `${text || "# Strategy reviews\n"}\n## ${new Date().toISOString()}\n${body}\n`,
      ),
    ),
    Result.map(
      () =>
        "Strategy recorded in .research/strategy.md. Keep the charter unchanged.",
    ),
  );
