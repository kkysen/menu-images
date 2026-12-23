import type { OcrReply, OcrRequest, OcrResponse } from "./ocrWorker";
import type { TextBox } from "./textBoxes";

// Absolute, since a relative path would be against the worker's own script in `assets/`.
const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;

/** A line of text found in an image, with its bounding box in that image's pixels. */
export type TextLine = {
  text: string;
  confidence: number;
  box: { left: number; top: number; width: number; height: number };
};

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

async function loadWorkers(): Promise<OcrWorker[]> {
  const first = new OcrWorker();
  // On its own, so that the rest get the models from the cache.
  await first.send({ type: "load", base, detect: true });
  const rest = Array.from({ length: WORKERS - 1 }, () => new OcrWorker());
  const loaded = await Promise.allSettled(
    rest.map((worker) => worker.send({ type: "load", base, detect: false })),
  );
  // Fewer workers are only slower, e.g. if there isn't enough memory for all of them.
  return [
    first,
    ...rest.filter((worker, i) => {
      const ok = loaded[i]?.status === "fulfilled";
      if (!ok) {
        worker.close();
      }
      return ok;
    }),
  ];
}

/** Finds the lines of text in `canvas`. */
export async function readText(canvas: HTMLCanvasElement): Promise<TextLine[]> {
  const workers = await loadOcr();
  const boxes = await detect(workers[0], canvas);
  const lines: (TextLine | undefined)[] = [];
  let next = 0;
  // Each worker takes the next line once it's done with one, since some are much longer.
  await Promise.all(
    workers.map(async (worker) => {
      for (let i = next++; i < boxes.length; i = next++) {
        const box = boxes[i];
        lines[i] = box && (await recognize(worker, canvas, box));
      }
    }),
  );
  return lines
    .filter((line) => line !== undefined)
    .filter((line) => line.text)
    .sort((a, b) => a.box.top - b.box.top);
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
  const response = await worker.send({ type: "recognize", line }, [line]);
  if (response.type !== "recognized") {
    throw new Error("The text reader gave no text");
  }
  const { text, confidence } = response;
  const height = tilted(box);
  return {
    text,
    confidence,
    box: { left: box.x - box.width / 2, top: box.y - height / 2, width: box.width, height },
  };
}

/** The height of the upright rectangle around `box`. */
function tilted({ width, height, angle }: TextBox): number {
  return width * Math.abs(Math.sin(angle)) + height * Math.cos(angle);
}
