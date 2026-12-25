import assert from "node:assert/strict";
import { test } from "bun:test";
import { type Box, openingDish, openingScale, placeMarkers } from "../src/markers.ts";

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  width,
  height,
});

test("zigzags photos on tightly spaced lines", () => {
  const dishes = Array.from({ length: 5 }, (_, i) => box(10, 20 * i, 100, 18));
  const spots = placeMarkers(dishes, dishes, 400, 400);
  assert.deepEqual(
    spots.map((spot) => [spot?.left, spot?.size]),
    [114, 140, 114, 140, 114].map((left) => [left, 24]),
  );
  // One that's cut off by the edge doesn't move the others.
  const cut = placeMarkers(dishes, dishes, 150, 400);
  assert.deepEqual(
    cut.map((spot) => spot?.left),
    [114, undefined, 114, undefined, 114],
  );
});

test("doesn't cover prices or descriptions", () => {
  const dish = box(10, 100, 80, 20);
  const price = box(100, 100, 15, 20);
  const description = box(10, 122, 300, 16);
  const [spot] = placeMarkers([dish], [dish, price, description], 400, 400);
  assert.ok(spot);
  assert.ok(spot.left >= 115);
  assert.ok(spot.top + spot.size <= 126);
  assert.ok(spot.size >= 24);
});

test("keeps photos on the screen", () => {
  const dish = box(10, 100, 380, 20);
  const [spot] = placeMarkers([dish], [dish], 400, 400);
  assert.ok(spot && spot.left + spot.size <= 400);
});

test("leaves out photos that would be too small", () => {
  const dishes = Array.from({ length: 5 }, (_, i) => box(10, 8 * i, 100, 7));
  assert.deepEqual(placeMarkers(dishes, dishes, 400, 400), Array(5).fill(undefined));
});

test("doesn't cover a name that continues off the screen", () => {
  const dish = box(300, 100, 150, 20);
  assert.equal(placeMarkers([dish], [dish], 400, 900)[0]?.left, 454);
  const cut = box(300, 100, 90, 20);
  assert.equal(placeMarkers([cut], [cut], 400, 900)[0], undefined);
});

test("zooms in on small text until the photos are clear", () => {
  const list = (gap: number) =>
    Array.from({ length: 9 }, (_, i) => box(10, gap * i, 4 * gap, gap - 2));
  assert.equal(openingScale(list(30), list(30), 400), 1);
  const scale = openingScale(list(10), list(10), 400);
  assert(scale >= 2.4 && scale < 3);
  // Long names have to fit on the screen too.
  const long = list(10).map((name) => ({ ...name, width: 300 }));
  assert(openingScale(long, long, 400) < 1.3);
});

test("opens at the top left, not at a higher column or a centered heading", () => {
  const first = box(10, 90, 60, 10);
  assert.equal(openingDish([box(250, 70, 60, 10), box(60, 76, 40, 10), first]), first);
  assert.equal(openingDish([]), undefined);
});

test("puts photos before the price when there's no room after it", () => {
  const dish = box(10, 100, 80, 20);
  const price = box(130, 100, 40, 20);
  const nextColumn = box(180, 100, 80, 20);
  const crowded = placeMarkers([dish], [dish, price, nextColumn], 400, 400)[0];
  assert.deepEqual([crowded?.left, crowded?.size], [94, 24]);
  const atEdge = placeMarkers([dish], [dish, price], 400, 172)[0];
  assert.deepEqual([atEdge?.left, atEdge?.size], [94, 24]);
  // Without room on either side, one at the edge of the picture covers the end of the price.
  const near = box(95, 100, 40, 20);
  assert.equal(placeMarkers([dish], [dish, near], 400, 137)[0]?.left, 117);
});
