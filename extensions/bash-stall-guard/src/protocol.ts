import type { OutputCheckpoint } from "./config.js";

const prefix = "PI_CHECKPOINT ";
export const maxReports = 3;
export const maxLine = prefix.length + 64;
export const example = `npm test && printf '%s\\n' '${prefix}tests-passed' >&2`;

export function isReport(line: string): boolean {
  return (
    line.startsWith(prefix) &&
    line.length <= maxLine &&
    /^[a-z]+(?:-[a-z]+)*$/.test(line.slice(prefix.length))
  );
}

// A name counts once across both streams. A batch can renew the deadline once.
export function newReports(
  seen: readonly string[],
  candidates: readonly OutputCheckpoint[],
): OutputCheckpoint[] {
  const unique = new Map(candidates.map((point) => [point.equals, point]));
  return [...unique.values()]
    .filter((point) => isReport(point.equals) && !seen.includes(point.equals))
    .slice(0, maxReports - seen.length);
}

export function commandEnv(
  env: NodeJS.ProcessEnv | undefined,
  enabled: boolean,
): NodeJS.ProcessEnv {
  const { PI_BASH_STALL_GUARD_PROTOCOL: _inherited, ...base } =
    env ?? process.env;
  return enabled ? { ...base, PI_BASH_STALL_GUARD_PROTOCOL: "1" } : base;
}
