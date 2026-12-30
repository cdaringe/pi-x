# Develop and test an extension

From the root of a `pi-x` checkout, install dependencies and load the extension you want to test:

```sh
corepack pnpm install --frozen-lockfile
pi --no-extensions -e ./extensions/task/src/index.ts
```

Replace `task` with the extension directory name. No build step is required. Run `/reload` after editing. Without `--no-extensions`, project settings in `.pi/settings.json` also load Throughput and Background Tasks.

Run the repository checks from the same directory:

```sh
npm run format:check
npm run typecheck
npm test
npm run knip
```

Use `npm run format` to apply formatting. If you do not have a working systemd user manager, exclude the [Bash Stall Guard demos](../../extensions/bash-stall-guard/README.md#run-the-demos):

```sh
npm test -- --exclude extensions/bash-stall-guard/__tests__/demos.test.ts
```

## Test a Research Ledger handoff

Run the offline test that resumes an active attempt without retrying an operator-parked check:

```sh
pnpm exec vitest run extensions/research-ledger/__tests__/ledger.test.ts -t operator-parked
```

To let a configured model choose the resumed agent’s tool calls instead of scripted responses, set `PI_LEDGER_LIVE_REPLAY=1`, `PI_PROVIDER`, and `PI_MODEL` before running the test. The replay rejects shell calls rather than executing them.
