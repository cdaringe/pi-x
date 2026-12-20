# pi-x

Extensions for the [Pi coding agent](https://pi.dev/):

- [Alignment Checkpoint](extensions/alignment-checkpoint/README.md): Pause the first tool batch so the model can check its plan against global and project instructions.
- [Task](extensions/task/README.md): Give Pi a goal and have a separate model or a shell command check the work before Pi calls it done.
- [Throughput](extensions/throughput/README.md): See how fast your model processes the prompt and generates tokens, right in the footer.
- [Bash Stall Guard](extensions/bash-stall-guard/README.md): Cut short agent Bash calls that stop making progress. Requires Linux with a systemd user manager.
- [Background Tasks](extensions/background-tasks/README.md): Let a long shell job run while Pi does other work, then pick up when the result arrives.

## Install

With Pi installed, run this in your shell, then start Pi or run `/reload` in an open session:

```sh
pi install git:github.com/cdaringe/pi-x
```

The package includes all extensions listed above. Run `pi config` to turn off any you don't want. Disable Bash Stall Guard if you're not on a supported system or want to keep another extension's Bash override.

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
