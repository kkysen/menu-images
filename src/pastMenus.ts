import type { TextLine } from "./textBoxes";

/** A scanned menu, kept on this device to open again. */
export type PastMenu = {
  id: string;
  savedAt: number;
  /** A small JPEG. These aren't `Blob`s, since Safari can't store those in private windows. */
  thumbnail: ArrayBuffer;
  /** What was read, once that's done. */
  text?: { lines: TextLine[]; version: string };
  /** The first few dishes, and how many there are. */
  dishes?: { names: string[]; count: number };
};

const DATABASE = "menu-images";
const MENUS = "menus";
/** The full JPEGs by the ids of their menus, apart so that listing the menus doesn't load them all. */
const PHOTOS = "photos";
/** Each photo is up to a few MB. */
const MAX_MENUS = 30;

let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(MENUS, { keyPath: "id" });
      request.result.createObjectStore(PHOTOS);
    });
    request.addEventListener("success", () => {
      const opened = request.result;
      // Safari can close it while the app is in the background.
      opened.addEventListener("close", () => {
        database = undefined;
      });
      resolve(opened);
    });
    request.addEventListener("error", () => reject(request.error));
  }).catch((error) => {
    database = undefined; // so that it's tried again
    throw error;
  });
  return database;
}

/** Runs `use` in one transaction, and waits until everything in it is stored. */
async function transact<T>(
  mode: IDBTransactionMode,
  use: (menus: IDBObjectStore, photos: IDBObjectStore, done: (result: T) => void) => void,
): Promise<T | undefined> {
  const transaction = (await open()).transaction([MENUS, PHOTOS], mode);
  return new Promise((resolve, reject) => {
    let result: T | undefined;
    transaction.addEventListener("complete", () => resolve(result));
    transaction.addEventListener("abort", () => reject(transaction.error));
    use(transaction.objectStore(MENUS), transaction.objectStore(PHOTOS), (value) => {
      result = value;
    });
  });
}

/** The menus scanned before, the latest first. */
export async function pastMenus(): Promise<PastMenu[]> {
  const menus = await transact<PastMenu[]>("readonly", (menus, _, done) => {
    const request: IDBRequest<PastMenu[]> = menus.getAll();
    request.addEventListener("success", () => done(request.result));
  });
  return (menus ?? []).sort((a, b) => b.savedAt - a.savedAt);
}

/** The full photo of a past menu, unless it was deleted. */
export async function pastPhoto(id: string): Promise<Blob | undefined> {
  const photo = await transact<ArrayBuffer | undefined>("readonly", (_, photos, done) => {
    const request: IDBRequest<ArrayBuffer | undefined> = photos.get(id);
    request.addEventListener("success", () => done(request.result));
  });
  return photo && new Blob([photo], { type: "image/jpeg" });
}

/** Saves a menu, replacing the one with the same id, and deletes the oldest ones if there are too many. */
export async function saveMenu(menu: PastMenu, photo: ArrayBuffer) {
  await transact("readwrite", (menus, photos) => {
    menus.put(menu);
    photos.put(photo, menu.id);
    const request: IDBRequest<PastMenu[]> = menus.getAll();
    request.addEventListener("success", () => {
      const latest = request.result.sort((a, b) => b.savedAt - a.savedAt);
      for (const { id } of latest.slice(MAX_MENUS)) {
        menus.delete(id);
        photos.delete(id);
      }
    });
  });
}

/** Adds what was read to a saved menu, unless it was deleted since. */
export async function updateMenu(id: string, changes: Pick<PastMenu, "text" | "dishes">) {
  await transact("readwrite", (menus) => {
    const request: IDBRequest<PastMenu | undefined> = menus.get(id);
    request.addEventListener("success", () => {
      if (request.result) {
        menus.put({ ...request.result, ...changes });
      }
    });
  });
}

export async function deleteMenu(id: string) {
  await transact("readwrite", (menus, photos) => {
    menus.delete(id);
    photos.delete(id);
  });
}
