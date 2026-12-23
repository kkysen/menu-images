import assert from "node:assert/strict";
import { test } from "bun:test";
import { findDishes } from "../src/dishes.ts";

function names(...texts: string[]): string[] {
  const box = { left: 0, top: 0, width: 100, height: 20 };
  return findDishes(texts.map((text) => ({ text, confidence: 1, box }))).map(({ name }) => name);
}

test("finds dishes without their prices, in any language", () => {
  assert.deepEqual(
    names("Miso Soup ..... $4.50", "寿司 1,200円", "김치찌개 9000원", "Борщ 350 руб."),
    ["Miso Soup", "寿司", "김치찌개", "Борщ"],
  );
});

test("keeps the vowels at the end of Thai and Hindi names", () => {
  assert.deepEqual(names("ส้มตำ ฿80", "น้ำ", "दाल मखनी ₹250"), ["ส้มตำ", "น้ำ", "दाल मखनी"]);
});

test("ignores headers, prices, and descriptions", () => {
  assert.deepEqual(
    names("Appetizers", "メニュー", "12.50", "served with rice", "Fresh, hot, and good."),
    [],
  );
});
