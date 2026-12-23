// Makes `data/dishes.tsv`, the list of foods and drinks with photos that the app looks dishes up in.
// They're from Wikidata, whose data is in the public domain (CC0).
// Each line is a dish, the best known first; `src/dishList.ts` reads it.
// This takes a few minutes, and the list rarely changes, so it's committed instead of made for each build.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dishKey } from "../src/dishKey.ts";
import { UNSAFE } from "../src/relevance.ts";

const root = join(import.meta.dir, "..");
/** What Wikidata answered, so that running this again only asks for what's missing. */
const answers = join(root, ".scratch/dishes");
const output = join(root, "data/dishes.tsv");

/** Wikidata's items for food, which drinks and dishes are kinds of too. */
const FOOD = "Q2095";
const ITEMS_PER_QUERY = 300;
const MAX_ATTEMPTS = 6;

/** Things that count as food in Wikidata, but that no menu has, or that nobody wants to see on one. */
const NOT_ON_MENUS =
  /\b(human|cannibal\w*|breast ?milk|infant formula|(pet|dog|cat|animal) (food|feed)|(dog|cat|bat) meat|bosintang|phallus|fodder|hay|silage|tobacco|cigar\w*|cannabis|hashish|testicles?|medication|logo)\b/i;
/** Names in the alphabets that the app reads, except for a few letters that could be any word. */
const READABLE =
  /^(?!.{1,2}$)[\p{Script=Latin}\p{N}]+$|^(?!.$)[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Hangul}\p{Script=Thai}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Greek}\p{Script=Tamil}\p{Script=Telugu}\p{M}\p{Script=Latin}\p{N}]+$/u;
/** Kinds of things that are more often in a dish than one themselves. */
const INGREDIENT =
  /^(food ingredient|fruit|edible fruit|taxon|cultivar|condiment|sauce|spice|herb|seed|nut|berry|citrus fruit|vegetable|(root|leaf) vegetable|pickle|meat|pork|beef|cut of .*|offal|seafood|fish|.* as food|.* paste|.*mushroom|cheese|.* cheese|kamaboko|soy food|agricultural product|useful plant|organisms known by a particular common name)$/i;
/** What Wikimedia can make thumbnails of as they are. */
const PHOTO = /\.(jpe?g|png|webp)$/i;

type Row = Record<string, string>;
type Bindings = { results: { bindings: Record<string, { value: string }>[] } };

async function query(name: string, sparql: string): Promise<Row[]> {
  const path = join(answers, `${name}.json`);
  if (existsSync(path)) {
    return JSON.parse(readFileSync(path, "utf8")) as Row[];
  }
  for (let attempt = 1; ; attempt++) {
    const response = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: {
        // Wikidata refuses the default one.
        "User-Agent": "dish-list/1.0",
        Accept: "application/sparql-results+json",
      },
      body: new URLSearchParams({ query: sparql }),
    });
    const text = await response.text();
    if (response.ok) {
      try {
        const { results } = JSON.parse(text) as Bindings;
        const rows = results.bindings.map((binding) =>
          Object.fromEntries(Object.entries(binding).map(([key, { value }]) => [key, value])),
        );
        writeFileSync(path, JSON.stringify(rows));
        return rows;
      } catch {
        // It ran out of time in the middle of its answer.
      }
    }
    if (attempt >= MAX_ATTEMPTS) {
      throw new Error(`Wikidata's answer for ${name} failed: ${response.status}`);
    }
    const wait = Number(response.headers.get("Retry-After")) || 5 * attempt;
    console.log(`${name}: ${response.status}, trying again in ${wait} s`);
    await Bun.sleep(wait * 1000);
  }
}

