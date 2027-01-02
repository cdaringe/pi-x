import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { Result } from "@praha/byethrow";
import * as Owner from "./owner.js";

export type T = {
  id: string;
  name?: string;
  cwd: string;
  sessionFile: string;
  owner: Owner.T;
  updatedAt: number;
};
export type Store = { dir: string; self: Owner.T };

// Custom session IDs can repeat across projects. Key by the actual transcript.
const key = (item: T): string =>
  createHash("sha256").update(item.sessionFile).digest("hex");
const filename = (item: T): string => `${key(item)}-${item.owner.pid}.json`;
const claim = (store: Store, item: T): string =>
  join(store.dir, `${key(item)}.pending`);
const fresh = (file: string): boolean =>
  Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) <
  30000;

export const create = (agentDir: string): Store => {
  const dir = join(agentDir, "restore-sessions");
  mkdirSync(dir, { mode: 0o700, recursive: true });
  return { dir, self: Owner.current() };
};

const read = (dir: string, file: string): T | undefined =>
  Result.unwrap(
    Result.try({
      catch: String,
      try: () => {
        const item: T = JSON.parse(readFileSync(join(dir, file), "utf8"));
        return typeof item.id === "string" &&
          item.id.length > 0 &&
          (item.name === undefined || typeof item.name === "string") &&
          isAbsolute(item.cwd) &&
          isAbsolute(item.sessionFile) &&
          Number.isSafeInteger(item.owner.pid) &&
          item.owner.pid > 0 &&
          typeof item.owner.bootId === "string" &&
          typeof item.owner.start === "string" &&
          Number.isFinite(item.updatedAt) &&
          filename(item) === file
          ? item
          : undefined;
      },
    }),
    undefined,
  );

const records = (store: Store, prefix = ""): T[] =>
  readdirSync(store.dir)
    .filter((file) => file.startsWith(prefix) && file.endsWith(".json"))
    .map((file) => read(store.dir, file))
    .filter((item) => item !== undefined);

export const remove = (store: Store, item: T): void =>
  rmSync(join(store.dir, filename(item)), { force: true });

export const save = (store: Store, item: T): void => {
  const temp = join(store.dir, `${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify(item), { flag: "wx", mode: 0o600 });
  renameSync(temp, join(store.dir, filename(item)));
  // Only retire the previous registration once the replacement is on disk.
  records(store, key(item))
    .filter(
      (old) =>
        old.owner.pid !== item.owner.pid && !Owner.live(old.owner, store.self),
    )
    .forEach((old) => remove(store, old));
  rmSync(claim(store, item), { force: true });
};

// A new Pi may have a planned filename before it has written any messages.
const persisted = (item: T): boolean =>
  Result.unwrap(
    Result.try({
      catch: String,
      try: () => {
        if (
          !statSync(item.cwd).isDirectory() ||
          !statSync(item.sessionFile).isFile()
        )
          return false;
        const fd = openSync(item.sessionFile, "r");
        try {
          const buf = Buffer.alloc(16384);
          const size = readSync(fd, buf);
          const header = JSON.parse(
            buf.toString("utf8", 0, size).split("\n", 1)[0],
          );
          return (
            header?.type === "session" &&
            header.id === item.id &&
            header.cwd === item.cwd
          );
        } finally {
          closeSync(fd);
        }
      },
    }),
    false,
  );

export const candidates = (store: Store): T[] => {
  const items = records(store).sort((a, b) => a.updatedAt - b.updatedAt);
  const active = new Set(
    items.filter((item) => Owner.live(item.owner, store.self)).map(key),
  );
  const unique = new Map(items.map((item) => [key(item), item]));
  return [...unique.values()]
    .reverse()
    .filter(
      (item) =>
        !active.has(key(item)) && !fresh(claim(store, item)) && persisted(item),
    );
};

// Two pickers may be open at once. Claim exclusively, then recheck the selection.
export const restore = async (
  store: Store,
  options: {
    item: T;
    launch: (item: T) => Promise<Result.Result<void, string>>;
  },
): Promise<Result.Result<boolean, string>> => {
  const { item, launch } = options;
  const file = claim(store, item);
  const pending = statSync(file, { throwIfNoEntry: false });
  if (pending && fresh(file)) return Result.succeed(false);
  const acquired = Result.try({
    catch: String,
    try: () => {
      if (pending) rmSync(file);
      writeFileSync(file, "", { flag: "wx", mode: 0o600 });
    },
  });
  if (Result.isFailure(acquired))
    return fresh(file) ? Result.succeed(false) : acquired;
  const group = records(store, key(item));
  const ready =
    group.some(
      (s) => filename(s) === filename(item) && s.updatedAt === item.updatedAt,
    ) &&
    !group.some((s) => Owner.live(s.owner, store.self)) &&
    persisted(item);
  const result = ready ? await launch(item) : undefined;
  if (!result || Result.isFailure(result)) rmSync(file, { force: true });
  return result && Result.isFailure(result) ? result : Result.succeed(ready);
};
