import { LATIN } from "./alphabets";
import { dishKey, dishWords } from "./dishKey";
import type { Dish } from "./dishes";
import { correctMisread, type DishInfo, type DishList, findClosest, findListed } from "./dishList";
import { alphabetOf, splitAlphabets } from "./languages";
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

export type Search = { query: string; names: string[] };

/** Enough to show the local result immediately and refine it with a search if needed. */
export type Match = {
  /** What to search for, one for each language that the menu has it in, the most descriptive first. */
  searches: Search[];
  kind: string | undefined;
  cuisine: string | undefined;
  info: DishInfo | undefined;
  /** The index of the same dish in another language, if the menu has it as two lines. */
  same?: number;
};

export function matchMenu(menu: readonly Dish[], list?: DishList): Match[] {
  const cuisine = list && findCuisine(list, menu);
  const hasBurgers = menu.some(({ name }) => /\b(?:hamburger|cheeseburger|burger)s?\b/i.test(name));
  const sections = new Map<string, DishInfo | undefined>();
  const contextOf = ({ section }: Dish): Context => {
    if (list && section && !sections.has(section)) {
      sections.set(section, findSectionKind(list, section));
    }
    const kind = section ? sections.get(section) : undefined;
    return { kind, cuisine, hasBurgers };
  };
  const searchesOf = (names: readonly string[], context: Context) =>
    [...new Set(names.flatMap(splitAlphabets))]
      .map((name) => {
        const query = localName(list ? correctMisread(list, name) : name, context);
        return { query, names: [...new Set([query, withoutFillerWords(query)])].filter(Boolean) };
      })
      // English menus often only say what's in a dish, and the original name is the dish itself.
      .sort((a, b) => Number(isLatin(a.query)) - Number(isLatin(b.query)));
  const indices = new Map(menu.map(({ line }, i) => [line, i]));
  return menu.map((dish) => {
    const context = contextOf(dish);
    const find = (names: readonly string[]) => {
      const searches = searchesOf(names, context);
      return { searches, info: list && bestMatch(searches, list, context) };
    };
    const alone = find([dish.name]);
    const index = dish.translation && indices.get(dish.translation);
    const other = index === undefined ? undefined : menu[index];
    // One that was renamed isn't a translation anymore.
    const isSame =
      other?.translation === dish.line &&
      isSameDish(dish, alone.info, other, find([other.name]).info);
    return {
      ...(isSame ? find([dish.name, other.name]) : alone),
      kind: context.kind?.title,
      cuisine,
      ...(isSame && index !== undefined && { same: index }),
    };
  });
}

/** Whether names that are next to each other in two languages are for one dish, and not just two dishes. */
function isSameDish(
  a: Dish,
  aInfo: DishInfo | undefined,
  b: Dish,
  bInfo: DishInfo | undefined,
): boolean {
  // Both have one price, or they're each surely a dish, but not the same one.
  if (a.price || b.price || !aInfo || !bInfo || aInfo.similar || bInfo.similar) {
    return true;
  }
  const mentions = (info: DishInfo, { title }: DishInfo) =>
    dishKey(`${info.title} ${info.summary}`).includes(dishKey(title));
  return mentions(aInfo, bInfo) || mentions(bInfo, aInfo);
}

function isLatin(name: string): boolean {
  return alphabetOf(name) === LATIN;
}

/** What one of a dish's names was found as, and whether that's the dish itself or only the closest one. */
type Candidate = { info: DishInfo; listed: boolean };

/** Finds what a dish is from its name in each language, using the one that says the most. */
function bestMatch(
  searches: readonly Search[],
  list: DishList,
  context: Context,
): DishInfo | undefined {
  let best: Candidate | undefined;
  for (const { names } of searches) {
    const listed = localMatch(names, list, context);
    const info = listed ?? findClosest(list, names[0] ?? "");
    const next = info && { info, listed: !!listed };
    if (next && (!best || saysMore(next, best))) {
      best = next;
    }
  }
  return best?.listed ? best.info : fallback(best?.info, context);
}

/** How exactly it was found: as itself, then as something like it, then as only something in it. */
function exactness({ info }: Candidate): number {
  return info.similar ? (info.isIngredient ? 0 : 1) : 2;
}

/** Whether `next` is better than `best`, which is from a name that's usually more descriptive. */
function saysMore(next: Candidate, best: Candidate): boolean {
  const difference = exactness(next) - exactness(best);
  if (difference !== 0) {
    return difference > 0;
  }
  if (exactness(best) === 0 || (best.info.isIngredient && !next.info.isIngredient)) {
    return true;
  }
  // "Yangzhou Fried Rice" says more than "炒饭", which is only fried rice.
  const words = dishWords(next.info.title);
  const bestWords = dishWords(best.info.title);
  return words.length > bestWords.length && bestWords.every((word) => words.includes(word));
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
  return undefined;
}
