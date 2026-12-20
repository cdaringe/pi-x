import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import { resolve } from "node:path";
import type { FileCheckpoint } from "./config.js";
import { isMissingPath } from "./file-errors.js";
import { watchPath } from "./path-events/index.js";

const maxBytes = 4096;

function ignoreMissing(error: unknown): undefined {
  if (isMissingPath(error)) return;
  throw error;
}

async function readValue(path: string): Promise<string | undefined> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK,
  ).catch(ignoreMissing);
  if (!file) return;
  try {
    if (!(await file.stat()).isFile()) return;
    // The inclusive end distinguishes a complete value from an oversized file.
    const bytes = await buffer(
      file.createReadStream({
        end: maxBytes,
        highWaterMark: maxBytes + 1,
        start: 0,
      }),
    );
    return bytes.length <= maxBytes
      ? bytes.toString("utf8").trimEnd()
      : undefined;
  } finally {
    await file.close();
  }
}

interface FileWatch {
  cwd: string;
  failed: (error: unknown) => void;
  observe: (kind: "baseline" | "sample", matches: FileCheckpoint[]) => void;
  points: readonly FileCheckpoint[];
  signal: AbortSignal;
}

interface FileSubscription {
  close: () => void;
  dirty: boolean;
  options: FileWatch;
  path: string;
  reading: boolean;
  remaining: Set<FileCheckpoint>;
}

async function check(
  file: FileSubscription,
  kind: "baseline" | "sample",
): Promise<void> {
  const value = await readValue(file.path);
  if (file.options.signal.aborted) return;
  const matches = [...file.remaining].filter((p) => p.equals === value);
  for (const point of matches) file.remaining.delete(point);
  if (matches.length) file.options.observe(kind, matches);
}

async function drain(file: FileSubscription): Promise<void> {
  file.dirty = true;
  if (file.reading) return;
  file.reading = true;
  try {
    while (file.dirty && file.remaining.size && !file.options.signal.aborted) {
      file.dirty = false;
      await check(file, "sample");
    }
    if (!file.remaining.size) file.close();
  } finally {
    file.reading = false;
  }
}

async function follow(
  path: string,
  points: FileCheckpoint[],
  options: FileWatch,
): Promise<void> {
  const { signal } = options;
  if (signal.aborted) return;
  const lifetime = new AbortController();
  const close = () => lifetime.abort();
  const file: FileSubscription = {
    close,
    dirty: false,
    options,
    path,
    reading: true,
    remaining: new Set(points),
  };
  const changed = () => void drain(file).catch(options.failed);
  const unsubscribe = watchPath(path, { changed, failed: options.failed });
  lifetime.signal.addEventListener("abort", unsubscribe, { once: true });
  signal.addEventListener("abort", close, {
    once: true,
    signal: lifetime.signal,
  });
  if (signal.aborted) return close();
  // Subscribe before the baseline read; drain any notifications received during it.
  await check(file, "baseline");
  file.reading = false;
  if (!file.remaining.size) close();
  else if (file.dirty) changed();
}

export async function watchFiles(options: FileWatch): Promise<void> {
  const paths = new Map<string, FileCheckpoint[]>();
  for (const point of options.points) {
    const path = resolve(options.cwd, point.path);
    paths.set(path, [...(paths.get(path) ?? []), point]);
  }
  await Promise.all(
    Array.from(paths, ([path, points]) => follow(path, points, options)),
  );
}
