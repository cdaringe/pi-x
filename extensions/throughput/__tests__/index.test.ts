import { afterEach, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import extension from "../src/index.js";

afterEach(() => vi.restoreAllMocks());

function setup(hasUI = true) {
  const handlers = new Map<string, Function>();
  const appendEntry = vi.fn();
  extension({
    appendEntry,
    on: (name: string, handler: Function) => handlers.set(name, handler),
  } as unknown as ExtensionAPI);
  let branch: any[] = [];
  const ctx = {
    hasUI,
    model: { id: "m", provider: "a" },
    sessionManager: { getBranch: () => branch },
    ui: { setFooter: vi.fn(), setStatus: vi.fn() },
  };
  const emit = (name: string, event = {}) => handlers.get(name)!(event, ctx);
  return {
    appendEntry,
    branch: (entries: any[]) => {
      branch = entries;
    },
    ctx,
    emit,
  };
}

it("adds only its status, persists completed turns, and restores branch samples", () => {
  const { ctx, emit, appendEntry, branch } = setup();
  const status = () => ctx.ui.setStatus.mock.lastCall?.[1];
  emit("session_start");
  expect(status()).toBe("PP≈ — | decode≈ — tok/s");
  const clock = vi.spyOn(performance, "now");
  const identity = { model: "m", provider: "a", role: "assistant" };
  clock.mockReturnValue(0);
  emit("before_provider_request");
  emit("message_start", { message: identity });
  clock.mockReturnValue(1000);
  emit("message_update", {
    assistantMessageEvent: { delta: "hello", type: "thinking_delta" },
    message: identity,
  });
  clock.mockReturnValue(2000);
  emit("message_update", {
    assistantMessageEvent: { delta: "world", type: "text_delta" },
    message: identity,
  });
  const message = {
    ...identity,
    stopReason: "stop",
    usage: { cacheRead: 900, cacheWrite: 20, input: 80, output: 50 },
  };
  emit("turn_end", { message });
  expect(appendEntry).toHaveBeenCalledWith("throughput-sample-v2", {
    decode: 25,
    model: "m",
    pp: 100,
    provider: "a",
  });
  expect(status()).toBe("PP≈ 100.0 | decode≈ 25.0 tok/s");
  branch([
    {
      customType: "throughput-sample-v2",
      data: appendEntry.mock.calls[0][1],
      type: "custom",
    },
  ]);
  emit("session_tree");
  expect(status()).toContain("decode≈ 25.0");
  ctx.model = { id: "other", provider: "a" };
  emit("model_select");
  expect(status()).toContain("decode≈ —");
  ctx.model = { id: "m", provider: "a" };
  emit("model_select");
  expect(status()).toContain("decode≈ 25.0");
  branch([]);
  emit("session_tree");
  expect(status()).toContain("decode≈ —");
  clock.mockReturnValue(3000);
  emit("before_provider_request");
  emit("message_start", { message: identity });
  clock.mockReturnValue(4000);
  emit("message_update", {
    assistantMessageEvent: { delta: "partial", type: "text_delta" },
    message: identity,
  });
  emit("turn_end", { message: { ...message, stopReason: "aborted" } });
  expect(appendEntry).toHaveBeenCalledTimes(1);
  expect(ctx.ui.setFooter).not.toHaveBeenCalled();
  expect(
    ctx.ui.setStatus.mock.calls.every(([key]) => key === "throughput"),
  ).toBe(true);
  emit("session_shutdown");
  expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("throughput", undefined);
});

it("restores only validated rates from the active branch", () => {
  const { ctx, emit, branch } = setup();
  branch(
    [
      null,
      [],
      {},
      { model: "m", pp: Infinity, provider: "a" },
      { decode: 25, model: "m", pp: "bad", provider: "a" },
    ].map((data) => ({
      customType: "throughput-sample-v2",
      data,
      type: "custom",
    })),
  );
  emit("session_start");
  expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(
    "throughput",
    "PP≈ — | decode≈ 25.0 tok/s",
  );
});

it("does not issue UI calls without a UI", () => {
  const { ctx, emit } = setup(false);
  emit("session_start");
  emit("model_select");
  emit("session_shutdown");
  expect(ctx.ui.setStatus).not.toHaveBeenCalled();
  expect(ctx.ui.setFooter).not.toHaveBeenCalled();
});
