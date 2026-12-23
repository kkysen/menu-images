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

test("recognizes lowercase names after a bullet", () => {
  assert.deepEqual(names("* gambas flambées à l’anis", "• saag paneer", "* served with rice"), [
    "gambas flambées à l’anis",
    "saag paneer",
  ]);
});

test("ignores a centered title and transfers a caption's price to its dish", () => {
  const dishes = findDishes([
    line("Today's menu", 110, 0, 24),
    line("* Fish of the day with greens 28,60", 0, 64, 30),
    line("Burger Steak 180g, lard, cheese", 0, 120, 30),
    line("Tomato and onion", 36, 146, 18),
    line("17,50", 240, 146, 20),
    line("Shakes", 0, 200, 30),
    line("Chocolate, vanilla", 70, 206, 18),
    line("4.50", 280, 204, 20),
  ]);
  assert.deepEqual(
    dishes.map(({ name, price }) => [name, price]),
    [
      ["Fish of the day with greens", "28,60"],
      ["Burger Steak", "17,50"],
      ["Shakes", "4.50"],
    ],
  );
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

test("joins a split initial and lowercase fragments back to the price, with a single hit area", () => {
  const parts = [
    line("B", 10, 50, 24),
    line("eignets", 17, 52, 20),
    line("aux", 100, 57, 14),
    line("crevettes ×3", 140, 48, 24),
    line("5€00", 290, 50, 20),
    line("Nems", 10, 100, 24),
    line("porc ou poulet", 84, 100, 18),
    line("x4", 230, 100, 20),
    line("5€00", 290, 100, 20),
  ];
  const dishes = findDishes(parts.toReversed());
  assert.deepEqual(
    dishes.map(({ name, price }) => [name, price]),
    [
      ["Beignets aux crevettes", "5€00"],
      ["Nems porc ou poulet", "5€00"],
    ],
  );
  assert.deepEqual(dishes[0]?.line.box, { left: 10, top: 48, width: 250, height: 26 });
});

test("keeps neighboring columns and item numbers separate", () => {
  const dishes = findDishes([
    line("Pork", 0, 50, 20),
    line("7", 55, 50, 20),
    line("egg rolls", 80, 50, 20),
    line("9", 220, 50, 20),
    line("Chicken", 0, 110, 20),
    line("3. noodles", 88, 110, 20),
    line("6", 220, 110, 20),
  ]);
  assert.deepEqual(
    dishes.map(({ name }) => name),
    ["Pork", "egg rolls", "Chicken", "noodles"],
  );
});

test("drops ingredient lists and serving counts while keeping meaningful variants", () => {
  assert.deepEqual(
    names(
      "Salade Rizpai (porc et poulet) 5€50",
      "Bi cuon (rouleaux frais au porc)x2",
      "Bò Bún (crudités, vermicelles, nems,",
      "Maxi Bò Bún (formule +4E)14E90",
      "Wings x 6 $11",
      "Udon (Spicy Tofu) $15",
    ),
    ["Salade Rizpai", "Bi cuon", "Bò Bún", "Maxi Bò Bún", "Wings", "Udon (Spicy Tofu)"],
  );
  const dishes = findDishes([
    line("Bò kho (bœuf", 0, 10, 20),
    line("mijoté", 128, 10, 20),
    line("11€00", 210, 10, 20),
  ]);
  assert.equal(dishes[0]?.name, "Bò kho");
  assert.equal(dishes[0]?.price, "11€00");
  assert.equal(findDishes([line("Wings x 6 $11", 0, 0, 20)])[0]?.price, "$11");
});

test("recognizes headings centered between short names and a distant price column", () => {
  const dishes = findDishes([
    line("DOSA", 150, 0, 26),
    line("PLAIN DOSA", 0, 30, 20),
    line("10", 370, 30, 20),
    line("SABJI", 150, 60, 23),
    line("dal tarka", 0, 90, 20),
    line("14", 370, 90, 20),
    line("DAL FRI", 0, 115, 20),
    line("16", 370, 115, 20),
    line("CHICKEN", 140, 150, 23),
    { ...line("2Ocken Curry", 0, 180, 20), confidence: 0.7 },
    line("50", 370, 180, 20),
    line("7UP", 0, 210, 20),
    line("25", 370, 210, 20),
  ]);
  assert.deepEqual(
    dishes.map(({ name, section }) => [name, section]),
    [
      ["PLAIN DOSA", "DOSA"],
      ["dal tarka", "SABJI"],
      ["DAL FRI", "SABJI"],
      ["Chicken Curry", "CHICKEN"],
      ["7UP", "CHICKEN"],
    ],
  );
});
