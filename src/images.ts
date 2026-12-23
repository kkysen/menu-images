import { dishKey } from "./dishKey";
import type { Dish } from "./dishes";
import { correctMisread, type DishInfo, type DishList, findClosest, findListed } from "./dishList";
import { loadDishList } from "./loadDishList";
import {
  type Context,
  fallback,
  findCuisine,
  findInContext,
  findSectionKind,
  localName,
} from "./menuContext";
import { isSafeFood, mostRelevant, relevance, type Result } from "./relevance";
import { fetchJson } from "./requests";

type WikipediaPage = {
  title: string;
  index: number;
  thumbnail?: { source: string };
  extract?: string;
  categories?: Category[];
  langlinks?: { title: string }[];
};

type Category = { title: string };

type CommonsPage = {
  title: string;
  index: number;
  imageinfo?: { thumburl?: string; descriptionurl: string }[];
  categories?: Category[];
};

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
  "hot",
  "cold",
  "iced",
  "bottle",
  "bottled",
  "can",
  "draft",
  "assorted",
]);

/** Lookups in progress or done since the app opened, so a dish is never looked up twice at once. */
const cache = new Map<string, Promise<DishInfo | undefined>>();

/** A finished lookup, saved on the phone so a dish seen before shows instantly, even offline. */
type SavedLookup = {
  info?: DishInfo;
  savedAt: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long to keep a found photo. */
const FOUND_TTL_MS = 90 * DAY_MS;
/** How long to keep a miss, after which it's retried, in case a different search now finds one. */
const MISSING_TTL_MS = 7 * DAY_MS;

/** Change this when the search changes, so that what the old one found isn't shown anymore. */
const STORAGE_PREFIX = "dish5:";
const OLD_STORAGE_PREFIXES = ["dish:", "dish2:", "dish3:", "dish4:"];

function storageKey(key: string): string {
  return STORAGE_PREFIX + key;
}

/** Deletes what older versions of the search found. */
export function deleteOldLookups() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (OLD_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage is blocked, so there's nothing saved.
  }
}

/** Gets a saved lookup, or `null` if there's none, it's expired, or storage is unavailable. */
function loadLookup(key: string): SavedLookup | null {
  try {
    const json = localStorage.getItem(storageKey(key));
    if (!json) {
      return null;
    }
    const saved = JSON.parse(json) as SavedLookup;
    const ttl = saved.info ? FOUND_TTL_MS : MISSING_TTL_MS;
    return Date.now() - saved.savedAt < ttl ? saved : null;
  } catch {
    return null;
  }
}

function saveLookup(key: string, info: DishInfo | undefined) {
  const saved: SavedLookup = info ? { info, savedAt: Date.now() } : { savedAt: Date.now() };
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(saved));
  } catch {
    // Storage is full or blocked (e.g. private browsing): the in-memory cache still works.
  }
}

/**
 * Finds a picture of `dish`, without needing an API key or a server.
 * It looks in the app's own list first, which has the names of well-known dishes in every language.
 * For the rest, it tries the Wikipedia article with the dish's name, then a search of Wikipedia,
 * then a photo search on Wikimedia Commons, then both searches again with words like "House" or "Grandma's" left out.
 * If there's still nothing, it's whatever the dish is a kind of, or what it's under on the menu.
 * Results are saved on the phone, since the same dishes come up again and again.
 */
export async function lookUpDish(
  { name: dish, section }: Dish,
  menu: readonly Dish[],
): Promise<DishInfo | undefined> {
  // Without the list, e.g. offline the first time, there's still the search.
  const list = await loadDishList().catch(() => undefined);
  const context: Context = list
    ? {
        kind: section ? findSectionKind(list, section) : undefined,
        cuisine: findCuisine(list, menu),
      }
    : {};
  // The same name can be something else on another menu.
  const key = [dish, context.kind?.title ?? "", context.cuisine ?? ""].join("|").toLowerCase();
  let info = cache.get(key);
  if (!info) {
    const saved = loadLookup(key);
    if (saved) {
      info = Promise.resolve(saved.info);
    } else {
      const lookup = findDish(dish, list, context);
      info = lookup.then(({ info }) => info);
      // Only finished lookups are saved: one with an error is retried next time.
      lookup.then(
        ({ info, finished }) => (finished ? saveLookup(key, info) : cache.delete(key)),
        () => cache.delete(key),
      );
    }
    cache.set(key, info);
  }
  return await info;
}

type Lookup = {
  info: DishInfo | undefined;
  /** Whether all searches worked, so that trying again wouldn't find anything better. */
  finished: boolean;
};

