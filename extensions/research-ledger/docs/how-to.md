# Work with an existing investigation

## Get a handoff or resume work

Start Pi in the project that contains the ledger. For a briefing, ask `Use research-ledger to brief me on open branches and their evidence. Read only.` To continue instead, ask `Resume the active attempt. Verify its checkpoint against the workspace before running anything again.` Keep one writer per project. When handing off to another checkout, include the evidence at the same project-relative paths.

## Handle a missing charter

Check that Pi is running in the intended project root. If an existing ledger belongs to a different project, reopen Pi there. If you want to start a new investigation, ask Pi to initialize a research ledger and give it the question and success test. If you are not investigating, no setup is needed.

## Import notes without running experiments

Ask `Use research-ledger to preview an import from docs/notes. Do not write or run experiments.` Replace `docs/notes` with your notes directory. Review the proposed sources and exclusions, then request the import. The [import procedure](../../../skills/research-ledger/references/import.md) keeps the originals in place and checks source coverage.

## Use a goal runner

Include `Use the research-ledger skill` in the original goal so retries retain the instruction. Define a stopping point: for a diagnosis, a reproducible negative result may answer the question; for a fix, require a passing test. The runner controls retries and completion.

## Move to a host without the Pi extension

Copy the [skill directory](../../../skills/research-ledger/) into a host that supports Agent Skills. Keep the project ledger and its evidence together. Use the manual Markdown procedure in the skill; Pi’s automatic briefings and tool checks do not carry over.
