import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  findTextBoxes,
  joinSplitLines,
  restoreShortLines,
  type TextBox,
} from "../src/textBoxes.ts";

/** A map with a tilted bar of text at each of `bars`. */
function mapWith(size: number, bars: readonly TextBox[]): Float32Array {
  return Float32Array.from({ length: size * size }, (_, i) => {
    const [px, py] = [(i % size) + 0.5, Math.floor(i / size) + 0.5];
    return bars.some(({ x, y, width, height, angle }) => {
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const along = (px - x) * cos + (py - y) * sin;
      const across = (py - y) * cos - (px - x) * sin;
      return Math.abs(along) <= width / 2 && Math.abs(across) <= height / 2;
    })
      ? 0.9
      : 0;
  });
}

function near(actual: number, expected: number, tolerance: number) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} isn't close to ${expected}`);
}

for (const degrees of [-10, 0, 4, 20]) {
  test(`finds a line tilted by ${degrees}°`, () => {
    const angle = (degrees * Math.PI) / 180;
    const boxes = findTextBoxes(
      mapWith(200, [{ x: 100, y: 90, width: 120, height: 10, angle }]),
      200,
      200,
    );
    assert.equal(boxes.length, 1);
    const [box] = boxes;
    assert.ok(box);
    near(box.x, 100, 1.5);
    near(box.y, 90, 1.5);
    near(box.angle, angle, 0.03);
    // Bigger than the bar, but not by much.
    assert.ok(box.width > 120 && box.width < 145);
    assert.ok(box.height > 14 && box.height < 32);
  });
}

test("ignores specks", () => {
  assert.deepEqual(
    findTextBoxes(mapWith(50, [{ x: 20, y: 20, width: 2, height: 2, angle: 0 }]), 50, 50),
    [],
  );
});

test("recovers the full ink around a short name between other priced dishes", () => {
  const fragment = { x: 36, y: 50, width: 7, height: 9, angle: 0 };
  const name = { x: 58, y: 20, width: 60, height: 20, angle: 0 };
  const price = { ...name, x: 160, y: 50, width: 26 };
  const neighbors = [name, { ...name, y: 80 }, { ...price, y: 20 }];
  const pixels = new Uint8ClampedArray(200 * 100 * 4);
  const read = (boxes: TextBox[]) => restoreShortLines([fragment, ...boxes], pixels, 200, 100)[0];
  const aligned = [...neighbors, price];
  assert.deepEqual(read(aligned), fragment);
  for (let y = 40; y < 60; y++) {
    const row = 200 * y;
    pixels.fill(255, 4 * (row + 30), 4 * (row + 42));
    pixels.fill(255, 4 * (row + 46), 4 * (row + 58));
  }
  assert.deepEqual(read(aligned), { x: 44, y: 50, width: 40, height: 24, angle: 0 });
  assert.deepEqual(read(neighbors), fragment);
  assert.deepEqual(read([...aligned, { ...name, y: 50 }]), fragment);
  pixels.fill(255);
  assert.deepEqual(read(aligned), fragment);
});

test("joins a split line, but not columns, prices, or other lines", () => {
  const box = (x: number, y: number, width: number, height = 20): TextBox => ({
    x,
    y,
    width,
    height,
    angle: 0,
  });
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 11, 100)]).length, 1);
  assert.equal(joinSplitLines([box(50, 10, 100), box(250, 10, 100)]).length, 2);
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 30, 100)]).length, 2);
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 10, 100, 40)]).length, 2);
});
