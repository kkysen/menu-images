export type Box = { left: number; top: number; width: number; height: number };
export type Spot = {
  left: number;
  top: number;
  size: number;
  /** Whether the lines are too close together for photos to be above each other. */
  tight?: boolean;
};

/** Bigger than this and photos hide too much of the menu. */
const MAX_SIZE = 56;
/** Smaller than this and photos can't be recognized, so they're left out. */
const MIN_SIZE = 20;
/** Big enough to recognize most photos at a glance. */
const CLEAR_SIZE = 24;
const MAX_OPENING_SCALE = 6;
const STEP = 4;
const GAP = 4;

function overlap(a: Box, b: Box): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

/**
 * Where to put a round photo for each of `dishes`, right of its name and any price next to it,
 * as big as fits without covering any of `texts` or another dish's photo. All of them are in screen pixels.
 * If there's no room after the price, they go before it.
 * On tightly spaced lines, photos zigzag so that each is big enough.
 * Zooming in spreads the text apart, so the photos grow. Those without enough room are `undefined`.
 * `pictureRight` is where the picture ends, which is past the screen when zoomed in.
 */
export function placeMarkers(
  dishes: readonly Box[],
  texts: readonly Box[],
  screenWidth: number,
  pictureRight: number,
): (Spot | undefined)[] {
  const starts = dishes.map((dish) => afterPrice(dish, texts));
  const obstacles = texts.map(shrink);
  const tight = new Set<number>();
  /** Those without room after the name and price, and what to do if there's none before the price. */
  const crowded = new Map<number, Spot | undefined>();
  const spots = dishes.map((dish, i): Spot | undefined => {
    const middle = dish.top + dish.height / 2;
    const start = starts[i] ?? dish.left + dish.width;
    // Half of the way to the next dishes' photos each.
    const room = dishes.map((other, j) => {
      const apart = Math.abs(other.top + other.height / 2 - middle);
      const beside = Math.abs((starts[j] ?? 0) - start) < MAX_SIZE;
      return i !== j && beside && apart > 0 ? apart : MAX_SIZE;
    });
    const biggest = Math.min(MAX_SIZE, ...room);
    const left = start + GAP;
    // Any closer together, and two columns of photos aren't enough.
    if (biggest < CLEAR_SIZE / 2) {
      return undefined;
    }
    if (biggest < CLEAR_SIZE && left + CLEAR_SIZE <= pictureRight) {
      tight.add(i);
      return undefined;
    }
    if (biggest < MIN_SIZE) {
      crowded.set(i, undefined);
      return undefined;
    }
    if (left + MIN_SIZE > pictureRight) {
      // It reaches the end of the picture, so moving the menu never makes room next to it.
      crowded.set(i, {
        left: Math.min(left, pictureRight - MIN_SIZE),
        top: middle - MIN_SIZE / 2,
        size: MIN_SIZE,
      });
      return undefined;
    }
    for (let size = biggest; ; size = Math.max(MIN_SIZE, size - STEP)) {
      const box = { left, top: middle - size / 2, width: size, height: size };
      // Past the edge, it's shown once the menu is moved.
      const cut = left < screenWidth && left + size > screenWidth;
      if (!cut && !obstacles.some((text) => overlap(text, box))) {
        return { left, top: box.top, size };
      }
      if (size === MIN_SIZE) {
        if (!cut) {
          crowded.set(i, undefined);
        }
        return undefined;
      }
    }
  });
  const taken = spots.filter((spot) => spot !== undefined);
  const downward = (a: number, b: number) => (dishes[a]?.top ?? 0) - (dishes[b]?.top ?? 0);
  function add(i: number, spot: Spot) {
    // It keeps its place while it's cut off by the edge, so the others don't jump as the menu moves.
    taken.push(spot);
    if (spot.left >= screenWidth || spot.left + spot.size <= screenWidth) {
      spots[i] = spot;
    }
  }
  for (const i of [...tight].toSorted(downward)) {
    const dish = dishes[i];
    const start = starts[i];
    if (!dish || start === undefined) {
      continue;
    }
    const spot = zigzag(dish, start + GAP, obstacles, taken);
    if (spot && spot.left + spot.size <= pictureRight) {
      add(i, spot);
    } else {
      crowded.set(i, undefined);
    }
  }
  for (const i of [...crowded.keys()].toSorted(downward)) {
    const dish = dishes[i];
    if (!dish) {
      continue;
    }
    const end = dish.left + dish.width;
    const spot = zigzag(dish, end + GAP, obstacles, taken);
    const last = crowded.get(i);
    if (spot && spot.left + spot.size <= (starts[i] ?? end)) {
      add(i, spot);
    } else if (last) {
      add(i, last);
    }
  }
  return spots;
}

