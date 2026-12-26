import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  fixDirection,
  isPartlyIn,
  isUnsure,
  isWrittenIn,
  LATIN,
  looksLatin,
  OTHER_ALPHABETS,
} from "../src/alphabets.ts";
import { betterReading } from "../src/reread.ts";
import { HEIGHT, prepareSample, scriptHints, WIDTH } from "../src/scriptHints.ts";

function alphabet(id: string) {
  const found = OTHER_ALPHABETS.find((other) => other.id === id);
  assert.ok(found);
  return found;
}

test("a small line keeps its proportions and its polarity in a script sample", () => {
  const pixels = new Uint8ClampedArray(2 * HEIGHT * 4);
  for (let row = 0; row < HEIGHT; row++) pixels.fill(255, row * 8, row * 8 + 4);
  const sample = new Float32Array(HEIGHT * WIDTH);
  prepareSample(pixels, 2, sample);
  assert.deepEqual([...sample.slice(0, 4)], [1, -1, 1, -1]);
  assert.equal(sample.at(-1), -1);
  pixels.fill(110);
  prepareSample(pixels, 2, sample);
  assert(sample.every((value) => Math.abs(value) < 1e-6));
});

test("script votes weight each line equally and ignore ambiguous output", () => {
  const count = OTHER_ALPHABETS.length + 1;
  const logits = new Float32Array(3 * count);
  assert.deepEqual(scriptHints(logits), []);
  logits[1] = 1000;
  logits[count + 3] = 12;
  logits[2 * count + 3] = 12;
  assert.deepEqual(scriptHints(logits), ["thai", "chinese-japanese"]);
  logits.fill(0);
  logits[0] = 1000;
  assert.deepEqual(scriptHints(logits), []);
  assert.deepEqual(scriptHints(logits.slice(1)), []);
});

test("is sure of lines in the Latin alphabet", () => {
  assert.equal(isUnsure({ text: "Crème brûlée", confidence: 0.99 }, 6), false);
  assert.equal(isUnsure({ text: "12.50", confidence: 1 }, 3), false);
});

test("is unsure of lines in other alphabets", () => {
  // What the Latin model really reads in Korean, Chinese, and Greek.
  assert.equal(isUnsure({ text: "Z|π|7H", confidence: 0.65 }, 4), true);
  assert.equal(isUnsure({ text: "", confidence: 0 }, 4), true);
  assert.equal(isUnsure({ text: "Mουσακáς", confidence: 0.8 }, 5), true);
});

test("recognizes an alphabet only by its own letters", () => {
  assert.equal(isWrittenIn(alphabet("cyrillic"), [{ text: "Борщ", confidence: 1 }]), true);
  assert.equal(
    isWrittenIn(alphabet("korean"), [{ text: "CanaT OnnBbe", confidence: 0.92 }]),
    false,
  );
  assert.equal(isWrittenIn(alphabet("korean"), [{ text: "스의", confidence: 0.32 }]), false);
});

test("recognizes a few letters of another alphabet in a mostly Latin line", () => {
  const chinese = alphabet("chinese-japanese");
  assert(isPartlyIn(chinese, { text: "Soup Dumplings 小笼包", confidence: 0.99 }));
  assert(!isPartlyIn(chinese, { text: "Soup Dumplings", confidence: 0.99 }));
  assert(!isPartlyIn(chinese, { text: "Soup Dumplings 小", confidence: 0.5 }));
});

test("puts Arabic in order, but not numbers in it", () => {
  assert.equal(fixDirection("جاجد امرواش"), "شاورما دجاج");
  assert.equal(fixDirection("12.50 يرشك"), "كشري 12.50");
});

test("recognizes messy Latin words without suppressing unreadable foreign lines", () => {
  const readings = (...texts: string[]) => texts.map((text) => ({ text, confidence: 0.6 }));
  assert(looksLatin(readings("Burge,", "*gambas pambs", "rchettes donget de 18,90", "80")));
  assert(!looksLatin(readings("walng", "", "lLVκ", "uc", "Vav")));
  assert(!looksLatin(readings("Σουβλκι", "Tζατζłκι", "Mπακλαβáς")));
  assert(!looksLatin(readings("Peking Duck", "Kung Pao Chicken", "Mapo Tofu", "Soup", "", "")));
});

test("a second reading needs more evidence than a shorter confident fragment", () => {
  const initial = { text: "Maxi Bún (extra)14€90", confidence: 0.65 };
  const better = (text: string) => betterReading(initial, { text, confidence: 0.88 }, LATIN);
  assert(!better("Maxi"));
  assert(!better("Maxi Bún (extra)T4E90"));
  assert(!better("मसाला डोसा 14€90"));
  assert(better("Maxi Bò Bún (extra) 14€90"));
  const amount = { text: "17,506", confidence: 0.81 };
  assert(betterReading(amount, { text: "17,50€", confidence: 0.96 }, LATIN));
  assert(!betterReading(amount, { text: "19,50€", confidence: 0.96 }, LATIN));
});
