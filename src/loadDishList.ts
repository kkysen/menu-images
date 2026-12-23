import listUrl from "../data/dishes.tsv?url";
import { type DishList, parseDishList } from "./dishList";

let list: Promise<DishList> | undefined;

/** Loads the list of dishes; the first call downloads it, later ones are cached. */
export function loadDishList(): Promise<DishList> {
  list ??= download().catch((error) => {
    list = undefined; // so that it's tried again
    throw error;
  });
  return list;
}

async function download(): Promise<DishList> {
  const response = await fetch(listUrl, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`The list of dishes failed to download: ${response.status}`);
  }
  return parseDishList(await response.text());
}
