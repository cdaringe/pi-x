// Preserve single-letter identifiers, negation, and language names like C++ and C#.
const words = (text: string): string[] =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:\+\+|#)?/gu) ?? [];

export const terms = (text: string): ReadonlySet<string> =>
  new Set(words(text));
export const normalize = (text: string): string => words(text).join(" ");
export const clip = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max)}… [truncated]`;

export const field = (text: string, key: string): string =>
  text
    .split(/\r?\n/)
    .reverse()
    .find((line) => line.startsWith(`${key}:`))
    ?.slice(key.length + 1)
    .trim() ?? "";
