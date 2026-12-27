# pi-x

Extensions for the [Pi coding agent](https://pi.dev/):

- [Alignment Checkpoint](extensions/alignment-checkpoint/README.md): Pause the first tool batch so the model can check its plan against global and project instructions.
- [Task](extensions/task/README.md): Give Pi a goal and have a separate model or a shell command check the work before Pi calls it done.
- [Research Ledger](extensions/research-ledger/README.md): Recover research state, check for repeated attempts and require strategy reviews during unattended work.
- [Throughput](extensions/throughput/README.md): See how fast your model processes the prompt and generates tokens, right in the footer.
- [Bash Stall Guard](extensions/bash-stall-guard/README.md): Cut short agent Bash calls that stop making progress. Requires Linux with a systemd user manager.
- [Background Tasks](extensions/background-tasks/README.md): Let a long shell job run while Pi does other work, then pick up when the result arrives.

## Research Ledger skill and extension

For autonomous work, see [setup with an existing `/task` extension](extensions/research-ledger/README.md). The [portable skill](skills/research-ledger/SKILL.md) keeps prior attempts, evidence and the next decision in the research project's `.research/` directory. It uses plain Markdown. Copy `skills/research-ledger/` to any Agent Skills directory, or try just this skill from your research project:

```sh
pi --skill ~/src/pi-x/skills/research-ledger
```

```text
/skill:research-ledger import docs/notes/ — preview only
/skill:research-ledger import docs/notes/ — process five files, then stop
/skill:research-ledger import docs/notes/ — resume
/skill:research-ledger brief — would a different queue avoid the invalidation problem?
```

Import leaves the notes in place. Keep the ledger and its evidence with the project so another checkout can use them. For a new investigation, use `init` instead of `import` and state your goal and success test.

With a goal loop, name the skill in the **original goal** so retries get the same instructions. Give the reviewer a testable stopping point, for example:

```text
Use the research-ledger skill on every retry. Determine whether per-symbol tracking reduces invalidation on fixture X. Compare with the baseline, cite the closest prior attempt and record the measured result and limits in .research/. Either outcome is acceptable with reproducible evidence.
```

## Install

With Pi installed, run this in your shell, then start Pi or run `/reload` in an open session:

```sh
pi install git:github.com/cdaringe/pi-x
```

The package includes all extensions listed above and the Research Ledger skill. Run `pi config` to turn off any you don't want. Disable Bash Stall Guard if you're not on a supported system or want to keep another extension's Bash override.

## Work on the extensions

From the repo root, install dependencies and try one extension in isolation:

```sh
corepack pnpm install --frozen-lockfile
pi --no-extensions -e ./extensions/task/src/index.ts
```

Swap the path for another extension's `src/index.ts` to try it instead. No build step is needed; run `/reload` in Pi after editing. If you start Pi here with project settings enabled and without `--no-extensions`, `.pi/settings.json` loads the local Throughput and Background Tasks extensions.

```sh
npm run format        # rewrite files with Biome
npm run format:check
npm run typecheck
npm test
npm run knip          # look for unused files, exports, and dependencies
```

The full test suite includes [Bash Stall Guard demos](extensions/bash-stall-guard/README.md#run-the-demos) that need a working systemd user manager. To run the rest of the suite without one:

```sh
npm test -- --exclude extensions/bash-stall-guard/__tests__/demos.test.ts
```
