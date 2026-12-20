import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { watchFiles } from "../src/checkpoints.js";
import type { FileCheckpoint } from "../src/config.js";

test("opens the replacement stream on rename and follows subsequent writes without polling", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "bash-stall-guard-file-"));
  const control = new AbortController();
  const points = ["ready", "finished"].map((equals) => ({
    equals,
    path: "phase",
  }));
  const path = join(cwd, "phase");
  const observe = vi.fn();
  const failed = vi.fn();
  const intervals = vi.spyOn(globalThis, "setInterval");
  try {
    await writeFile(path, "ready".padEnd(4097));
    await watchFiles({
      cwd,
      failed,
      observe,
      points,
      signal: control.signal,
    });
    expect(observe).not.toHaveBeenCalled();
    await writeFile(path + ".new", "ready".padEnd(4096));
    await rename(path + ".new", path);
    await vi.waitFor(() =>
      expect(observe).toHaveBeenCalledWith("sample", [points[0]]),
    );
    await writeFile(path, "finished");
    await vi.waitFor(() =>
      expect(observe).toHaveBeenCalledWith("sample", [points[1]]),
    );
    expect(intervals).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    control.abort();
    intervals.mockRestore();
    await rm(cwd, { force: true, recursive: true });
  }
});

async function publish(
  cwd: string,
  { path, value }: { path: string; value: string },
) {
  await mkdir(join(cwd, "out/nested"), { recursive: true });
  await writeFile(join(cwd, path), value);
}

test("attaches when a missing parent appears and reattaches when that directory is replaced", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "bash-stall-guard-dir-"));
  const control = new AbortController();
  const points = ["first", "second"].map((equals) => ({
    equals,
    path: "out/nested/phase",
  }));
  const seen: FileCheckpoint[] = [];

  const failed = vi.fn();
  try {
    await watchFiles({
      cwd,
      failed,
      observe: (_, matches) => seen.push(...matches),
      points,
      signal: control.signal,
    });
    await publish(cwd, { path: points[0].path, value: "first" });
    await vi.waitFor(() => expect(seen).toContainEqual(points[0]));
    await rename(join(cwd, "out"), join(cwd, "away"));
    await publish(cwd, { path: points[0].path, value: "second" });
    await vi.waitFor(() => expect(seen).toEqual(points));
    expect(failed).not.toHaveBeenCalled();
  } finally {
    control.abort();
    await rm(cwd, { force: true, recursive: true });
  }
});

test("a symlink follows a new target inode while the old inode still exists", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "bash-stall-guard-link-"));
  const control = new AbortController();
  const point = { equals: "new", path: "phase" };
  const seen: FileCheckpoint[] = [];
  const failed = vi.fn();
  try {
    const target = join(cwd, "target");
    await writeFile(target, "old");
    await symlink("target", join(cwd, "phase"));
    await watchFiles({
      cwd,
      failed,
      observe: (_, matches) => seen.push(...matches),
      points: [point],
      signal: control.signal,
    });
    await rename(target, target + ".old");
    await writeFile(target, "pending");
    await writeFile(target, "new");
    await vi.waitFor(() => expect(seen).toEqual([point]));
    expect(failed).not.toHaveBeenCalled();
  } finally {
    control.abort();
    await rm(cwd, { force: true, recursive: true });
  }
});

test("a pending procfs checkpoint uses no interval", async () => {
  const control = new AbortController();
  const intervals = vi.spyOn(globalThis, "setInterval");
  const failed = vi.fn();
  try {
    await watchFiles({
      cwd: "/",
      failed,
      observe: vi.fn(),
      points: [{ equals: "pending", path: "/proc/version" }],
      signal: control.signal,
    });
    expect(intervals).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    control.abort();
    intervals.mockRestore();
  }
});
