# Your first investigation: does the book club need another chair?

The book club has five chairs, but its signup sheet has six entries. Are six people coming, or did someone sign up twice? You’ll use Research Ledger to answer that question, then recover the decision in a fresh Pi session.

## 1. Make a practice signup sheet

With [Research Ledger installed](../../../docs/how-to/install.md), run these commands in your shell. Each number identifies one member. Each member needs one chair.

```sh
mkdir book-club && cd book-club
printf '%s\n' 101 102 103 104 105 102 > signups.txt
pi
```

## 2. Find out whether to bring a chair

Trust the practice project if Pi asks. Enter this prompt in Pi:

```text
Use the research-ledger skill. Initialize a ledger for the book club. We have five chairs. Each line in signups.txt is a signup; the same member number always means the same person. Do we need another chair for these signups? Record how you checked, leave the sheet unchanged, and stop when you can answer.
```

Expect **six signups, five people, no extra chair needed**. Member `102` appears twice. Open the completed attempt under `.research/attempts/`. Could another organizer check its answer against the sheet? Look for the file name, the counts, and the duplicate that explains the difference.

## 3. Pick up without the conversation

Exit Pi. Start a new session with `pi` in the same `book-club` directory and ask:

```text
Use research-ledger to brief me. What did we decide about the chairs, and why? Cite the saved attempt. Read only; do not recount the sheet.
```

The briefing should give the decision and point to the attempt that supports it. Five chairs cover the people on this sheet; if a new member signs up tomorrow, the organizer knows exactly which decision to revisit.
