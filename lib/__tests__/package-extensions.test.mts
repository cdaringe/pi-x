import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DefaultPackageManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const entries = readdirSync(resolve(root, "extensions"), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => `./extensions/${entry.name}/src/index.ts`)
  .sort();

it("declares one entry point per extension directory", () => {
  const manifest = JSON.parse(
    readFileSync(resolve(root, "package.json"), "utf8"),
  );
  expect([...manifest.pi.extensions].sort()).toEqual(entries);
});

it("Pi resolves every declared extension and excludes helpers", async () => {
  const manager = new DefaultPackageManager({
    agentDir: resolve(root, ".pi"),
    cwd: root,
    settingsManager: SettingsManager.inMemory(),
  });
  const resources = await manager.resolveExtensionSources([root], {
    temporary: true,
  });
  expect(resources.extensions.map((entry) => entry.path).sort()).toEqual(
    entries.map((entry) => resolve(root, entry)),
  );
});
