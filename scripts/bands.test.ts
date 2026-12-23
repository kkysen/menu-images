import { test } from "bun:test";
import assert from "node:assert/strict";
import { type Brightness, hasMovingBands } from "../src/bands.ts";

const SIZE = 64;
/** When each frame is taken, in seconds, from a video with 30 frames a second. */
const TIMES = [0, 2, 5, 8, 12, 14, 18, 21, 25, 27, 31, 34].map((frame) => frame / 30);
/** How long the camera takes to read all of its lines. */
const READOUT = 0.012;

/** Something like a page of text: light, with dark lines of different lengths. */
function page(x: number, y: number): number {
  const line = Math.floor((y + 600) / 3);
  return line % 2 === 0 && x > 6 && x < 40 + ((line * 7) % 20) ? 0.2 : 0.9;
}

/** Paper that isn't lit evenly. */
function shade(x: number, y: number): number {
  return 0.7 + 0.3 * (x / SIZE) - 0.2 * (y / SIZE) ** 2;
}

function video(pixel: (x: number, y: number, time: number) => number): Brightness[] {
  // Always the same noise, so that a test can't fail only sometimes.
  let state = 7;
  const noise = () => {
    state = (state * 48271) % 2147483647;
    return 0.02 * (state / 2147483647 - 0.5);
  };
  return TIMES.map((time) => ({
    size: SIZE,
    pixels: Float64Array.from({ length: SIZE * SIZE }, (_, i) =>
      Math.min(1, Math.max(0, pixel(i % SIZE, Math.floor(i / SIZE), time) + noise())),
    ),
  }));
}

/** The light from a screen from the start until `time`, if it's lit for `duty` of each refresh. */
function light(time: number, hz: number, duty: number): number {
  const refreshes = Math.floor(time * hz);
  return (refreshes + Math.min(time * hz - refreshes, duty) / duty) / hz;
}

type Screen = { hz: number; duty: number; exposure: number; down?: boolean };

/** A screen filmed by a slightly shaky hand, with the bands down the image or across it. */
function screen({ hz, duty, exposure, down }: Screen): Brightness[] {
  return video((x, y, time) => {
    const start = time + ((down ? y : x) / SIZE) * READOUT;
    const lit = (light(start + exposure, hz, duty) - light(start, hz, duty)) / exposure;
    const shake = Math.round(Math.sin(time * 3));
    return 0.6 * lit * page(x + shake, y);
  });
}

for (const hz of [60.4, 120.4, 144, 165, 240.5]) {
  for (const down of [false, true]) {
    test(`finds the bands of a ${hz} Hz screen ${down ? "down" : "across"} the image`, () => {
      assert.equal(hasMovingBands(screen({ hz, duty: 0.35, exposure: 1 / 200, down })), true);
    });
  }
}

test("ignores a screen when the exposure matches it", () => {
  for (const exposure of [1 / 60, 1 / 120]) {
    assert.equal(hasMovingBands(screen({ hz: 120.4, duty: 0.35, exposure })), false);
  }
});

test("ignores a still page", () => {
  assert.equal(hasMovingBands(video(page)), false);
});

test("ignores a page that gets brighter and darker as a whole", () => {
  const changing = video((x, y, time) => page(x, y) * (0.8 + 0.2 * Math.sin(8 * time)));
  assert.equal(hasMovingBands(changing), false);
});

for (const [dx, dy] of [
  [2, 0],
  [0, 2],
  [2, 2],
  [5, 1],
  [1, 6],
] as const) {
  test(`ignores paper with a phone shaking by ${dx}, ${dy}`, () => {
    const shaking = video((x, y, time) => {
      const left = Math.round(dx * Math.sin(5 * time));
      const top = Math.round(dy * Math.cos(4 * time));
      return 0.8 * page(x + left, y + top) * shade(x, y);
    });
    assert.equal(hasMovingBands(shaking), false);
  });
}

test("ignores the edge of a menu moving", () => {
  const moving = video((x, y, time) => (x + 8 * Math.sin(3 * time) > 45 ? 0.15 : 0.8 * page(x, y)));
  assert.equal(hasMovingBands(moving), false);
});
