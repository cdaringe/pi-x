import { stripVTControlCharacters } from "node:util";

export interface T {
  readonly bytes: Buffer;
  readonly limit: number;
  readonly truncated: boolean;
}
export const create = (limit: number): T => ({
  bytes: Buffer.alloc(0),
  limit,
  truncated: false,
});
export function append(tail: T, chunk: Buffer): T {
  return {
    ...tail,
    bytes:
      chunk.length >= tail.limit
        ? Buffer.from(chunk.subarray(-tail.limit))
        : Buffer.concat([
            tail.bytes.subarray(
              Math.max(0, tail.bytes.length + chunk.length - tail.limit),
            ),
            chunk,
          ]),
    truncated: tail.truncated || tail.bytes.length + chunk.length > tail.limit,
  };
}
const clean = (text: string): string =>
  stripVTControlCharacters(text)
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufff9-\ufffb]/g,
      "",
    )
    .replace(/\r\n?/g, "\n");
export const text = (tail: T): string =>
  clean(tail.bytes.toString("utf8")).trimEnd();
export const preview = (command: string): string =>
  clean(command).replace(/\s+/g, " ").trim().slice(0, 120);
