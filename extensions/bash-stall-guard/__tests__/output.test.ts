import { expect, test } from "vitest";
import { Result } from "@praha/byethrow";
import * as Config from "../src/config.js";
import { observeOutput } from "../src/output.js";

test("matches exact lines across writes on each stream, including CRLF and final output", () => {
  const stdout = { equals: "café", stream: "stdout" } as const;
  const stderr = { equals: "done", stream: "stderr" } as const;
  const found: Config.OutputCheckpoint[] = [];
  const observers = observeOutput([stdout, stderr], (matches) =>
    found.push(...matches),
  );
  const bytes = Buffer.from("café\r\n");
  observers.stdout?.data(Buffer.from("x".repeat(64_000)));
  observers.stdout?.data(bytes);
  observers.stderr?.data(bytes);
  observers.stdout?.data(Buffer.from("done\ncafé!\n café\n"));
  expect(found).toEqual([]);
  observers.stdout?.data(bytes.subarray(0, 4));
  observers.stderr?.data(Buffer.from("do"));
  observers.stdout?.data(bytes.subarray(4));
  observers.stdout?.data(bytes);
  observers.stderr?.data(Buffer.from("ne"));
  expect(found).toEqual([stdout]);
  observers.stderr?.end();
  expect(found).toEqual([stdout, stderr]);
});

test.each([
  [{ equals: "WIFI_OK", stream: "stdout" }, true],
  [{ equals: "WIFI_OK", stream: "stderr" }, true],
  [{ equals: "ok", path: "state", stream: "stdout" }, false],
  [{ equals: "ok", stream: "stdot" }, false],
  [{ equals: "ok\n", stream: "stdout" }, false],
])("validates output checkpoint %j", (point, valid) => {
  expect(
    Result.isSuccess(
      Config.parse([{ checkpoints: [point], command: "connect", cwd: "/tmp" }]),
    ),
  ).toBe(valid);
});
