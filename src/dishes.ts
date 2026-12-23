import type { TextLine } from "./textBoxes";

/** Common menu words that are section headers or boilerplate, not dishes. */
const NON_DISHES = new Set([
  "menu",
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
const PRICE = new RegExp(String.raw`${CURRENCY}?\s*\p{Nd}+(?:[.,]\p{Nd}+)*\s*${CURRENCY}?`, "gu");
/** Scripts whose words aren't spaced apart, or where a letter says more than in the Latin one. */
const SHORT_WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Removes prices and leaders like `.....` from a menu line. */
function cleanLine(text: string): string {
  return (
    text
      // Like "(3pc)" or "(6oz)".
      .replace(/[(（][^)）]*\p{Nd}[^)）]*[)）]/gu, " ")
      .replace(PRICE, " ")
      .replace(/[.·•_\-–—]{2,}/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[^\p{L}]+|[^\p{L}\p{M})）]+$/gu, "")
      .trim()
  );
}

/** Guesses whether a cleaned line is a dish name rather than a header, description, or note. */
function looksLikeDish(text: string): boolean {
  const words = text.split(" ");
  if (text.length < (SHORT_WORDS.test(text) ? 2 : 3) || text.length > 60 || words.length > 7) {
    return false; // too short to mean anything, or long enough to be a description
  }
  if (NON_DISHES.has(text.toLowerCase())) {
    return false;
  }
  const letters = text.replace(/[^\p{L}\p{M}]/gu, "");
  if (letters.length < text.replace(/\s/g, "").length * 0.6) {
    return false; // mostly digits or symbols
  }
  // Descriptions usually start lowercase; names don't.
  return !/^\p{Ll}/u.test(text);
}

/** Whether `text` ends like a sentence or part of one, as descriptions do, but not in a row of dots before a price. */
function endsSentence(text: string): boolean {
  return /[^.\s·•…][.,;。、，]\s*$/.test(text);
}

export type Dish = {
  name: string;
  line: TextLine;
  /** The header that it's under, like "RAMEN". */
  section?: string;
};

/** Whether nearly all of a menu's dishes aren't in capitals, so that what is must be a header. */
function capitalsAreHeaders(names: readonly string[]): boolean {
  const cased = names.filter((name) => /\p{Lu}/u.test(name));
  return cased.filter((name) => !isAllCapitals(name)).length >= cased.length * 0.6;
}

function isAllCapitals(name: string): boolean {
  return /\p{Lu}.*\p{Lu}/u.test(name) && !/\p{Ll}/u.test(name);
}

/** How big the text of a description is at most, compared with the dish's name above it. */
const DESCRIPTION_SIZE = 0.87;

/**
 * Finds the lines right under a bigger one, or under or next to another one of those, which describe the dish.
 * Lines with a price are dishes themselves.
 */
function findDescriptions(
  lines: readonly TextLine[],
  isHeader: (line: TextLine) => boolean,
): Set<TextLine> {
  const descriptions = new Set<TextLine>();
  const middle = ({ box }: TextLine) => box.top + box.height / 2;
  const isPrice = ({ text }: TextLine) => /\p{Nd}/u.test(text) && !/\p{L}{3}/u.test(text);
  for (const line of lines.toSorted((a, b) => middle(a) - middle(b))) {
    const { box, size } = line;
    const inRow = lines.filter((other) => {
      return other !== line && Math.abs(middle(other) - middle(line)) < size / 2;
    });
    const hasPrice =
      /\p{Nd}\s*$/u.test(line.text) ||
      inRow.some((other) => {
        const gap = other.box.left - box.left - box.width;
        // Closer than any other text, or it's the price of the next column.
        return isPrice(other) && gap > -size && gap < 15 * size;
      });
    if (hasPrice || isPrice(line)) {
      continue;
    }
    const continues = inRow.some((other) => {
      const gap = box.left - other.box.left - other.box.width;
      return descriptions.has(other) && gap > -size && size < 1.2 * other.size;
    });
    const isUnder = lines.some((above) => {
      const down = middle(line) - middle(above);
      return (
        !isHeader(above) &&
        down > size / 2 &&
        down < 1.3 * above.size &&
        Math.abs(above.box.left - box.left) < 1.5 * size &&
        (size < DESCRIPTION_SIZE * above.size ||
          (descriptions.has(above) && size < 1.2 * above.size))
      );
    });
    if (continues || isUnder) {
      descriptions.add(line);
    }
  }
  return descriptions;
}

/**
 * Finds the header that each dish is under.
 * It's the closest one above that starts at the same place, or else one in the middle, with no dishes that do.
 */
function findSections(dishes: readonly Dish[], headers: readonly TextLine[]) {
  const isAbove = (header: TextLine, { line }: Dish) => header.box.top < line.box.top;
  const isAligned = (header: TextLine, { line }: Dish) =>
    Math.abs(header.box.left - line.box.left) < 2 * Math.max(header.size, line.size);
  const lowest = (some: readonly TextLine[]) => some.toSorted((a, b) => b.box.top - a.box.top)[0];
  const centered = headers.filter(
    (header) => !dishes.some((dish) => isAbove(header, dish) && isAligned(header, dish)),
  );
  for (const dish of dishes) {
    const above = headers.filter((header) => isAbove(header, dish));
    const header =
      lowest(above.filter((header) => isAligned(header, dish))) ??
      lowest(above.filter((header) => centered.includes(header)));
    if (header) {
      dish.section = cleanLine(header.text);
    }
  }
}

/** A price for one of something that was already on the menu. */
const PER_PIECE = /\bper (piece|person|order|serving)\b/i;

/** Picks out the lines of a menu that look like dish names. */
export function findDishes(lines: TextLine[]): Dish[] {
  const seen = new Set<string>();
  const dishes: Dish[] = [];
  const readable = lines.filter(({ confidence }) => confidence >= 0.7);
  const skipCapitals = capitalsAreHeaders(readable.map(({ text }) => cleanLine(text)));
  const isHeader = ({ text }: TextLine) => skipCapitals && isAllCapitals(cleanLine(text));
  const descriptions = findDescriptions(readable, isHeader);
  const headers = readable.filter(
    (line) =>
      // Not like "*ADDITIONAL SPICY +1$".
      (isHeader(line) && !/[\p{Nd}*+]/u.test(line.text)) ||
      NON_DISHES.has(cleanLine(line.text).toLowerCase()),
  );
  for (const line of readable) {
    if (isHeader(line) || descriptions.has(line)) {
      continue;
    }
    const name = cleanLine(line.text);
    const key = name.toLowerCase();
    if (
      !looksLikeDish(name) ||
      PER_PIECE.test(name) ||
      endsSentence(line.text.replace(PRICE, " ")) ||
      seen.has(key)
    ) {
      continue;
    }
    seen.add(key);
    dishes.push({ name, line });
  }
  findSections(dishes, headers);
  return dishes;
}
