import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DefaultPackageManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

it("declares only explicit extension entry points, never directories or helper modules", () => {
  const manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  expect(manifest.pi.extensions).toEqual(["./extensions/task/index.ts", "./extensions/throughput/index.ts"]);
  for (const entry of manifest.pi.extensions) expect(existsSync(resolve(root, entry))).toBe(true);
});

it("Pi resolves exactly the two declared extensions", async () => {
  const manager = new DefaultPackageManager({
    agentDir: resolve(root, ".pi"),
    cwd: root,
    settingsManager: SettingsManager.inMemory(),
  });
  const resources = await manager.resolveExtensionSources([root], { temporary: true });
  expect(resources.extensions.map((entry) => entry.path).sort()).toEqual([
    resolve(root, "extensions/task/index.ts"),
    resolve(root, "extensions/throughput/index.ts"),
  ]);
});
