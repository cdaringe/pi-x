# Restore Sessions

Reopen interrupted Pi conversations in separate Ghostty windows on Linux and macOS. No save command or background service is required.

1. [Enable the extension globally](../../docs/how-to/install.md). In each Pi terminal that is already open, run `/reload` once. The extension cannot discover terminals that never loaded it.
2. Work normally. Quit Pi with `/quit` or Ctrl+D when you do **not** want a session to return. Closing the terminal window instead can leave the session available for recovery.
3. After a reboot or terminal crash, start `pi` anywhere on the same machine and run `/restore-sessions`.
4. Press Enter to open all listed sessions. Use ↑/↓ to move, Space to toggle a row, A to toggle all, or Esc to cancel. Unchecked sessions remain available.

Each window runs the current Pi installation with `--session` and the exact file in its original directory. No prompt is sent. Running commands, unsaved input, and window layouts do not resume. Linux requires `ghostty +new-window` (Ghostty 1.2+ with D-Bus); macOS uses `open -na Ghostty`.

## What gets tracked

Each interactive Pi terminal writes a private registration under `~/.pi/agent/restore-sessions/` (or the configured Pi agent directory). It contains session identity, name, paths, timestamp and process identity, not the transcript. Switching or forking replaces the registration. Reloading preserves it. SIGHUP, SIGTERM and abrupt exits leave it for recovery.

The picker skips active registered terminals, missing directories and missing or mismatched transcripts. It does not track PI WEB, subagents, noninteractive processes or `--no-session` conversations. Avoid editing the same conversation concurrently in another client.

If Ghostty accepts the launch but Pi does not start, retry after 30 seconds. The picker suppresses duplicate launches during that interval. To clear all recovery records, remove only the `restore-sessions/` directory when Pi is closed. This does not delete conversations.
