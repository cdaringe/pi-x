# Ledger files and tool steps

Use the existing project ledger (`.research/` by default, or the user's chosen directory). Create only missing files. If a path contains unrelated material, stop and clarify. Keep project-relative paths, stable attempt IDs, and durable evidence; do not cite chat sessions or temporary scratch files.

## Setup and restart

- `charter.md`: question, success test, constraints, and non-goals. Change the objective only on user direction.
- `status.md`: current decision, cursor, active attempt or none, latest observation with evidence, blockers, and any incomplete import. Keep charter and status short (aim for 500 words combined). Include the restart rule: read the charter and active record, verify the checkpoint, search prior work before proposing, and save evidence and the next action before yielding.
- `frontier.md`: the approach map described in the main skill. Keep aliases, scope, reason, evidence IDs, and the next test or reopen condition. Distinguish open, active, blocked, and ruled out in scope. Split large families into linked files as needed.
- Add `knowledge.md` only for reusable findings, with scope, evidence IDs, and exceptions. Link corrections rather than silently replacing claims. Add `decisions/` only for lasting choices with alternatives and reasons. Keep raw evidence at existing project paths or under `artifacts/` in the ledger.

## With the optional Pi extension

Use `research_init` for authorized setup at `.research/`. For live investigations use the tools instead of hand-writing attempts. Each input field is one line. Link larger evidence files. The extension maintains marked sections in status and frontier; keep the cursor and branch notes **outside** those sections. The generated “latest test per mechanism” is a run summary, not the full frontier.

1. Use `research_frontier` and `research_search` to orient. Read the closest records and decisive source passages. On restart, verify running work and resume the active attempt instead of launching a duplicate.
2. Use `research_propose` for one hypothesis. Put the predicted outcomes and resulting decisions in `test` with the baseline, success, and stop conditions. Cite the closest IDs and material difference in `novelty`, or record search terms and scope. Inspect returned matches before calling `research_begin` in a separate step. For replication, name the uncertain evidence and what would resolve it.
3. Call `research_checkpoint` at each decisive observation. Record what happened, the revision/configuration, a reproducible command or source location, and what remains.
4. Call `research_conclude` with the outcome, evidence, limits, stable obstacle name if applicable, and next action. Update affected branches and findings, then refresh the cursor last. Confirm links resolve. Report the ID, verdict, evidence, and next decision.

Use `research_validate` to audit structure. Use `research_sync` to rebuild managed sections after an interrupted update when writes are authorized. Neither verifies the scientific claim. Do not use live transitions to import history.

## Without the extension

Search the ledger by mechanism and symptom, for example `rg -in 'fan.?out|invalidation|dirty set|recompute' .research/`. Follow related IDs; do not load the archive wholesale.

For each materially different test, create `attempts/A0001.md` (optional `-short-name` suffix) with the next unused ID. Use exactly one `State:` line with one of the listed values. Keep the exact field labels; put each value on its label's line.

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

Fill state through test before work. One record is one hypothesis and test, not one tool call or retry. When starting, set its state to `active` and point status to it with `Active: A0001`. At decisive observations, append the evidence and next action immediately. When finished, record the outcome, evidence, limits, and reopen condition. Update the frontier and affected findings, then refresh status with `Active: none` and the next decision.

## When a strategy review is due

Read the last three completed attempts since the previous review (or all if fewer). Cite those IDs in `research_review` evidence. Identify a shared assumption, explain what would refute it, compare alternatives, and choose a distinguishing test. If none is feasible, record the blocker and evidence. Without tools, record the same assessment in `strategy.md` after five results or three similar obstacles. Do not wait for a review to compare branches after a result.

## When a verification check stalls

Check the named inputs with the recorded procedure. If the inputs or procedure are missing, say what you could not verify. Do not guess file sets, create substitute baselines, or change Git history, the index or protected files to make the check pass. A new manifest verifies current files, not a historical claim.

If the operator accepts the uncertainty, stop investigating **that check**, not the current goal. When ledger writes are allowed, keep one short `Parked check:` line in `status.md` outside the managed section. Name the goal and check, what remains unverified, who accepted it and what would reopen it. Example: `Parked check: February report checksum unverified; operator accepted missing input list. Reopen if the original list is supplied.` Reworded evaluator feedback is not new evidence. Resume the active attempt or the next independent action. Never infer acceptance from a failed check or apply it to another goal. Remove the line when superseded; keep historical detail in the original record.
