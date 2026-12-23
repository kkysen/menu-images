/** The photo host refuses requests when there are too many at once, so only make this many. */
const MAX_DOWNLOADS = 4;
const TIMEOUT_MS = 10000;

/** Downloads a photo, and stops when `signal` is aborted. Returns whether it can be shown. */
type Download = (url: string, signal: AbortSignal) => Promise<boolean>;

/** The most urgent photo is next. This is called again each time, since scrolling changes it. */
type Priority = () => number;

type Request = {
  url: string;
  /** Everything that shows this photo. It's only canceled once none of them need it. */
  waiting: Map<(ok: boolean) => void, Priority>;
  download: AbortController;
  started: boolean;
};

/** Shares each download between everything that shows the photo, with the most urgent ones first. */
export function photoLoader(download: Download) {
  /** In the order they were asked for, which breaks ties. */
  const requests = new Map<string, Request>();
  let active = 0;

  function finish(request: Request, ok: boolean) {
    // It may have been canceled, then asked for again.
    if (requests.get(request.url) === request) {
      requests.delete(request.url);
    }
    for (const resolve of request.waiting.keys()) {
      resolve(ok);
    }
  }

  async function start(request: Request) {
    active++;
    request.started = true;
    const ok = await download(request.url, request.download.signal).catch(() => false);
    active--;
    finish(request, ok);
    startNext();
  }

  function startNext() {
    while (active < MAX_DOWNLOADS) {
      let next: Request | undefined;
      let highest = -Infinity;
      for (const request of requests.values()) {
        if (request.started) {
          continue;
        }
        const priority = Math.max(...[...request.waiting.values()].map((get) => get()));
        if (priority > highest) {
          next = request;
          highest = priority;
        }
      }
      if (!next) {
        return;
      }
      void start(next);
    }
  }

  /** Returns whether the photo can be shown, which it can't be if `signal` is aborted first. */
  return function load(url: string, signal: AbortSignal, priority: Priority): Promise<boolean> {
    if (signal.aborted) {
      return Promise.resolve(false);
    }
    const request = requests.get(url) ?? {
      url,
      waiting: new Map(),
      download: new AbortController(),
      started: false,
    };
    requests.set(url, request);
    // Wait for the rest of the menu to be asked for too, before choosing which is first.
    queueMicrotask(startNext);
    return new Promise((resolve) => {
      function done(ok: boolean) {
        signal.removeEventListener("abort", cancel);
        resolve(ok);
      }
      function cancel() {
        request.waiting.delete(done);
        resolve(false);
        if (!request.waiting.size) {
          finish(request, false);
          request.download.abort();
        }
      }
      request.waiting.set(done, priority);
      signal.addEventListener("abort", cancel, { once: true });
    });
  };
}

function downloadImage(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const photo = new Image();
    const timer = setTimeout(stop, TIMEOUT_MS);
    function finish(ok: boolean) {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve(ok);
    }
    function stop() {
      // WebKit still finishes the download, but everything waiting behind it is dropped.
      photo.removeAttribute("src");
      finish(false);
    }
    signal.addEventListener("abort", stop, { once: true });
    photo.onload = () => finish(true);
    photo.onerror = () => finish(false);
    photo.src = url;
  });
}

const load = photoLoader(downloadImage);

/** Returns whether the photo can be shown. The photos that come with the app don't have to wait. */
export async function getPhoto(
  url: string,
  signal: AbortSignal,
  priority: Priority,
): Promise<boolean> {
  return url.startsWith("./") || (await load(url, signal, priority));
}