async function findDish(
  asRead: string,
  list: DishList | undefined,
  context: Context,
): Promise<Lookup> {
  const dish = localName(list ? correctMisread(list, asRead) : asRead, context);
  const names = [...new Set([dish, withoutFillerWords(dish)])].filter(Boolean);
  for (const name of names) {
    const listed = list && (findInContext(list, name, context) ?? findListed(list, name));
    if (listed) {
      return { info: listed, finished: true };
    }
  }
  const closest = () => list && fallback(findClosest(list, dish), context);
  try {
    return {
      info: (await searchOnline(dish, names, context.kind?.title)) ?? closest(),
      finished: true,
    };
  } catch (error) {
    const similar = closest();
    if (!similar) {
      throw error;
    }
    return { info: similar, finished: false };
  }
}

const BREWERY = /\b(brewer(y|ies)|brewing|distiller(y|ies))\b/i;

async function searchOnline(
  dish: string,
  names: readonly string[],
  kind: string | undefined,
): Promise<DishInfo | undefined> {
  const language = wikipediaLanguage(dish);
  if (language) {
    return await searchInLanguage(language, dish);
  }
  // "Orion" is many things, but "Orion beer" is only one.
  const ofKind = kind && !dishKey(dish).includes(dishKey(kind)) ? `${dish} ${kind}` : undefined;
  const article = (ofKind && (await findArticle(ofKind))) || (await findArticle(dish));
  // The photo of a brewery is often of a building.
  if (article && !(ofKind && BREWERY.test(article.title))) {
    return article;
  }
  const photo = ofKind && (await searchCommons(ofKind, dish));
  if (photo || article) {
    return photo || article;
  }
  for (const name of names) {
    const info = (await searchWikipedia(name)) ?? (await searchCommons(name));
    if (info) {
      return info;
    }
  }
  return undefined;
}

function withoutFillerWords(dish: string): string {
  return dish
    .split(" ")
    .filter((word) => !FILLER_WORDS.has(word.toLowerCase()))
    .join(" ");
}

type QueryResponse<T> = {
  /** Like that the search is too busy, which still comes with a status of 200. */
  error?: { code: string; info: string };
  query?: {
    pages?: T[];
    normalized?: { from: string; to: string }[];
    redirects?: { from: string; to: string }[];
  };
};

async function queryApi<T>(host: string, params: Record<string, string>) {
  const search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    cllimit: "max",
    clshow: "!hidden",
    ...params,
  });
  const json = (await fetchJson(`https://${host}/w/api.php?${search}`)) as QueryResponse<T>;
  if (json.error) {
    throw new Error(`${host} failed: ${json.error.code}: ${json.error.info}`);
  }
  return json.query;
}

/** Searches for `query`, with the best results first. */
async function searchApi<T extends { index: number }>(
  host: string,
  query: string,
  params: Record<string, string>,
): Promise<T[]> {
  const result = await queryApi<T>(host, {
    generator: "search",
    gsrlimit: "8",
    gsrsearch: query,
    ...params,
  });
  return (result?.pages ?? []).sort((a, b) => a.index - b.index);
}

const ARTICLE_PARAMS = {
  prop: "pageimages|extracts|categories",
  piprop: "thumbnail",
  pithumbsize: "400",
  pilimit: "max",
  exintro: "1",
  explaintext: "1",
  exsentences: "2",
  exlimit: "max",
};

function describeArticle(page: WikipediaPage): Result {
  return {
    title: page.title,
    text: page.extract ?? "",
    categories: categoryNames(page.categories),
  };
}

