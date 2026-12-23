/**
 * Splits `text` into lowercase words, without accents and plural endings,
 * so that "Phở" and "pho" are the same, and "Pork Buns" and "pork bun".
 * The marks of other scripts stay, since they're vowels in Thai and Hindi, and tell sounds apart in Japanese.
 */
export function dishWords(text: string): string[] {
  const simple = expandLigatures(
    text
      .normalize("NFKD")
      // Accents, then the vowel signs that Arabic and Hebrew are usually written without.
      .replace(/[\u0300-\u036f\u064b-\u065f\u0591-\u05c7]/g, "")
      .normalize("NFC")
      .toLowerCase()
      .replaceAll("đ", "d")
      .replaceAll("ł", "l")
      .replaceAll("ø", "o")
      .replace(/['’]/g, ""),
  );
  const words = simple.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.map((word) => (/^[a-z]{4,}$/.test(word) ? word.replace(/(?<!s)s$/, "") : word));
}

/** Some menus print ligatures that OCR reads as separate letters, as in "bœuf". */
export function expandLigatures(text: string): string {
  return text.replaceAll("œ", "oe").replaceAll("æ", "ae");
}

/** What a dish is looked up by. It has no spaces, since "xiao long bao" is also written "xiaolongbao". */
export function dishKey(text: string): string {
  return dishWords(text).join("");
}
