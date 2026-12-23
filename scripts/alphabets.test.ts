import assert from "node:assert/strict";
import { test } from "bun:test";
import { fixDirection, isUnsure, isWrittenIn, OTHER_ALPHABETS } from "../src/alphabets.ts";

function alphabet(id: string) {
  const found = OTHER_ALPHABETS.find((other) => other.id === id);
  assert.ok(found);
  return found;
}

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

test("puts Arabic in order, but not numbers in it", () => {
  assert.equal(fixDirection("جاجد امرواش"), "شاورما دجاج");
  assert.equal(fixDirection("12.50 يرشك"), "كشري 12.50");
});