/** The name of a photo on Wikimedia Commons, after the 2 digits that its address starts with. */
function photoPath(url: string): string {
  const file = decodeURIComponent(url.replace(/^.*\/Special:FilePath\//, "")).replaceAll(" ", "_");
  return `${createHash("md5").update(file).digest("hex").slice(0, 2)}/${file}`;
}

type Item = {
  id: string;
  photo: string;
  /** How many Wikipedias have an article about it. */
  links: number;
  title?: string;
  description?: string;
  /** The title of its article in the English Wikipedia. */
  article?: string;
  kinds: string[];
  /** Its main name in each language. */
  names: string[];
  aliases: string[];
  englishAliases: string[];
};

mkdirSync(answers, { recursive: true });

const found = await query(
  "foods",
  `SELECT ?item (SAMPLE(?image) AS ?photo) (SAMPLE(?count) AS ?links) WHERE {
    ?item (wdt:P31|wdt:P279)/wdt:P279* wd:${FOOD}; wdt:P18 ?image; wikibase:sitelinks ?count.
  } GROUP BY ?item`,
);
const items = new Map(
  found.map(({ item = "", photo = "", links = "0" }): [string, Item] => {
    const id = item.replace(/^.*\//, "");
    return [
      id,
      {
        id,
        photo: photoPath(photo),
        links: Number(links),
        kinds: [],
        names: [],
        aliases: [],
        englishAliases: [],
      },
    ];
  }),
);
console.log(`${items.size} foods and drinks with photos`);

// In order, so that the same queries have the same answers.
const ids = [...items.keys()].sort();
for (let start = 0; start < ids.length; start += ITEMS_PER_QUERY) {
  const some = ids.slice(start, start + ITEMS_PER_QUERY);
  const rows = await query(
    `texts-${start}`,
    `SELECT DISTINCT ?item ?type ?text WHERE {
      VALUES ?item { ${some.map((id) => `wd:${id}`).join(" ")} }
      { ?item rdfs:label ?value. BIND("name" AS ?type) }
      UNION { ?item skos:altLabel ?value. BIND("alias" AS ?type) }
      UNION { ?item skos:altLabel ?value. FILTER(LANG(?value) = "en") BIND("englishAlias" AS ?type) }
      UNION { ?item rdfs:label ?value. FILTER(LANG(?value) = "en") BIND("title" AS ?type) }
      UNION { ?item schema:description ?value. FILTER(LANG(?value) = "en") BIND("description" AS ?type) }
      UNION { ?item (wdt:P31|wdt:P279)/rdfs:label ?value. FILTER(LANG(?value) = "en") BIND("kind" AS ?type) }
      UNION {
        ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?value.
        BIND("article" AS ?type)
      }
      BIND(STR(?value) AS ?text)
    }`,
  );
  for (const { item = "", type, text = "" } of rows) {
    const entry = items.get(item.replace(/^.*\//, ""));
    const clean = text.replace(/\s+/g, " ").trim();
    if (!entry || !clean) {
      continue;
    }
    if (type === "name") {
      entry.names.push(clean);
    } else if (type === "alias") {
      entry.aliases.push(clean);
    } else if (type === "englishAlias") {
      entry.englishAliases.push(clean);
    } else if (type === "kind") {
      entry.kinds.push(clean);
    } else if (type === "title" || type === "description" || type === "article") {
      entry[type] = clean;
    }
  }
  console.log(`${Math.min(start + ITEMS_PER_QUERY, ids.length)} of ${ids.length}`);
}

const dishes = [...items.values()]
  .filter(({ title, description, article, photo, kinds, englishAliases }) => {
    // Not its kinds and description, since even tofu is a kind of "human food".
    const main = [title, article, photo].join(" ; ");
    const all = [main, description, ...kinds, ...englishAliases].join(" ; ");
    return PHOTO.test(photo) && !NOT_ON_MENUS.test(main) && !UNSAFE.test(all);
  })
  .sort((a, b) => b.links - a.links || a.id.localeCompare(b.id));

/** The dish that each name is for: the best known one, but main names and English ones come first. */
const owners = new Map<string, string>();
const namesOf = new Map(dishes.map(({ id }) => [id, { english: [], other: [] } as Names]));
type Names = { english: string[]; other: string[] };

function claim(language: keyof Names, texts: (dish: Item) => readonly (string | undefined)[]) {
  for (const dish of dishes) {
    for (const text of texts(dish)) {
      const key = dishKey(text ?? "");
      if (READABLE.test(key) && !owners.has(key)) {
        owners.set(key, dish.id);
        namesOf.get(dish.id)?.[language].push(key);
      }
    }
  }
}

claim("english", ({ title }) => [title]);
claim("english", ({ article }) => [article?.replace(/ \(.*\)$/, "")]);
claim("english", ({ englishAliases }) => englishAliases);
claim("other", ({ names }) => names);
claim("other", ({ aliases }) => aliases);

const lines = dishes.flatMap(({ id, photo, links, title, description, article, names, kinds }) => {
  const { english, other } = namesOf.get(id) ?? { english: [], other: [] };
  // Brands often only have a name that's for all languages, which isn't marked as English.
  const latin = names.find((text) => /^[\p{Script=Latin}\P{L}]+$/u.test(text));
  const name = title ?? article ?? latin ?? names[0];
  if (!name || english.length + other.length === 0) {
    return [];
  }
  const link = article === name ? "=" : (article ?? "");
  const type = kinds.some((kind) => INGREDIENT.test(kind)) ? "i" : "";
  // An empty field separates the English names from the rest.
  return [
    [id, name, photo, links, link, description ?? "", type, ...english, "", ...other].join("\t"),
  ];
});
writeFileSync(output, `${lines.join("\n")}\n`);
console.log(`${lines.length} dishes with ${owners.size} names`);
