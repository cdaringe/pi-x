# Research Ledger reference

The extension registers its tools in trusted Pi projects when `.research/charter.md` exists, a prompt mentions `research-ledger`, or a prompt starts with `[research]`. Registration does not create a ledger.

## Files under `.research/`

| Path | Contents |
| --- | --- |
| `charter.md` | Question, success test, and constraints. |
| `status.md` | Current decision, active attempt, and next action. |
| `frontier.md` | Candidate approaches, evidence, and conditions for revisiting branches. |
| `attempts/A0001.md` (example) | Prediction, baseline, observations, and limits for one test. |
| `strategy.md` | Strategy reviews and decisions about which test to run next. |

## Tools

| Tools | Effect |
| --- | --- |
| `research_init` | Creates missing starter files; preserves an existing charter. |
| `research_frontier`, `research_search` | Read the briefing and approach map, or search for related evidence. |
| `research_propose`, `research_begin` | Record a proposal and activate one attempt after comparison with prior tests. |
| `research_checkpoint`, `research_conclude` | Save evidence and the next action; conclude with `supported`, `refuted`, `inconclusive`, or `blocked`. |
| `research_review` | Record a strategy review. |
| `research_validate`, `research_sync` | Check record structure or rebuild managed sections. Neither verifies an experimental result. |

See the [record format and review procedure](../../../skills/research-ledger/references/ledger.md) for field definitions.

## What `[research]` changes

Mentioning `research-ledger` does **not** restrict edits. Starting a prompt with `[research]` opts into a check on Pi’s built-in `edit` and `write` calls for that prompt:

- **Inside `.research/`:** the check allows the call, so the agent can update the ledger.
- **Outside `.research/`:** the extension blocks the call if there is no active attempt, a checkpoint is overdue, or a strategy review is due. Otherwise the check allows it.

For example, before an attempt starts, using `edit` on `src/build.ts` is blocked under `[research]`; reading `src/build.ts` is not. The check does not intercept Bash, other tools, or external changes. It is a workflow reminder, not a read-only mode or a filesystem sandbox.

## Missing charter notice

`Research ledger unavailable: No .research/charter.md. Use research_init first.` means there is no ledger to load in Pi’s current project. It does not mean ordinary coding or documentation work requires one. See [how to handle a missing charter](how-to.md#handle-a-missing-charter).
