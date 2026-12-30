# Bash Stall Guard

If a build or deploy hangs, a two-minute Bash timeout makes you wait two minutes to find out. Bash Stall Guard gives an agent's command **15 seconds to finish or reach its next checkpoint**. A new checkpoint starts another 15-second window. A heartbeat like `still working…` doesn't count. The whole call is capped at five minutes, or less if Pi's Bash tool call requests a shorter timeout.

## Set up and try it

The guard needs Linux with a running systemd user manager. To check from your shell that it can start a scope:

```sh
systemd-run --user --scope --quiet --expand-environment=no -- true
```

If that fails, leave the guard disabled. It needs to be Pi's only Bash override: if an extension such as `pi-bash-timeout` takes over the tool, the guard blocks the call rather than running it unsupervised.

The [pi-x package](../../docs/how-to/install.md) loads the guard. To try just this extension from a checkout, run these from the repo root:

```sh
corepack pnpm install --frozen-lockfile
pi --no-extensions -e ./extensions/bash-stall-guard/src/index.ts
```

In Pi, ask the agent to run `sleep 30` with its Bash tool. With the defaults and no matching rule, you should see `[bash-stall-guard] stopped: no new checkpoint for 15s`. Don't use `!sleep 30` for this test: the guard only wraps Bash calls made by the agent. It doesn't supervise `!` commands, processes started directly by other extensions, or external services. Each guarded call runs in a systemd user scope. When it ends, the guard stops the scope, including any background children left in it. It's meant for foreground jobs, not for starting a server and leaving it running.

## Add checkpoints to a script

From the pi-x repo root, after installing dependencies, ask Pi to run this whole block as one Bash call. It checks the marker format first, then runs the guard's timeout-policy tests. If you just tried `sleep 30` and the guard stopped it, run `/bash-stall-guard-reset` in Pi first to clear the short diagnostic window.

```sh
set -e
npm test -- extensions/bash-stall-guard/__tests__/protocol.test.ts
printf '%s\n' 'PI_CHECKPOINT protocol-tests-passed' >&2
npm test -- extensions/bash-stall-guard/__tests__/policy.test.ts
```

If the first test run fails, the script exits without printing a marker. If it passes in time, look for `[bash-stall-guard] reported stderr=PI_CHECKPOINT protocol-tests-passed`: the second test run gets a fresh window. A marker printed after a slow step can't save that step. If it needs more time, split the work, report a real milestone partway through, or give the command a longer window in a rule.

Write a full line to stdout or stderr and flush it. Use a name of up to 64 characters made of lowercase letters and single hyphens between words. Only the first three distinct names count, once each across both streams. If a script also runs outside Pi, it can check for `PI_BASH_STALL_GUARD_PROTOCOL=1` before printing markers. The guard sets that variable only for calls that accept them.

## Set a window or add a rule

Create `~/.pi/agent/bash-stall-guard.json` (or put it in your configured Pi agent directory). To change the default window to eight seconds, the whole file can be `{"windowMs": 8000}`. Run `/reload` in Pi after editing.

Add a rule if a command needs a different window or already produces output you can check. For example, suppose `./collect-hosts` prints `WIFI_OK` after connecting and writes a sorted host list when it's ready:

```json
{
  "windowMs": 8000,
  "rules": [
    {
      "cwd": "/home/me/project",
      "command": "./collect-hosts",
      "windowMs": 15000,
      "checkpoints": [
        { "stream": "stdout", "equals": "WIFI_OK" },
        { "path": "out/hosts.txt", "equals": "alpha\nbeta" }
      ]
    }
  ]
}
```

Use your actual absolute working directory and the command you expect Pi to call. The first rule with that directory and command wins. Leading and trailing whitespace on the Bash call is ignored; a wrapper or pipeline changes the command and won't match. A rule uses the default window if it omits `windowMs`. It replaces the `PI_CHECKPOINT` markers for that call. Each configured match can renew the window once, and the timer still runs after the last match. The five-minute total cap doesn't change.

- **Output:** Match the entire line on the chosen stream, including spaces and case. A downstream `tail` or a buffered producer can hold a line until it's too late. Run the producer directly if possible, and remember that `2>&1` sends stderr to stdout.
- **Files:** Paths are relative to the rule's working directory unless absolute. The guard reads files up to 4 KiB, strips trailing whitespace, and checks on filesystem events even if the command prints nothing. If the file already contains the expected value before launch, that checkpoint won't earn more time. Silent changes to virtual files in `/proc` or `/sys` may not generate events; have the producer print a line after checking the value instead.

## Read a stop or retry message

If a command exits on its own, the guard passes through its exit code, even `124` or `125`. Look for the `[bash-stall-guard]` message, not just the number:

- **`stopped:` (124):** The guard cut the call short. The message tells you whether the checkpoint window expired, the total limit was reached, or a watched file couldn't be read. Check the last checkpoint and the affected step's logs before repeating anything that might have already run. For 60 seconds, other commands without a rule in that directory get at most three seconds each for diagnosis, with no checkpoint renewals. Commands with rules keep their own windows.
- **`Command already running` (125):** Wait for the first call to finish.
- **`Retry blocked before launch` (125):** The same command already hit a guard stop in this directory. Raising the timeout won't unblock it. Fix the cause, then run `/bash-stall-guard-reset` in Pi to clear the session's retry blocks and diagnostic windows.

## Run the demos

From the repo root, after installing dependencies, run:

```sh
npm run demo:bash-stall-guard
```

These tests use a real systemd user manager and short deadlines. They print the commands, recent output, exit codes, and elapsed time. No model or network connection is needed.
