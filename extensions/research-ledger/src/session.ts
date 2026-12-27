import * as Analysis from "./analysis.js";
import * as Ledger from "./ledger.js";
import * as Text from "./text.js";

const feedbackMarker =
  "The independent goal evaluator determined that the goal is not complete.";
const review =
  "Challenge the common assumption, compare alternative explanations and record a discriminating test with research_review. Do not change the goal.";
const checkpointInterval = 20;

export interface T {
  readonly activeId?: string;
  readonly brief?: string;
  readonly calls: number;
  readonly compactions: number;
  readonly continued: boolean;
  readonly due?: string;
  readonly guarded: boolean;
  readonly previousGap: string;
  readonly query: string;
  readonly registered: boolean;
  readonly reviewReason: string;
  readonly touched: boolean;
}

export const initial: T = {
  calls: 0,
  compactions: 0,
  continued: false,
  guarded: false,
  previousGap: "",
  query: "",
  registered: false,
  reviewReason: "",
  touched: false,
};
export const invalidate = (state: T): T => ({ ...state, brief: undefined });
export const requested = (state: T): boolean =>
  state.guarded || state.query.includes("research-ledger");

export function start(state: T, query: string): T {
  const feedback = query
    .split(feedbackMarker)[1]
    ?.split("Continue working on the goal.")[0];
  const gap = Text.normalize(feedback ?? "");
  return {
    ...invalidate(state),
    continued: false,
    guarded: query.trimStart().startsWith("[research]"),
    previousGap: gap,
    query,
    reviewReason:
      gap && state.previousGap === gap
        ? "Repeated evaluator feedback"
        : state.reviewReason,
    touched: false,
  };
}

export const refresh = (state: T, ledger: Ledger.T): T => ({
  ...state,
  activeId: Ledger.active(ledger)?.id,
  brief: Text.clip(Analysis.briefing(ledger, state.query.slice(-1600)), 5000),
  due: Analysis.health(ledger).reason,
});

export function toolFinished(
  state: T,
  event: { toolName: string; isError: boolean },
): T {
  if (!state.registered) return state;
  if (!event.toolName.startsWith("research_"))
    return state.activeId ? { ...state, calls: state.calls + 1 } : state;
  if (event.isError) return invalidate(state);
  switch (event.toolName) {
    case "research_begin":
    case "research_checkpoint":
    case "research_conclude":
      return { ...invalidate(state), calls: 0, touched: true };
    case "research_review":
      return { ...invalidate(state), previousGap: "", reviewReason: "" };
    case "research_search":
    case "research_frontier":
    case "research_validate":
      return state;
    default:
      return invalidate(state);
  }
}

const reviewReminder = (state: T): string | undefined => {
  const trigger = state.due || state.reviewReason;
  return trigger ? `${trigger}. ${review}` : undefined;
};

export const reminder = (state: T): string =>
  [
    state.brief,
    state.guarded &&
      `Guarded research: ${state.compactions} compactions this session. Begin an attempt before editing project files. Checkpoint before yielding.`,
    state.reviewReason && reviewReminder(state),
    state.activeId &&
      state.calls >= checkpointInterval &&
      `${state.calls} tool calls since last checkpoint. Call research_checkpoint for ${state.activeId} before further work.`,
  ]
    .filter(Boolean)
    .join("\n");

export const editBlock = (state: T): string | undefined => {
  if (!state.guarded) return undefined;
  if (!state.activeId)
    return (
      reviewReminder(state) ??
      "Use research_init if needed, then research_search, research_propose and research_begin before editing. Wait for the next turn."
    );
  return (
    reviewReminder(state) ??
    (state.calls >= checkpointInterval
      ? `Call research_checkpoint for ${state.activeId} before further edits.`
      : undefined)
  );
};

export const beforeSettle = (state: T): string =>
  !state.registered || (!state.touched && !state.guarded) || state.continued
    ? ""
    : [
        state.activeId &&
          state.calls &&
          `Before yielding, checkpoint ${state.activeId} or conclude it with evidence.`,
        reviewReminder(state),
      ]
        .filter(Boolean)
        .join("\n");
