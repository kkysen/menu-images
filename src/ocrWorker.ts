import { env, InferenceSession, Tensor } from "onnxruntime-web";
import { LATIN } from "./alphabets";
import type { ReaderAssets } from "./readerAssets";
import { HEIGHT, prepareSample, scriptHints, WIDTH } from "./scriptHints";
import { findTextBoxes, joinSplitLines, restoreShortLines, type TextBox } from "./textBoxes";

/** The longest part of a line without a letter that the model knows, as fractions of its width. */
export type Gap = { start: number; end: number };

export type OcrRequest =
  | { type: "load"; base: string; wasm: Blob; reader: ReaderAssets; detector?: Blob }
  | { type: "loadAlphabet"; alphabet: string; reader?: ReaderAssets }
  | { type: "detect"; image: ImageBitmap }
  | { type: "classify"; lines: ImageBitmap[] }
  | { type: "recognize"; line: ImageBitmap; alphabet: string; contrast?: boolean };
export type OcrResponse =
  | { type: "loaded" }
  | { type: "detected"; boxes: TextBox[] }
  | { type: "scripts"; hints: string[] }
  | { type: "recognized"; text: string; confidence: number; gap: Gap };
export type OcrReply = { id: number } & ({ response: OcrResponse } | { error: string });

/** Only errors, since the models log thousands of warnings about parts of them that are never used. */
const OPTIONS = { logSeverityLevel: 3 } as const;

/** The size of the detection model's input has to be a multiple of this. */
const DETECT_MULTIPLE = 32;

let detector: InferenceSession | undefined;
let classifier: InferenceSession | undefined;
type Recognizer = { session: InferenceSession; characters: string[] };
/** The model for the Latin alphabet, then the last other one used, since each takes about 60 MB. */
const recognizers = new Map<string, Recognizer>();

async function load(request: Extract<OcrRequest, { type: "load" }>) {
  env.wasm.wasmPaths = `${request.base}ort/`;
  env.wasm.wasmBinary = await request.wasm.arrayBuffer();
  // Each worker is a thread of its own. More threads in one need headers that GitHub Pages can't send.
  env.wasm.numThreads = 1;
  if (request.detector) {
    detector = await InferenceSession.create(await request.detector.arrayBuffer(), OPTIONS);
  }
  await loadAlphabet(LATIN.id, request.reader);
  delete env.wasm.wasmBinary;
}

async function loadAlphabet(id: string, reader: ReaderAssets | undefined) {
  if (recognizers.has(id)) {
    return;
  }
  for (const [other, { session }] of recognizers) {
    if (other !== LATIN.id) {
      recognizers.delete(other);
      await session.release();
    }
  }
  if (!reader) {
    throw new Error("Missing alphabet model");
  }
  const session = await InferenceSession.create(await reader.model.arrayBuffer(), OPTIONS);
  // The model's first output is for no character, and its last is for a space.
  recognizers.set(id, { session, characters: ["", ...reader.alphabet, " "] });
}

function pixelsOf(image: ImageBitmap, width: number, height: number): Uint8ClampedArray {
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Canvas has no 2D context");
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  image.close();
  return context.getImageData(0, 0, width, height).data;
}

/** Converts pixels to the models' input: all of the blue, then all of the green, then all of the red. */
function toTensor(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mean: readonly [number, number, number],
  deviation: readonly [number, number, number],
): Tensor {
  const size = width * height;
  const data = new Float32Array(3 * size);
  for (let channel = 0; channel < 3; channel++) {
    const offset = 2 - channel;
    const channelMean = mean[channel] ?? 0;
    const channelDeviation = deviation[channel] ?? 1;
    for (let i = 0; i < size; i++) {
      data[channel * size + i] =
        ((pixels[4 * i + offset] ?? 0) / 255 - channelMean) / channelDeviation;
    }
  }
  return new Tensor("float32", data, [1, 3, height, width]);
}

async function run(session: InferenceSession | undefined, input: Tensor) {
  if (!session) {
    throw new Error("The model isn't loaded");
  }
  const outputs = await session.run({ [session.inputNames[0] ?? ""]: input });
  const output = outputs[session.outputNames[0] ?? ""];
  if (!(output?.data instanceof Float32Array)) {
    throw new Error("The model had no output");
  }
  return { data: output.data, dims: output.dims };
}

