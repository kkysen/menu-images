import assert from "node:assert/strict";
import { test } from "bun:test";
import { type Box, placeMarkers } from "../src/markers.ts";

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  width,
  height,
});

test("makes photos as small as a tight list needs", () => {
  const dishes = Array.from({ length: 5 }, (_, i) => box(10, 20 * i, 100, 18));
  const spots = placeMarkers(dishes, dishes, 400);
  assert.deepEqual(
    spots.map(({ size }) => size),
    [20, 20, 20, 20, 20],
  );
});

test("doesn't cover prices or descriptions", () => {
  const dish = box(10, 100, 80, 20);
  const price = box(100, 100, 15, 20);
  const description = box(10, 122, 300, 16);
  const [spot] = placeMarkers([dish], [dish, price, description], 400);
  assert.ok(spot);
  assert.ok(spot.left >= 115);
  assert.ok(spot.top + spot.size <= 126);
  assert.ok(spot.size >= 24);
});

test("keeps photos on the screen", () => {
  const dish = box(10, 100, 380, 20);
  const [spot] = placeMarkers([dish], [dish], 400);
  assert.ok(spot && spot.left + spot.size <= 400);
});
