import assert from "node:assert/strict";
import { test } from "bun:test";
import { findDishes } from "../src/dishes.ts";
import type { TextLine } from "../src/textBoxes.ts";

function line(text: string, left: number, top: number, size: number): TextLine {
  return { text, confidence: 1, box: { left, top, width: text.length * 10, height: size }, size };
}

function names(...texts: string[]): string[] {
  return findDishes(texts.map((text, i) => line(text, 0, 50 * i, 20))).map(({ name }) => name);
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

test("ignores headers in capitals, unless the dishes are too", () => {
  assert.deepEqual(names("SOFT DRINK", "Ramune", "Calpico", "MEGA Naruto"), [
    "Ramune",
    "Calpico",
    "MEGA Naruto",
  ]);
  assert.deepEqual(names("PAD THAI", "GREEN CURRY"), ["PAD THAI", "GREEN CURRY"]);
});

test("ignores small text under a dish's name", () => {
  const lines = [
    line("Asahi", 50, 100, 30),
    line("7", 370, 104, 20),
    line("Fresh and crisp", 50, 126, 24),
    line("SOFT DRINK", 470, 62, 36),
    line("Calpico", 470, 100, 30),
    line("Light and creamy", 470, 126, 20),
    line("Made in Japan", 470, 144, 20),
  ];
  assert.deepEqual(
    findDishes(lines).map(({ name }) => name),
    ["Asahi", "Calpico"],
  );
});

test("keeps a tight list of dishes with prices", () => {
  const lines = [
    line("Extra Noodle 3", 0, 0, 21),
    line("Bean Sprouts 2", 0, 19, 17),
    line("Shrimp (3pc) 4", 0, 37, 17),
  ];
  assert.deepEqual(
    findDishes(lines).map(({ name }) => name),
    ["Extra Noodle", "Bean Sprouts", "Shrimp"],
  );
});
