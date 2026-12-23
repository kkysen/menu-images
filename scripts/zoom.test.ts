import assert from "node:assert/strict";
import { test } from "bun:test";
import { keepInside, zoomBy } from "../src/zoom.ts";

test("zooms around the fingers", () => {
  const view = zoomBy({ scale: 2, x: -50, y: 10 }, 1.5, { x: 100, y: 200 }, { x: 110, y: 190 });
  assert.equal(view.scale, 3);
  // The point that was under the fingers is where they are now.
  assert.equal(((100 - -50) / 2) * 3 + view.x, 110);
  assert.equal(((200 - 10) / 2) * 3 + view.y, 190);
});

test("doesn't zoom out past the whole picture, or in too far", () => {
  const middle = { x: 50, y: 50 };
  assert.equal(zoomBy({ scale: 2, x: 0, y: 0 }, 0.1, middle, middle).scale, 1);
  assert.equal(zoomBy({ scale: 2, x: 0, y: 0 }, 100, middle, middle).scale, 8);
});

test("keeps the picture on the screen", () => {
  const [picture, screen] = [
    { start: 10, end: 90 },
    { start: 0, end: 100 },
  ];
  assert.equal(keepInside(500, 2, picture, screen), -20);
  assert.equal(keepInside(-500, 2, picture, screen), -80);
  assert.equal(keepInside(-40, 2, picture, screen), -40);
});
