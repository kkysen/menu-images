import { loadDishList } from "./loadDishList";
import type { Dish } from "./dishes";
import { type Match, matchMenu } from "./matches";

export type Lookup = { id: number; menu: readonly Dish[] };
export type MatchReply = { id: number; matches: Match[] };

// Build the index during OCR. Keep it here so neither parsing nor matching blocks gestures.
void loadDishList().catch(() => undefined);

self.addEventListener("message", async (event: MessageEvent<Lookup>) => {
  const { id, menu } = event.data;
  const list = await loadDishList().catch(() => undefined);
  self.postMessage({ id, matches: matchMenu(menu, list) } satisfies MatchReply);
});
