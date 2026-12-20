import type { PathNotifications } from "./notifications.js";
import { subscribePath } from "./subscribe.js";

type Listener = Pick<PathNotifications, "changed" | "failed">;

interface PathWatch {
  active?: AbortController;
  listener: Listener;
  path: string;
}

function attach(watch: PathWatch): void {
  const previous = watch.active;
  watch.active = subscribePath(watch.path, {
    ...watch.listener,
    reopen: () => attach(watch),
  });
  previous?.abort();
}

export function watchPath(path: string, listener: Listener): () => void {
  const watch: PathWatch = { listener, path };
  attach(watch);
  return () => watch.active?.abort();
}
