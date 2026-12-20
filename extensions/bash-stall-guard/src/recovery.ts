import { type Plan, duration } from "./policy.js";
import { label, type Expired } from "./progress.js";
import { maxReports } from "./protocol.js";

function idleAdvice(state: Expired["at"], mode: Plan["mode"]): string {
  switch (mode) {
    case "configured": {
      if (!state.pending.length)
        return "All configured checkpoints have already matched. Inspect the final step and check what still prevents the command from exiting.";
      const shown = label(state.pending.slice(0, 3)).slice(0, 300);
      return `Still waiting for: ${shown}${state.pending.length > 3 || shown.length === 300 ? "…" : ""}. Check the producer's output or read the named file directly to see whether that step completed.`;
    }
    case "diagnostic":
      return "Use a single quick status check or read the relevant log file. This diagnostic window cannot be renewed.";
    case "reported":
      if (state.reports?.length === maxReports)
        return `All ${maxReports} milestone names have matched. Verify the last step's result and run the remaining work as a smaller command.`;
      return state.last.length
        ? "Verify the result of the last reported step. Inspect the following step's output or prerequisite before resuming."
        : "Read the first step's logs or check its prerequisite. A checkpoint must arrive before the window expires: split slow work, instrument verified intermediate milestones, or request a longer configured window. Do not add heartbeat markers.";
  }
}

export function report(state: Expired, mode: Plan["mode"]): string {
  const { limits, last } = state.at;
  const message = (reason: string, next: string) =>
    `[bash-stall-guard] stopped: ${reason}. Last checkpoint: ${label(last).slice(0, 300) || "none"}.\n${next}\n`;
  switch (state.reason) {
    case "idle":
      return message(
        `no new checkpoint for ${duration(limits.idleMs)}`,
        idleAdvice(state.at, mode),
      );
    case "observation":
      return message(
        `checkpoint read failed (${state.error.slice(0, 240)})`,
        "Inspect the checkpoint file path and read permissions from the command's working directory.",
      );
    case "total":
      return message(
        `total limit ${duration(limits.totalMs)}`,
        "Check which outputs already exist. Run only the unfinished work in a smaller command.",
      );
  }
}
