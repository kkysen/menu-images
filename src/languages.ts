import { type Alphabet, LATIN, OTHER_ALPHABETS } from "./alphabets";
import type { Dish } from "./dishes";

const ALPHABETS = [LATIN, ...OTHER_ALPHABETS];

/** The letters of each alphabet in a row, with the spaces, numbers, and punctuation between them. */
const RUNS = ALPHABETS.map(({ letters }) => {
  const others = ALPHABETS.filter((other) => other.letters !== letters)
    .map((other) => other.letters.source)
    .join("|");
  return new RegExp(`(?:${letters.source})(?:(?!${others})[^])*`, "gu");
});

function letterCount({ letters }: Alphabet, text: string): number {
  return (text.match(new RegExp(letters.source, "gu")) ?? []).length;
}

/** The alphabet that most of `text` is in. */
export function alphabetOf(text: string): Alphabet | undefined {
  let best: Alphabet | undefined;
  let most = 0;
  for (const alphabet of ALPHABETS) {
    const count = letterCount(alphabet, text);
    if (count > most) {
      best = alphabet;
      most = count;
    }
  }
  return best;
}

/**
 * Splits a name that's in several alphabets, like "Soup Dumplings 小笼包", into the one in each.
 * A name like "XO酱炒饭" stays whole, since "XO" is only a part of it.
 */
export function splitAlphabets(name: string): string[] {
  const names = ALPHABETS.flatMap((alphabet, i) => {
    const part = (name.match(RUNS[i] ?? /$^/) ?? [])
      .map((run) => run.replace(/[^\p{L}\p{M}\p{N})）]+$/u, ""))
      .map((run) => (/[(（]/u.test(run) ? run : run.replace(/[)）]+$/u, "")))
      .join(" ")
      .trim();
    const enough =
      alphabet === LATIN ? /\p{Script=Latin}{3}/u.test(part) : letterCount(alphabet, part) >= 2;
    return enough ? [part] : [];
  });
  return names.length > 1 ? names : [name];
}

/** Everything the menu calls a dish, in each of its languages, its own name first. */
export function namesOf({ name, translations = [] }: Dish): string[] {
  return [...new Set([name, ...translations].flatMap(splitAlphabets))];
}
