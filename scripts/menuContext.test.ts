import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "bun:test";
import { correctMisread, findClosest, findListed, parseDishList } from "../src/dishList.ts";
import { matchMenu } from "../src/matches.ts";
import {
  type Context,
  fallback,
  findCuisine,
  findInContext,
  findSectionKind,
  localName,
} from "../src/menuContext.ts";

const list = parseDishList(readFileSync(join(import.meta.dir, "../data/dishes.tsv"), "utf8"));

/** What `name` is without searching online. */
function titleOf(name: string, context: Context): string | undefined {
  const local = localName(name, context);
  const info =
    findInContext(list, local, context) ??
    findListed(list, local) ??
    fallback(findClosest(list, local), context);
  return info?.title;
}

test("knows what the dishes under a header are", () => {
  for (const [header, title] of [
    ["RAMEN", "ramen"],
    ["SAKE ONE CUP", "sake"],
    ["BEER", "beer"],
    ["SOFT DRINK", "soft drink"],
    ["Pizzas", "pizza"],
    ["TOPPINGS", undefined],
    ["DESSERT", undefined],
    ["DRINK", undefined],
    ["APPETIZERS", undefined],
    ["ENTREES", undefined],
    ["R.P.HALL", undefined],
  ] as const) {
    assert.equal(findSectionKind(list, header)?.title, title, header);
  }
});

test("finds dishes by what they're under", () => {
  for (const [section, name, title] of [
    ["RAMEN", "Miso", "ramen"],
    ["RAMEN", "Naruto", "ramen"],
    ["RAMEN", "Tan Tan", "dandan noodles"],
    ["RAMEN", "Sura Tan", "Hot and sour soup noodles"],
    ["RAMEN", "Gyoza", "gyoza"],
    ["RAMEN", "Cilantro Bomb (Tom Yum Ramen)", "tom yum"],
    ["SAKE ONE CUP", "Kitaro Jun-Gin", "sake"],
    ["SAKE ONE CUP", "Oyaji Gokuraku", "sake"],
    ["SAKE ONE CUP", "Ozeki Nigori", "nigori"],
    ["SAKE ONE CUP", "J-Pop Chu-Hi", "chūhai"],
    ["BEER", "Asahi", "Asahi Super Dry"],
    ["SOUP", "Miso", "miso soup"],
    ["PIZZA", "Margherita", "Pizza Margherita"],
    ["PIZZA", "Prosciutto", "pizza"],
    ["PIZZA", "Vegetariana", "pizza"],
    ["RAMEN", "Chicken", "ramen"],
    ["SUSHI", "Shrimp Tempura Roll", "sushi"],
    ["PASTA", "Lasagna", "lasagna"],
    ["CHEESE", "Brie", "brie"],
    [undefined, "Miso", "miso"],
  ] as const) {
    const kind = section && findSectionKind(list, section);
    assert.equal(
      titleOf(name, { kind })?.toLowerCase(),
      title.toLowerCase(),
      `${section}: ${name}`,
    );
  }
});

test("finds dishes by where the rest of the menu is from", () => {
  const box = { left: 0, top: 0, width: 0, height: 0 };
  const menu = (...names: string[]) =>
    names.map((name) => ({ name, line: { text: name, confidence: 1, box, size: 0 } }));
  assert.equal(findCuisine(list, menu("Shoyu Ramen", "Udon", "Kimchi")), "Japanese");
  assert.equal(findCuisine(list, menu("Fish and Chips", "Udon")), undefined);
  assert.equal(titleOf("Fishcake", { cuisine: "Japanese" }), "kamaboko");
  assert.equal(titleOf("Fishcake", {}), "fishcake");
  assert.equal(titleOf("Noodle", { cuisine: "Japanese" }), "noodle");
  assert.equal(titleOf("Green Tea", { cuisine: "Japanese" }), "green tea");
  assert.equal(titleOf("Chicken Cutlet Curry", { cuisine: "Japanese" }), "katsukarē");
});

test("corrects words with letters that look alike", () => {
  assert.equal(correctMisread(list, "Extra Noodie"), "Extra noodle");
  assert.equal(correctMisread(list, "Calpico"), "Calpico");
  assert.equal(correctMisread(list, "Pad Thai"), "Pad Thai");
});

test("distinguishes restaurant shorthand from unrelated foods", () => {
  const line = { text: "", confidence: 1, box: { left: 0, top: 0, width: 1, height: 1 }, size: 1 };
  const order = (...names: string[]) =>
    matchMenu(
      names.map((name) => ({ name, line })),
      list,
    );
  assert.equal(
    order("Double-Double", "Cheeseburger")[0]?.info?.title,
    "Double-Double cheeseburger",
  );
  assert.notEqual(order("Double-Double", "Coffee")[0]?.info?.title, "Double-Double cheeseburger");
  assert.equal(order("Maxi Bo Bun")[0]?.info?.title, "Bò bún");
});
