# Background Tasks

Let a long test run or another shell job finish while Pi does other work. When the job is done and Pi is idle, the result starts a new agent turn. You can watch the output without asking Pi to poll for it.

Use interactive Pi or a Pi RPC client on a Unix-like system. Background Tasks isn't available on Windows or in print or JSON mode.

## Try a job

[Install pi-x](../../README.md#install), open Pi in your project, and paste this into the prompt:

```text
Use background_tasks to run `sleep 10; echo 'background job finished'`. Don't wait or poll for it.
```

Look for `Started background job` and a job ID. When it finishes, Pi posts a short notice like `Background job b1 finished (exit code 0) after 10s.`

To see the actual output (`background job finished`), click the worker below the editor in fullscreen Pi, or press **F8**. The stream drawer opens on the right. Look at the job's `stdout` stream. You can also press **Ctrl+O** (the default shortcut for expanding tool output) to see the output in the completion message.

### If the drawer doesn't open

- If **Ctrl+Alt+W** does nothing, try **F8** or type `/background-tasks` in Pi. Some terminals or IDEs intercept modified keys. `/hotkeys` shows whether Pi registered the shortcuts.
- If Pi doesn't recognize `/background-tasks`, run `pi config` in your shell and check that the Background Tasks extension is enabled. In the pi-x checkout, it's also listed in `.pi/settings.json` and loads when the project is trusted. Start a new interactive Pi session, or run `/reload` in Pi before starting the example again. Reloading stops any jobs from the old session.
- If worker clicks don't work, switch Pi to fullscreen (`"tuiMode": "fullscreen"` in Pi settings). Regular mode leaves the mouse to your terminal; **F8** and `/background-tasks` still work.
- If you're using an RPC client, check that it forwards slash commands and shows Pi's extension widgets. RPC uses a text widget instead of a side drawer.

## Stream drawer

- Running workers and the most recently completed worker appear below the editor with their IDs, status, elapsed time, and command previews. In fullscreen Pi, **click a worker row** to open its streams or switch the drawer to that worker.
- **F8**, **Ctrl+Alt+W**, or **`/background-tasks`** toggles the right-edge drawer. With the drawer focused, use **←/→** to select a worker, **Tab** to switch stdout/stderr, and **PgUp/PgDn** to scroll. Close it with **Esc**, **F8**, or by clicking **×**. Jobs and completion delivery continue while the drawer is open.
- **`/background-tasks next`** and **`prev`** select a worker.
- **`/background-tasks stream`** switches between stdout and stderr.
- **`/background-tasks up`** and **`down`** page through output. Fullscreen mouse-wheel scrolling also works. Scrolling up freezes the displayed snapshot; returning to the bottom resumes live output.
- **`/background-tasks cancel [id]`** asks for confirmation before cancelling the selected worker or a supplied ID. Merely opening the drawer never cancels anything.

The drawer keeps the last twelve completed jobs, so you can see the result even if the job finishes before you open it.

## Limits and lifecycle

Jobs run in the tool call's working directory through `/bin/sh`, with stdin closed. Use them for commands that can finish on their own, not interactive shells or persistent services. They run with your permissions.
- Four outstanding jobs maximum, counting completed results waiting for delivery.
- One-hour default deadline; configurable from one second to seven days.
- SIGTERM on cancellation/deadline, then SIGKILL after 750 ms. Remaining process-group members are killed when the shell exits, including after success.
- Tree navigation, reload, session replacement, and shutdown cancel jobs, clear drawer history, and suppress stale completion notices. Direct children are reaped. Cleanup failures are reported.
- Each job retains a **4 KiB combined output tail** for the completion message and **32 KiB per stream** for the drawer. Output is sanitized before display. Full logs are not retained; redirect them to a file if needed. Completed stream history is memory-only and does not survive reload or navigation.
- Processes that deliberately leave the Unix process group are **not contained**. Inherited pipes are closed after a bounded drain delay to avoid hanging Pi; this is not a sandbox or systemd scope. A hard kill of Pi itself cannot run cleanup.

## Switching from watcher-await

If you used `watcher-await` from `pi-extensions`, turn it off before enabling Background Tasks so the shortcuts don't conflict. The agent tool is now `background_tasks`; the old `watcher_await` name no longer works in this extension. This is separate from [`/task`](../task/README.md), which checks whether a goal is done.

## Tool calls for developers

These are calls the agent makes, not commands you type into Pi. The test commands assume the job runs from the pi-x repo root.

```js
background_tasks({
  command: "npm test -- extensions/background-tasks",
  timeout_seconds: 120,
});
background_tasks({ command: "npm test", progress: true });
background_tasks({}); // list active jobs
background_tasks({ cancel: "b1" }); // cancel a job
```

## Design

The open stream drawer refreshes up to ten times per second. When closed, the compact TUI worker list updates elapsed time once a second and includes an output preview for a worker started with `progress: true`. RPC clients receive a plain text widget, with progress previews refreshed about every fifteen seconds. These refreshes do not wake the agent.

OCaml-style modules use namespace imports, module-local `T` types, and free functions over explicit state—not service classes or a large closure in `index.ts`:

| Module     | Responsibility                                                 |
| ---------- | -------------------------------------------------------------- |
| `Request`  | Parameter schema and validated request variants                |
| `Failure`  | Tagged failures and exception conversion at effect boundaries  |
| `Output`   | Bounded byte tails and safe display text                       |
| `Job`      | Unix subprocess lifecycle and process-group signaling          |
| `Tasks`    | Capacity, IDs, cancellation, completion queue, bounded history |
| `Drawer`   | Pure view transitions/rendering plus a small UI/timer boundary |
| `Runtime`  | Idle delivery, session cleanup, commands, and host effects     |
| `index.ts` | Pi registration and tool-error translation                     |

`@praha/byethrow` is used throughout validation, spawn, signaling, launch, cancellation, cleanup, and host calls. Startup promises resolve to `Result`, rather than reject. A nonzero command exit is a completed job outcome, not a failed launch. Typed failures become `isError` only at the Pi tool boundary; UI failures do not interrupt process cleanup.

## Develop

From the repository root, after [installing dependencies](../../README.md#work-on-the-extensions):

```sh
pi --no-extensions -e ./extensions/background-tasks/src/index.ts
```

To check changes, run these from the same directory in your shell:

```sh
npm test -- extensions/background-tasks
npm run typecheck
```

Tests cover real subprocesses, deadline/escalation, inherited pipes, cleanup and session replacement, idle delivery through a faux-provider Pi runtime, launch aborts, capacity, bounded output/history, and TUI/RPC drawer behavior.
