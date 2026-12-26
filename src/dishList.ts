import { dishKey, dishWords, expandLigatures } from "./dishKey";
import { menuPhoto } from "./photoCatalog";

/** A picture and short description for a dish. */
export type DishInfo = {
  title: string;
  imageUrl: string;
  summary: string;
  pageUrl: string;
  /** Whether it's only something like the dish, since nothing had its whole name. */
  similar?: boolean;
  /** Whether it's more often in a dish than one itself, like miso. */
  isIngredient?: boolean;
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
  isIngredient: boolean;
};

export type DishList = {
  /** Every name of every dish, in every language. */
  names: ReadonlyMap<string, ListedDish>;
  /** The names that are safe to look for in part of a longer one: a "bun" is coffee in some languages. */
  english: ReadonlySet<string>;
  /** English names by what they look like when they're misread, which is found with `looks`. */
  byLooks: ReadonlyMap<string, string>;
  /** The most widely documented dish for a description such as "Japanese fish cake". */
  descriptions: ReadonlyMap<string, ListedDish>;
  /** Possible longer names for a brand, indexed by the first word of the title. */
  titles: ReadonlyMap<string, readonly ListedDish[]>;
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
  const byLooks = new Map<string, string>();
  const descriptions = new Map<string, ListedDish>();
  const titles = new Map<string, ListedDish[]>();
  for (const line of text.split("\n")) {
    const [id, title, photo, links, article, description = "", type, ...keys] = line.split("\t");
    if (!id || !title || !photo || /^(?:vegetarianism|veganism|diet|dietary fiber)$/i.test(title)) {
      continue;
    }
    const dish = {
      id,
      title,
      photo,
      links: Number(links),
      article: article === "=" ? title : (article ?? ""),
      description,
      isIngredient: type === "i",
    };
    // Index each row once, before expanding it into its many translations.
    // Rows are ordered by popularity.
    if (description) {
      const key = dishKey(description);
      if (!descriptions.has(key)) {
        descriptions.set(key, dish);
      }
      const first = dishWords(title)[0];
      if (first && keys[0]) {
        const group = titles.get(first);
        if (group) {
          group.push(dish);
        } else {
          titles.set(first, [dish]);
        }
      }
    }
    let isEnglish = true;
    for (const raw of keys) {
      if (!raw) {
        isEnglish = false;
        continue;
      }
      const key = expandLigatures(raw);
      // Folding a ligature can merge aliases that were separate when the catalog was made.
      if (names.has(key)) continue;
      names.set(key, dish);
      if (isEnglish) {
        english.add(key);
        // The best known one, which comes first.
        const shape = looks(key);
        if (!byLooks.has(shape)) {
          byLooks.set(shape, key);
        }
      }
    }
  }
  return { names, english, byLooks, descriptions, titles };
}

/** Makes letters that are easily mistaken for each other the same. */
function looks(word: string): string {
  return word.replace(/[il1]/g, "l").replaceAll("0", "o").replaceAll("rn", "m");
}

/** Shorter words than this are too often another word when a letter is changed. */
const MIN_CORRECTED = 5;

