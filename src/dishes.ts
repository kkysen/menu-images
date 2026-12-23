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
const TRAILING_PRICE = new RegExp(String.raw`(?:^|[\s.·•…_]|(?=\p{Sc}))(${PRICE})$`, "iu");
/** Scripts whose words aren't spaced apart, or where a letter says more than in the Latin one. */
const SHORT_WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ITEM_NUMBER = /^(?:#?\d{1,3}\s*[.):]\s*|[a-z]\)\s*|\d{1,3}\s+(?=\p{Lu}))/u;
const BOILERPLATE =
  /^(?:(?:x-?)?(?:sm|med|lg|xl)|fresh|ordering|classic or diet|plat de jour|.*\b(?:and|or|with|of|et|de|aux))$/iu;
const NOTE =
  /^(?:as a meal|gift cards?|served with|choice of|add(?:itional)?|includes?|we serve|please|all (?:entrees|dishes|prices)|formules?)\b|^entr\p{L}{1,3}\s*\+/iu;

export type Dish = {
  name: string;
  line: TextLine;
  /** The header that it's under, like "RAMEN". */
  section?: string;
  /** As printed, including the currency when it was legible. */
  price?: string;
};

type Row = Dish & { numbered: boolean; sentence: boolean };

function parseRow(line: TextLine): Row {
  let text = line.text.trim().replace(/\s+/g, " ");
  const numbered = ITEM_NUMBER.test(text);
  text = text.replace(ITEM_NUMBER, "");
  // Preserve the numbers in names like "Chicken 65" even if the price was detected separately.
  const price = /^(?:.*\b)?(?:chicken|gobi|paneer|mushroom|vegetable|prawn|fish|veg)\s*65$/i.test(
    text,
  )
    ? undefined
    : TRAILING_PRICE.exec(text)?.[1];
  if (price) {
    text = text.slice(0, -price.length).trim();
  }
  const sentence = /[^.\s·•…][.,;。、，]\s*$/.test(text);
  const name = text
    .replace(/[(（][^)）]*(?:\p{Nd}|[,;])[^)）]*[)）]|[(（](?:v|vg|gf|vegan|spicy)[)）]/giu, " ")
    .replace(/\s*[(（][^)）]*$/u, "")
    .replace(/\s+[-–]\s+\p{Ll}.*$/u, "")
    .replace(/[.·•_\-–\u2014]{2,}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{Nd}]+|[^\p{L}\p{M}\p{Nd})）]+$/gu, "")
    .trim();
  return { line, name, numbered, sentence, ...(price && { price }) };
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
    }
  }
}

function looksLikeDish({ name, price, numbered, sentence }: Row): boolean {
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
  return (!!price && name.split(" ").length <= 4) || numbered || !/^\p{Ll}/u.test(name);
}

function isAllCapitals(name: string): boolean {
  return /\p{Lu}.*\p{Lu}/u.test(name) && !/\p{Ll}/u.test(name);
}

/** Recognizes headings by their typography relative to this menu's dishes. */
function findHeaders(rows: Row[], normalSize: number): Set<Row> {
  const cased = rows.filter(({ name }) => /\p{Lu}/u.test(name));
  const skipCapitals =
    cased.filter(({ name }) => !isAllCapitals(name)).length >= cased.length * 0.6;
  return new Set(
    rows.filter(({ name, price, numbered, line }) => {
      if (price) {
        return false;
      }
      if (NON_DISHES.has(name.toLowerCase())) {
        return true;
      }
      return (
        !numbered &&
        isAllCapitals(name) &&
        (skipCapitals || line.size > normalSize * 1.17) &&
        !/[\p{Nd}*+]/u.test(line.text)
      );
    }),
  );
}

/** Finds the smaller text under a name and the following lines of the same description. */
function findDescriptions(rows: Row[], headers: ReadonlySet<Row>): Set<Row> {
  const descriptions = new Set<Row>();
  for (const row of rows) {
    if (row.price || row.numbered || headers.has(row)) {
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
      const continues = descriptions.has(other) && size < 1.2 * above.size;
      if (Math.abs(down) < size / 2) {
        const gap = box.left - above.box.left - above.box.width;
        return (continues || size < 0.72 * above.size) && gap > -size && gap < 2 * size;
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

/** Prefer headings over this column. A heading centered over several columns can span them. */
function findSections(dishes: Dish[], headers: ReadonlySet<Row>) {
  const ordered = [...headers].sort((a, b) => b.line.box.top - a.line.box.top);
  const aligned = (header: Row, { line }: Dish) => {
    const size = Math.max(header.line.size, line.size);
    const offset = center(header.line) - line.box.left;
    return (
      Math.abs(header.line.box.left - line.box.left) < 2 * size ||
      (offset >= -size && offset < Math.max(line.box.width, 7 * size))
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
    }
  }
}

/** Picks out the lines of a menu that look like dish names. */
export function findDishes(lines: readonly TextLine[]): Dish[] {
  const readable = lines.filter(({ confidence }) => confidence >= 0.63);
  const prices = readable.filter(({ text }) => PRICE_ONLY.test(text.trim()));
  const rows = readable
    .filter((line) => !prices.includes(line))
    .map(parseRow)
    .filter(({ name }) => /\p{L}/u.test(name))
    .sort((a, b) => middle(a.line) - middle(b.line));
  pairPrices(rows, prices);
  // Known headers would make the usual size too big on a short menu.
  const sizes = rows
    .filter(({ name }) => !NON_DISHES.has(name.toLowerCase()))
    .map(({ line }) => line.size)
    .sort((a, b) => a - b);
  const normalSize = sizes[Math.floor(sizes.length / 2)] ?? 0;
  const hasColumns = rows.filter(({ price }) => price).length >= 3;
  const headers = findHeaders(rows, normalSize);
  const descriptions = findDescriptions(rows, headers);
  const dishes: Dish[] = [];
  for (const row of rows) {
    const { line, name, price } = row;
    if (headers.has(row) || descriptions.has(row) || !looksLikeDish(row)) {
      continue;
    }
    if (!price && !row.numbered && (line.confidence < 0.7 || line.size > 1.8 * normalSize)) {
      continue;
    }
    if (!price && hasColumns && line.size < normalSize * 0.8) {
      continue;
    }
    dishes.push({ line, name, ...(price && { price }) });
  }
  findSections(dishes, headers);
  const seen = new Set<string>();
  return dishes.filter(({ name, section }) => {
    const key = [name, section].join("|").toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
