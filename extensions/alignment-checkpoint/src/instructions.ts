import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type {
  BeforeAgentStartEvent,
  ContextWithSystemEvent,
} from "@earendil-works/pi-coding-agent";

type PromptOptions = BeforeAgentStartEvent["systemPromptOptions"];
type Instruction = PromptOptions["contextFiles"][number];
type Messages = ContextWithSystemEvent["messages"];

const hasProjectRules = ({ cwd, contextFiles }: PromptOptions): boolean => {
  const start = resolve(cwd);
  const ruleDirs = new Set(
    contextFiles
      .filter(({ path }) =>
        ["AGENTS.md", "AGENTS.MD", "AGENTS.override.md"].includes(
          basename(path),
        ),
      )
      .map(({ path }) => dirname(resolve(start, path))),
  );
  if (ruleDirs.has(start)) return true;
  let dir = start;
  let inherited = false;
  while (true) {
    if (existsSync(join(dir, ".git"))) return inherited;
    const parent = dirname(dir);
    if (dir === parent) return false;
    dir = parent;
    inherited ||= ruleDirs.has(dir);
  }
};

// Refresh only Pi-selected paths. Respect --no-context-files and virtual files.
const refresh = (file: Instruction): Instruction => {
  try {
    if (statSync(file.path).isFile()) {
      const content = readFileSync(file.path, "utf8").replace(/^\uFEFF/, "");
      return content === file.content ? file : { content, path: file.path };
    }
  } catch {
    // Retain the last known instructions rather than silently dropping rules.
  }
  return file;
};

const block = ({ path, content }: Instruction): string =>
  `<project_instructions path="${path}">\n${content}\n</project_instructions>`;

const patch = (
  text: string,
  changes: { from: Instruction; to: Instruction }[],
): string =>
  changes.reduce(
    (result, { from, to }) => result.replace(block(from), () => block(to)),
    text,
  );

const changesSince = (initial: Instruction[], current: Instruction[]) =>
  initial.flatMap((from, index) => {
    const to = current[index];
    return to && to.content !== from.content ? [{ from, to }] : [];
  });

export const trackInstructions = (options: PromptOptions) => {
  const initial = options.contextFiles.map(refresh);
  // CLM can already have appended guidance to a rendered copy of the prompt.
  if (options.forceSystemPrompt !== undefined) {
    options.forceSystemPrompt = patch(
      options.forceSystemPrompt,
      changesSince(options.contextFiles, initial),
    );
  }
  options.contextFiles = initial;
  let current = initial;
  const refreshChanged = () => {
    const next = current.map(refresh);
    const changed = next.some((file, index) => file !== current[index]);
    current = next;
    return changed;
  };
  return {
    hasProjectRules: hasProjectRules(options),
    paths: initial.map(({ path }) => path),
    refreshChanged,
    update: (messages: Messages) => {
      const changed = refreshChanged();
      const changes = changesSince(initial, current);
      if (!changes.length) return { changed };
      const system = messages
        .slice()
        .reverse()
        .find(
          (m) =>
            m.role === "system" && m.sections?.project_context !== undefined,
        );
      if (
        options.forceSystemPrompt === undefined &&
        system?.role === "system" &&
        system.sections?.project_context
      ) {
        system.sections.project_context = patch(
          system.sections.project_context,
          changes,
        );
      } else {
        // Pi reapplies forced prompts AFTER context_with_system. Supply a
        // request-only correction instead of losing the update or CLM guidance.
        messages.push({
          content: [
            "Updated instructions from disk replace the earlier versions for these paths:",
            ...changes.map(({ to }) => block(to)),
          ].join("\n"),
          customType: "alignment-checkpoint",
          display: false,
          role: "custom",
          timestamp: Date.now(),
        });
      }
      return { changed, messages };
    },
  };
};