/** The first place right of a dish that's clear of the text and of the photos in `taken`. */
function zigzag(
  dish: Box,
  start: number,
  obstacles: readonly Box[],
  taken: readonly Spot[],
): Spot | undefined {
  const middle = dish.top + dish.height / 2;
  for (const size of [CLEAR_SIZE, MIN_SIZE]) {
    const top = middle - size / 2;
    const near = taken
      .map((spot) => ({ left: spot.left, top: spot.top, width: spot.size, height: spot.size }))
      .filter((box) => box.top < top + size && top < box.top + box.height);
    const lefts = [start, ...near.map((box) => box.left + box.width + GAP / 2)]
      // Further away, it isn't clear which dish it's for.
      .filter((left) => left >= start && left <= start + 2 * CLEAR_SIZE)
      .toSorted((a, b) => a - b);
    for (const left of lefts) {
      const box = { left, top, width: size, height: size };
      if (![...near, ...obstacles].some((other) => overlap(other, box))) {
        return { left, top, size, tight: true };
      }
    }
  }
  return undefined;
}

/**
 * How far to zoom in for at least half of the photos to be clear, for menus with small text.
 * `dishes` and `texts` are where they are on a screen that's `screenWidth` wide before zooming.
 */
export function openingScale(
  dishes: readonly Box[],
  texts: readonly Box[],
  screenWidth: number,
): number {
  const widths = dishes.map(({ width }) => width).toSorted((a, b) => a - b);
  // Most names still fit on the screen with their photo.
  const wide = widths[Math.floor(widths.length * 0.8)] ?? 0;
  const most = Math.min(
    MAX_OPENING_SCALE,
    (screenWidth - CLEAR_SIZE - 4 * GAP) / Math.max(1, wide),
  );
  for (let scale = 1; scale < most; scale *= 1.15) {
    const zoomed = ({ left, top, width, height }: Box): Box => ({
      left: left * scale,
      top: top * scale,
      width: width * scale,
      height: height * scale,
    });
    const spots = placeMarkers(dishes.map(zoomed), texts.map(zoomed), Infinity, Infinity);
    if (
      2 * spots.filter((spot) => spot && !spot.tight && spot.size >= CLEAR_SIZE).length >=
      dishes.length
    ) {
      return scale;
    }
  }
  return Math.max(1, most);
}

/**
 * The dish nearest the top left corner. The first one read can be in another column of a tilted menu,
 * or a heading in the middle of a column.
 */
export function openingDish(dishes: readonly Box[]): Box | undefined {
  return dishes.toSorted((a, b) => a.left + a.top - (b.left + b.top))[0];
}

/** The text itself: boxes have some space around it. */
function shrink({ left, top, width, height }: Box): Box {
  return { left, top: top + height * 0.2, width, height: height * 0.6 };
}

/** The right end of `dish`, or of the price right after it. */
function afterPrice(dish: Box, texts: readonly Box[]): number {
  const end = dish.left + dish.width;
  const middle = dish.top + dish.height / 2;
  const next = texts.find((text) => {
    const gap = text.left - end;
    return (
      gap > -dish.height / 2 &&
      gap < 3 * dish.height &&
      text.width < 3 * dish.height &&
      Math.abs(text.top + text.height / 2 - middle) < dish.height / 2
    );
  });
  return next ? next.left + next.width : end;
}
