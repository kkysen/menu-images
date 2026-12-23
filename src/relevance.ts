/** What a search result says about itself. */
export type Result = {
  title: string;
  /** A description, if there is one. */
  text: string;
  categories: string[];
};

/**
 * Words for results never to show, whatever was searched for: a search for "sake soft drink food" finds "Food play".
 * Not words that dishes have too, like "breast".
 */
export const UNSAFE =
  /\b(sex|sexes|sexy|sexual\w*|erotic\w*|fetish\w*|paraphili\w*|nude|nudes|nudity|naked|topless|porn\w*|genital\w*|penis\w*|penile|vagina\w*|vulva\w*|orgasm\w*|masturbat\w*|bdsm|bondage|lingerie|prostitut\w*|striptease|condoms?|(human|female|women's) breasts?|profanity|corpses?|cadavers?|slaughter\w*|feces|excrement|vomit\w*)\b/i;

/** Something in the categories of nearly every food and drink. */
const FOOD =
  /food|cuisine|dish|cook|culinary|meal|snack|breakfast|dessert|cake|pastr|bread|bun|dough|pie|cookie|confection|candy|chocolate|ice cream|drink|beverage|cocktail|liquor|liqueur|spirit|whisk|wine|beer|brew|sake|tea\b|teas\b|coffee|juice|soda|soup|stew|salad|sandwich|burger|pizza|pasta|noodle|dumpling|rice|sushi|sauce|condiment|dip|curr(y|ies)|barbecue|sausage|meat|beef|pork|lamb|chicken|poultry|fish|seafood|shellfish|egg|cheese|dairy|yogurt|vegetable|fruit|bean|legume|nut|mushroom|potato|spice|herb/i;

/** Things about food that aren't food. */
const NOT_A_DISH =
  /restaurant chains|museums|people\b|births|deaths|businesspeople|founders|chefs|restaurants (in|of|established)|films|albums|songs|novels|musical groups|disambiguation|^lists? of/i;

/** Companies aren't food either, unless the article is also about what they make, like Calpis. */
const COMPANY = /companies/i;
const BRAND = /brands\b/i;

/** Words that don't say which dish it is, so finding them doesn't mean a result is about it. */
const GENERIC_WORDS = new Set(
  "a an and or of the in on with w our food drink drinks soft hot cold iced fresh fried grilled baked roasted steamed small large mini half full side order set combo plate bowl piece pieces pcs cup glass bottle served style special".split(
    " ",
  ),
);

/** Lowercase, without accents, so that "Phở" and "pho" are the same. */
function simplify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replaceAll("Đ", "D")
    .toLowerCase();
}

/** The words of `dish` that say what it is, without plural endings. */
function meaningfulWords(dish: string): string[] {
  const words = simplify(dish).match(/[\p{L}\p{N}]+/gu) ?? [];
  const meaningful = words.filter((word) => word.length > 1 && !GENERIC_WORDS.has(word));
  return (meaningful.length > 0 ? meaningful : words).map((word) =>
    word.length > 3 ? word.replace(/(?<!s)s$/, "") : word,
  );
}

/** Whether `result` is safe to show, and is a food or drink. */
export function isSafeFood({ title, text, categories }: Result): boolean {
  return (
    ![title, text, ...categories].some((part) => UNSAFE.test(part)) &&
    ![title, ...categories].some((part) => NOT_A_DISH.test(part)) &&
    (!categories.some((category) => COMPANY.test(category)) ||
      categories.some((category) => BRAND.test(category))) &&
    categories.some((category) => FOOD.test(category))
  );
}

/** How much of what `dish` says `result` mentions, from 0 to 1, or 0 if it's not safe to show or not food. */
export function relevance(dish: string, result: Result): number {
  if (!isSafeFood(result)) {
    return 0;
  }
  const { title, text, categories } = result;
  const words = meaningfulWords(dish);
  // Also without spaces, since "xiao long bao" is also written "xiaolongbao".
  const spaced = simplify([title, text, ...categories].join(" "));
  const joined = spaced.replace(/[^\p{L}\p{N}]/gu, "");
  const found = words.filter((word) =>
    word.length > 3 ? joined.includes(word) : new RegExp(`\\b${word}s?\\b`).test(spaced),
  );
  const score = found.length / words.length;
  // Something else that only shares a word: a "Tootsie Roll" isn't a dragon roll, but tempura is like shrimp tempura.
  const isAnother = meaningfulWords(title).some((word) => !words.includes(word));
  return score <= 0.5 && isAnother ? 0 : score;
}

/** The first of the `results` most relevant to `dish`, if any mentions at least half of what it says. */
export function mostRelevant<T>(
  dish: string,
  results: readonly T[],
  describe: (result: T) => Result,
): T | undefined {
  let best: { result: T; score: number } | undefined;
  for (const result of results) {
    const score = relevance(dish, describe(result));
    if (score >= 0.5 && score > (best?.score ?? 0)) {
      best = { result, score };
    }
  }
  return best?.result;
}
