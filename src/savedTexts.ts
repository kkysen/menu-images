import type { TextLine } from "./textBoxes";

/** Change this when reading changes, so that pictures are read again. */
export const TEXT_VERSION = "text7:";
const ANY_VERSION = /^text\d+:/;
/** A menu's text is about 10 KB, and all of the app's storage is about 5 MB. */
const MAX_SAVED = 50;

type SavedText = { lines: TextLine[]; savedAt: number };

/** Hash the compressed file without reading a full-resolution frame back from the GPU. */
export async function pictureKey(file: Blob, reader: string): Promise<string | undefined> {
  // A phone opening a development server over plain HTTP can still read a menu.
  if (!crypto.subtle) {
    return undefined;
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${TEXT_VERSION}${reader}:${hex}`;
}

/** The text read from this picture before, if it's still saved. */
export function loadText(key: string): TextLine[] | undefined {
  try {
    const json = localStorage.getItem(key);
    return json ? (JSON.parse(json) as SavedText).lines : undefined;
  } catch {
    return undefined;
  }
}

export function saveText(key: string, lines: TextLine[]) {
  try {
    const saved: SavedText = { lines, savedAt: Date.now() };
    localStorage.setItem(key, JSON.stringify(saved));
    deleteOldTexts();
  } catch {
    // Storage is full or blocked, so the picture is just read again next time.
  }
}

/** Deletes the oldest texts, and those from older versions of reading. */
function deleteOldTexts() {
  const texts = Object.keys(localStorage)
    .filter((key) => ANY_VERSION.test(key))
    .map((key) => {
      const current = key.startsWith(TEXT_VERSION);
      const { savedAt } = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<SavedText>;
      return { key, savedAt: current ? (savedAt ?? 0) : 0 };
    })
    .sort((a, b) => b.savedAt - a.savedAt);
  texts.forEach(({ key, savedAt }, i) => {
    if (i >= MAX_SAVED || savedAt === 0) {
      localStorage.removeItem(key);
    }
  });
}
