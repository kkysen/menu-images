import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "bun:test";
import { parseDishList } from "../src/dishList.ts";
import { type Dish, findDishes } from "../src/dishes.ts";
import { splitAlphabets } from "../src/languages.ts";
import { matchMenu } from "../src/matches.ts";
import type { TextLine } from "../src/textBoxes.ts";

const list = parseDishList(readFileSync(join(import.meta.dir, "../data/dishes.tsv"), "utf8"));

function line(text: string, left: number, top: number, size: number): TextLine {
  return { text, confidence: 1, box: { left, top, width: text.length * 10, height: size }, size };
}

function pairs(...lines: TextLine[]) {
  return findDishes(lines).map(({ name, translations }) => [name, translations?.[0]]);
}

function match(name: string, ...translations: string[]) {
  const dish: Dish = { name, line: line(name, 0, 0, 20), translations };
  return matchMenu([dish], list)[0]?.info;
}

test("splits a name in several alphabets", () => {
  for (const [name, ...names] of [
    ["Soup Dumplings 小笼包", "Soup Dumplings", "小笼包"],
    ["小笼包 Soup Dumplings", "Soup Dumplings", "小笼包"],
    ["Soup Dumplings (小笼包)", "Soup Dumplings", "小笼包"],
    ["Udon (Spicy Tofu) うどん", "Udon (Spicy Tofu)", "うどん"],
    ["Miso Ramen 味噌ラーメン", "Miso Ramen", "味噌ラーメン"],
    ["Pad Thai ผัดไทย", "Pad Thai", "ผัดไทย"],
    ["XO酱炒饭", "XO酱炒饭"],
    ["Chicken 65", "Chicken 65"],
  ] as const) {
    assert.deepEqual(splitAlphabets(name), names);
  }
});

test("pairs a small translation under or beside a name, without a card of its own if it's small", () => {
  assert.deepEqual(
    pairs(
      line("Soup Dumplings", 0, 0, 30),
      line("小笼包", 0, 34, 20),
      line("Shrimp Dumplings", 0, 100, 30),
      line("虾饺", 0, 134, 20),
    ),
    [
      ["Soup Dumplings", "小笼包"],
      ["Shrimp Dumplings", "虾饺"],
    ],
  );
  assert.deepEqual(
    pairs(line("Soup Dumplings", 0, 0, 20), line("小笼包", 200, 0, 20), line("8.50", 300, 0, 20)),
    [
      ["Soup Dumplings", "小笼包"],
      ["小笼包", "Soup Dumplings"],
    ],
  );
});

test("pairs evenly spaced names in the order that the menu starts with", () => {
  const texts = ["小笼包", "Soup Dumplings", "虾饺", "Shrimp Dumplings", "水煮鱼", "Boiled Fish"];
  const found = pairs(...texts.map((text, i) => line(text, 0, 30 * i, 20)));
  assert.deepEqual(
    found,
    texts.map((text, i) => [text, texts[i ^ 1]]),
  );
});

test("doesn't pair names that have their own prices, or are in another column", () => {
  assert.deepEqual(pairs(line("炒饭 7.50", 0, 0, 20), line("Peking Duck 38.50", 0, 30, 20)), [
    ["炒饭", undefined],
    ["Peking Duck", undefined],
  ]);
  assert.deepEqual(
    pairs(line("Peking Duck", 0, 0, 20), line("38", 200, 0, 20), line("炒饭", 260, 0, 20)),
    [
      ["Peking Duck", undefined],
      ["炒饭", undefined],
    ],
  );
});

test("uses whichever language says the most about a dish", () => {
  for (const [english, original, title] of [
    ["Dumplings", "小笼包", "xiaolongbao"],
    ["Boiled Fish", "水煮鱼", "Shuizhuyu"],
    ["Spicy Chicken", "辣子鸡", "laziji"],
    ["Husband and Wife Lung Slices", "夫妻肺片", "fuqi feipian"],
    // The original isn't always the more exact one.
    ["Yangzhou Fried Rice", "炒饭", "Yangzhou fried rice"],
    ["Beef with Broccoli", "西兰花牛肉", "beef and broccoli"],
    ["Walnut Shrimp", "核桃虾", "shrimp"],
  ] as const) {
    assert.equal(match(english, original)?.title, title, english);
    assert.equal(match(original, english)?.title, title, english);
    assert.equal(match(`${english} ${original}`)?.title, title, english);
  }
});
