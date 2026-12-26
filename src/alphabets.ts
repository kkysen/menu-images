/** A script that menus are written in, and the model that reads it. The Latin one is always loaded. */
export type Alphabet = {
  /** The name of its files in `public/models/`. */
  id: string;
  /** What to call it while it's downloading. */
  name: string;
  letters: RegExp;
  /** The languages written in it, to guess which alphabet to try first. */
  languages: readonly string[];
  rightToLeft?: boolean;
};

export const LATIN: Alphabet = {
  id: "latin",
  name: "Latin",
  letters: /\p{Script=Latin}/u,
  languages: [],
};

/** The other alphabets, the most likely first. Every model also reads English. */
export const OTHER_ALPHABETS: readonly Alphabet[] = [
  {
    id: "chinese-japanese",
    name: "Chinese and Japanese",
    letters: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
    languages: ["zh", "ja"],
  },
  { id: "korean", name: "Korean", letters: /\p{Script=Hangul}/u, languages: ["ko"] },
  { id: "thai", name: "Thai", letters: /\p{Script=Thai}/u, languages: ["th"] },
  {
    id: "cyrillic",
    name: "Cyrillic",
    letters: /\p{Script=Cyrillic}/u,
    languages: ["ru", "uk", "bg", "sr", "mk", "be", "kk", "ky", "mn"],
  },
  {
    id: "arabic",
    name: "Arabic",
    letters: /\p{Script=Arabic}/u,
    languages: ["ar", "fa", "ur", "ps", "ug"],
    rightToLeft: true,
  },
  {
    id: "devanagari",
    name: "Hindi",
    letters: /\p{Script=Devanagari}/u,
    languages: ["hi", "mr", "ne"],
  },
  { id: "greek", name: "Greek", letters: /\p{Script=Greek}/u, languages: ["el"] },
  { id: "tamil", name: "Tamil", letters: /\p{Script=Tamil}/u, languages: ["ta"] },
  { id: "telugu", name: "Telugu", letters: /\p{Script=Telugu}/u, languages: ["te"] },
];

/** What a model read in a line, and how sure it is, from 0 to 1. */
export type Reading = { text: string; confidence: number };

/** How sure a model has to be of a line for its alphabet to be the right one. */
const SURE = 0.75;

/**
 * Whether a line, `width` times as wide as it's high, may be in another alphabet than the one it was read in.
 * A model for the wrong one isn't sure, skips most of the letters, or knows the others only from formulas, like Greek.
 */
export function isUnsure({ text, confidence }: Reading, width: number): boolean {
  return confidence < SURE || text.length < width / 3 || !isMostly(LATIN, text);
}

/**
 * Handwriting often gives several uncertain readings with whole Latin words in them.
 * A different script mostly produces empty lines, stray symbols, or individual letters.
 * Only count the uncertain lines, so a bilingual menu's English half can't hide the other one.
 */
export function looksLatin(uncertain: readonly Reading[]): boolean {
  const words = uncertain.filter(
    ({ text }) => /\p{Script=Latin}{4,}/u.test(text) && isMostly(LATIN, text),
  );
  return (
    words.length >= 2 &&
    words.length >= 0.65 * uncertain.length &&
    uncertain.filter(({ text }) => !/\p{L}/u.test(text)).length < 2
  );
}

/**
 * Whether these lines are in `alphabet`, from what its model read.
 * Letters that look alike don't count: a model that doesn't know Cyrillic is quite sure that "Борщ" is "bop".
 */
export function isWrittenIn(alphabet: Alphabet, readings: readonly Reading[]): boolean {
  const matching = readings.filter(({ text, confidence }) => {
    return confidence >= SURE && /\p{L}/u.test(text) && isMostly(alphabet, text);
  });
  return matching.length > readings.length / 2;
}

/** Whether a line that's mostly in another alphabet surely has some of this one in it too. */
export function isPartlyIn({ letters }: Alphabet, { text, confidence }: Reading): boolean {
  return confidence >= SURE && letters.test(text);
}

function isMostly({ letters }: Alphabet, text: string): boolean {
  const all = text.match(/\p{L}/gu) ?? [];
  return all.filter((letter) => letters.test(letter)).length >= all.length / 2;
}

/** Models read from left to right, so this puts text that's written the other way in order. */
export function fixDirection(text: string): string {
  return (
    [...text]
      .reverse()
      .join("")
      // Numbers and other alphabets are still written from left to right.
      .replace(/[\p{Script=Latin}\p{N}]+(?:[.,:/ ]*[\p{Script=Latin}\p{N}]+)*/gu, (part) =>
        [...part].reverse().join(""),
      )
  );
}
