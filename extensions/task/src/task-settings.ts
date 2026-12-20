// Persisted per-task execution limits. Old records use these defaults.
export interface T {
  readonly checkerTimeoutMs: number;
  readonly maxEvidenceRequests: number;
  readonly retryMaxMs: number;
}

export const defaults: T = {
  checkerTimeoutMs: 600_000,
  maxEvidenceRequests: 5,
  retryMaxMs: 60_000,
};

export function isValid(value: unknown): value is T {
  if (!value || typeof value !== "object") return false;
  const settings = value as Record<string, unknown>;
  const integer = (key: string, min: number, max: number) => {
    const value = settings[key];
    return (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
    );
  };
  return (
    integer("checkerTimeoutMs", 60_000, 3_600_000) &&
    integer("maxEvidenceRequests", 0, 20) &&
    integer("retryMaxMs", 1000, 300_000)
  );
}
