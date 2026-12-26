import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "bun:test";
import { dishKey } from "../src/dishKey.ts";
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

test("corrects an error at either end of an unspaced name or inside it", () => {
  const catalog = parseDishList("Q1\tPeking duck\t00/duck.jpg\t12\t=\t\t\tpekingduck\t\t北京烤鸭");
  for (const name of ["呀京烤鸭", "北京烤呀", "北京拷鸭", "京烤鸭", "北京烤", "北京烤鸭鸭"]) {
    assert.equal(findClosest(catalog, name)?.title, "Peking duck");
  }
  assert.equal(findClosest(catalog, "呀京烤呀"), undefined);
});

test("keeps different dishes apart even when accents or transliterations collide", () => {
  assert.equal(dishKey("Bœuf"), dishKey("Boeuf"));
  assert.equal(dishKey("Æbleskiver"), dishKey("Aebleskiver"));
  assert.equal(findListed(list, "Bò kho")?.title, "Bò kho");
  assert.equal(findListed(list, "Bo kho")?.title, "Bò kho");
  assert.equal(findListed(list, "Bò khô")?.title, "jerky");
  assert.equal(findListed(list, "Bò bún")?.title, "Bò bún");
  assert.equal(findListed(list, "Bún bò Huế")?.title, "bún bò Huế");
  assert.equal(findClosest(list, "Bún bì chay")?.title, "rice vermicelli");
  assert.equal(findClosest(list, "Pork buns")?.title, "bun");
  assert.equal(findClosest(list, "Nems porc ou poulet")?.title, "chả giò");
  assert.equal(findListed(list, "Dal Tarka")?.title, "Dal Tadka");
  assert.equal(findListed(list, "Tadka dal")?.title, "Dal Tadka");
  assert.equal(findListed(list, "మసాలా దోశ")?.title, "Masala dosa");
  assert.equal(findListed(list, "పెసరట్టు")?.title, "pesarattu");
  assert.equal(findListed(list, "มัสมั่น")?.title, "massaman curry");
});

test("prefers the main dish over a sauce, a flavor, or a different filling", () => {
  for (const name of ["Pepper Fish", "Mandarin Fish", "Fish in Pickle Sauce"]) {
    assert.equal(findClosest(list, name)?.title, "fish as food");
  }
  assert.equal(findListed(list, "Sweet & Sour Fish")?.title, "Sweet and sour fish");
  assert.equal(findListed(list, "Finger Fish")?.title, "fish finger");
  assert.equal(findListed(list, "Chilli Paneer")?.title, "Paneer Chilli");
  assert.equal(findListed(list, "Fish Tikka")?.title, "Fish tikka");
  assert.equal(findListed(list, "Paneer Tikka")?.title, "paneer tikka");
  const photos = ["Veg Fried Rice", "Chicken Fried Rice", "Egg Fried Rice"].map(
    (name) => findListed(list, name)?.imageUrl,
  );
  assert.ok(photos.every(Boolean));
  assert.equal(new Set(photos).size, 3);
});

test("doesn't have what nobody wants to see on a menu", () => {
  for (const name of ["Food play", "breast milk", "dog meat", "cat food"]) {
    assert.equal(findListed(list, name), undefined);
  }
});

test("knows what English menus call Chinese dishes", () => {
  for (const [name, title] of [
    ["Soup Dumplings", "xiaolongbao"],
    ["Pork Soup Dumplings", "xiaolongbao"],
    ["Steamed Juicy Buns", "xiaolongbao"],
    ["Pan-Fried Buns", "shengjian mantou"],
    ["Pan-Fried Soup Dumplings", "shengjian mantou"],
    ["Shrimp Dumplings", "har gow"],
    ["Boiled Dumplings", "jiaozi"],
    ["Pan-Fried Dumplings", "potsticker"],
    ["BBQ Pork Buns", "cha siu bao"],
    ["Sticky Rice in Lotus Leaf", "Lo mai gai"],
    ["Steamed Buns", "mantou"],
    ["Dry Pot", "mala xiang guo"],
  ] as const) {
    assert.equal(findListed(list, name)?.title, title, name);
  }
  const crab = findClosest(list, "Crab Soup Dumplings");
  assert.equal(crab?.title, "xiaolongbao");
  assert.equal(crab?.similar, true);
});
