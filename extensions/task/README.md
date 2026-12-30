# Task

Use `/task` when you want Pi to keep working until there's evidence the job is done. Your main Pi session does the work (the **implementer**). A separate Pi process checks it (the **evaluator**), unless you supply a shell command as the pass/fail test.

## Start a task

After [installing pi-x](../../docs/how-to/install.md), start `pi` from the project you want to change. Type `/task` commands into Pi's editor, not your shell.

Run `/task` with no arguments to choose how to verify the work, enter a task prompt, and pick the required models. In the terminal editor, **Enter** submits the text and **Shift+Enter** (or **Ctrl+J**) adds a line. **Esc** cancels setup without saving or starting a task.

You can also provide some or all inputs as flags. Pi keeps the values you supply and asks only for the missing ones. For example, `/task --goal -d` asks for the prompt and uses the current model if one is selected. `/task --oracle` asks for both the prompt and the shell command. Without a UI, pass the required text and explicit models (or use `-d` with an available default).

To start directly with the current model, replace the quoted goal with your own:

```text
/task --goal "Add CSV export to the reports page. Include the column names and respect the active filters." -d
```

Give Pi something it can check. In this example the evaluator makes a checklist before work starts, then checks the live workspace when the implementer finishes a run. It can inspect files and diffs or run tests. If it finds a gap, Pi sends the implementer back to work with the evidence. The evaluator is told not to edit the project, but it isn't sandboxed.

Use `-d` (`--defaults`) to skip model pickers when defaults are available. It fills in only the models you didn't name: the implementer defaults to the current session model, and the checker defaults to whichever model the implementer is using. If no session model is selected, Pi asks you to pick an implementer. For example, `-d --implementer-model provider/id` uses that model for both roles unless you also pass `--checker-model provider/id`. Without `-d`, Pi asks you to pick any required model you didn't name. If Task switches your session model, it switches back when the task ends.

Quote the goal if it contains spaces. `--prompt` and `-g` are aliases for `--goal`. If the goal starts with a hyphen, use `--goal="--help should list the export options"`.

## Let a command decide when you're done

If you already have a good regression test, use it instead of a model review. For this example, start Pi in the directory with the `package.json` that defines `test` and `typecheck`. Use your project's own check if those scripts don't exist:

```text
/task --goal "Fix the report export regression without weakening the tests" --oracle "npm test && npm run typecheck" -d
```

An **oracle** is a command you choose. There's no planner or evaluator model, so leave off `--checker-model`. Pi runs the command in the task's working directory when the implementer finishes a run. Exit code `0` completes the task. If the command fails or times out, the implementer gets the end of the output and tries again. While the task is active, `/task --evaluator` shows the exit status or timeout and up to the last 32 KiB of combined output.

The command runs with your environment and permissions, without a TTY. It uses `/bin/sh` on POSIX and `ComSpec` (falling back to `cmd.exe`) on Windows. It's not sandboxed and doesn't go through Pi's Bash tool. Use a trusted, noninteractive command that returns a failure if any required check fails. Use `&&` to run both checks in the example so a passing typecheck can't hide a failing test.

## Stop and resume

Use `/task --stop` to save the task for later and cancel verification and retries. If the implementer is in the middle of a regular run, stopping the task loop doesn't interrupt that run; abort it in Pi if you need it to stop now. Only one task can run in a Pi session.

To pick up later, start Pi in the same working directory. Run `/task --resume` to pick a task, or use `/task --list` to find the ID and pass it to `/task --resume <id>`. A task still running in another Pi process can't be resumed.

Pi checks what's on disk before it asks the implementer to do more work. It rebuilds the checklist or reruns the saved oracle command. If that check passes, the task is done and Pi removes the saved record.

Task records live under `~/.pi/agent/task-goals/` (or `task-goals/` in your configured Pi agent directory), even with `--no-session`. They keep the goal, models, settings, and text updates, including dialog answers. Resume doesn't restore a running turn or image attachments. Resend any images Pi still needs.

## Watch or redirect a task

Run `/task --status` in Pi to see whether the task is planning, implementing, checking, or waiting to retry. If nothing is running, you'll see `Task: no active goal`.

While a task runs, the **taskmode** row above the editor shows the goal and phase, including when the evaluator is waiting for evidence. Evaluator output is buffered and stays hidden until you expand the pane.

### Open the evaluator pane

To see live output and the checklist in the bordered pane, run `/task --evaluator` or press **Ctrl+Alt+V**. In fullscreen Pi, you can also click **Evaluator** (or **Oracle**) in the taskmode row to toggle the pane. Click the pane's top border to collapse it. The pane closes when the implementer gets back to work; reopen it to see the last check.

Scroll with **Alt+Page Up/Down**, **Ctrl+Alt+K/J**, or the mouse wheel in fullscreen Pi. New output won't move what you're reading. Go back to the bottom or reopen the pane to follow live output again.

### Send an update

Look below the editor before you send a message:

- **You → Goal update**: your message goes into planning and is passed on to the implementer.
- **You → Implementer**: you're talking to the main Pi agent, even with the evaluator pane open. During verification, sending a message cancels the check and sends the agent back to work. Between attempts, it skips the remaining wait.
- If the evaluator is waiting for evidence, the message goes to the implementer without cancelling the check. The evaluator can ask where to find evidence and then check it itself.

If Pi needs information only you have or needs you to do something (say, turn on a device), it can open a `task_ask_user` dialog. Read the request before confirming. Dismissing it doesn't count as confirmation. This requires a client that supports Pi's dialogs. The evaluator's timeout pauses while it's waiting for an evidence reply, including time you spend answering the dialog.

Retries start at one second and double up to a minute by default. An unmet criterion sends the implementer back to work; a checker error or timeout retries the check without another implementing turn. There's no automatic limit on attempts, so stop the task if it keeps missing the same criterion.

## Change a running task

While a task is running, use `/task configure` in the terminal UI or click the gear in fullscreen Pi. The drawer shows only settings for the current task and its verification method, with labels and values in separate columns. Select a field with **↑/↓** and **Enter**. In a text editor, **Enter** accepts the draft and **Shift+Enter** (or **Ctrl+J**) adds a line. Select **Apply changes** to save; **Esc** or **Cancel** in the main drawer discards unsaved changes.

- **Task prompt:** Replaces the saved goal. The implementer sees it at the start of its next run.
- **Verification method:** Switch between an independent evaluator and an oracle. Switching to an oracle prompts for the pass/fail command.
- **Oracle command:** Edits the pass/fail command for oracle tasks only.
- **Implementer / checker model:** Takes effect on the next run of that role. Only evaluator tasks show the checker model.
- **Verification timeout:** Defaults to 10 minutes per planner, checker, or oracle run. Changes apply to future runs.
- **Retry delay cap:** Defaults to 60 seconds. Changing it won't affect a wait already underway.
- **Evidence requests:** Evaluator tasks only. Defaults to 5 per task. Set it to 0 to prevent new requests. The count starts over on resume.

These settings are saved with this task, not applied to every Pi session. Editing the goal or oracle doesn't interrupt work in progress, but an old verification result can't complete the revised task. Pi checks the new definition instead.

For a command reminder in Pi, run `/task --help`.
