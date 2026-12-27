---

name: research-ledger
description: Keep a project research ledger across sessions and model changes. Use to import existing Markdown research notes, resume a long investigation, check a proposal against failed attempts, or record evidence and decide what to try next.
---

# Research ledger

Make the next decision possible without the chat history. Keep plain Markdown in the project's `.research/` (or the user's chosen directory). Use project-relative paths, stable IDs and durable evidence, not session IDs or scratch files. Don't create a second ledger if one already exists.

## Choose the operation

- **Import** existing Markdown: read [references/import.md](references/import.md) relative to this skill. Follow that procedure instead of running experiments.
- **Init**: create the starting files below from the user's stated objective. Leave unknowns explicit. Stop after setup.
- **Brief** or **check a proposal**: orient and search as below, read-only. Return the evidence, closest attempts, what differs and the next decision. Don't start work.
- **Investigate**: follow the cycle below within the user's scope. If asked only to **record** a result, reconcile it with existing records without rerunning work.

## With the optional Pi extension

When `research_init` is available, use it for setup at the default `.research/` location. For live investigations **use the tools** instead of hand-writing attempts. Use `research_frontier` and `research_search` for orientation, `research_propose` for a hypothesis, then `research_begin` in a separate step after comparing returned matches. Use `research_checkpoint` as you learn, and `research_conclude` with the outcome, evidence, limits, stable obstacle name and next action. Keep each input field on one line. The tools maintain the marked sections in status and frontier. Keep manual notes outside the markers. Use `research_sync` to rebuild those sections after an interruption and `research_validate` to audit structure. Do not use live transitions to import history.

When a review is due, read the last three completed attempts since the previous review (or all if fewer). Cite those IDs in `research_review` evidence. Identify a common assumption, explain what would refute it, compare alternatives and choose a distinguishing test. If none is feasible, record the blocker and evidence rather than silently relaxing the goal. Without tools, record the same assessment in `strategy.md` after five results or three similar obstacles.

For unattended work, make reversible decisions within scope. Record uncertainty and continue with independent work instead of asking for routine clarification. Never assume new permissions. A reviewer or read-only task must not write or begin attempts.

## Starting files

Create only missing files. If a path contains unrelated material, stop and clarify. Keep these first two files short enough to read on every restart (aim for 500 words combined):

- `charter.md`: question, success test, constraints and non-goals. Only change the objective on user direction.
- `status.md`: current decision, active attempt ID or none, latest observation with evidence, next concrete action, blockers and any incomplete import. Include this restart rule: **Read the charter and active record. Before a new attempt, search the frontier and attempts by mechanism and failure symptom. Cite the closest IDs and what changed. Record results and update this file before yielding.**

Start `frontier.md` with one row per approach, not one row per run. Use `approach + aliases | open, active, blocked or ruled out in scope | reason + attempt IDs | next test or reopen condition`. Keep old rows searchable. Split large families into linked files as needed.

Add `knowledge.md` only for reusable findings. State scope, evidence IDs and exceptions. Link corrections rather than silently replacing claims. Add `decisions/` only for lasting choices with alternatives and reasons. Keep raw evidence in existing project locations or `artifacts/` under the ledger.

## Orient on every start, retry or context reset

1. Read `charter.md`, `status.md` and the active record. Check the actual workspace, running work and evidence before trusting a checkpoint. Resolve stale pointers or interrupted writes first. Resume a pending test rather than launching a duplicate.
2. Search the frontier, knowledge and attempt records by **what the approach changes**, assumptions, synonyms, and the failure symptom. Follow related IDs even if the names differ. For example, `rg -in 'fan.?out|invalidation|dirty set|recompute' .research/` or use the host's text search. Read the closest records and check decisive source passages. Don't load the archive wholesale.
3. If import is incomplete, search relevant unprocessed notes too. Report gaps in coverage. No match is not proof of novelty.

## Before spending effort

For each materially different test, create `attempts/A0001.md` (optional `-short-name` suffix) using the next unused ID. Use exactly one `State:` line, one of the listed values and the exact field labels below. Put each value on its label's line. One record per hypothesis and test, not per tool call or retry. Use this format:

```markdown
# A0001 — Approach and searchable aliases

State: proposed | active | supported | refuted | inconclusive | blocked
Question and prediction:
Mechanism and assumptions:
Closest attempts and material difference:
Test, baseline, success and stop conditions:
Observations and evidence:
Interpretation and limits:
Reopen if / next action:
```

Fill the first five fields before work. If nothing matched, record the search terms and scope. If a previous attempt already answers the question under the same conditions, **do not repeat it**. Choose another test or report the blocker. For deliberate replication, name the uncertain evidence and the result that would resolve it.

Example: A0012 found that one edit invalidated every module. Replacing the dirty queue with a set still visits every module. Instead, test whether tracking dependencies per symbol reduces the number visited. Record that difference before implementing it.

## Run, checkpoint, decide

- Mark the attempt active and point `status.md` to it with `Active: A0001` before starting. Set `Active: none` when finished. At each decisive observation, append the result, relevant revision/configuration, reproducible command or source location, and what remains. Update the next action immediately; don't wait for compaction or a final answer.
- Separate observation from explanation. A broken test harness is not a refuted hypothesis. State what the result rules out **and what it leaves open**. Give a concrete condition for reopening. Preserve earlier results and link follow-ups.
- Update the frontier and any affected findings, then refresh status last. Confirm links resolve. If several attempts hit the same obstacle, identify the shared assumption and propose a test that distinguishes explanations before another variation.
- Report the attempt ID, verdict, evidence, and next decision. Respect the requested stopping point. A well-supported negative result can complete an investigation; it does not satisfy a request for a working fix.
