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

test("finds the header that each dish is under", () => {
  const lines = [
    line("RAMEN", 480, 50, 25), // in the middle, above both columns
    line("Naruto 14", 225, 110, 20),
    line("TOPPINGS", 664, 158, 16),
    line("Corn 2", 660, 240, 14),
    line("*ADDITIONAL SPICY +1$", 363, 200, 14),
    line("Miso 15", 233, 276, 20),
    line("Tan Tan 16", 237, 360, 20),
    line("Sura Tan 16", 242, 490, 20),
  ];
  assert.deepEqual(
    findDishes(lines).map(({ name, section }) => [name, section]),
    [
      ["Naruto", "RAMEN"],
      ["Corn", "TOPPINGS"],
      ["Miso", "RAMEN"],
      ["Tan Tan", "RAMEN"],
      ["Sura Tan", "RAMEN"],
    ],
  );
});

test("ignores the price of a single piece", () => {
  assert.deepEqual(names("Mochi Ice Cream 8", "Individual per piece 3"), ["Mochi Ice Cream"]);
});

test("keeps dish numbers and pairs a separate price with only its own column", () => {
  const dishes = findDishes([
    line("SOUP", 25, 0, 22),
    line("CHICKEN", 325, 0, 22),
    line("Tomato Soup", 0, 40, 18),
    line("95-00", 180, 40, 18),
    line("Chicken 65", 300, 40, 18),
    line("220-00", 480, 40, 18),
    line("Egg Drop Soup", 0, 78, 18),
    line("Lemon Chicken", 300, 78, 18),
    line("240-00", 480, 78, 18),
  ]);
  assert.deepEqual(
    dishes.map(({ name, section, price }) => [name, section, price]),
    [
      ["Tomato Soup", "SOUP", "95-00"],
      ["Chicken 65", "CHICKEN", "220-00"],
      ["Egg Drop Soup", "SOUP", undefined],
      ["Lemon Chicken", "CHICKEN", "240-00"],
    ],
  );
});

test("keeps priced lowercase items, lettered choices, and capitals among mixed case", () => {
  assert.deepEqual(
    names(
      "a) ROTI",
      "d) NAAN",
      "e) KEEMA NAAN",
      "masala dosa 20",
      "EGG DOSA 35",
      "Green Salad",
      "Fish Tikka",
      "Coffee",
      "Mango Lassi",
      "As a Meal A La Carte",
      "Gift Cards Available",
    ),
    [
      "ROTI",
      "NAAN",
      "KEEMA NAAN",
      "masala dosa",
      "EGG DOSA",
      "Green Salad",
      "Fish Tikka",
      "Coffee",
      "Mango Lassi",
    ],
  );
});

test("keeps the same name in two different sections", () => {
  const dishes = findDishes([
    line("SOUP", 0, 0, 25),
    line("Miso 6", 0, 50, 18),
    line("RAMEN", 0, 100, 25),
    line("Miso 14", 0, 150, 18),
  ]);
  assert.deepEqual(
    dishes.map(({ section, name }) => [section, name]),
    [
      ["SOUP", "Miso"],
      ["RAMEN", "Miso"],
    ],
  );
});
