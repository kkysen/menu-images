import { alphabetOf, splitAlphabets } from "./languages";
import type { TextLine } from "./textBoxes";

/** Common menu words that are section headers or boilerplate, not dishes. */
const NON_DISHES = new Set([
  "menu",
  "à la carte",
  "a la carte",
  "ala carte",
  "les entrées",
  "les plats",
  "plat du jour",
  "flat breads",
  "appetizers",
  "appetizer",
  "starters",
  "starter",
  "entrees",
  "entree",
  "mains",
  "main courses",
  "soups",
  "soup",
  "salads",
  "salad",
  "sides",
  "side dishes",
  "desserts",
  "dessert",
  "drinks",
  "beverages",
  "breakfast",
  "lunch",
  "dinner",
  "specials",
  "small plates",
  "large plates",
  "sandwiches",
  "pasta",
  "cocktails",
  "wine",
  "wines",
  "beer",
  "beers",
  "kids",
  "kids menu",
  "add",
  "add ons",
  "add-ons",
  "extras",
  "gluten free",
  "vegetarian",
  "vegan",
  "spicy",
  "菜单",
  "菜單",
  "お品書き",
  "メニュー",
  "飲み物",
  "ドリンク",
  "デザート",
  "ランチ",
  "定食",
  "饮料",
  "飲料",
  "甜品",
  "主食",
  "凉菜",
  "热菜",
  "메뉴",
  "음료",
  "식사",
  "เมนู",
  "เครื่องดื่ม",
  "меню",
  "салаты",
  "супы",
  "напитки",
  "десерты",
  "закуски",
  "горячие блюда",
  "قائمة الطعام",
  "المشروبات",
  "مشروبات",
  "الحلويات",
  "मेनू",
  "μενού",
  "ορεκτικά",
  "σαλάτες",
  "ποτά",
  "επιδόρπια",
]);

const CURRENCY = String.raw`(?:\p{Sc}|元|円|圆|圓|원|บาท|руб\.?|р\.|грн\.?|ر\.س|د\.إ|ج\.م|ريال|रु\.?|Rs\.?)`;
const AMOUNT = String.raw`(?:\p{Nd}+(?:[.,-]\p{Nd}+)*|[.,]\p{Nd}{2})(?:\s*[\p{Sc}E]\s*\p{Nd}{2})?`;
const PRICE = String.raw`(?:${CURRENCY}\s*)?${AMOUNT}(?:\s*${CURRENCY})?`;
const PRICE_ONLY = new RegExp(String.raw`^${PRICE}(?:\s*[/|]\s*${PRICE})?$`, "iu");
const TRAILING_PRICE = new RegExp(
  String.raw`(?:^|[\s.·•…_]|(?<=[)）])|(?=\p{Sc}))(${PRICE})$`,
  "iu",
);
const SERVINGS = new RegExp(String.raw`(?:^|\s+|(?<=[)）]))[x×]\s*\d{1,2}(?=\s+${PRICE}$|$)`, "iu");
/** Scripts whose words aren't spaced apart, or where a letter says more than in the Latin one. */
const SHORT_WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ITEM_MARKER = /^(?:#?\d{1,3}\s*[.):]\s*|[a-z]\)\s*|\d{1,3}\s+(?=\p{Lu})|[•*]\s+)/u;
const BOILERPLATE =
  /^(?:(?:x-?)?(?:sm|med|lg|xl)|fresh|ordering|classic or diet|plat de jour|as .+ as|.*\b(?:and|or|with|of|et|de|aux))$/iu;
const NOTE =
  /^(?:as a meal|gift cards?|served with|choice of|add(?:itional)?|includes?|we serve|please|all (?:entrees|dishes|prices)|formules?|avec|aux|with)\b|^entr\p{L}{1,3}\s*\+/iu;

export type Dish = {
  name: string;
  line: TextLine;
  /** The header that it's under, like "RAMEN". */
  section?: string;
  /** The line of another dish that may be its name in another alphabet, like "小笼包" under "Soup Dumplings". */
  translation?: TextLine;
  /** As printed, including the currency when it was legible. */
  price?: string;
};

type Row = Dish & { numbered: boolean; sentence: boolean; priceLeft?: number; toppings: boolean };

/** Preserve the numbers in names like "Chicken 65" even if the price was detected separately. */
export function trailingPrice(text: string): string | undefined {
  if (/^(?:.*\b)?(?:chicken|gobi|paneer|mushroom|vegetable|prawn|fish|veg)\s*65$/i.test(text)) {
    return undefined;
  }
  return TRAILING_PRICE.exec(text)?.[1];
}

function parseRow(line: TextLine): Row {
  const original = line.text.trim().replace(/\s+/g, " ");
  // Remove the serving count first so "x 6 $11" isn't read as a price with cents.
  let text = original.replace(SERVINGS, "");
  const counted = text !== original;
  const numbered = ITEM_MARKER.test(text);
  text = text.replace(ITEM_MARKER, "");
  const price = trailingPrice(text);
  if (price) {
    text = text.slice(0, -price.length).trim();
  }
  // A parenthesis can continue onto the next line, ending the first line in a comma.
  // A serving count after it describes the order, even when OCR drops the space.
  if (counted) text = text.replace(/\s*[(（][^)）]*[)）]$/u, "");
  // A weight followed by a comma often starts a list of toppings that wraps to the next line.
  const weight = /\s+\d{2,4}\s*\p{L}{1,3}\s*,\s*\p{L}/u.exec(text);
  if (weight) text = text.slice(0, weight.index);
  text = text
    .replace(/\s*[(（][^)）]*\s(?:and|et)\s[^)）]*[)）]$/iu, "")
    .replace(/[(（][^)）]*(?:\p{Nd}|[,;])[^)）]*[)）]|[(（](?:v|vg|gf|vegan|spicy)[)）]/giu, " ")
    .replace(/\s*[(（][^)）]*$/u, "")
    .replace(/\s+[-–]\s+\p{Ll}.*$/u, "");
  const sentence = /[^.\s·•…][.,;。、，]\s*$/.test(text);
  const name = text
    .replace(/[.·•_\-–\u2014]{2,}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{Nd}]+|[^\p{L}\p{M}\p{Nd})）]+$/gu, "")
    .trim();
  return { line, name, numbered, sentence, toppings: !!weight, ...(price && { price }) };
}

