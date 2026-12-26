import { dishKey } from "./dishKey";
import type { Dish } from "./dishes";
import type { DishInfo } from "./dishList";
import { splitAlphabets } from "./languages";
import type { Lookup, MatchReply } from "./matchWorker";
import { type Match, matchMenu, type Search } from "./matches";
import { localPhoto } from "./photoCatalog";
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

let matcher: Worker | undefined;
let nextRequest = 0;
const pending = new Map<number, (matches: Match[] | undefined) => void>();

/** Starts preparing the catalog while the text reader works. */
export function prepareMatches() {
  if (matcher) {
    return;
  }
  try {
    matcher = new Worker(new URL("./matchWorker.ts", import.meta.url), { type: "module" });
    matcher.addEventListener("message", ({ data }: MessageEvent<MatchReply>) => {
      pending.get(data.id)?.(data.matches);
      pending.delete(data.id);
    });
    matcher.addEventListener("error", () => {
      matcher?.terminate();
      matcher = undefined;
      for (const finish of pending.values()) {
        finish(undefined);
      }
      pending.clear();
    });
  } catch {
    // Search is still available when the browser can't start another worker.
  }
}

/** One message per menu. Text locations stay associated with the original order. */
export async function matchDishes(menu: readonly Dish[]): Promise<Match[]> {
  // With a name in another language too, both are needed to tell which dish it is.
  const local = menu.map((dish) =>
    dish.translation || splitAlphabets(dish.name).length > 1 ? undefined : localPhoto(dish.name),
  );
  if (local.every(Boolean)) {
    return matchMenu(menu).map((match, i) => ({ ...match, info: local[i] }));
  }
  prepareMatches();
  const worker = matcher;
  const matches =
    worker &&
    (await new Promise<Match[] | undefined>((resolve) => {
      const id = nextRequest++;
      pending.set(id, resolve);
      worker.postMessage({ id, menu } satisfies Lookup);
    }));
  return (matches ?? matchMenu(menu)).map((match, i) => {
    const hit = match.info;
    const offline = hit && localPhoto(hit.title);
    const info = local[i] ?? (offline && { ...offline, similar: !!hit?.similar }) ?? hit;
    return { ...match, info };
  });
}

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
const STORAGE_PREFIX = "dish7:";
const OLD_STORAGE_PREFIXES = ["dish:", "dish2:", "dish3:", "dish4:", "dish5:", "dish6:"];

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

/** A failed or cancelled search never becomes a cached miss. */
export async function refineMatch(
  match: Match,
  signal: AbortSignal,
): Promise<DishInfo | undefined> {
  const { searches, kind, cuisine, info } = match;
  if (info && !info.similar) {
    return info;
  }
  const queries = searches.map(({ query }) => query);
  const key = [...queries, kind ?? "", cuisine ?? ""].join("|").toLowerCase();
  const saved = loadLookup(key);
  if (saved) {
    return saved.info ?? info;
  }
  if (!navigator.onLine || signal.aborted) {
    return info;
  }
  try {
    const result = await searchLanguages(signal, searches, kind);
    if (!signal.aborted) {
      saveLookup(key, result);
    }
    return result ?? info;
  } catch {
    return info;
  }
}

/** Searches for each of a dish's names until one is found exactly. */
async function searchLanguages(
  signal: AbortSignal,
  searches: readonly Search[],
  kind: string | undefined,
): Promise<DishInfo | undefined> {
  let similar: DishInfo | undefined;
  for (const { query, names } of searches) {
    const info = await searchOnline(signal, query, names, kind);
    if (info && !info.similar) {
      return info;
    }
    similar ??= info;
  }
  return similar;
}

const BREWERY = /\b(brewer(y|ies)|brewing|distiller(y|ies))\b/i;

