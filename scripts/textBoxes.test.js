import assert from "node:assert/strict";
import { test } from "node:test";
import { findTextBoxes, joinSplitLines } from "../src/textBoxes.ts";

/** A map with a tilted bar of text at each of `bars`. */
function mapWith(size, bars) {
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

function near(actual, expected, tolerance) {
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
    near(boxes[0].x, 100, 1.5);
    near(boxes[0].y, 90, 1.5);
    near(boxes[0].angle, angle, 0.03);
    // Bigger than the bar, but not by much.
    assert.ok(boxes[0].width > 120 && boxes[0].width < 145);
    assert.ok(boxes[0].height > 14 && boxes[0].height < 32);
  });
}

test("ignores specks", () => {
  assert.deepEqual(
    findTextBoxes(mapWith(50, [{ x: 20, y: 20, width: 2, height: 2, angle: 0 }]), 50, 50),
    [],
  );
});

test("joins a split line, but not columns, prices, or other lines", () => {
  const box = (x, y, width, height = 20) => ({ x, y, width, height, angle: 0 });
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 11, 100)]).length, 1);
  assert.equal(joinSplitLines([box(50, 10, 100), box(250, 10, 100)]).length, 2);
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 30, 100)]).length, 2);
  assert.equal(joinSplitLines([box(50, 10, 100), box(152, 10, 100, 40)]).length, 2);
});
