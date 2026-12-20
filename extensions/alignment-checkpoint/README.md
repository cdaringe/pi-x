# Alignment Checkpoint

Agent getting too fast and loose with your AGENTS.md or system prompt guidance? Tell me about it.

Pi blocks the first tool batch of each user request, including parallel calls. The tool result asks the model to check the applicable `AGENTS.md` rules, read required references, and reconsider the action. Pi does not replay the calls. The model can retry or change course on its next turn. A text-only reply costs no extra turn.

**This extension is generally a bad idea! However, some models are so misbehaving on skipping critical guidance that it helps keep them in check.**

The checkpoint runs again after successful compaction, branch navigation, a `pi-clm` revision change, or a change to loaded instructions. It does not depend on CLM. It reads the `live-context-state` revision on the active branch, not the mirror contents.

The extension refreshes files Pi selected at startup. It retains the last known rules if a file becomes unreadable. Run `/reload` to discover added or removed files. When another extension forces a fixed prompt, mid-run updates appear as request-only corrections until the next run.

This is a reminder, not a permission system. It does not prove the model read referenced files or followed the rules.
