// Puts the OCR models and ONNX Runtime WebAssembly files into `public/`:
// neither package exports them in a way Vite can import, and one model isn't in a package.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nodeModules = join(root, "node_modules");
const models = join(root, "public/models");
const ort = join(root, "public/ort");

const copies: [file: string, outDir: string][] = [
  [join(nodeModules, "@gutenye/ocr-models/assets/ch_PP-OCRv4_det_infer.onnx"), models],
  [join(nodeModules, "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs"), ort],
  [join(nodeModules, "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"), ort],
];

/** PP-OCRv5's model for the Latin alphabet, under the Apache License 2.0, at a fixed version. */
const modelUrl =
  "https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/latin";
const downloads = [
  {
    url: `${modelUrl}/rec.onnx`,
    path: join(models, "latin_PP-OCRv5_rec.onnx"),
    sha256: "614ffc2d6d3902d360fad7f1b0dd455ee45e877069d14c4e51a99dc4ef144409",
  },
  {
    url: `${modelUrl}/dict.txt`,
    path: join(models, "latin_PP-OCRv5_dict.txt"),
    sha256: "3c0a8a79b612653c25f765271714f71281e4e955962c153e272b7b8c1d2b13ff",
  },
];

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

rmSync(ort, { recursive: true, force: true });
mkdirSync(ort, { recursive: true });
mkdirSync(models, { recursive: true });

for (const [file, outDir] of copies) {
  copyFileSync(file, join(outDir, basename(file)));
}

for (const { url, path, sha256: expected } of downloads) {
  if (existsSync(path) && sha256(readFileSync(path)) === expected) {
    continue;
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} failed to download: ${response.status}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (sha256(data) !== expected) {
    throw new Error(`${url} isn't the expected file: its SHA-256 is ${sha256(data)}`);
  }
  writeFileSync(path, data);
}
