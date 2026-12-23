import { dishKey, dishWords } from "./dishKey";

/** A picture and short description for a dish. */
export type DishInfo = {
  title: string;
  imageUrl: string;
  summary: string;
  pageUrl: string;
  /** Whether it's only something like the dish, since nothing had its whole name. */
  similar?: boolean;
};

/** A line of `data/dishes.tsv`, which `scripts/fetch-dishes.ts` makes. */
type ListedDish = {
  id: string;
  title: string;
  photo: string;
  /** How many Wikipedias have an article about it. */
  links: number;
  article: string;
  description: string;
};

export type DishList = {
  /** Every name of every dish, in every language. */
  names: ReadonlyMap<string, ListedDish>;
  /** The names that are safe to look for in part of a longer one: a "bun" is coffee in some languages. */
  english: ReadonlySet<string>;
};

/** The width of photos, which has to be one that Wikimedia allows. */
const PHOTO_WIDTH = 330;
/** Only names of dishes that are at least this well known are looked for in part of a name. */
const MIN_LINKS = 5;
/** Shorter parts of a name than this are too often something else. */
const MIN_PART = 3;

export function parseDishList(text: string): DishList {
  const names = new Map<string, ListedDish>();
  const english = new Set<string>();
  for (const line of text.split("\n")) {
    const [id, title, photo, links, article, description = "", ...keys] = line.split("\t");
    if (!id || !title || !photo) {
      continue;
    }
    const dish = {
      id,
      title,
      photo,
      links: Number(links),
      article: article === "=" ? title : (article ?? ""),
      description,
    };
    let isEnglish = true;
    for (const key of keys) {
      if (!key) {
        isEnglish = false;
        continue;
      }
      names.set(key, dish);
      if (isEnglish) {
        english.add(key);
      }
    }
  }
  return { names, english };
}

/** Shorter names than this have to be the dish's main one, like "pho": "tan" is also a name for ayran. */
const MIN_OTHER_NAME = 4;

/** Words that are only what a dish looks like, so that nothing similar has to do with it. */
const SHAPES = new Set([
  "roll",
  "bowl",
  "plate",
  "platter",
  "set",
  "combo",
  "wrap",
  "special",
  "extra",
  "food",
  "dish",
]);

/** Finds the dish with exactly this name, apart from accents, spaces, and plurals. */
export function findListed({ names }: DishList, name: string): DishInfo | undefined {
  const dish = names.get(dishKey(name));
  return dish && dishInfo(dish);
}

/**
 * Finds a dish that `name` is a kind of, for when nothing has its whole name, like "Grandma's Sunday Meatloaf".
 * It's the longest part of `name` that's a dish, and of two as long, the later one:
 * "Shrimp Tempura" is a kind of tempura.
 */
function findSimilar(
  { names, english }: DishList,
  name: string,
  onlyAtEnd = false,
): DishInfo | undefined {
  const words = dishWords(name).flatMap(splitUnspaced);
  for (let count = words.length; count > 0; count--) {
    const last = words.length - count;
    for (let start = last; start >= (onlyAtEnd ? last : 0); start--) {
      const part = words.slice(start, start + count).join("");
      const dish = names.get(part);
      const known = english.has(part)
        ? !SHAPES.has(part)
        : !/^[\p{Script=Latin}\p{N}]+$/u.test(part);
      const longEnough =
        part.length >= (isUnspaced(part) ? 2 : MIN_PART) &&
        (part.length >= MIN_OTHER_NAME || isUnspaced(part) || part === dishKey(dish?.title ?? ""));
      if (dish && known && longEnough && dish.links >= MIN_LINKS) {
        return { ...dishInfo(dish), similar: true };
      }
    }
  }
  return undefined;
}

/** Names shorter than this are too often one letter away from another dish. */
const MIN_MISREAD = 6;
const MIN_MISREAD_UNSPACED = 3;
/** Rarely misread, so one letter off is another word: Calpico is a drink, not "salpico". */
const RARELY_MISREAD = /^[\p{Script=Latin}\p{N}]+$/u;

/** Finds the best known dish whose name is one letter off, for when the text was misread. */
function findMisread({ names }: DishList, name: string): DishInfo | undefined {
  const key = dishKey(name);
  if (
    RARELY_MISREAD.test(key) ||
    key.length < (isUnspaced(key) ? MIN_MISREAD_UNSPACED : MIN_MISREAD)
  ) {
    return undefined;
  }
  let best: ListedDish | undefined;
  for (const [other, dish] of names) {
    if (dish.links >= MIN_LINKS && dish.links > (best?.links ?? 0) && isOneLetterOff(key, other)) {
      best = dish;
    }
  }
  return best && { ...dishInfo(best), similar: true };
}

/** Whether changing, adding, or removing one letter makes `a` into `b`. */
function isOneLetterOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) {
    return false;
  }
  let start = 0;
  while (start < a.length && a[start] === b[start]) {
    start++;
  }
  let end = 0;
  const longest = Math.min(a.length, b.length) - start;
  while (end < longest && a[a.length - 1 - end] === b[b.length - 1 - end]) {
    end++;
  }
  return Math.max(a.length, b.length) - start - end <= 1;
}

/**
 * Finds a similar dish for a name with a note, which may say more than a name like "Cilantro Bomb (Tom Yum Ramen)",
 * but not more than one that ends with a dish, like "Vegetable Ramen (Shoyu or Miso)".
 */
function findSimilarWithNote(dishes: DishList, name: string): DishInfo | undefined {
  const [, main = name, note] = name.match(/^(.*?)\s*[(（](.*?)[)）]?$/u) ?? [];
  return (
    findSimilar(dishes, main, true) ??
    (note ? findSimilar(dishes, note) : undefined) ??
    findSimilar(dishes, main)
  );
}

/** Finds the most similar dish, for when nothing has exactly this name. */
export function findClosest(dishes: DishList, name: string): DishInfo | undefined {
  // Without spaces, one wrong letter also changes what the parts are. With them, words are better.
  return isUnspaced(name)
    ? (findMisread(dishes, name) ?? findSimilar(dishes, name))
    : (findSimilarWithNote(dishes, name) ?? findMisread(dishes, name));
}

/** Whether `text` is in a script without spaces between words. */
function isUnspaced(text: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(
    text,
  );
}

function splitUnspaced(word: string): string[] {
  // With their marks, which aren't letters of their own.
  return isUnspaced(word) ? (word.match(/.\p{M}*/gu) ?? []) : [word];
}

function dishInfo({ id, title, photo, article, description }: ListedDish): DishInfo {
  const [folder = "", file = ""] = photo.split("/", 2);
  const encoded = encodeURIComponent(file);
  const path = `${folder.slice(0, 1)}/${folder}/${encoded}`;
  // Wikimedia only has WebP files as PNG or JPEG thumbnails.
  const suffix = /\.webp$/i.test(file) ? ".png" : "";
  return {
    title,
    imageUrl: `https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/${PHOTO_WIDTH}px-${encoded}${suffix}`,
    summary: description,
    pageUrl: article
      ? `https://en.wikipedia.org/wiki/${encodeURIComponent(article.replaceAll(" ", "_"))}`
      : `https://www.wikidata.org/wiki/${id}`,
  };
}