const middle = ({ box }: TextLine) => box.top + box.height / 2;
const center = ({ box }: TextLine) => box.left + box.width / 2;

/** A price belongs to the closest name on its left, never every name across the page. */
function pairPrices(rows: Row[], prices: TextLine[]) {
  for (const price of prices.toSorted((a, b) => a.box.left - b.box.left)) {
    let nearest: Row | undefined;
    let distance = Infinity;
    for (const row of rows) {
      const { box, size } = row.line;
      const gap = price.box.left - box.left - box.width;
      const down = Math.abs(middle(price) - middle(row.line));
      if (gap < -size || gap > 40 * size || down > (gap > 8 * size ? 0.75 : 0.55) * size) {
        continue;
      }
      // Allow a slant on long rows, but favor the same baseline.
      const score = gap + down * 24;
      if (score < distance) {
        nearest = row;
        distance = score;
      }
    }
    if (nearest && !nearest.price) {
      nearest.price = price.text.trim();
      nearest.priceLeft = price.box.left;
    }
  }
}

/**
 * Work back from a price through lowercase continuations on the same baseline.
 * A separate initial can overlap the rest of its word on a handwritten menu.
 */
function joinFragments(rows: Row[]): Row[] {
  const consumed = new Set<Row>();
  const ordered = rows.toSorted((a, b) => b.line.box.left - a.line.box.left);
  for (const row of ordered) {
    if (!row.price) continue;
    for (const part of ordered) {
      if (!/^\p{Ll}/u.test(row.name) || row.numbered) break;
      if (consumed.has(part) || part.price || part.sentence || isAllCapitals(part.name)) continue;
      const a = part.line;
      const b = row.line;
      const gap = b.box.left - a.box.left - a.box.width;
      const size = Math.min(a.size, b.size);
      if (
        a.box.left >= b.box.left ||
        gap < -0.5 * size ||
        gap > 2 * size ||
        Math.max(a.size, b.size) > 2 * size ||
        Math.abs(middle(a) - middle(b)) > 0.42 * size
      )
        continue;
      const space = gap < 0 && /^\p{Lu}$/u.test(part.name) ? "" : " ";
      const top = Math.min(a.box.top, b.box.top);
      const joined: TextLine = {
        text: a.text + space + b.text,
        confidence: Math.min(a.confidence, b.confidence),
        size: Math.max(a.size, b.size),
        box: {
          left: a.box.left,
          top,
          width: b.box.left + b.box.width - a.box.left,
          height: Math.max(a.box.top + a.box.height, b.box.top + b.box.height) - top,
        },
      };
      // Reparse so that a note opened in the first fragment stays out of the name.
      Object.assign(row, parseRow(joined));
      consumed.add(part);
    }
  }
  return rows.filter((row) => !consumed.has(row));
}