async function searchOnline(
  signal: AbortSignal,
  dish: string,
  names: readonly string[],
  kind: string | undefined,
): Promise<DishInfo | undefined> {
  const language = wikipediaLanguage(dish);
  if (language) {
    return await searchInLanguage(signal, language, dish);
  }
  // "Orion" is many things, but "Orion beer" is only one.
  const ofKind = kind && !dishKey(dish).includes(dishKey(kind)) ? `${dish} ${kind}` : undefined;
  const article =
    (ofKind && (await findArticle(signal, ofKind))) || (await findArticle(signal, dish));
  // The photo of a brewery is often of a building.
  if (article && !(ofKind && BREWERY.test(article.title))) {
    return article;
  }
  const photo = ofKind && (await searchCommons(signal, ofKind, dish));
  if (photo || article) {
    return photo || article;
  }
  for (const name of names) {
    const info = (await searchWikipedia(signal, name)) ?? (await searchCommons(signal, name));
    if (info) {
      return info;
    }
  }
  return undefined;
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

async function queryApi<T>(signal: AbortSignal, host: string, params: Record<string, string>) {
  const search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    cllimit: "max",
    clshow: "!hidden",
    ...params,
  });
  const json = (await fetchJson(`https://${host}/w/api.php?${search}`, signal)) as QueryResponse<T>;
  if (json.error) {
    throw new Error(`${host} failed: ${json.error.code}: ${json.error.info}`);
  }
  return json.query;
}

/** Searches for `query`, with the best results first. */
async function searchApi<T extends { index: number }>(
  signal: AbortSignal,
  host: string,
  query: string,
  params: Record<string, string>,
): Promise<T[]> {
  const result = await queryApi<T>(signal, host, {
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
const batches = new WeakMap<AbortSignal, WaitingDish[]>();

/**
 * Finds the Wikipedia article with exactly this name, or that this name redirects to.
 * The dishes of a menu are asked for together, since Wikipedia only allows so many requests.
 */
function findArticle(signal: AbortSignal, dish: string): Promise<DishInfo | undefined> {
  return new Promise((resolve, reject) => {
    let waitingDishes = batches.get(signal);
    if (!waitingDishes) {
      waitingDishes = [];
      batches.set(signal, waitingDishes);
      setTimeout(() => {
        const dishes = batches.get(signal) ?? [];
        batches.delete(signal);
        for (let i = 0; i < dishes.length; i += DISHES_PER_REQUEST) {
          void findArticles(signal, dishes.slice(i, i + DISHES_PER_REQUEST));
        }
      });
    }
    waitingDishes.push({ dish, resolve, reject });
  });
}

async function findArticles(signal: AbortSignal, dishes: WaitingDish[]) {
  try {
    const titles = dishes.map(({ dish }) => titleSpellings(dish));
    const result = await queryApi<WikipediaPage>(signal, "en.wikipedia.org", {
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

async function searchWikipedia(signal: AbortSignal, name: string): Promise<DishInfo | undefined> {
  const pages = await searchApi<WikipediaPage>(
    signal,
    "en.wikipedia.org",
    `${name} food`,
    ARTICLE_PARAMS,
  );
  const page = mostRelevant(
    name,
    pages.filter((page) => page.thumbnail),
    describeArticle,
  );
  const info = page && articleInfo(page);
  return page && info && relevance(name, describeArticle(page)) < 1
    ? { ...info, similar: true }
    : info;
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
async function searchInLanguage(
  signal: AbortSignal,
  language: string,
  name: string,
): Promise<DishInfo | undefined> {
  const pages = await searchApi<WikipediaPage>(signal, `${language}.wikipedia.org`, name, {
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
  const info = english ? await findArticle(signal, english) : undefined;
  return page && info && dishKey(page.title) !== key ? { ...info, similar: true } : info;
}

function describePhoto({ title, categories }: CommonsPage): Result {
  return { title, text: "", categories: categoryNames(categories) };
}

/** Searches for photos of `name`, which have to mention `required`, if that's only a part of it. */
async function searchCommons(
  signal: AbortSignal,
  name: string,
  required = name,
): Promise<DishInfo | undefined> {
  const pages = await searchApi<CommonsPage>(
    signal,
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
    similar: relevance(name, describePhoto(page)) < 1,
    imageUrl: image.thumburl,
    summary: `Photo from Wikimedia Commons: ${page.title.replace(/^File:|\.\w+$/g, "")}`,
    pageUrl: image.descriptionurl,
  };
}