/** Replaces words that aren't any food, but look just like one, like "Noodie". */
export function correctMisread({ names, byLooks }: DishList, name: string): string {
  return name.replace(/[A-Za-z01]+/g, (word) => {
    const key = dishKey(word);
    const correct = byLooks.get(looks(key));
    return !correct || key.length < MIN_CORRECTED || names.has(key) ? word : correct;
  });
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

/**
 * Finds the best known dish that's described as just `name` from `cuisine`, like "Japanese fish cake",
 * unless `name` itself is better known: noodles are just noodles.
 */
export function findDescribed(
  { names, descriptions }: DishList,
  cuisine: string,
  name: string,
): DishInfo | undefined {
  const description = `${cuisine} ${name}`;
  const key = dishKey(description);
  const known = names.get(dishKey(name))?.links ?? 0;
  const dish = descriptions.get(key);
  return dish && dish.links > known && dish.description.length < 2 * description.length
    ? dishInfo(dish)
    : undefined;
}

/** Finds the best known dish whose name starts with `name` and that's a `kind`, like the beer Asahi Super Dry. */
export function findKind({ titles }: DishList, name: string, kind: string): DishInfo | undefined {
  const words = dishWords(name);
  const start = `${words.join(" ")} `;
  const kindWords = ` ${dishWords(kind).join(" ")} `;
  for (const dish of titles.get(words[0] ?? "") ?? []) {
    if (
      dishWords(dish.title).join(" ").startsWith(start) &&
      ` ${dishWords(dish.description).join(" ")} `.includes(kindWords)
    ) {
      return { ...dishInfo(dish), similar: true };
    }
  }
  return undefined;
}

/** Common menu names that collide with unrelated aliases in Wikidata. */
const MENU_NAMES = new Map([
  ["fish", "fishasfood"],
  ["shake", "milkshake"],
  ["coke", "cocacola"],
  ["prawnchip", "prawncracker"],
  ["murghtandoori", "tandoorimurgh"],
  ["chillychicken", "chillichicken"],
  ["chilichicken", "chillichicken"],
  ["sweetsourchicken", "sweetandsourchicken"],
  ["chillipaneer", "paneerchilli"],
  ["chilipaneer", "paneerchilli"],
  ["chillypaneer", "paneerchilli"],
  ["chickenbuttermasala", "butterchicken"],
  ["daltarka", "daltadka"],
  ["tarkadal", "daltadka"],
  ["tadkadal", "daltadka"],
  ["fingerfish", "fishfinger"],
  ["nem", "chagio"],
  ["plainyogurt", "yogurt"],
  // What English menus call Chinese dishes, which the catalog mostly only has by their Chinese names.
  ["soupdumpling", "xiaolongbao"],
  ["porksoupdumpling", "xiaolongbao"],
  ["steamedsoupdumpling", "xiaolongbao"],
  ["juicybun", "xiaolongbao"],
  ["steamedjuicybun", "xiaolongbao"],
  ["panfriedbun", "生煎包"],
  ["panfriedporkbun", "生煎包"],
  ["panfriedsoupdumpling", "生煎包"],
  ["shrimpdumpling", "虾饺"],
  ["crystalshrimpdumpling", "虾饺"],
  ["porkdumpling", "水饺"],
  ["boileddumpling", "水饺"],
  ["panfrieddumpling", "锅贴"],
  ["煎饺", "锅贴"],
  ["煎餃", "锅贴"],
  ["bbqporkbun", "叉烧包"],
  ["roastporkbun", "叉烧包"],
  ["steamedbbqporkbun", "叉烧包"],
  ["sesameball", "煎堆"],
  // `dishKey` drops the "s" of "lotus" too.
  ["stickyriceinlotuleaf", "糯米鸡"],
  ["steamedbun", "mantou"],
  ["馒头", "mantou"],
  ["饅頭", "mantou"],
  ["chinesehamburger", "肉夹馍"],
  ["braisedporkbelly", "红烧肉"],
  ["fishwithpickledcabbage", "酸菜鱼"],
  ["eggplantwithgarlicsauce", "鱼香茄子"],
  ["singaporenoodle", "星洲炒米"],
  ["singaporericenoodle", "星洲炒米"],
  ["crossingbridgenoodle", "过桥米线"],
  ["drypot", "麻辣香锅"],
  ["tomatoandegg", "番茄炒蛋"],
  ["มัสมั่น", "massamancurry"],
  ["మసాలాదోశ", "masaladosa"],
  ["పెసరట్టు", "pesarattu"],
]);

/** A useful visual reference when the exact preparation is missing from the catalog.
 * Keep the original query for online search and label every one as similar.
 */
const RELATED = new Map([
  ["paneermasala", "paneertikkamasala"],
  ["sukhealoo", "potatocurry"],
  ["sukhialoo", "potatocurry"],
  ["beignetauxcrevette", "friedshrimp"],
  ["pouletcroustillant", "friedchicken"],
  ["gamba", "shrimpasfood"],
  ["salade", "salad"],
  ["meuniere", "solemeuniere"],
  ["burgersteak", "hamburgsteak"],
  ["hamburgersteak", "hamburgsteak"],
]);

function relatedKey(part: string, name: string): string | undefined {
  // Preserve the distinction between Vietnamese rice noodles and bread.
  if (part === "bun" && /bún/iu.test(name.normalize("NFC"))) return "ricevermicelli";
  return RELATED.get(part);
}

/** Finds the dish with exactly this name, apart from accents, spaces, and plurals. */
export function findListed({ names }: DishList, name: string): DishInfo | undefined {
  const key = dishKey(name);
  const photo = menuPhoto(name, key);
  if (photo) return photo;
  if (relatedKey(key, name)) return undefined;
  const dish = names.get(MENU_NAMES.get(key) ?? key);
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
  // "Jun-Gin" isn't a kind of gin.
  const hyphenated = new Set(
    [...name.matchAll(/(?<=\p{L}-)\p{L}+/gu)].flatMap(([word]) => dishWords(word)),
  );
  for (let count = words.length; count > 0; count--) {
    const last = words.length - count;
    for (let start = last; start >= (onlyAtEnd ? last : 0); start--) {
      if (start > 0 && hyphenated.has(words[start] ?? "")) {
        continue;
      }
      const part = words.slice(start, start + count).join("");
      const photo = menuPhoto(name, part);
      if (photo) return { ...photo, similar: true };
      const alias = relatedKey(part, name) ?? MENU_NAMES.get(part);
      const dish = names.get(alias ?? part);
      if (dish && alias) return { ...dishInfo(dish), similar: true };
      const known = english.has(part)
        ? !SHAPES.has(part)
        : // Several words together are rarely another language's name by chance: "Chu-Hi" is chuhai.
          (count > 1 && part.length >= MIN_OTHER_NAME) || !/^[\p{Script=Latin}\p{N}]+$/u.test(part);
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

type Groups = Map<number, string[]>;
const corrections = new WeakMap<DishList, { starts: Groups; ends: Groups }>();

/** Only build these indexes when a menu actually needs spelling correction. */
function correctionIndex(list: DishList) {
  const saved = corrections.get(list);
  if (saved) return saved;
  const starts: Groups = new Map();
  const ends: Groups = new Map();
  function index(groups: Groups, letter: number, key: string) {
    const group = groups.get(letter);
    if (group) group.push(key);
    else groups.set(letter, [key]);
  }
  for (const [key, dish] of list.names) {
    if (dish.links < MIN_LINKS || key.length < MIN_MISREAD_UNSPACED - 1) continue;
    index(starts, key.charCodeAt(0), key);
    index(ends, key.charCodeAt(key.length - 1), key);
  }
  const groups = { starts, ends };
  corrections.set(list, groups);
  return groups;
}

/** Finds the best known dish whose name is one letter off, for when the text was misread. */
function findMisread(list: DishList, name: string): DishInfo | undefined {
  const key = dishKey(name);
  if (
    RARELY_MISREAD.test(key) ||
    key.length < (isUnspaced(key) ? MIN_MISREAD_UNSPACED : MIN_MISREAD)
  ) {
    return undefined;
  }
  let best: ListedDish | undefined;
  const { starts, ends } = correctionIndex(list);
  // One substitution, insertion, or deletion leaves at least one end intact.
  for (const group of [starts.get(key.charCodeAt(0)), ends.get(key.charCodeAt(key.length - 1))]) {
    for (const other of group ?? []) {
      if (!isOneLetterOff(key, other)) continue;
      const dish = list.names.get(other);
      if (dish && dish.links > (best?.links ?? 0)) best = dish;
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
  // On a menu "with" usually introduces toppings or a side, as in "Bagel with Cream Cheese".
  const beforeSauce = main.split(/\s+(?:with|w\/|al|alla|alle|au|aux|con|avec|in)\s+/i, 1)[0];
  const whole = relatedKey(dishKey(main), main);
  const related = whole && dishes.names.get(whole);
  if (related) return { ...dishInfo(related), similar: true };
  if (beforeSauce && beforeSauce !== main) {
    const dish = findSimilar(dishes, beforeSauce, true);
    if (dish && (!dish.isIngredient || /\b(fish|chicken|prawns?|shrimp)\b/i.test(beforeSauce))) {
      return dish;
    }
  }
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

function dishInfo({ id, title, photo, article, description, isIngredient }: ListedDish): DishInfo {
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
    ...(isIngredient && { isIngredient }),
  };
}