function looksLikeDish({ name, price, numbered, sentence }: Row, anyCase = false): boolean {
  if (
    name.length < (SHORT_WORDS.test(name) ? 2 : 3) ||
    name.length > 60 ||
    name.split(" ").length > 7 ||
    sentence ||
    BOILERPLATE.test(name) ||
    NOTE.test(name) ||
    /\bper (piece|person|order|serving)\b/i.test(name) ||
    /\p{L}\d{3,}\p{L}/u.test(name) ||
    /https?:|www\.|@/i.test(name)
  ) {
    return false;
  }
  const letters = name.replace(/[^\p{L}\p{M}]/gu, "");
  if (letters.length < name.replace(/\s/g, "").length * 0.6) {
    return false;
  }
  // A price or item number can distinguish a lowercase dish from a description.
  return anyCase || (!!price && name.split(" ").length <= 4) || numbered || !/^\p{Ll}/u.test(name);
}

function isAllCapitals(name: string): boolean {
  return /\p{Lu}.*\p{Lu}/u.test(name) && !/\p{Ll}/u.test(name);
}

/** A heading can be centered over the whole column, including the gap before its prices. */
function centeredOver(header: TextLine, row: Row): boolean {
  const { line, priceLeft } = row;
  if (priceLeft === undefined) return false;
  const offset = center(header) - line.box.left;
  return (
    offset > 2 * line.size && Math.abs(offset - (priceLeft - line.box.left) / 2) < 1.5 * header.size
  );
}

/** Recognizes headings by their typography relative to this menu's dishes. */
function findHeaders(rows: Row[], normalSize: number): Set<Row> {
  const cased = rows.filter(({ name }) => /\p{Lu}/u.test(name));
  const skipCapitals =
    cased.filter(({ name }) => !isAllCapitals(name)).length >= cased.length * 0.6;
  return new Set(
    rows.filter(({ name, price, numbered, line }, i) => {
      if (price) {
        return false;
      }
      if (NON_DISHES.has(name.toLowerCase())) {
        return true;
      }
      // A centered title above a marked list can be in ordinary mixed case.
      const next = rows[i + 1];
      if (
        i === 0 &&
        !numbered &&
        next?.numbered &&
        next.line.box.width > 1.5 * line.box.width &&
        Math.abs(center(next.line) - center(line)) < line.size &&
        next.line.box.top > line.box.top + line.box.height + line.size / 2
      ) {
        return true;
      }
      return (
        !numbered &&
        isAllCapitals(name) &&
        (skipCapitals ||
          line.size > normalSize * 1.17 ||
          (line.size > normalSize * 1.1 &&
            rows.some((row) => {
              const down = middle(row.line) - middle(line);
              return down > 0 && down < 3 * line.size && centeredOver(line, row);
            }))) &&
        !/[\p{Nd}*+]/u.test(line.text)
      );
    }),
  );
}

/** Finds the smaller text under a name and the following lines of the same description. */
function findDescriptions(rows: Row[], headers: ReadonlySet<Row>): Set<Row> {
  const descriptions = new Set<Row>();
  for (const row of rows) {
    if ((row.price && row.priceLeft === undefined) || row.numbered || headers.has(row)) {
      continue;
    }
    const { line } = row;
    const { box, size } = line;
    const describes = rows.some((other) => {
      const above = other.line;
      if (headers.has(other) || other === row) {
        return false;
      }
      const down = middle(line) - middle(above);
      const gap = box.left - above.box.left - above.box.width;
      const beside = Math.abs(down) < size / 2 && gap > -size && gap < 2 * size;
      const under =
        down > 0 &&
        down < 1.3 * above.size &&
        Math.abs(above.box.left - box.left) < 1.5 * above.size;
      if (row.price) {
        if (size >= 0.7 * above.size) return false;
        // A price can be closer to a small caption than to the name.
        if (under && other.price && (row.priceLeft ?? 0) > (other.priceLeft ?? Infinity))
          return true;
        if (!other.price && (beside || (under && other.toppings))) {
          other.price = row.price;
          return true;
        }
        return false;
      }
      const continues = descriptions.has(other) && size < 1.2 * above.size;
      if (Math.abs(down) < size / 2) {
        return (continues || size < 0.72 * above.size) && beside;
      }
      return (
        down > size / 2 &&
        down < 1.3 * above.size &&
        Math.abs(above.box.left - box.left) < 1.5 * size &&
        (size < 0.87 * above.size || continues)
      );
    });
    if (describes) {
      descriptions.add(row);
    }
  }
  return descriptions;
}

