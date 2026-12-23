/** Gets the next press of Android's back button, or Escape; TypeScript's DOM types don't have it yet. */
type CloseWatcher = EventTarget & { destroy(): void };
type CloseWatcherConstructor = new () => CloseWatcher;

/**
 * Calls `onBack` the next time the back button is pressed, instead of leaving the app.
 * Returns a function to stop waiting for it.
 * Does nothing where the browser can't do this (e.g. iPhones, which have no back button).
 */
export function onBackButton(onBack: () => void): () => void {
  const CloseWatcher = (window as { CloseWatcher?: CloseWatcherConstructor }).CloseWatcher;
  if (!CloseWatcher) {
    return () => {};
  }
  const watcher = new CloseWatcher();
  watcher.addEventListener("close", onBack);
  return () => watcher.destroy();
}
