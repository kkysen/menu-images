import { dishKey } from "./dishKey";
import type { DishInfo } from "./dishList";

export type SavedDish = { name: string; info: DishInfo };
const STORAGE_KEY = "favorites:1";

function valid(value: unknown): value is SavedDish {
  if (
    !value ||
    typeof value !== "object" ||
    !("name" in value) ||
    typeof value.name !== "string" ||
    !("info" in value)
  ) {
    return false;
  }
  const info = value.info;
  return (
    !!info &&
    typeof info === "object" &&
    "title" in info &&
    typeof info.title === "string" &&
    "summary" in info &&
    typeof info.summary === "string" &&
    "imageUrl" in info &&
    typeof info.imageUrl === "string" &&
    "pageUrl" in info &&
    typeof info.pageUrl === "string" &&
    info.pageUrl.startsWith("https://")
  );
}

function read(): SavedDish[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(data) ? data.filter(valid) : [];
  } catch {
    return [];
  }
}

export function savedKey(name: string, info: DishInfo): string {
  return `${dishKey(name)}|${info.pageUrl}`;
}

export const favorites = new Map(read().map((item) => [savedKey(item.name, item.info), item]));

export function toggleSaved(name: string, info: DishInfo) {
  const key = savedKey(name, info);
  if (!favorites.delete(key)) {
    favorites.set(key, { name, info });
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...favorites.values()]));
    return true;
  } catch {
    // When storage is blocked, the current tab still has the list.
    return false;
  }
}
