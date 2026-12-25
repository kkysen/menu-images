export type Box = { left: number; top: number; width: number; height: number };
export type Spot = { left: number; top: number; size: number };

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
  return dishes.map((dish, i) => {
    const middle = dish.top + dish.height / 2;
    const start = starts[i] ?? dish.left + dish.width;
    // Half of the way to the next dishes' photos each.
    const room = dishes.map((other, j) => {
      const apart = Math.abs(other.top + other.height / 2 - middle);
      const beside = Math.abs((starts[j] ?? 0) - start) < MAX_SIZE;
      return i !== j && beside && apart > 0 ? apart : MAX_SIZE;
    });
    const biggest = Math.min(MAX_SIZE, ...room);
    if (biggest < MIN_SIZE) {
      return undefined;
    }
    const left = start + GAP;
    if (left + MIN_SIZE > pictureRight) {
      // The name reaches the end of the picture, so moving the menu never makes room next to it.
      return {
        left: Math.min(left, pictureRight - MIN_SIZE),
        top: middle - MIN_SIZE / 2,
        size: MIN_SIZE,
      };
    }
    for (let size = biggest; ; size = Math.max(MIN_SIZE, size - STEP)) {
      const box = { left, top: middle - size / 2, width: size, height: size };
      // Past the edge, it's shown once the menu is moved.
      const cut = left < screenWidth && left + size > screenWidth;
      if (!cut && !obstacles.some((text) => overlap(text, box))) {
        return { left, top: box.top, size };
      }
      if (size === MIN_SIZE) {
        return undefined;
      }
    }
  });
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
    if (2 * spots.filter((spot) => spot && spot.size >= CLEAR_SIZE).length >= dishes.length) {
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
