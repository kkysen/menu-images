/** A Blob can be sent to every worker without copying its contents on the main thread. */
export type ReaderAssets = { model: Blob; alphabet: string[] };

export async function download(url: string): Promise<Blob> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) {
    throw new Error(`Could not download ${url} (${response.status})`);
  }
  return await response.blob();
}

export async function loadReader(base: string, id: string): Promise<ReaderAssets> {
  const path = `${base}models/${id}_PP-OCRv5`;
  const [model, characters] = await Promise.all([
    download(`${path}_mobile_rec.onnx`),
    download(`${path}_characters.json`),
  ]);
  const alphabet: unknown = JSON.parse(await characters.text());
  if (!Array.isArray(alphabet) || !alphabet.every((value: unknown) => typeof value === "string")) {
    throw new Error("Invalid text reader alphabet");
  }
  return { model, alphabet };
}
