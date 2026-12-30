---
name: research-ledger
description: Test hypotheses and choose the next branch of an investigation. Use this skill to resume work, check a proposal, import notes, or record a result for the next investigator.
---

# Research ledger

Start with one question: **What decision will this test help you make?** Keep the evidence and the next action in the project ledger (`.research/` by default). The next investigator must be able to continue without the chat history.

## Choose the procedure

| User request | What to do |
| --- | --- |
| Brief me or check a proposal | Read only. Cite the most relevant evidence. Explain what differs and what decision remains. Do not create or repair a ledger. Do not start a test. |
| Initialize a ledger | Use the user's objective to set up the [ledger files](references/ledger.md). Identify missing information. Stop after setup. |
| Import notes | Follow the [import procedure](references/import.md). Do not run tests. |
| Record a result | Compare the supplied result with existing evidence. Record any difference. Do not repeat the test. |
| Investigate | Use the procedure below. Stay within the user's scope. If you work without supervision, make only decisions you can reverse. Do not assume additional permissions. |

## Traverse the investigation

Use a graph to keep track of alternatives. A **node** is a statement of what you know, under what conditions, and from which source. An **edge** is a hypothesis: “If this explanation is correct, this test should give this result.” A prediction is not evidence. The **frontier** lists branches worth testing, including alternatives from earlier decisions.

### 1. Check prior work

Read the charter, the status, and the active attempt, if one exists. Identify the decision and the condition for success. Before you resume a test, check the project files, the work still in progress, and the saved evidence.

Search for earlier attempts. Use the proposed mechanism, other names for it, its assumptions, and the symptom. Read the most relevant records. If an import is incomplete, also check the relevant notes that remain. An empty search result does not prove that the test is new.

### 2. Identify the branches

Start with an observation and cite its source. Ask: **Which explanations would lead to different actions?** Keep those branches on the frontier. To verify a single claim, state what would show that it is wrong. Do not invent an alternative just to fill a field.

### 3. Select one test

Start with the most important open decision. Choose the least costly reliable test that could change it. Before the test, state what you will do for each expected result: “If X, do A. If Y, do B.” If the actions are the same, check whether you need the test.

Cite the closest prior attempts. Use earlier results to decide what still needs a test. If you need to know whether a result holds under different conditions, change the relevant condition. State what you changed and why. If you doubt a measurement, repeat it under the same conditions or check it with another method. Say what the new test can tell you that the earlier one could not.

### 4. Record the result

Run one [attempt](references/ledger.md) at a time. Record what you observed, the test conditions, and how to check the result. Record your explanation separately.

A recorded result is not a guarantee that the test was sound. Ask: **What could this test have missed?** State which explanations the result supports or rules out under the conditions you tested. If another explanation still fits and would change the decision, keep it open. Look for an observation that separates the explanations before you call the question answered.

If the measurement failed, the test is inconclusive. If several branches use the same result, link each branch to it. Do not count it as separate evidence.

### 5. Check decisions that used a changed fact

**When a fact changes, ask: “What did we decide because of it?”** Reopen any answer you can no longer justify. Ask the same question for each answer you reopen. Keep what still has enough evidence. Link the correction to the old result so the next agent knows why it changed.

### 6. Return to the frontier

Stop when you meet the charter's success condition or reach the user's stopping point. Otherwise, compare the proposed next test with the best open alternative. Check earlier branches, not just the latest one. Record your choice and the reason.

- **Descend:** Continue on this branch if the result makes its next test the best choice.
- **Backtrack:** Choose an earlier alternative if the current branch is complete, blocked, or less useful. Record why you left it and when to return.
- **Cross-link:** If a result changes another branch, update that branch before you choose the next test.
- **Switch graphs:** If a separate question blocks the decision, record the fact you need and the branch that needs it. Return to that branch when you have the fact.

If no useful test is possible, report what prevents it and what would let you continue. Do not change the goal. A negative result can answer a question. It does not satisfy a request for a working fix.

## Example: check the count before ordering chairs

A book club has five chairs. Attempt A0012 found six entries on the signup sheet. Six entries do not necessarily mean six people. Before ordering a chair, check what each signup number identifies.

- If each number identifies one person, count the distinct numbers. Order a chair if six people signed up. Keep the five chairs if only five people signed up.
- Suppose you find five distinct numbers. Later, the organizer tells you that a number identifies a household. Keep the count of five numbers. Reopen the headcount, then reopen the chair decision. Ask how many people will come from each household. Do not recount the same numbers.

## Save the next action

**`frontier.md`: one entry per approach, not per test run.** Include the known fact and its source, the hypothesis and its other names, and the test that distinguishes it. Record the branch status, reason, attempt IDs, and next test or condition for reopening. Group branches by question when useful. Link to shared facts. Keep closed branches available for search.

**`status.md`: one `Cursor:` line for the next investigator.** State the question, selected branch, reason, and next action. If you switch graphs, include the branch to return to and when to return. Keep the cursor separate from the active attempt ID.

Example: `Cursor: attendance / count people per household / five IDs count households, not people / ask the organizer / return to the chair decision when the headcount is known.`

**Attempt records:** With the Pi extension, use the research tools for live attempts. Without the extension, use the same Markdown fields. Keep manual branch notes and the cursor outside the sections that the extension maintains. See [ledger files and tool steps](references/ledger.md) for the fields, checkpoints, and strategy reviews.

If you cannot verify a result, follow the [stalled-check procedure](references/ledger.md#when-a-verification-check-stalls). A `Parked check:` is not a successful check. If the user accepts the uncertainty, continue independent work. Do not repeat that check without new evidence or user direction.
