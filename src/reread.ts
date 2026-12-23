import { type Alphabet, LATIN, type Reading } from "./alphabets";
import { trailingPrice } from "./dishes";
import type { TextLine } from "./textBoxes";

export type Crop = { stretch: number; height: number; contrast: boolean };
const POSSIBLE_PRICE = /^(\d+[,.]\d{2})\d$/u;

/**
 * Wide lines of large, uneven writing get squeezed into the reader's 48-pixel input height.
 * Give the characters more room, keeping the full height for small type in parentheses.
 */
export function retryCrop(
  line: TextLine,
  alphabet: Alphabet,
  longest: number,
  menu: readonly Reading[],
): Crop | undefined {
  const { text, confidence, box, size } = line;
  if (alphabet === LATIN && POSSIBLE_PRICE.test(text) && confidence < 0.9) {
    // A comma may mean thousands. Check for cents elsewhere on the same menu.
    const cents = menu.some(
      (other) => other.text.match(/\d([,.])\d{2}\p{Sc}?$/u)?.[1] === text.at(-4),
    );
    return cents ? { stretch: 1.25, height: 1, contrast: false } : undefined;
  }
  if (!alphabet.letters.test(text)) return undefined;
  if (alphabet === LATIN && size > longest / 30 && box.width >= size * 4 && confidence < 0.76) {
    return text.includes("(")
      ? { stretch: 2, height: 1, contrast: false }
      : { stretch: 1.7, height: 0.78, contrast: true };
  }
  if (confidence > 0.8 && text.length >= 5 && (alphabet !== LATIN || /^\p{Lu}+$/u.test(text))) {
    return { stretch: 1, height: 1, contrast: true };
  }
  return undefined;
}

/** A shorter reading can score better simply by omitting difficult letters or the price. */
export function betterReading(first: Reading, next: Reading, alphabet: Alphabet): boolean {
  // A trailing currency sign may look like a third decimal place.
  const price = POSSIBLE_PRICE.exec(first.text)?.[1];
  if (price) {
    return next.confidence > 0.9 && next.text.replace(/\p{Sc}$/u, "") === price;
  }
  return (
    next.confidence > first.confidence + 0.015 &&
    next.text.length >= first.text.length * 0.7 &&
    alphabet.letters.test(next.text) &&
    (!trailingPrice(first.text) || !!trailingPrice(next.text))
  );
}

/**
 * A handwritten star often merges into the initial of the word next to it.
 * If the other items start with aligned bullets, allow another reading past the first half-em.
 */
export function bulletCrop(line: TextLine, lines: readonly TextLine[]): Crop | undefined {
  const bullet = /^[*•]/u;
  if (bullet.test(line.text) || line.confidence >= 0.85 || line.box.width < 4 * line.size)
    return undefined;
  const peers = lines.filter(
    (other) =>
      bullet.test(other.text) &&
      Math.abs(other.box.left - line.box.left) < line.size / 2 &&
      Math.abs(other.size - line.size) < line.size / 3,
  );
  if (peers.length < 2) return undefined;
  return { stretch: trailingPrice(line.text) ? 1.9 : 2.15, height: 1, contrast: false };
}
