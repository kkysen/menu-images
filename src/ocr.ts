import {
  type Alphabet,
  fixDirection,
  isUnsure,
  isWrittenIn,
  LATIN,
  OTHER_ALPHABETS,
} from "./alphabets";
import type { OcrReply, OcrRequest, OcrResponse } from "./ocrWorker";
import type { TextBox, TextLine } from "./textBoxes";

// Absolute, since a relative path would be against the worker's own script in `assets/`.
const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;

/** Text is found in an image at most this big, and then read at full size. */
const DETECT_SIZE = 1600;
/** The height of the lines that the model reads. */
const LINE_HEIGHT = 48;
const MAX_LINE_WIDTH = 2400;

/** Each worker reads lines at the same time, but takes about 60 MB, and phones only have a few fast cores. */
const WORKERS = Math.min(4, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1));

type Pending = { resolve: (response: OcrResponse) => void; reject: (error: Error) => void };

class OcrWorker {
  readonly #worker = new Worker(new URL("./ocrWorker.ts", import.meta.url), { type: "module" });
  readonly #pending = new Map<number, Pending>();
  #nextId = 0;

  constructor() {
    this.#worker.addEventListener("message", (event: MessageEvent<OcrReply>) => {
      const reply = event.data;
      const pending = this.#pending.get(reply.id);
      this.#pending.delete(reply.id);
      if ("error" in reply) {
        pending?.reject(new Error(reply.error));
      } else {
        pending?.resolve(reply.response);
      }
    });
    this.#worker.addEventListener("error", (event) => {
      for (const { reject } of this.#pending.values()) {
        reject(new Error(event.message || "The text reader could not start"));
      }
      this.#pending.clear();
    });
  }

  send(request: OcrRequest, transfer: Transferable[] = []): Promise<OcrResponse> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, request }, transfer);
    });
  }

  close() {
    this.#worker.terminate();
  }
}

let workers: Promise<OcrWorker[]> | undefined;

/** Loads the OCR models; the first call downloads about 27 MB, later ones are cached. */
export function loadOcr(): Promise<OcrWorker[]> {
  workers ??= loadWorkers().catch((error) => {
    workers = undefined; // so that it's tried again
    throw error;
  });
  return workers;
}

/** Loads the first worker, then the rest in the background, which are added once they're ready. */
async function loadWorkers(): Promise<OcrWorker[]> {
  const first = new OcrWorker();
  // On its own, so that the rest get the models from the cache.
  await first.send({ type: "load", base, detect: true });
  const ready = [first];
  for (let i = 1; i < WORKERS; i++) {
    const worker = new OcrWorker();
    worker.send({ type: "load", base, detect: false }).then(
      () => ready.push(worker),
      (error) => {
        // Fewer workers are only slower, e.g. if there isn't enough memory for all of them.
        console.error(error);
        worker.close();
      },
    );
  }
  return ready;
}

/** How many lines to try each alphabet on. */
const SAMPLES = 5;
/** Trying other alphabets takes a while, so it needs this much of the menu to be in one. */
const MIN_UNSURE_LINES = 2;
const MIN_UNSURE_SHARE = 0.25;
/** How sure the Latin model is of nearly every line that really is in that alphabet. */
const CERTAIN = 0.95;
/** The alphabets that menus were in before, the last one first. */
const ALPHABETS_KEY = "alphabets";

/**
 * Finds the lines of text in `canvas`, in any alphabet.
 * It reads them in the Latin alphabet first, then what that didn't work for in the others.
 */
export async function readText(
  canvas: HTMLCanvasElement,
  onProgress: (status: string) => void,
): Promise<TextLine[]> {
  const workers = await loadOcr();
  const boxes = await detect(workers[0], canvas);
  const lines = await recognizeAll(workers, canvas, boxes, LATIN);
  const unsure = [...lines.keys()].filter((i) => {
    const [line, box] = [lines[i], boxes[i]];
    return line && box && isUnsure(line, box.width / box.height);
  });
  if (unsure.length >= Math.max(MIN_UNSURE_LINES, lines.length * MIN_UNSURE_SHARE)) {
    const unsureBoxes = unsure.map((i) => boxes[i]).filter((box) => box !== undefined);
    const alphabet = await findAlphabet(workers, canvas, unsureBoxes, onProgress);
    if (alphabet) {
      onProgress(`Reading ${alphabet.name}…`);
      // Also the lines that seemed only a little wrong, now that it's known that some are.
      const again = [...lines.keys()].filter((i) => {
        return unsure.includes(i) || (lines[i]?.confidence ?? 0) < CERTAIN;
      });
      const againBoxes = again.map((i) => boxes[i]).filter((box) => box !== undefined);
      const readAgain = await recognizeAll(workers, canvas, againBoxes, alphabet);
      again.forEach((i, j) => {
        const line = readAgain[j];
        const better = line && line.confidence > (lines[i]?.confidence ?? 0);
        if (better || (line && isWrittenIn(alphabet, [line]))) {
          lines[i] = line;
        }
      });
    }
  }
  return lines.filter((line) => line.text).sort((a, b) => a.box.top - b.box.top);
}

