# Why keep a frontier as well as a history?

A history tells you what the last investigator did. It does not tell you whether their last line of inquiry is still the one worth pursuing. The frontier keeps alternatives visible, including ones left at an earlier fork.

Consider a build trace in which four modules were visited after one edit. Two explanations fit: all four were dirty, or the scheduler visited some clean modules. Replacing the scheduler might change the result without telling you which explanation was right. Counting dirty modules for that same edit separates the explanations before any code changes.

If only one module was dirty, the investigator can leave the broad-invalidation branch and look at scheduling. That move is justified by the count, not by a claim that the scheduler is broken. If the counters turn out to describe different edits, neither branch wins. Matching counters to edits becomes a separate measurement question with a clear return point: when the counts are comparable, revisit the original fork.

This is why a ledger has both attempt records and a frontier. The attempt preserves a scoped observation. Several branches can point to that observation without treating it as several independent results. The skill guides the choice of branch; the extension makes the evidence and the pending decision available after the conversation ends.