async function detect(image: ImageBitmap): Promise<TextBox[]> {
  const { width, height } = image;
  const round = (size: number) => Math.max(1, Math.round(size / DETECT_MULTIPLE)) * DETECT_MULTIPLE;
  const [inputWidth, inputHeight] = [round(width), round(height)];
  const pixels = pixelsOf(image, inputWidth, inputHeight);
  const input = toTensor(
    pixels,
    inputWidth,
    inputHeight,
    [0.485, 0.456, 0.406],
    [0.229, 0.224, 0.225],
  );
  const { data } = await run(detector, input);
  const [scaleX, scaleY] = [width / inputWidth, height / inputHeight];
  const boxes = joinSplitLines(findTextBoxes(data, inputWidth, inputHeight));
  return restoreShortLines(boxes, pixels, inputWidth, inputHeight).map((box) => ({
    x: box.x * scaleX,
    y: box.y * scaleY,
    width: box.width * scaleX,
    height: box.height * scaleY,
    angle: box.angle,
  }));
}

/** Use the existing runtime on the first worker. Only uncertain multilingual scans need this file. */
async function classify(lines: ImageBitmap[]) {
  const size = HEIGHT * WIDTH;
  const input = new Float32Array(lines.length * size);
  lines.forEach((line, i) => {
    const width = Math.max(1, Math.round((line.width * HEIGHT) / line.height));
    prepareSample(pixelsOf(line, width, HEIGHT), width, input.subarray(i * size, (i + 1) * size));
  });
  if (!classifier) {
    const url = new URL("../data/alphabets.onnx", import.meta.url);
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return [];
    classifier = await InferenceSession.create(await response.arrayBuffer(), OPTIONS);
  }
  const { data } = await run(
    classifier,
    new Tensor("float32", input, [lines.length, 1, HEIGHT, WIDTH]),
  );
  return scriptHints(data);
}

async function recognize(line: ImageBitmap, alphabet: string, contrast = false) {
  const recognizer = recognizers.get(alphabet);
  const { width, height } = line;
  const half = [0.5, 0.5, 0.5] as const;
  const pixels = pixelsOf(line, width, height);
  if (contrast) {
    // Dark boards have pale strokes. Give those the same polarity as ink on paper.
    let sum = 0;
    for (let i = 1; i < pixels.length; i += 4) sum += pixels[i] ?? 0;
    const gain = sum < 128 * width * height ? -1.7 : 2;
    for (let i = 0; i < pixels.length; i++) pixels[i] = ((pixels[i] ?? 0) - 128) * gain + 128;
  }
  const input = toTensor(pixels, width, height, half, half);
  const { data, dims } = await run(recognizer?.session, input);
  const [, steps = 0, choices = 0] = dims;
  let text = "";
  let sum = 0;
  let count = 0;
  let last = 0;
  let blankStart = 0;
  let gap: Gap = { start: 0, end: 0 };
  for (let step = 0; step < steps; step++) {
    let best = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let choice = 0; choice < choices; choice++) {
      const score = data[step * choices + choice] ?? 0;
      if (score > bestScore) {
        best = choice;
        bestScore = score;
      }
    }
    if (best !== 0) {
      blankStart = step + 1;
    } else if (step + 1 - blankStart > gap.end - gap.start) {
      gap = { start: blankStart, end: step + 1 };
    }
    // A wide character takes several steps, so the same one again is only new after a step with none.
    if (best !== 0 && best !== last) {
      text += recognizer?.characters[best] ?? "";
      sum += bestScore;
      count++;
    }
    last = best;
  }
  return {
    text: text.trim(),
    confidence: count > 0 ? sum / count : 0,
    gap: { start: gap.start / steps, end: gap.end / steps },
  };
}

async function respond(request: OcrRequest): Promise<OcrResponse> {
  switch (request.type) {
    case "load":
      await load(request);
      return { type: "loaded" };
    case "loadAlphabet":
      await loadAlphabet(request.alphabet, request.reader);
      return { type: "loaded" };
    case "detect":
      return { type: "detected", boxes: await detect(request.image) };
    case "classify":
      return { type: "scripts", hints: await classify(request.lines) };
    case "recognize":
      return {
        type: "recognized",
        ...(await recognize(request.line, request.alphabet, request.contrast)),
      };
  }
}

// ONNX Runtime can only run one thing at a time in each worker.
let previous: Promise<void> = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<{ id: number; request: OcrRequest }>) => {
  const { id, request } = event.data;
  previous = previous.then(async () => {
    let reply: OcrReply;
    try {
      reply = { id, response: await respond(request) };
    } catch (error) {
      reply = { id, error: String(error) };
    }
    self.postMessage(reply);
  });
});
