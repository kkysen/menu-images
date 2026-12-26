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
  return findDishes(lines).map(({ name, translation }) => [name, translation?.text]);
}

function match(name: string) {
  return matchMenu([{ name, line: line(name, 0, 0, 20) }], list)[0]?.info;
}

/** Two dishes under each other that may be translations. */
function matchPair(first: Partial<Dish>, second: Partial<Dish>) {
  const [a, b] = [first, second].map((dish, i) => line(dish.name ?? "", 0, 30 * i, 20));
  assert(a && b);
  const dishes = [
    { name: a.text, ...first, line: a, translation: b },
    { name: b.text, ...second, line: b, translation: a },
  ];
  return matchMenu(dishes, list).map(({ info, same }) => [info?.title, same]);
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

test("pairs a small translation under or beside a name, joining it to the name if it's small", () => {
  assert.deepEqual(
    pairs(
      line("Soup Dumplings", 0, 0, 30),
      line("小笼包", 0, 34, 20),
      line("Shrimp Dumplings", 0, 100, 30),
      line("虾饺", 0, 134, 20),
    ),
    [
      ["Soup Dumplings 小笼包", undefined],
      ["Shrimp Dumplings 虾饺", undefined],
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
    const both = [
      [title, 1],
      [title, 0],
    ];
    assert.deepEqual(matchPair({ name: english, price: "8" }, { name: original }), both);
    assert.deepEqual(matchPair({ name: original }, { name: english, price: "8" }), both);
    assert.equal(match(`${english} ${original}`)?.title, title, english);
  }
});

test("only merges names that are for the same dish", () => {
  const same = (first: string, second: string) =>
    matchPair({ name: first }, { name: second }).map(([, other]) => other);
  assert.deepEqual(same("Soup Dumplings", "小笼包"), [1, 0]);
  assert.deepEqual(same("Boiled Fish", "水煮鱼"), [1, 0]);
  assert.deepEqual(same("Fried Dough", "油条"), [1, 0]);
  assert.deepEqual(matchPair({ name: "炒饭" }, { name: "Peking Duck" }), [
    ["fried rice", undefined],
    ["Peking duck", undefined],
  ]);
});

test("doesn't use a translation of a dish that was renamed", () => {
  const [a, b] = [line("Soup Dumplings", 0, 0, 20), line("小笼包", 0, 30, 20)];
  const matches = matchMenu(
    [
      { name: "Peking Duck", line: a },
      { name: "小笼包", line: b, translation: a },
    ],
    list,
  );
  assert.deepEqual(
    matches.map(({ info, same }) => [info?.title, same]),
    [
      ["Peking duck", undefined],
      ["xiaolongbao", undefined],
    ],
  );
});