/** Finds which other alphabet `boxes` are in, if any, downloading only as many of them as it takes. */
async function findAlphabet(
  workers: OcrWorker[],
  canvas: HTMLCanvasElement,
  boxes: readonly TextBox[],
  onProgress: (status: string) => void,
): Promise<Alphabet | undefined> {
  // The longest lines say the most.
  const samples = boxes.toSorted((a, b) => b.width - a.width).slice(0, SAMPLES);
  for (const alphabet of likelyAlphabets()) {
    onProgress(`Checking for ${alphabet.name}…`);
    // In only one worker, since most alphabets aren't the right one.
    const read = await recognizeAll(workers.slice(0, 1), canvas, samples, alphabet);
    if (isWrittenIn(alphabet, read)) {
      rememberAlphabet(alphabet);
      return alphabet;
    }
  }
  return undefined;
}

function savedAlphabets(): string[] {
  try {
    return JSON.parse(localStorage.getItem(ALPHABETS_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function rememberAlphabet({ id }: Alphabet) {
  try {
    const ids = [id, ...savedAlphabets().filter((other) => other !== id)];
    localStorage.setItem(ALPHABETS_KEY, JSON.stringify(ids));
  } catch {
    // Storage is full or blocked, so it's only slower to find next time.
  }
}

/** The other alphabets: first those of earlier menus, then those of the phone's languages. */
function likelyAlphabets(): Alphabet[] {
  const saved = savedAlphabets();
  const languages = navigator.languages.map((language) => language.replace(/-.*$/, ""));
  const rank = ({ id, languages: written }: Alphabet) => {
    const index = saved.indexOf(id);
    if (index >= 0) {
      return index;
    }
    return saved.length + (written.some((language) => languages.includes(language)) ? 0 : 1);
  };
  return OTHER_ALPHABETS.toSorted((a, b) => rank(a) - rank(b));
}

/** Reads each of `boxes`, in the same order, with the model for `alphabet`. */
async function recognizeAll(
  workers: readonly OcrWorker[],
  canvas: HTMLCanvasElement,
  boxes: readonly TextBox[],
  alphabet: Alphabet,
): Promise<TextLine[]> {
  const load = (worker: OcrWorker) => worker.send({ type: "loadAlphabet", alphabet: alphabet.id });
  const [first, ...rest] = workers;
  if (!first || boxes.length === 0) {
    return [];
  }
  // On its own, so that the rest get the model from the cache.
  await load(first);

  const lines: TextLine[] = [];
  let next = 0;
  let left = boxes.length;
  // Done once every line is, even if a worker is still loading.
  return new Promise((resolve, reject) => {
    // Each worker takes the next line once it's done with one, since some are much longer.
    const read = async (worker: OcrWorker) => {
      for (let i = next++; i < boxes.length; i = next++) {
        const box = boxes[i];
        if (box) {
          lines[i] = await recognize(worker, canvas, box, alphabet);
        }
        left--;
        if (left === 0) {
          resolve(lines);
        }
      }
    };
    read(first).catch(reject);
    for (const worker of rest) {
      // One that can't load the model only makes it slower.
      load(worker).then(() => read(worker).catch(reject), console.error);
    }
  });
}

async function detect(worker: OcrWorker | undefined, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, DETECT_SIZE / Math.max(canvas.width, canvas.height));
  const image = await createImageBitmap(canvas, {
    resizeWidth: Math.round(canvas.width * scale),
    resizeHeight: Math.round(canvas.height * scale),
    resizeQuality: "high",
  });
  const response = await worker?.send({ type: "detect", image }, [image]);
  if (response?.type !== "detected") {
    throw new Error("The text reader gave no boxes");
  }
  return response.boxes.map((box) => ({
    x: box.x / scale,
    y: box.y / scale,
    width: box.width / scale,
    height: box.height / scale,
    angle: box.angle,
  }));
}

async function recognize(
  worker: OcrWorker,
  canvas: HTMLCanvasElement,
  box: TextBox,
  alphabet: Alphabet,
): Promise<TextLine> {
  const scale = LINE_HEIGHT / box.height;
  const width = Math.min(MAX_LINE_WIDTH, Math.max(LINE_HEIGHT, Math.round(box.width * scale)));
  const lineCanvas = new OffscreenCanvas(width, LINE_HEIGHT);
  const context = lineCanvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas has no 2D context");
  }
  context.imageSmoothingQuality = "high";
  context.translate(width / 2, LINE_HEIGHT / 2);
  context.scale(width / box.width, scale);
  context.rotate(-box.angle);
  // Only the part around the line, since drawing all of a big picture for each line is slow.
  const reach = Math.hypot(box.width, box.height) / 2 + 2;
  const left = Math.max(0, Math.floor(box.x - reach));
  const top = Math.max(0, Math.floor(box.y - tilted(box) / 2 - 2));
  const partWidth = Math.min(canvas.width - left, Math.ceil(2 * reach));
  const partHeight = Math.min(canvas.height - top, Math.ceil(tilted(box) + 4));
  context.drawImage(
    canvas,
    left,
    top,
    partWidth,
    partHeight,
    left - box.x,
    top - box.y,
    partWidth,
    partHeight,
  );
  const line = lineCanvas.transferToImageBitmap();
  const response = await worker.send({ type: "recognize", line, alphabet: alphabet.id }, [line]);
  if (response.type !== "recognized") {
    throw new Error("The text reader gave no text");
  }
  const { text, confidence } = response;
  const height = tilted(box);
  return {
    text: alphabet.rightToLeft ? fixDirection(text) : text,
    confidence,
    box: { left: box.x - box.width / 2, top: box.y - height / 2, width: box.width, height },
    size: box.height,
  };
}

/** The height of the upright rectangle around `box`. */
function tilted({ width, height, angle }: TextBox): number {
  return width * Math.abs(Math.sin(angle)) + height * Math.cos(angle);
}
