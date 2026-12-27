import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { Result } from "@praha/byethrow";

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const missing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export const exists = (
  path: string,
  kind: "file" | "dir",
): Result.ResultAsync<boolean, string> =>
  Result.pipe(
    Result.try({ catch: (error) => error, try: () => lstat(path) }),
    Result.andThen((stat) =>
      (kind === "dir" ? stat.isDirectory() : stat.isFile())
        ? Result.succeed(true)
        : Result.fail(
            `Expected a regular ${kind}, not a link or special file: ${path}`,
          ),
    ),
    Result.orElse((error) =>
      missing(error) ? Result.succeed(false) : Result.fail(message(error)),
    ),
  );

export const ensure = (path: string): Result.ResultAsync<void, string> =>
  Result.pipe(
    exists(path, "dir"),
    Result.andThen((found) =>
      found
        ? Result.succeed(undefined)
        : Result.try({ catch: message, try: () => mkdir(path) }),
    ),
  );

export const read = (path: string): Result.ResultAsync<string, string> =>
  Result.pipe(
    exists(path, "file"),
    Result.andThen((found) =>
      found
        ? Result.try({ catch: message, try: () => readFile(path, "utf8") })
        : Result.succeed(""),
    ),
  );

export const markdown = (
  directory: string,
): Result.ResultAsync<string[], string> =>
  Result.pipe(
    exists(directory, "dir"),
    Result.andThen((found) =>
      found
        ? Result.try({ catch: message, try: () => readdir(directory) })
        : Result.succeed([]),
    ),
    Result.map((names) => names.filter((name) => name.endsWith(".md"))),
  );

const replace = Result.fn({
  catch: message,
  try: async (path: string, text: string): Promise<void> => {
    const temp = join(dirname(path), `.ledger-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, text, { flag: "wx", mode: 0o600 });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  },
});

// Queue the entire read/modify/write with Pi's built-in write and edit tools.
export const change = (
  path: string,
  update: (before: string) => Result.Result<string, string>,
): Result.ResultAsync<void, string> =>
  withFileMutationQueue(path, () =>
    Result.pipe(
      read(path),
      Result.andThen((current) =>
        Result.pipe(
          update(current),
          Result.andThen((next) =>
            current === next ? Result.succeed(undefined) : replace(path, next),
          ),
        ),
      ),
    ),
  );
