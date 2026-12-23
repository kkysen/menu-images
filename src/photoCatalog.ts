import menuPhotos from "../data/menuPhotos.json";
import photos from "../data/photos.json";
import { dishKey } from "./dishKey";
import type { DishInfo } from "./dishList";

export type Photo = (typeof photos)[number];

const byName = new Map(photos.map((photo) => [dishKey(photo.name), photo]));
const byUrl = new Map([...photos, ...menuPhotos].map((photo) => [photo.source, photo]));
const additional = new Map<string, Photo>();
for (const photo of menuPhotos) {
  for (const name of [photo.name, ...(photo.aliases ?? [])]) {
    additional.set(dishKey(name), photo);
  }
}

export function photoCredit(pageUrl: string): Photo | undefined {
  return byUrl.get(pageUrl);
}

function info(photo: Photo, extension: "webp" | "jpg"): DishInfo {
  return {
    title: photo.name,
    imageUrl: `./images/dishes/${photo.id}.${extension}`,
    summary: photo.summary,
    pageUrl: photo.source,
  };
}

/** Specific dishes that would otherwise collide with unrelated translations or generic ingredients.
 * Their photos are cached on first use, separately from the 24 sample dishes.
 */
export function menuPhoto(name: string, key = dishKey(name)): DishInfo | undefined {
  const photo = additional.get(key);
  // Dried beef and beef stew have the same key once the accents are removed.
  if (!photo || (key === "bokho" && /khô/iu.test(name.normalize("NFC")))) return undefined;
  return info(photo, "jpg");
}

export function localPhoto(name: string): DishInfo | undefined {
  const key = dishKey(name);
  const photo = byName.get(key);
  return photo ? info(photo, "webp") : menuPhoto(name, key);
}
