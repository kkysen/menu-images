/** A rectangle that can be tilted: `angle` is how far its text turns clockwise, in radians. */
export type TextBox = { x: number; y: number; width: number; height: number; angle: number };

/** A line of text found in an image, with its bounding box in that image's pixels. */
export type TextLine = {
  text: string;
  confidence: number;
  box: { left: number; top: number; width: number; height: number };
  /** The height of its text, which is less than that of `box` if it's tilted. */
  size: number;
};

type Point = [x: number, y: number];

/** How likely a pixel has to be text to be part of a box. */
const PIXEL_THRESHOLD = 0.3;
/** How likely the pixels of a box have to be text on average. */
const BOX_THRESHOLD = 0.5;
/** The model marks only the middle of each line, so boxes have to grow by this. */
const GROW = 1.6;
const MIN_PIXELS = 12;

/** Finds the lines of text in the model's map of how likely each pixel is to be text. */
export function findTextBoxes(map: Float32Array, width: number, height: number): TextBox[] {
  const seen = new Uint8Array(map.length);
  const boxes: TextBox[] = [];
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || (map[start] ?? 0) < PIXEL_THRESHOLD) {
      continue;
    }
    const { points, count, sum } = floodFill(map, width, height, start, seen);
    if (count < MIN_PIXELS || sum / count < BOX_THRESHOLD) {
      continue;
    }
    boxes.push(grow(smallestBox(convexHull(points))));
  }
  return boxes;
}

/** Marks everything connected to `start` as seen, and returns the left and right end of each of its rows. */
function floodFill(
  map: Float32Array,
  width: number,
  height: number,
  start: number,
  seen: Uint8Array,
) {
  const ends = new Map<number, [left: number, right: number]>();
  const stack = [start];
  seen[start] = 1;
  let count = 0;
  let sum = 0;
  for (let pixel = stack.pop(); pixel !== undefined; pixel = stack.pop()) {
    const x = pixel % width;
    const y = (pixel - x) / width;
    count++;
    sum += map[pixel] ?? 0;
    const row = ends.get(y);
    if (row) {
      row[0] = Math.min(row[0], x);
      row[1] = Math.max(row[1], x);
    } else {
      ends.set(y, [x, x]);
    }
    for (const [nextX, nextY] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ] as const) {
      const next = nextY * width + nextX;
      const inside = nextX >= 0 && nextX < width && nextY >= 0 && nextY < height;
      if (inside && !seen[next] && (map[next] ?? 0) >= PIXEL_THRESHOLD) {
        seen[next] = 1;
        stack.push(next);
      }
    }
  }
  const points = [...ends].flatMap(([y, [left, right]]): Point[] => [
    [left, y],
    [right + 1, y],
    [left, y + 1],
    [right + 1, y + 1],
  ]);
  return { points, count, sum };
}

/** The corners of the smallest convex shape around `points`. */
function convexHull(points: Point[]): Point[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ordered: Iterable<Point>) => {
    const hull: Point[] = [];
    for (const point of ordered) {
      for (;;) {
        const [a, b] = hull.slice(-2);
        if (!a || !b) {
          break;
        }
        const turn = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
        if (turn > 0) {
          break;
        }
        hull.pop();
      }
      hull.push(point);
    }
    return hull.slice(0, -1);
  };
  return [...half(points), ...half(points.toReversed())];
}

/** The smallest rectangle around `hull`, which always has a side along one of its edges. */
function smallestBox(hull: Point[]): TextBox {
  let best: TextBox | undefined;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length] ?? a;
    // The nearest to level that the sides can be, since text on a menu is never far from it.
    const edge = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const angle = edge - Math.round(edge / (Math.PI / 2)) * (Math.PI / 2);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const along = hull.map(([x, y]) => x * cos + y * sin);
    const across = hull.map(([x, y]) => y * cos - x * sin);
    const [left, right] = [Math.min(...along), Math.max(...along)];
    const [top, bottom] = [Math.min(...across), Math.max(...across)];
    const box = { width: right - left, height: bottom - top };
    if (!best || box.width * box.height < best.width * best.height) {
      const [middle, center] = [(left + right) / 2, (top + bottom) / 2];
      best = { ...box, angle, x: middle * cos - center * sin, y: middle * sin + center * cos };
    }
  });
  return best ?? { x: 0, y: 0, width: 0, height: 0, angle: 0 };
}

function grow(box: TextBox): TextBox {
  const distance = (box.width * box.height * GROW) / (2 * (box.width + box.height));
  return { ...box, width: box.width + 2 * distance, height: box.height + 2 * distance };
}

/**
 * Joins boxes that are next to each other on the same line, in case a line was split between words.
 * Boxes farther apart than that are different columns, or a dish and its price.
 */
export function joinSplitLines(boxes: TextBox[]): TextBox[] {
  const joined: TextBox[] = [];
  for (const box of boxes.toSorted((a, b) => a.x - a.width / 2 - (b.x - b.width / 2))) {
    const index = joined.findIndex((left) => {
      const height = Math.min(left.height, box.height);
      const gap = box.x - box.width / 2 - (left.x + left.width / 2);
      const expectedY = left.y + (box.x - left.x) * Math.tan(left.angle);
      return (
        Math.max(left.height, box.height) < 1.5 * height &&
        Math.abs(box.angle - left.angle) < 0.1 &&
        Math.abs(box.y - expectedY) < 0.3 * height &&
        gap < 0.3 * height &&
        gap > -height
      );
    });
    const left = joined[index];
    if (!left) {
      joined.push(box);
      continue;
    }
    const start = left.x - left.width / 2;
    const end = Math.max(left.x + left.width / 2, box.x + box.width / 2);
    joined[index] = {
      x: (start + end) / 2,
      y: (left.y * left.width + box.y * box.width) / (left.width + box.width),
      width: end - start,
      height: Math.max(left.height, box.height),
      angle: left.angle,
    };
  }
  return joined;
}
