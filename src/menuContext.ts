import { dishKey } from "./dishKey";
import { splitAlphabets } from "./languages";
import type { Dish } from "./dishes";
import {
  type DishInfo,
  type DishList,
  findClosest,
  findDescribed,
  findKind,
  findListed,
} from "./dishList";

/** What the rest of a menu says about one of its dishes. */
export type Context = {
  /** What everything under the same header is, like ramen. */
  kind?: DishInfo | undefined;
  /** Like "Japanese". */
  cuisine?: string | undefined;
  hasBurgers?: boolean;
};

/** Headers that say too little for a photo of one to be like what's under it. */
const TOO_GENERAL =
  /^(food|dish|meal|drink|beverage|dessert|appetizer|starter|entree|main course|snack|side ?dish|topping|breakfast|lunch|dinner|brunch|bowl|platter|cup|bar)$/;

/** Finds what the dishes under `header` are, if it says that. */
export function findSectionKind(list: DishList, header: string): DishInfo | undefined {
  // Initials are of a place or person: "R.P.HALL" isn't the curry phall.
  if (/\b\p{L}\.\s*\p{L}\./u.test(header)) {
    return undefined;
  }
  const kind = findListed(list, header) ?? findClosest(list, header);
  return kind && !kind.isIngredient && !TOO_GENERAL.test(kind.title.toLowerCase())
    ? kind
    : undefined;
}

const CUISINES =
  /\b(Japanese|Chinese|Korean|Thai|Vietnamese|Indian|Italian|French|Spanish|Mexican|Greek|Turkish|Lebanese|Persian|Ethiopian|Peruvian|Brazilian|German|Polish|Russian|Ukrainian|Georgian|Filipino|Indonesian|Malaysian)\b/g;
/** One dish from somewhere doesn't make it that kind of menu. */
const MIN_FROM_CUISINE = 2;

const cuisines = new WeakMap<readonly Dish[], string | undefined>();

/** Finds where most of the dishes of a menu are from. */
export function findCuisine(list: DishList, menu: readonly Dish[]): string | undefined {
  if (!cuisines.has(menu)) {
    cuisines.set(menu, countCuisines(list, menu));
  }
  return cuisines.get(menu);
}

function countCuisines(list: DishList, menu: readonly Dish[]): string | undefined {
  const counts = new Map<string, number>();
  const texts = new Set(
    menu.flatMap(({ name, section }) => [...splitAlphabets(name), ...(section ? [section] : [])]),
  );
  for (const text of texts) {
    const info = findListed(list, text) ?? findClosest(list, text);
    for (const cuisine of new Set(`${text} ${info?.summary ?? ""}`.match(CUISINES))) {
      counts.set(cuisine, (counts.get(cuisine) ?? 0) + 1);
    }
  }
  const [most] = [...counts].sort(([, a], [, b]) => b - a);
  return most && most[1] >= MIN_FROM_CUISINE ? most[0] : undefined;
}

/** What a dish is called where it's from, if the menu's name for it is also for other countries' dishes. */
export function localName(name: string, { cuisine }: Context): string {
  return cuisine === "Japanese" ? name.replace(/\bcutlets?\b/i, "Katsu") : name;
}

/** What `name` is on a menu like this, if that's more exact than what it is by itself. */
export function findInContext(
  list: DishList,
  name: string,
  { kind, cuisine, hasBurgers }: Context,
): DishInfo | undefined {
  if (hasBurgers && dishKey(name) === "doubledouble") {
    return findListed(list, "Double-Double cheeseburger");
  }
  const alone = findListed(list, name);
  if (kind && !dishKey(name).includes(dishKey(kind.title))) {
    const combined = `${name} ${kind.title}`;
    const found = findListed(list, combined);
    // A translation alone isn't evidence for a combination we made up.
    // "Chicken ramen" is also an alias of a packaged instant noodle.
    if (found && (list.english.has(dishKey(combined)) || mentions(found, kind))) {
      return found.title === kind.title ? { ...kind, similar: true } : found;
    }
    if (kind.title === "ramen") {
      // As in "tantanmen".
      const noodles = findListed(list, `${name}men`);
      if (noodles) {
        return noodles;
      }
    }
    const topping =
      /^(?:pizza|taco)$/i.test(kind.title) &&
      alone &&
      /\b(ham|sausage|beef|pork|salami|cheese|meat)\b/i.test(alone.summary);
    if (alone && (topping || alone.isIngredient) && !mentions(alone, kind)) {
      return { ...kind, similar: true };
    }
    if (!alone && kind.title === "sushi" && /\brolls?$/i.test(name)) {
      return { ...kind, similar: true };
    }
    if (!alone) {
      const brand = findKind(list, name, kind.title);
      if (brand) {
        return brand;
      }
    }
  }
  return cuisine ? findDescribed(list, cuisine, name) : undefined;
}

function mentions({ title, summary }: DishInfo, kind: DishInfo): boolean {
  return dishKey(`${title} ${summary}`).includes(dishKey(kind.title));
}

/** What to show when only something similar was found, or nothing: at least what kind of dish it is. */
export function fallback(closest: DishInfo | undefined, { kind }: Context): DishInfo | undefined {
  return kind && (!closest || closest.isIngredient) ? { ...kind, similar: true } : closest;
}
