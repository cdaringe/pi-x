import { Result } from "@praha/byethrow";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import * as TaskSettings from "./task-settings.js";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { asError } from "./as-error.js";

export interface T {
  readonly createdAt: string;
  readonly cwd: string;
  readonly id: string;
  readonly models: { readonly implementer: string; readonly checker: string };
  readonly oracleCommand?: string;
  readonly ownerPid: number;
  readonly prompt: string;
  readonly settings?: TaskSettings.T;
  readonly status: "running" | "paused";
  readonly updatedAt: string;
  readonly updates: readonly string[];
  readonly version: 1;
}

export interface Operations {
  readonly list: (cwd: string) => Result.Result<readonly T[], Error>;
  readonly remove: (id: string) => Result.Result<void, Error>;
  readonly write: (record: T) => Result.Result<void, Error>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isTask = (value: unknown): value is T =>
  isRecord(value) &&
  value.version === 1 &&
  (value.settings === undefined || TaskSettings.isValid(value.settings)) &&
  (value.oracleCommand === undefined ||
    (typeof value.oracleCommand === "string" &&
      Boolean(value.oracleCommand.trim()))) &&
  typeof value.id === "string" &&
  /^[0-9a-f-]{36}$/.test(value.id) &&
  typeof value.cwd === "string" &&
  typeof value.prompt === "string" &&
  Array.isArray(value.updates) &&
  value.updates.every((update: unknown) => typeof update === "string") &&
  isRecord(value.models) &&
  typeof value.models.implementer === "string" &&
  typeof value.models.checker === "string" &&
  (value.status === "running" || value.status === "paused") &&
  typeof value.ownerPid === "number" &&
  typeof value.createdAt === "string" &&
  typeof value.updatedAt === "string";

export function create({
  cwd,
  prompt,
  models,
  oracleCommand,
}: {
  oracleCommand?: string;
  cwd: string;
  prompt: string;
  models: T["models"];
}): T {
  const now = new Date().toISOString();
  return {
    createdAt: now,
    cwd: resolve(cwd),
    id: randomUUID(),
    models,
    ownerPid: process.pid,
    ...(oracleCommand ? { oracleCommand } : {}),
    prompt,
    status: "running",
    updatedAt: now,
    updates: [],
    version: 1,
  };
}

export function revise(
  record: T,
  changes: Partial<
    Pick<
      T,
      "updates" | "models" | "status" | "settings" | "prompt" | "oracleCommand"
    >
  >,
): T {
  return {
    ...record,
    ...changes,
    ownerPid: process.pid,
    updatedAt: new Date().toISOString(),
  };
}

export function find(
  records: readonly T[],
  prefix: string,
): Result.Result<T, Error> {
  const matches = records.filter((record) => record.id.startsWith(prefix));
  return matches.length === 1
    ? Result.succeed(matches[0])
    : Result.fail(
        new Error(
          matches.length
            ? `task ID ${prefix} is ambiguous`
            : `no resumable task matches ${prefix}`,
        ),
      );
}

export function canResume(record: T): boolean {
  if (record.status === "paused") return true;
  try {
    process.kill(record.ownerPid, 0);
    return false;
  } catch (error) {
    return isRecord(error) && error.code === "ESRCH";
  }
}

export function format(record: T): string {
  const prompt = record.prompt.replace(/\s+/g, " ").slice(0, 42);
  const status =
    record.status === "running" && canResume(record)
      ? "interrupted"
      : record.status;
  return `${record.id.slice(0, 8)} · ${prompt} · ${status}`;
}

function readTask(path: string): T[] {
  try {
    const record: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isTask(record) ? [record] : [];
  } catch {
    return [];
  }
}

function listTasks(directory: string, cwd: string): readonly T[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => readTask(join(directory, name)))
    .filter((record) => record.cwd === resolve(cwd))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function writeTask(directory: string, record: T): void {
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const temp = join(directory, `.${record.id}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify(record), {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temp, join(directory, record.id + ".json"));
  } finally {
    rmSync(temp, { force: true });
  }
}

const list = Result.fn({ catch: asError, try: listTasks });
const write = Result.fn({ catch: asError, try: writeTask });
const remove = Result.fn({
  catch: asError,
  try: (path: string) => rmSync(path, { force: true }),
});

export function createOperations(
  directory = join(getAgentDir(), "task-goals"),
): Operations {
  return {
    list: (cwd) => list(directory, cwd),
    remove: (id) => remove(join(directory, id + ".json")),
    write: (record) => write(directory, record),
  };
}
