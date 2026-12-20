import type {
  ExtensionAPI,
  ExtensionContext,
  MessageUpdateEvent,
  TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";
import { parseSample, type Sample, summarize } from "./rates.js";
import { Timing } from "./timing.js";

const ENTRY = "throughput-sample-v2";
const STATUS = "throughput";

interface Session {
  pi: ExtensionAPI;
  samples: Sample[];
  timing: Timing;
}
const fmt = (n: number | undefined) => (n === undefined ? "—" : n.toFixed(1));

function update(samples: Sample[], ctx: ExtensionContext) {
  if (!ctx.hasUI) return;
  const rates = summarize(samples, ctx.model?.provider, ctx.model?.id);
  ctx.ui.setStatus(
    STATUS,
    `PP≈ ${fmt(rates.pp)} | decode≈ ${fmt(rates.decode)} tok/s`,
  );
}

function restore({ samples, timing }: Session, ctx: ExtensionContext) {
  samples.length = 0;
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "custom" || entry.customType !== ENTRY) continue;
    const sample = parseSample(entry.data);
    if (Result.isSuccess(sample)) samples.push(sample.value);
  }
  timing.reset();
  update(samples, ctx);
}

function recordDelta(timing: Timing, event: MessageUpdateEvent) {
  const delta = event.assistantMessageEvent;
  if (
    delta.type !== "text_delta" &&
    delta.type !== "thinking_delta" &&
    delta.type !== "toolcall_delta"
  )
    return;
  if (delta.delta && event.message.role === "assistant")
    timing.chunk(performance.now(), event.message);
}

function finishTurn(
  { samples, timing, pi }: Session,
  { event, ctx }: { event: TurnEndEvent; ctx: ExtensionContext },
) {
  const sample =
    event.message.role === "assistant"
      ? timing.finish(event.message)
      : undefined;
  timing.reset();
  if (sample) {
    pi.appendEntry(ENTRY, sample);
    samples.push(sample);
    update(samples, ctx);
  }
}

function clearStatus(timing: Timing, ctx: ExtensionContext): void {
  timing.reset();
  if (ctx.hasUI) ctx.ui.setStatus(STATUS, undefined);
}

export default function register(pi: ExtensionAPI) {
  const session: Session = { pi, samples: [], timing: new Timing() };
  const { timing, samples } = session;
  const restoreSession = (_event: unknown, ctx: ExtensionContext) =>
    restore(session, ctx);
  pi.on("session_start", restoreSession);
  pi.on("session_tree", restoreSession);
  pi.on("model_select", (_event, ctx) => update(samples, ctx));
  const reset = () => timing.reset();
  pi.on("turn_start", reset);
  pi.on("agent_end", reset);
  pi.on("session_shutdown", (_event, ctx) => clearStatus(timing, ctx));
  pi.on("before_provider_request", () => timing.start(performance.now()));
  pi.on("after_provider_response", (event) =>
    timing.response(performance.now(), event.status),
  );
  pi.on("message_start", (event) => {
    if (event.message.role === "assistant") timing.bind(event.message);
  });
  pi.on("provider_stream_event", (event) => timing.raw(event, event.data));
  pi.on("message_update", (event) => recordDelta(timing, event));
  pi.on("turn_end", (event, ctx) => finishTurn(session, { ctx, event }));
}
