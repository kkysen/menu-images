import { isSafeFood, mostRelevant, type Result } from "./relevance";
import { fetchJson } from "./requests";

/** A picture and short description for a dish. */
export type DishInfo = {
  title: string;
  imageUrl: string;
  summary: string;
  pageUrl: string;
};

type WikipediaPage = {
  title: string;
  index: number;
  thumbnail?: { source: string };
  extract?: string;
  categories?: Category[];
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
const STORAGE_PREFIX = "dish2:";
const OLD_STORAGE_PREFIXES = ["dish:"];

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
 * It tries the Wikipedia article with the dish's name first, which has a good photo and description
 * for well-known dishes, then a search of Wikipedia, then a photo search on Wikimedia Commons,
 * then both searches again with words like "House" or "Grandma's" left out of the name.
 * Results are saved on the phone, since the same dishes come up again and again.
 */
export function lookUpDish(dish: string): Promise<DishInfo | undefined> {
  const key = dish.toLowerCase();
  let info = cache.get(key);
  if (!info) {
    const saved = loadLookup(key);
    if (saved) {
      info = Promise.resolve(saved.info);
    } else {
      info = findDish(dish);
      // Only finished lookups are saved: a network error is retried next time.
      info.then(
        (found) => saveLookup(key, found),
        () => cache.delete(key),
      );
    }
    cache.set(key, info);
  }
  return info;
}

async function findDish(dish: string): Promise<DishInfo | undefined> {
  const article = await findArticle(dish);
  if (article) {
    return article;
  }
  for (const name of new Set([dish, withoutFillerWords(dish)])) {
    if (!name) {
      continue;
    }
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

async function searchCommons(name: string): Promise<DishInfo | undefined> {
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
    pages.filter((page) => page.imageinfo?.[0]?.thumburl),
    ({ title, categories }) => ({ title, text: "", categories: categoryNames(categories) }),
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
