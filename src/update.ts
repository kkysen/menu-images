/** Installs the service worker, and calls `onUpdate` with each new version of it once it's ready to be used. */
async function watchForUpdates(onUpdate: (worker: ServiceWorker) => void) {
  const registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);

  function watch(worker: ServiceWorker | null) {
    function check() {
      // Without an active one, this is the first install, not an update.
      if (worker?.state === "installed" && registration.active) {
        onUpdate(worker);
      }
    }
    check();
    worker?.addEventListener("statechange", check);
  }

  watch(registration.waiting);
  watch(registration.installing);
  registration.addEventListener("updatefound", () => watch(registration.installing));

  // Browsers check for updates when a page opens, but an installed app can stay open for days.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      // This fails offline, and the next check is soon enough.
      registration.update().catch(console.warn);
    }
  });
}

function reloadTo(worker: ServiceWorker) {
  function check() {
    // It can be active already, if another tab reloaded to it first.
    if (worker.state === "activated") {
      location.reload();
    }
  }
  check();
  worker.addEventListener("statechange", check);
  // Workbox's service worker waits for this message.
  worker.postMessage({ type: "SKIP_WAITING" });
}

/** Shows `notice` when there is a new version, and reloads to it on a tap of `button`. */
export function offerUpdates(notice: HTMLElement, button: HTMLButtonElement) {
  // The service worker is only made by the build.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }
  let newest: ServiceWorker | undefined;
  button.addEventListener("click", () => {
    if (newest) {
      reloadTo(newest);
    }
  });
  watchForUpdates((worker) => {
    newest = worker;
    notice.hidden = false;
  }).catch(console.warn); // Without a service worker, the app still works online.
}
