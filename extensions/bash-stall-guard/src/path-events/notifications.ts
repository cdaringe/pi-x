import type { WatchEventType } from "node:fs";

export interface PathNotifications {
  changed: () => void;
  failed: (error: unknown) => void;
  reopen: () => void;
}

interface Subscription extends PathNotifications {
  signal: AbortSignal;
}

interface EntryEvent {
  child?: string;
  event: WatchEventType;
  filename: string | null;
}

export function notify(
  subscription: Subscription,
  { child, event, filename }: EntryEvent,
): void {
  if (subscription.signal.aborted) return;
  if (child !== undefined && filename !== null && filename !== child) return;
  try {
    // With no filename, any entry in this directory may have been replaced.
    if (filename === null || event === "rename") subscription.reopen();
    subscription.changed();
  } catch (error) {
    subscription.failed(error);
  }
}
