import { test } from "bun:test";
import assert from "node:assert/strict";
import { mostRelevant, type Result } from "../src/relevance.ts";

const isAboutDish = (dish: string, result: Result) =>
  mostRelevant(dish, [result], (r) => r) !== undefined;

const result = (title: string, text: string, ...categories: string[]): Result => ({
  title,
  text,
  categories,
});

test("never shows anything sexual, even if it's about food", () => {
  const foodPlay = result("Food play", "", "Paraphilias", "Sexual fetishism", "Food and drink");
  assert.equal(isAboutDish("Sake Soft Drink", foodPlay), false);
  assert.equal(isAboutDish("Food Play", foodPlay), false);
  assert.equal(isAboutDish("Sake", result("Sake", "", "Sake", "Nude women with food")), false);
});

test("shows dishes with names that only sound bad", () => {
  assert.equal(
    isAboutDish("Chicken Breast", result("Chicken breast", "", "Chicken breasts")),
    true,
  );
  assert.equal(
    isAboutDish("Spotted Dick", result("Spotted dick", "", "British puddings", "Steamed foods")),
    true,
  );
});

test("ignores results about something else", () => {
  const pepsi = result("Pepsi", "Pepsi is a carbonated soft drink", "Caffeinated soft drinks");
  assert.equal(isAboutDish("Sake Soft Drink", pepsi), false);
  assert.equal(
    isAboutDish("Turkey Club", result("Turkey", "A country", "Countries in Asia")),
    false,
  );
});

test("ignores other dishes that only share a word", () => {
  const candy = result("Tootsie Roll", "A chewy candy", "Chocolate confectionery");
  assert.equal(isAboutDish("Dragon Roll", candy), false);
  const tempura = result("Tempura", "Fried in batter", "Deep fried foods");
  assert.equal(isAboutDish("Shrimp Tempura", tempura), true);
});

test("finds dishes by another name or spelling", () => {
  const guaBao = result(
    "Gua bao",
    "Pork belly buns with a slice of stewed meat",
    "Taiwanese pork dishes",
  );
  assert.equal(isAboutDish("Pork Buns", guaBao), true);
  assert.equal(isAboutDish("Xiao Long Bao", result("Xiaolongbao", "", "Dumplings")), true);
  assert.equal(isAboutDish("Pho", result("Phở", "", "Vietnamese noodle dishes")), true);
});

test("prefers the result that mentions more of the dish", () => {
  const steak = result("Steak tartare", "Raw beef", "Beef dishes");
  const tuna = result("Tuna tartare", "Raw tuna", "Uncooked fish dishes");
  assert.equal(
    mostRelevant("Tuna Tartare", [steak, tuna], (r) => r),
    tuna,
  );
});

test("shows drinks that are also companies, but not other companies", () => {
  const calpis = result("Calpis", "", "Drink companies of Japan", "Japanese drink brands");
  assert.equal(isAboutDish("Calpis", calpis), true);
  const brewer = result("Sapporo Breweries", "", "Beer companies of Japan");
  assert.equal(isAboutDish("Sapporo", brewer), false);
});

test("ignores restaurants", () => {
  const chain = result("Gyoza no Ohsho", "", "Japanese cuisine", "Restaurant chains in Japan");
  assert.equal(isAboutDish("Gyoza", chain), false);
});
