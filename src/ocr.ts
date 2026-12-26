import {
  type Alphabet,
  fixDirection,
  isPartlyIn,
  isUnsure,
  isWrittenIn,
  LATIN,
  looksLatin,
  OTHER_ALPHABETS,
} from "./alphabets";
import type { Gap, OcrReply, OcrRequest, OcrResponse } from "./ocrWorker";
import { betterReading, bulletCrop, type Crop, retryCrop } from "./reread";
import { download, loadReader, type ReaderAssets } from "./readerAssets";
import type { TextBox, TextLine } from "./textBoxes";

// Absolute, since a relative path would be against the worker's own script in `assets/`.
const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;

/** Text is found in an image at most this big, and then read at full size. */
const DETECT_SIZE = 1440;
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
  #failure: Error | undefined;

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
      this.#failure = new Error(event.message || "The text reader could not start");
      for (const { reject } of this.#pending.values()) {
        reject(this.#failure);
      }
      this.#pending.clear();
    });
  }

  send(request: OcrRequest, transfer: Transferable[] = []): Promise<OcrResponse> {
    if (this.#failure) {
      return Promise.reject(this.#failure);
    }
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

/** Fetch each large asset just once, even on a first visit without an active service worker. */
async function loadWorkers(): Promise<OcrWorker[]> {
  const [detector, reader, wasm] = await Promise.all([
    download(`${base}models/ch_PP-OCRv4_det_infer.onnx`),
    loadReader(base, LATIN.id),
    download(`${base}ort/ort-wasm-simd-threaded.wasm`),
  ]);
  const assets = { type: "load", base, reader, wasm } as const;
  const first = new OcrWorker();
  const ready = [first];
  try {
    await first.send({ ...assets, detector });
  } catch (error) {
    first.close();
    throw error;
  }
  // Other workers prepare to read lines while the first one locates them.
  for (let i = 1; i < WORKERS; i++) {
    const worker = new OcrWorker();
    worker.send(assets).then(
      () => ready.push(worker),
      () => worker.close(),
    );
  }
  return ready;
}

let otherReader: { id: string; assets: Promise<ReaderAssets> } | undefined;

function extraReader(id: string) {
  if (otherReader?.id !== id) {
    const assets = loadReader(base, id).catch((error) => {
      if (otherReader?.id === id) {
        otherReader = undefined;
      }
      throw error;
    });
    otherReader = { id, assets };
  }
  return otherReader.assets;
}

/** How many lines to try each alphabet on. */
const SAMPLES = 5;
/** Trying other alphabets takes a while, so it needs this much of the menu to be in one. */
const MIN_UNSURE_LINES = 2;
const MIN_UNSURE_SHARE = 0.25;
/**
 * How wide a part without letters has to be to look for another alphabet in it, relative to the line's height.
 * Spaces and wide letters are nearly all under 1, and two Chinese characters that weren't read are at least 1.6.
 */
const MIN_GAP = 1.4;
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
  onProgress: (status: string, fraction: number) => void,
  signal: AbortSignal,
  reader: string,
): Promise<TextLine[]> {
  onProgress("Preparing the reader", 0.05);
  const workers = await loadOcr();
  signal.throwIfAborted();
  onProgress("Finding lines of text", 0.16);
  const boxes = await detect(workers[0], canvas);
  // Give slow lines to the first free workers so the rest don't sit idle at the end.
  boxes.sort((a, b) => b.width / b.height - a.width / a.height);
  const alphabet = OTHER_ALPHABETS.find(({ id }) => id === reader) ?? LATIN;
  const lines = await recognizeAll(workers, canvas, boxes, alphabet, signal, (done) => {
    onProgress(`Reading line ${done} of ${boxes.length}`, 0.32 + 0.52 * (done / boxes.length));
  });
  let active = alphabet;
  const unsure = new Set(
    [...lines.keys()].filter((i) => {
      const [line, box] = [lines[i], boxes[i]];
      return line && box && isUnsure(line, box.width / box.height);
    }),
  );
  // The Latin model is sure of "Soup Dumplings 小笼包", since it just skips what it can't read.
  const partial = new Set(
    [...lines.keys()].filter((i) => lines[i]?.unread && /\p{Script=Latin}{3}/u.test(lines[i].text)),
  );
  let found: Awaited<ReturnType<typeof findAlphabet>>;
  if (reader === "auto" && partial.size >= MIN_UNSURE_LINES) {
    const parts = [...partial].flatMap((i) => lines[i]?.unread ?? []);
    found = await findAlphabet(
      workers,
      canvas,
      parts,
      signal,
      (message) => onProgress(message, 0.85),
      true,
    );
  }
  if (
    !found &&
    reader === "auto" &&
    unsure.size >= Math.max(MIN_UNSURE_LINES, lines.length * MIN_UNSURE_SHARE) &&
    !looksLatin(lines.filter((_, i) => unsure.has(i)))
  ) {
    const unsureBoxes = boxes.filter((_, i) => unsure.has(i));
    found = await findAlphabet(workers, canvas, unsureBoxes, signal, (message) =>
      onProgress(message, 0.85),
    );
  }
  if (found) {
    const { samples } = found;
    active = found.alphabet;
    onProgress(`Reading ${active.name}`, 0.88);
    // Also the lines that seemed only a little wrong, now that it's known that some are.
    const again = boxes.filter(
      (box, i) =>
        !samples.has(box) &&
        (unsure.has(i) || partial.has(i) || (lines[i]?.confidence ?? 0) < CERTAIN),
    );
    const readAgain = await recognizeAll(workers, canvas, again, active, signal);
    again.forEach((box, i) => {
      const line = readAgain[i];
      if (line) samples.set(box, line);
    });
    boxes.forEach((box, i) => {
      const line = samples.get(box);
      if (
        line &&
        (line.confidence > (lines[i]?.confidence ?? 0) ||
          isWrittenIn(active, [line]) ||
          (partial.has(i) && isPartlyIn(active, line)))
      ) {
        lines[i] = line;
      }
    });
  }
  await improveLines(workers, canvas, boxes, lines, active, signal);
  signal.throwIfAborted();
  if (alphabet !== LATIN && isWrittenIn(alphabet, lines)) {
    rememberAlphabet(alphabet);
  }
  return lines.filter((line) => line.text).sort((a, b) => a.box.top - b.box.top);
}

/**
 * Finds which other alphabet `boxes` are in, if any, downloading only as many of them as it takes.
 * With `onlyPredicted`, it tries just the ones that the small model sees, since `boxes` may be empty.
 */
async function findAlphabet(
  workers: OcrWorker[],
  canvas: HTMLCanvasElement,
  boxes: readonly TextBox[],
  signal: AbortSignal,
  onProgress: (status: string) => void,
  onlyPredicted = false,
): Promise<{ alphabet: Alphabet; samples: Map<TextBox, TextLine> } | undefined> {
  // The longest lines say the most.
  const samples = boxes.toSorted((a, b) => b.width - a.width).slice(0, SAMPLES);
  signal.throwIfAborted();
  const lines = samples.map((box) => cropLine(canvas, box));
  const prediction = await workers[0]
    ?.send({ type: "classify", lines }, lines)
    .catch(() => undefined);
  const hints = prediction?.type === "scripts" ? prediction.hints : [];
  const alphabets = likelyAlphabets(hints).filter(({ id }) => !onlyPredicted || hints.includes(id));
  for (const alphabet of alphabets) {
    signal.throwIfAborted();
    onProgress(`Checking for ${alphabet.name}`);
    // In only one worker, since most alphabets aren't the right one.
    const read = await recognizeAll(workers.slice(0, 1), canvas, samples, alphabet, signal).catch(
      () => [],
    );
    if (isWrittenIn(alphabet, read)) {
      rememberAlphabet(alphabet);
      const results = new Map<TextBox, TextLine>();
      samples.forEach((box, i) => {
        const line = read[i];
        if (line) results.set(box, line);
      });
      return { alphabet, samples: results };
    }
  }
  return undefined;
}

/** A second crop can separate tight handwriting. Avoid retrying the whole page on dense menus. */
async function improveLines(
  workers: readonly OcrWorker[],
  canvas: HTMLCanvasElement,
  boxes: readonly TextBox[],
  lines: TextLine[],
  alphabet: Alphabet,
  signal: AbortSignal,
) {
  const size = Math.max(canvas.width, canvas.height);
  const retries = boxes
    .flatMap((box, i) => {
      const line = lines[i];
      if (!line || line.confidence >= CERTAIN) return [];
      const crop = retryCrop(line, alphabet, size, lines);
      return crop ? [{ i, box, line, crop }] : [];
    })
    .slice(0, 10);
  let next = 0;
  async function refine(worker: OcrWorker) {
    for (let job = retries[next++]; job; job = retries[next++]) {
      signal.throwIfAborted();
      const { i, box, line, crop } = job;
      const candidate = await recognize(worker, canvas, box, alphabet, crop);
      if (betterReading(line, candidate, alphabet)) lines[i] = candidate;
    }
  }
  await Promise.all(
    (alphabet === LATIN ? workers : workers.slice(0, 1)).slice(0, retries.length).map(refine),
  );
  if (alphabet !== LATIN || !workers[0]) return;
  for (const { i, box } of retries) {
    signal.throwIfAborted();
    const line = lines[i];
    const crop = line && bulletCrop(line, lines);
    if (!crop || !line) continue;
    const trim = box.height / 2;
    const inset = {
      ...box,
      x: box.x + trim / 2,
      y: box.y + (trim / 2) * Math.tan(box.angle),
      width: box.width - trim,
    };
    const next = await recognize(workers[0], canvas, inset, alphabet, crop);
    if (betterReading(line, next, alphabet)) lines[i] = { ...next, box: line.box };
  }
}

function savedAlphabets(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(ALPHABETS_KEY) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((id: unknown): id is string => typeof id === "string")
      : [];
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

/** Try the predicted scripts first, then those of earlier menus and the phone's languages. */
function likelyAlphabets(hints: string[]): Alphabet[] {
  const saved = [...hints, ...savedAlphabets()];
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
  signal: AbortSignal,
  progress?: (done: number) => void,
): Promise<TextLine[]> {
  signal.throwIfAborted();
  const [first, ...rest] = workers;
  if (!first || boxes.length === 0) {
    return [];
  }
  const reader = alphabet === LATIN ? undefined : await extraReader(alphabet.id);
  signal.throwIfAborted();
  const load = async (worker: OcrWorker) => {
    if (reader) {
      await worker.send({ type: "loadAlphabet", alphabet: alphabet.id, reader });
    }
  };
  await load(first);

  const lines: TextLine[] = [];
  let next = 0;
  let left = boxes.length;
  // Done once every line is, even if a worker is still loading.
  return new Promise((resolve, reject) => {
    // Each worker takes the next line once it's done with one, since some are much longer.
    const read = async (worker: OcrWorker) => {
      for (let i = next++; i < boxes.length; i = next++) {
        signal.throwIfAborted();
        const box = boxes[i];
        if (box) {
          lines[i] = await recognize(worker, canvas, box, alphabet);
        }
        left--;
        if (!signal.aborted) {
          progress?.(boxes.length - left);
        }
        if (left === 0) {
          resolve(lines);
        }
      }
    };
    read(first).catch(reject);
    for (const worker of rest.slice(0, boxes.length - 1)) {
      // One that can't load the model only makes it slower.
      load(worker).then(() => read(worker).catch(reject), console.error);
    }
  });
}

async function detect(worker: OcrWorker | undefined, canvas: HTMLCanvasElement) {
  const longest = Math.max(canvas.width, canvas.height);
  const scale = longest <= 1600 ? 1 : DETECT_SIZE / longest;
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

function cropLine(
  canvas: HTMLCanvasElement,
  box: TextBox,
  crop: Crop = { stretch: 1, height: 1, contrast: false },
): ImageBitmap {
  const scale = LINE_HEIGHT / box.height;
  const width = Math.min(
    MAX_LINE_WIDTH,
    Math.max(LINE_HEIGHT, Math.round(box.width * scale * crop.stretch)),
  );
  const lineCanvas = new OffscreenCanvas(width, LINE_HEIGHT);
  const context = lineCanvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas has no 2D context");
  }
  context.imageSmoothingQuality = "high";
  context.translate(width / 2, LINE_HEIGHT / 2);
  context.scale(width / box.width, scale / crop.height);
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
  return lineCanvas.transferToImageBitmap();
}

async function recognize(
  worker: OcrWorker,
  canvas: HTMLCanvasElement,
  box: TextBox,
  alphabet: Alphabet,
  crop?: Crop,
): Promise<TextLine> {
  const line = cropLine(canvas, box, crop);
  const response = await worker.send(
    { type: "recognize", line, alphabet: alphabet.id, contrast: !!crop?.contrast },
    [line],
  );
  if (response.type !== "recognized") {
    throw new Error("The text reader gave no text");
  }
  const { text, confidence, gap } = response;
  const height = tilted(box);
  const unread = unreadPart(box, gap);
  return {
    text: alphabet.rightToLeft ? fixDirection(text) : text,
    confidence,
    box: { left: box.x - box.width / 2, top: box.y - height / 2, width: box.width, height },
    size: box.height,
    ...(unread && { unread }),
  };
}

/** The part of `box` in `gap`, if it's wide enough to have letters from another alphabet. */
function unreadPart(box: TextBox, { start, end }: Gap): TextBox | undefined {
  const width = (end - start) * box.width;
  if (width < MIN_GAP * box.height) {
    return undefined;
  }
  const offset = ((start + end) / 2 - 0.5) * box.width;
  return {
    ...box,
    x: box.x + offset * Math.cos(box.angle),
    y: box.y + offset * Math.sin(box.angle),
    width,
  };
}

/** The height of the upright rectangle around `box`. */
function tilted({ width, height, angle }: TextBox): number {
  return width * Math.abs(Math.sin(angle)) + height * Math.cos(angle);
}
