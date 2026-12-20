import { lstatSync, readlinkSync } from "node:fs";
import { join, parse, relative, resolve, sep } from "node:path";
import * as GuardError from "../error.js";

interface Entry {
  child?: string;
  path: string;
}

// Yield each parent before inspecting its child so a concurrent rename is observable.
export function* entriesToWatch(
  path: string,
  linksLeft = 40,
): Generator<Entry> {
  let parent = parse(path).root;
  const names = relative(parent, path).split(sep).filter(Boolean);
  for (const [index, child] of names.entries()) {
    yield { child, path: parent };
    const entry = join(parent, child);
    if (lstatSync(entry).isSymbolicLink()) {
      if (linksLeft === 0) throw GuardError.tooManySymlinks(entry);
      const target = resolve(
        parent,
        readlinkSync(entry),
        ...names.slice(index + 1),
      );
      yield* entriesToWatch(target, linksLeft - 1);
      return;
    }
    parent = entry;
  }
  yield { path: parent };
}