function articleInfo(page: WikipediaPage): DishInfo | undefined {
  return (
    page.thumbnail && {
      title: page.title,
      imageUrl: page.thumbnail.source,
      summary: page.extract ?? "",
      pageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replaceAll(" ", "_"))}`,
    }
  );
}

function categoryNames(categories: Category[] = []): string[] {
  return categories.map(({ title }) => title.replace(/^Category:/, ""));
}

/** Wikipedia gives descriptions for up to 20 articles at once, and each dish is tried with 2 spellings. */
const DISHES_PER_REQUEST = 10;

type WaitingDish = {
  dish: string;
  resolve: (info: DishInfo | undefined) => void;
  reject: (error: unknown) => void;
};
let waitingDishes: WaitingDish[] = [];

/**
 * Finds the Wikipedia article with exactly this name, or that this name redirects to.
 * The dishes of a menu are asked for together, since Wikipedia only allows so many requests.
 */
function findArticle(dish: string): Promise<DishInfo | undefined> {
  return new Promise((resolve, reject) => {
    if (waitingDishes.length === 0) {
      setTimeout(() => {
        const dishes = waitingDishes;
        waitingDishes = [];
        for (let i = 0; i < dishes.length; i += DISHES_PER_REQUEST) {
          void findArticles(dishes.slice(i, i + DISHES_PER_REQUEST));
        }
      });
    }
    waitingDishes.push({ dish, resolve, reject });
  });
}

async function findArticles(dishes: WaitingDish[]) {
  try {
    const titles = dishes.map(({ dish }) => titleSpellings(dish));
    const result = await queryApi<WikipediaPage>("en.wikipedia.org", {
      titles: [...new Set(titles.flat())].join("|"),
      redirects: "1",
      ...ARTICLE_PARAMS,
    });
    const renamed = new Map(
      [...(result?.normalized ?? []), ...(result?.redirects ?? [])].map(({ from, to }) => [
        from,
        to,
      ]),
    );
    const pages = new Map((result?.pages ?? []).map((page) => [page.title, page]));
    dishes.forEach(({ resolve }, i) => {
      const found = (titles[i] ?? [])
        .map((title) => {
          const normalized = renamed.get(title) ?? title;
          return pages.get(renamed.get(normalized) ?? normalized);
        })
        .find((page) => page?.thumbnail && isSafeFood(describeArticle(page)));
      resolve(found && articleInfo(found));
    });
  } catch (error) {
    for (const { reject } of dishes) {
      reject(error);
    }
  }
}

/** Titles start with a capital letter, and then only proper names do: "Pad Thai", but "Miso soup". */
function titleSpellings(dish: string): string[] {
  // These can't be in titles.
  const lower = dish
    .toLowerCase()
    .replace(/[#<>[\]{}|_]/g, " ")
    .trim();
  const sentence = lower.replace(/^./u, (letter) => letter.toUpperCase());
  const capitalized = lower.replace(/(?<=^|[\s-])./gu, (letter) => letter.toUpperCase());
  return [capitalized, sentence].filter(Boolean);
}

async function searchWikipedia(name: string): Promise<DishInfo | undefined> {
  const pages = await searchApi<WikipediaPage>("en.wikipedia.org", `${name} food`, ARTICLE_PARAMS);
  const page = mostRelevant(
    name,
    pages.filter((page) => page.thumbnail),
    describeArticle,
  );
  return page && articleInfo(page);
}

/** The Wikipedia that has the most about dishes in each script. */
const WIKIPEDIAS: readonly [script: RegExp, language: string][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "ja"],
  [/\p{Script=Han}/u, "zh"],
  [/\p{Script=Hangul}/u, "ko"],
  [/\p{Script=Thai}/u, "th"],
  [/\p{Script=Cyrillic}/u, "ru"],
  [/\p{Script=Arabic}/u, "ar"],
  [/\p{Script=Devanagari}/u, "hi"],
  [/\p{Script=Greek}/u, "el"],
  [/\p{Script=Tamil}/u, "ta"],
  [/\p{Script=Telugu}/u, "te"],
];

function wikipediaLanguage(name: string): string | undefined {
  return WIKIPEDIAS.find(([script]) => script.test(name))?.[1];
}

/**
 * Finds the article about `name` in the Wikipedia in `language`, then the same one in English,
 * where it's known whether it's safe and about food.
 */
async function searchInLanguage(language: string, name: string): Promise<DishInfo | undefined> {
  const pages = await searchApi<WikipediaPage>(`${language}.wikipedia.org`, name, {
    prop: "langlinks",
    lllang: "en",
    lllimit: "max",
  });
  const key = dishKey(name);
  const page = pages.find(({ title, langlinks }) => {
    const titleKey = dishKey(title);
    return langlinks?.length && (titleKey.includes(key) || key.includes(titleKey));
  });
  const english = page?.langlinks?.[0]?.title;
  const info = english ? await findArticle(english) : undefined;
  return page && info && dishKey(page.title) !== key ? { ...info, similar: true } : info;
}

function describePhoto({ title, categories }: CommonsPage): Result {
  return { title, text: "", categories: categoryNames(categories) };
}

/** Searches for photos of `name`, which have to mention `required`, if that's only a part of it. */
async function searchCommons(name: string, required = name): Promise<DishInfo | undefined> {
  const pages = await searchApi<CommonsPage>(
    "commons.wikimedia.org",
    `${name} food filetype:bitmap`,
    {
      gsrnamespace: "6", // files
      prop: "imageinfo|categories",
      iiprop: "url",
      iiurlwidth: "400",
    },
  );
  const page = mostRelevant(
    name,
    pages.filter(
      (page) => page.imageinfo?.[0]?.thumburl && relevance(required, describePhoto(page)) >= 0.5,
    ),
    describePhoto,
  );
  const image = page?.imageinfo?.[0];
  if (!page || !image?.thumburl) {
    return undefined;
  }
  return {
    title: name,
    imageUrl: image.thumburl,
    summary: `Photo from Wikimedia Commons: ${page.title.replace(/^File:|\.\w+$/g, "")}`,
    pageUrl: image.descriptionurl,
  };
}
