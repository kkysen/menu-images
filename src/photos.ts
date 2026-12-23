/** Several cards and a marker often share the same thumbnail. Limit requests to the photo host. */
const inFlight = new Map<string, Promise<boolean>>();
const queue: (() => void)[] = [];
let active = 0;

function available(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const photo = new Image();
    const timer = setTimeout(() => {
      photo.removeAttribute("src");
      resolve(false);
    }, 10000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      resolve(ok);
    }
    photo.onload = () => finish(true);
    photo.onerror = () => finish(false);
    photo.src = url;
  });
}

async function request(url: string, signal: AbortSignal) {
  if (active >= 4) {
    await new Promise<void>((resolve) => queue.push(resolve));
  } else {
    active++;
  }
  try {
    if (signal.aborted) {
      return false;
    }
    return await available(url);
  } finally {
    const next = queue.shift();
    if (next) {
      next();
    } else {
      active--;
    }
  }
}

export async function getPhoto(url: string, signal: AbortSignal): Promise<boolean> {
  if (url.startsWith("./")) {
    return true;
  }
  let result = inFlight.get(url);
  if (!result) {
    result = request(url, signal).finally(() => inFlight.delete(url));
    inFlight.set(url, result);
  }
  return await result;
}
