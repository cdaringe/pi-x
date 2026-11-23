# Throughput footer

Adds smoothed **PP≈ / decode≈ tok/s** per model using `setStatus()`. Pi’s original footer—including cost—and other extensions’ statuses remain untouched.

Uses llama.cpp-compatible server timings when available; otherwise estimates:
- **PP:** uncached input tokens ÷ request-to-first-content time.
- **Decode:** output tokens ÷ headers-to-last-content time (request start if headers unavailable).

**Weaknesses:** fallback rates include network/queue/prefill overhead—not pure server speeds. Buffered streams hide true timing. Overlapping same-model requests cannot be reliably distinguished. Custom footer replacements may omit extension statuses.

Smoothing weights each new sample 30%. Samples persist on the active session branch; failed/aborted turns are skipped. Old v1 samples are ignored.

This repo’s `.pi/settings.json` loads the extension locally. Run `/reload` after edits; no build needed.
