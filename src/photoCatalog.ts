import photos from "../data/photos.json";
import { dishKey } from "./dishKey";
import type { DishInfo } from "./dishList";

export type Photo = (typeof photos)[number];

const byName = new Map(photos.map((photo) => [dishKey(photo.name), photo]));
const byUrl = new Map(photos.map((photo) => [photo.source, photo]));

export function photoCredit(pageUrl: string): Photo | undefined {
  return byUrl.get(pageUrl);
}

/** These photos are available even on the first scan without a connection. */
export function localPhoto(name: string): DishInfo | undefined {
  const photo = byName.get(dishKey(name));
  if (!photo) {
    return undefined;
  }
  return {
    title: photo.name,
    imageUrl: `./images/dishes/${photo.id}.webp`,
    summary: photo.summary,
    pageUrl: photo.source,
  };
}