/**
 * A damaged initial sometimes looks like a digit, as in "2Ocken Curry" under CHICKEN.
 * Only restore a word from this heading when most of its letters are still there.
 */
function repairInitial({ name, line }: Dish, heading: string): string {
  if (line.confidence >= 0.8 || !/^\p{Lu}{6,}$/u.test(heading)) return name;
  const first = name.match(/^\d\p{L}{4,}(?=\s|$)/u)?.[0];
  if (!first || Math.abs(heading.length - first.length) > 2) return name;
  const suffix = heading.slice(-Math.max(4, Math.ceil(heading.length / 2)));
  if (!first.toUpperCase().endsWith(suffix)) return name;
  return heading.slice(0, 1) + heading.slice(1).toLowerCase() + name.slice(first.length);
}

/** Prefer headings over this column. A heading centered over several columns can span them. */
function findSections(dishes: Row[], headers: ReadonlySet<Row>) {
  const ordered = [...headers].sort((a, b) => b.line.box.top - a.line.box.top);
  const aligned = (header: Row, row: Row) => {
    const { line } = row;
    const size = Math.max(header.line.size, line.size);
    const offset = center(header.line) - line.box.left;
    return (
      Math.abs(header.line.box.left - line.box.left) < 2 * size ||
      (offset >= -size && offset < Math.max(line.box.width, 7 * size)) ||
      centeredOver(header.line, row)
    );
  };
  const spanning = ordered.filter(
    (header) =>
      !ordered.some(
        (other) =>
          other !== header &&
          Math.abs(middle(other.line) - middle(header.line)) < 1.5 * header.line.size,
      ) && !dishes.some((dish) => middle(header.line) < middle(dish.line) && aligned(header, dish)),
  );
  for (const dish of dishes) {
    const above = (header: Row) => middle(header.line) + header.line.size / 2 < middle(dish.line);
    const header = ordered.find((h) => above(h) && aligned(h, dish)) ?? spanning.find(above);
    if (header) {
      dish.section = header.name;
      dish.name = repairInitial(dish, header.name);
    }
  }
}

/** Translations are at most this many text heights below each other. */
const MAX_TRANSLATION_DOWN = 2;
/** Another column starts further away than this. */
const MAX_TRANSLATION_GAP = 8;

/** Whether the row `b` starts where `a` does, or is centered under it. */
function isUnder({ line: a }: Row, { line: b }: Row): boolean {
  const size = Math.max(a.size, b.size);
  const down = middle(b) - middle(a);
  return (
    down > size / 2 &&
    down < MAX_TRANSLATION_DOWN * size &&
    (Math.abs(a.box.left - b.box.left) < 1.5 * size || Math.abs(center(a) - center(b)) < size)
  );
}

/** The gap to the row `b` on the right of `a`, or `undefined` if it's not on the same line. */
function gapBeside({ line: a }: Row, { line: b }: Row): number | undefined {
  const size = Math.max(a.size, b.size);
  const gap = b.box.left - a.box.left - a.box.width;
  return Math.abs(middle(b) - middle(a)) < size / 2 &&
    gap > -size / 2 &&
    gap < MAX_TRANSLATION_GAP * size
    ? gap
    : undefined;
}

/**
 * Finds the rows that are the same dish in another alphabet, beside or under it.
 * In an evenly spaced list, a name is just as close to the dish above it as to the one below,
 * so the language that's first is the one that most of the menu starts with.
 */
