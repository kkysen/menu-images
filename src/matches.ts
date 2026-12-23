import type { Dish } from "./dishes";
import { correctMisread, type DishInfo, type DishList, findClosest, findListed } from "./dishList";
import {
  type Context,
  fallback,
  findCuisine,
  findInContext,
  findSectionKind,
  localName,
} from "./menuContext";

/** Words restaurants add to a dish's name that don't say what the dish is. */
const FILLER_WORDS = new Set([
  "house",
  "special",
  "signature",
  "homemade",
  "home",
  "made",
  "famous",
  "classic",
  "original",
  "traditional",
  "fresh",
  "our",
  "the",
  "chef's",
  "chefs",
  "grandma's",
  "grandmas",
  "mom's",
  "moms",
  "nonna's",
  "sunday",
  "daily",
  "style",
  "extra",
  "mega",
  "maxi",
  "hot",
  "cold",
  "iced",
  "bottle",
  "bottled",
  "can",
  "draft",
  "assorted",
]);

function withoutFillerWords(dish: string): string {
  return dish
    .split(" ")
    .filter((word) => !FILLER_WORDS.has(word.toLowerCase()))
    .join(" ");
}

/** Enough to show the local result immediately and refine it with a search if needed. */
export type Match = {
  query: string;
  names: string[];
  kind: string | undefined;
  cuisine: string | undefined;
  info: DishInfo | undefined;
};

export function matchMenu(menu: readonly Dish[], list?: DishList): Match[] {
  const cuisine = list && findCuisine(list, menu);
  const hasBurgers = menu.some(({ name }) => /\b(?:hamburger|cheeseburger|burger)s?\b/i.test(name));
  const sections = new Map<string, DishInfo | undefined>();
  return menu.map(({ name, section }) => {
    if (list && section && !sections.has(section)) {
      sections.set(section, findSectionKind(list, section));
    }
    const kind = section ? sections.get(section) : undefined;
    const context: Context = { kind, cuisine, hasBurgers };
    const query = localName(list ? correctMisread(list, name) : name, context);
    const names = [...new Set([query, withoutFillerWords(query)])].filter(Boolean);
    const info = list && localMatch(names, list, context);
    return { query, names, kind: kind?.title, cuisine, info };
  });
}

function localMatch(
  names: readonly string[],
  list: DishList,
  context: Context,
): DishInfo | undefined {
  for (const name of names) {
    const listed = findInContext(list, name, context) ?? findListed(list, name);
    if (listed) {
      return listed;
    }
  }
  return fallback(findClosest(list, names[0] ?? ""), context);
}
