# Alignment Checkpoint

Is your agent getting too fast-and-loose with your AGENTS.md or system prompt guidance? Sometimes they just skip critical guidance, particularly small models!

This extension interupts Pi tool calls (with decreasing occurence probability turn over turn), probing your agent to ensure it's digested the repo and/or global guidance _explicitly_.

**This extension is generally a bad idea! However, some models are so misbehaving on skipping critical guidance that it helps keep them in check.**

The checkpoint requires a Pi-loaded `AGENTS.md` (including `AGENTS.override.md` or `AGENTS.MD`) between the session’s working directory and the nearest `.git` directory or file, inclusive. Outside Git, only the working directory counts. Global guidance alone does not trigger a checkpoint.

The next tool batch becomes eligible after a user message, branch navigation, or a change to loaded instructions. These events do not reset the odds. Compaction and `pi-clm` revisions do not make a batch eligible.

The extension refreshes files Pi selected at startup. It retains the last known rules if a file becomes unreadable. Run `/reload` to discover added or removed files. When another extension forces a fixed prompt, mid-run updates appear as request-only corrections until the next run.

This is a reminder, not a permission system. It does not prove the model read referenced files or followed the rules.
