# Throughput

Throughput adds `PP≈ 180.4 | decode≈ 36.2 tok/s` to Pi's footer without replacing the usual model, cost, or other extension statuses.

Install [pi-x](../../docs/how-to/install.md), open Pi, and send a prompt. The numbers appear after the first usable response from the current model. A dash means there isn't a sample for that number yet. There's nothing to configure. If you use a custom footer and don't see the rates, check whether it shows extension statuses.

## What the numbers mean

- **PP** is prompt processing: how fast the model reads input. Without server timings, it's the input tokens that had to be processed (including cache writes, not cache hits) divided by the time from sending the request to the first content chunk.
- **Decode** is output generation. The fallback divides output tokens by the time from response headers to the last content chunk, or from request start if there were no header timings.

When the provider sends llama.cpp-compatible timings, the extension uses the server rate for each measurement it supplies. The fallbacks measure what Pi sees, not raw model speed: network delay, queueing, and buffering can all skew them. Use them to compare similar requests, not as benchmark numbers. Overlapping requests to the same model can make the estimates unreliable.

Pi keeps separate averages for each provider/model on the current session branch. Each new sample contributes 30% to its average, so one slow reply doesn't replace the previous rate. Switching models or branches shows the rates recorded there. Failed and cancelled replies don't count.