function findTranslations(rows: readonly Row[], headers: ReadonlySet<Row>): Map<Row, Row> {
  const alphabets = new Map(rows.map((row) => [row, alphabetOf(row.name)]));
  const translates = (a: Row, b: Row) =>
    [a, b].every(
      (row) =>
        !headers.has(row) && splitAlphabets(row.name).length === 1 && looksLikeDish(row, true),
    ) &&
    alphabets.get(a) !== alphabets.get(b) &&
    // Two prices are for two dishes.
    !(a.price && b.price && a.price !== b.price);
  const pairs = new Map<Row, Row>();
  const pair = (a: Row, b: Row) => {
    if (!pairs.has(a) && !pairs.has(b)) {
      pairs.set(a, b);
      pairs.set(b, a);
    }
  };

  for (const a of rows) {
    let next: Row | undefined;
    let nearest = Infinity;
    for (const b of rows) {
      const gap = a === b ? undefined : gapBeside(a, b);
      if (gap !== undefined && gap < nearest) {
        next = b;
        nearest = gap;
      }
    }
    // A price between them ends the first one's column.
    if (next && translates(a, next) && (a.priceLeft ?? Infinity) > next.line.box.left) {
      pair(a, next);
    }
  }

  type Order = { pairs: [Row, Row][]; distance: number };
  const orders = new Map<string, Order>();
  for (const a of rows) {
    // The rows are in order from the top, so this is the closest one.
    const next = rows.find((b) => isUnder(a, b));
    if (!next || pairs.has(a) || pairs.has(next) || !translates(a, next)) {
      continue;
    }
    const [first, second] = [alphabets.get(a)?.id, alphabets.get(next)?.id];
    const key = `${first} ${second}`;
    const order = orders.get(key) ?? { pairs: [], distance: 0 };
    order.pairs.push([a, next]);
    order.distance += (middle(next.line) - middle(a.line)) / Math.max(a.line.size, next.line.size);
    orders.set(key, order);
  }
  const average = ({ pairs, distance }: Order) => distance / pairs.length;
  for (const [key, order] of orders) {
    const opposite = orders.get(key.split(" ").toReversed().join(" "));
    if (opposite) {
      const ratio = average(order) / average(opposite);
      const isEven = ratio > 0.87 && ratio < 1.15;
      // A tie goes to the one that's higher up, which was added first.
      const isFirst = isEven
        ? order.pairs.length > opposite.pairs.length ||
          (order.pairs.length === opposite.pairs.length &&
            [...orders.values()].indexOf(order) < [...orders.values()].indexOf(opposite))
        : ratio < 1;
      if (!isFirst) {
        continue;
      }
    }
    for (const [a, b] of order.pairs) {
      pair(a, b);
    }
  }
  return pairs;
}

/** Picks out the lines of a menu that look like dish names. */
export function findDishes(lines: readonly TextLine[]): Dish[] {
  const readable = lines.filter(({ confidence }) => confidence >= 0.63);
  const prices = readable.filter(({ text }) => PRICE_ONLY.test(text.trim()));
  const fragments = readable
    .filter((line) => !prices.includes(line))
    .map(parseRow)
    .filter(({ name }) => /\p{L}/u.test(name))
    .sort((a, b) => middle(a.line) - middle(b.line));
  pairPrices(fragments, prices);
  const rows = joinFragments(fragments);
  // Known headers would make the usual size too big on a short menu.
  const sizes = rows
    .filter(({ name }) => !NON_DISHES.has(name.toLowerCase()))
    .map(({ line }) => line.size)
    .sort((a, b) => a - b);
  const normalSize = sizes[Math.floor(sizes.length / 2)] ?? 0;
  const hasColumns = rows.filter(({ price }) => price).length >= 3;
  const headers = findHeaders(rows, normalSize);
  const descriptions = findDescriptions(rows, headers);
  const translations = findTranslations(rows, headers);
  const dishes: Row[] = [];
  const captions = new Map<Row, string>();
  for (const row of rows) {
    const { line, price } = row;
    if (headers.has(row) || descriptions.has(row) || !looksLikeDish(row)) {
      continue;
    }
    if (!price && !row.numbered && (line.confidence < 0.7 || line.size > 1.8 * normalSize)) {
      continue;
    }
    if (!price && hasColumns && line.size < normalSize * 0.8) {
      continue;
    }
    dishes.push(row);
  }
  for (const row of dishes) {
    const translation = translations.get(row);
    if (translation && dishes.includes(translation)) {
      row.translation = translation.line;
    } else if (translation) {
      // It's too small to be a dish of its own.
      captions.set(row, translation.name);
    }
  }
  findSections(dishes, headers);
  for (const [row, caption] of captions) {
    row.name += ` ${caption}`;
  }
  const seen = new Set<string>();
  return dishes
    .filter(({ name, section }) => {
      const key = [name, section].join("|").toLowerCase();
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .map(({ line, name, section, translation, price }) => ({
      line,
      name,
      ...(section && { section }),
      ...(translation && { translation }),
      ...(price && { price }),
    }));
}
