/** Wikipedia refuses requests when there are too many at once, so only make this many. */
const MAX_REQUESTS = 2;
const MAX_ATTEMPTS = 3;
/** Longer than this isn't worth waiting for: the dish is looked up again the next time it's seen. */
const MAX_WAIT_S = 30;

let running = 0;
const waiting: (() => void)[] = [];
/** When requests are allowed again, after one was refused. */
let allowedAt = 0;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Gets JSON from `url`, in turn, and again later if there were too many requests. */
export async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (running >= MAX_REQUESTS) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      const delay = allowedAt - Date.now();
      if (delay > 0) {
        await pause(delay, signal);
      }
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      if (response.ok) {
        return await response.json();
      }
      const wait = Number(response.headers.get("Retry-After")) || 2 ** attempt;
      if (response.status !== 429 || attempt >= MAX_ATTEMPTS || wait > MAX_WAIT_S) {
        throw new Error(`${new URL(url).host} request failed: ${response.status}`);
      }
      allowedAt = Date.now() + wait * 1000;
    }
  } finally {
    // Its place goes to the next one, if there is one.
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      running--;
    }
  }
}
