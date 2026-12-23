// Output order of the model trained in `scripts/train-alphabets.py`.
const SCRIPTS = [
  "latin",
  "chinese-japanese",
  "korean",
  "thai",
  "cyrillic",
  "arabic",
  "devanagari",
  "greek",
  "tamil",
  "telugu",
];
export const HEIGHT = 32;
export const WIDTH = 128;

/** Take the middle of a line, repeating short ones so characters keep their proportions.
 * Normalize the lighting of each sample separately, including light text on dark menus.
 */
export function prepareSample(pixels: Uint8ClampedArray, width: number, sample: Float32Array) {
  const offset = Math.max(0, Math.floor((width - WIDTH) / 2));
  let sum = 0;
  let squares = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const p = 4 * (y * width + ((x + offset) % width));
      const gray =
        0.299 * (pixels[p] ?? 0) + 0.587 * (pixels[p + 1] ?? 0) + 0.114 * (pixels[p + 2] ?? 0);
      sample[y * WIDTH + x] = gray;
      sum += gray;
      squares += gray * gray;
    }
  }
  const mean = sum / sample.length;
  const deviation = Math.sqrt(Math.max(13 * 13, squares / sample.length - mean * mean));
  for (let i = 0; i < sample.length; i++) sample[i] = ((sample[i] ?? 0) - mean) / deviation;
}

/** Give each line one vote, weighted by how sure it is of each script.
 * The reader still has to confirm the script before its result is used.
 */
export function scriptHints(scores: Float32Array): string[] {
  const n = SCRIPTS.length;
  if (!scores.length || scores.length % n) return [];
  const totals = SCRIPTS.map((id) => ({ id, total: 0 }));
  for (let i = 0; i < scores.length; i += n) {
    const line = scores.subarray(i, i + n);
    const max = Math.max(...line);
    const weights = line.map((value) => Math.exp(value - max));
    const sum = weights.reduce((a, b) => a + b, 0);
    totals.forEach((entry, j) => {
      entry.total += (weights[j] ?? 0) / sum;
    });
  }
  return totals
    .filter(({ id, total }) => id !== "latin" && total >= (0.2 * scores.length) / n)
    .sort((a, b) => b.total - a.total)
    .map(({ id }) => id);
}
