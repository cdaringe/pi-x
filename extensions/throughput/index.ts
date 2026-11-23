import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Sample, summarize } from "./rates.js";
import { Timing } from "./timing.js";

const ENTRY = "throughput-sample-v2";
const STATUS = "throughput";

export default function (pi: ExtensionAPI) {
  const timing = new Timing();
  let samples: Sample[] = [];

  function update(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    const rates = summarize(samples, ctx.model?.provider, ctx.model?.id);
    const fmt = (n: number | undefined) => (n === undefined ? "—" : n.toFixed(1));
    ctx.ui.setStatus(STATUS, `PP≈ ${fmt(rates.pp)} | decode≈ ${fmt(rates.decode)} tok/s`);
  }

  function restore(ctx: ExtensionContext) {
    samples = [];
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "custom" || entry.customType !== ENTRY) continue;
      const sample = entry.data as Sample | undefined;
      if (sample && typeof sample.provider === "string" && typeof sample.model === "string") samples.push(sample);
    }
    timing.reset();
    update(ctx);
  }

  pi.on("session_start", (_event, ctx) => restore(ctx));
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("model_select", (_event, ctx) => update(ctx));
  pi.on("turn_start", () => timing.reset());
  pi.on("agent_end", () => timing.reset());
  pi.on("session_shutdown", (_event, ctx) => {
    timing.reset();
    if (ctx.hasUI) ctx.ui.setStatus(STATUS, undefined);
  });
  pi.on("before_provider_request", () => timing.start(performance.now()));
  pi.on("after_provider_response", (event) => timing.response(performance.now(), event.status));
  pi.on("message_start", (event) => {
    if (event.message.role === "assistant") timing.bind(event.message);
  });
  pi.on("provider_stream_event", (event) => timing.raw(event, event.data));
  pi.on("message_update", (event) => {
    const delta = event.assistantMessageEvent;
    if (delta.type !== "text_delta" && delta.type !== "thinking_delta" && delta.type !== "toolcall_delta") return;
    if (delta.delta && event.message.role === "assistant") timing.chunk(performance.now(), event.message);
  });
  pi.on("turn_end", (event, ctx) => {
    const sample = event.message.role === "assistant" ? timing.finish(event.message) : undefined;
    timing.reset();
    if (sample) {
      pi.appendEntry(ENTRY, sample);
      samples.push(sample);
      update(ctx);
    }
  });
}
