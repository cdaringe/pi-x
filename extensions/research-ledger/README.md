# Research Ledger

Keep one research history in the working project's `.research/`, across Pi sessions, compactions and model changes. A goal runner such as `dpchamps:task` still decides when to retry or finish. This extension does not start a second loop, call a model, or prompt a human.

## Start with an existing `/task` extension

From the **trusted research project root**, load just these resources. This avoids installing a second `/task` command:

```sh
pi -e ~/src/pi-x/extensions/research-ledger/src/index.ts --skill ~/src/pi-x/skills/research-ledger
```

For persistent use, append those paths to the `extensions` and `skills` arrays respectively in Pi settings. If you already load the local `pi-x` package, it includes both. Don't load them twice. No build step or database is needed. Use one writer per project. Keep the Markdown and evidence with the project, not in a temporary session directory.

### 1. Import once

Replace `docs/notes` with the relative path of a dedicated notes folder. Paste this as one command for `dpchamps:task`:

```text
/task --goal Use the research-ledger skill to import docs/notes into .research/ without interaction. Resume from the inventory after interruptions. Preserve the original documents. Record unknowns and conflicts with citations. Finish when the inventory check and research_validate pass and sampled negative results match the sources. Do not start experiments.
```

The [import procedure](../../skills/research-ledger/references/import.md) handles multiple attempts per note and duplicate accounts. For independent verification from the same root:

```sh
node ~/src/pi-x/skills/research-ledger/scripts/inventory.mjs check docs/notes
```

`check` exits nonzero for incomplete, changed, new or missing sources, missing targets or missing citation markers. It checks declared coverage, not whether the model read each line or interpreted the evidence correctly. Review skipped reasons and sample citations as part of goal verification. An impossible goal can keep a goal runner retrying; define acceptable blocked outcomes when needed.

### 2. Run a bounded investigation

```text
/task --goal [research] Use the research-ledger skill. Initialize the charter if absent. Determine whether per-symbol tracking reduces invalidation on fixture X versus baseline. Record reproducible counts, prior IDs, limits and the next decision. A verified negative result also completes this investigation. Work without interaction.
```

Replace the example objective and criteria. For a real fix, require passing tests instead. The first charter is preserved. If import left the objective unknown, explicitly authorize updating `.research/charter.md` with the current objective in your goal.

### 3. Resume or inspect

A new session in the same directory recovers the ledger automatically. To inspect without launching a task, ask `Use research-ledger to brief me on the closest failed tests of X. Read only.` No transcript replay is required. To move to another harness, copy the [skill directory](../../skills/research-ledger) and keep `.research/` and the source notes at the same project-relative paths.

## Behavior

- Pi exposes the tools in trusted projects with `.research/charter.md` or when a prompt mentions `research-ledger` or starts with `[research]`. Only explicit tool calls write files. The extension does not read notes outside `.research/`.
- A transient briefing (about 5,000 characters plus reminders) accompanies model requests. It includes the charter, status, active record, three related attempts, review status and metrics. Pi refreshes it from disk on prompts, compaction, tree navigation, model changes and ledger tool mutations. Full evidence stays on disk.
- `research_init` creates missing starter files. `research_search` ranks terms by inverse document frequency across attempts, and separately across frontier, knowledge and strategy lines. Rare terms count more. A term counts once per record, with extra weight in the title, question or mechanism. No English stop list is used. Search aliases too. `research_frontier` reports the approach map and metrics. Read the actual Markdown for long records; tool output is capped at 10,000 characters.
- `research_propose` requires a novelty statement. Similar mechanisms require a prior ID. The same mechanism and test (ignoring case and whitespace) require a specific citation and replication rationale. These checks compare pairs directly; the search ranking does not control them. This is a text heuristic, not a claim of semantic equivalence.
- `research_begin` activates one proposal. `research_checkpoint` and `research_conclude` append evidence and update marked sections in status and frontier, preserving other notes. Valid outcomes: `supported`, `refuted`, `inconclusive`, `blocked`. Fields are single lines. Link larger artifacts rather than embedding them.
- `research_review` records evidence, a challenged assumption and the next test in `strategy.md`. The extension requires a review before another proposal or start after five completions, three successive tests of the same mechanism, three identical obstacles or three unresolved outcomes. It excludes retrospective records. Two consecutive identical normalized evaluator gaps in the Task continuation format also trigger a review within that session. Cite the last three completed IDs since review, if present.
- After 20 non-ledger tool calls during an active test, the extension asks for a checkpoint. It can request **one** extra turn before settlement to save outstanding work or review strategy. This is not a completion verifier. Call counts and evaluator feedback are session-local; recorded results and strategy reviews survive a restart.
- Prefix the original goal with `[research]` to additionally block Pi `edit` and `write` outside `.research/` until an attempt is active and checkpoints and reviews are current. Use a separate turn after `research_begin`. This guard is not a sandbox. It does not intercept shell commands, other tools or external edits. Without the prefix, restrictions apply to ledger transitions only.
- `research_validate` checks record fields, IDs, prior references and the active pointer. `research_sync` rebuilds marked status and frontier sections from attempts after an interrupted update. Writes are queued and replaced per file, not a multi-file transaction. On restart, check running work and evidence before repeating anything.
