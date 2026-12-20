import { watch } from "node:fs";
import { isMissingPath } from "../file-errors.js";
import { entriesToWatch } from "./entries.js";
import { notify, type PathNotifications } from "./notifications.js";

export function subscribePath(
  path: string,
  listeners: PathNotifications,
): AbortController {
  const group = new AbortController();
  const { signal } = group;
  const subscription = { ...listeners, signal };
  try {
    for (const entry of entriesToWatch(path)) {
      watch(entry.path, { signal }, (event, filename) =>
        notify(subscription, { child: entry.child, event, filename }),
      ).on("error", listeners.failed);
    }
  } catch (error) {
    // Existing parents stay subscribed until the missing entry appears.
    if (!isMissingPath(error)) {
      group.abort();
      throw error;
    }
  }
  return group;
}
