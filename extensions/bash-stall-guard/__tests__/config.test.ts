import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Result } from "@praha/byethrow";
import { expect, test } from "vitest";
import * as Config from "../src/config.js";
import { defaults } from "../src/policy.js";

test("only an absent config selects defaults; invalid files retain their diagnostic", ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "bash-stall-guard-config-"));
  onTestFinished(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, "config.json");
  expect(Result.unwrap(Config.read(path))).toEqual({
    limits: defaults,
    rules: [],
  });
  writeFileSync(path, "{");
  expect(Result.unwrapError(Config.read(path))).toContain("SyntaxError");
  writeFileSync(path, '{"windowMs":0}');
  expect(Result.unwrapError(Config.read(path))).toContain("windowMs");
  writeFileSync(path, '{"windowMs":200}');
  expect(Result.unwrap(Config.read(path)).limits.idleMs).toBe(200);
});
