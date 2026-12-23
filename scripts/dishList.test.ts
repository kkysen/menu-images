import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "bun:test";
import { findClosest, findListed, parseDishList } from "../src/dishList.ts";

const list = parseDishList(readFileSync(join(import.meta.dir, "../data/dishes.tsv"), "utf8"));

test("finds dishes by their names in any language", () => {
  for (const [name, title] of [
    ["PAD THAI", "pad thai"],
    ["ผัดไทย", "pad thai"],
    ["親子丼", "oyakodon"],
    ["宫保鸡丁", "Kung Pao chicken"],
    ["김치찌개", "Kimchi-jjigae"],
    ["Борщ", "borscht"],
    ["كشري", "koshari"],
    ["पनीर टिक्का", "paneer tikka"],
    ["Σουβλάκι", "Souvlaki"],
    ["Creme Brulee", "crème brûlée"],
    ["Banh Mi", "bánh mì"],
  ] as const) {
    assert.equal(findListed(list, name)?.title, title);
  }
});

test("finds what a dish that isn't in the list is a kind of", () => {
  for (const [name, title] of [
    ["Grandma's Sunday Meatloaf", "meatloaf"],
    ["Shrimp Tempura", "tempura"],
    ["Pho Tai", "pho"],
    ["Pork Buns", "bun"],
    ["Rigatoni alla Vodka", "rigatoni"],
    ["Bagel with Cream Cheese", "bagel"],
    ["Gnocchi al Pesto", "gnocchi"],
    ["Hot Sake", "sake"],
    ["Vegetable Ramen (Shoyu or Miso)", "ramen"],
    ["Cilantro Bomb (Tom Yum Ramen)", "tom yum"],
    ["とんかつ定食", "tonkatsu"],
    // Misread by one letter.
    ["비빙밥", "bibimbap"],
  ] as const) {
    assert.equal(findListed(list, name), undefined);
    const closest = findClosest(list, name);
    assert.equal(closest?.title, title);
    assert.equal(closest?.similar, true);
  }
});

test("prefers common restaurant meanings over names of cultivars or unrelated aliases", () => {
  assert.equal(findListed(list, "Fish")?.title, "fish as food");
  assert.equal(findListed(list, "Coke")?.title, "Coca-Cola");
  assert.equal(findListed(list, "Shakes")?.title, "milkshake");
  assert.equal(findListed(list, "Prawn Chips")?.title, "prawn cracker");
  assert.equal(findListed(list, "Chicken 65")?.title, "Chicken 65");
});

test("finds nothing for what isn't like any dish", () => {
  assert.equal(findClosest(list, "Dragon Roll"), undefined);
  assert.equal(findClosest(list, "Calpico"), undefined);
  assert.equal(findClosest(list, "Sura Tan"), undefined);
  assert.equal(findClosest(list, "Sex on the Beach"), undefined);
});

test("doesn't have what nobody wants to see on a menu", () => {
  for (const name of ["Food play", "breast milk", "dog meat", "cat food"]) {
    assert.equal(findListed(list, name), undefined);
  }
});
