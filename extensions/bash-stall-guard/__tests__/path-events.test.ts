import { expect, test, vi } from "vitest";
import { notify } from "../src/path-events/notifications.js";

test.each([
  { child: "phase", event: "rename", expected: [], filename: "unrelated" },
  { child: "phase", event: "change", expected: ["read"], filename: "phase" },
  {
    child: "phase",
    event: "rename",
    expected: ["reopen", "read"],
    filename: "phase",
  },
  {
    child: "phase",
    event: "change",
    expected: ["reopen", "read"],
    filename: null,
  },
  { child: undefined, event: "change", expected: ["read"], filename: "phase" },
] as const)(
  "watching $child receives $event for $filename",
  ({ expected, ...event }) => {
    const actions: string[] = [];
    const controller = new AbortController();
    const subscription = {
      changed: () => actions.push("read"),
      failed: vi.fn(),
      reopen: () => actions.push("reopen"),
      signal: controller.signal,
    };
    notify(subscription, event);
    controller.abort();
    notify(subscription, event);
    expect(actions).toEqual(expected);
  },
);
