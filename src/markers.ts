export type Box = { left: number; top: number; width: number; height: number };
export type Spot = { left: number; top: number; size: number };

/** Bigger than this and photos hide too much of the menu. */
const MAX_SIZE = 56;
/** Smaller than this and photos can't be recognized. */
const MIN_SIZE = 12;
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
 * Zooming in spreads the text apart, so the photos grow.
 */
export function placeMarkers(
  dishes: readonly Box[],
  texts: readonly Box[],
  screenWidth: number,
): Spot[] {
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
    const spotOf = (size: number): Spot => {
      // Still on screen, if the start of the name is.
      const edge = screenWidth - size - GAP;
      const left = dish.left < edge ? Math.min(start + GAP, edge) : start + GAP;
      return { left, top: middle - size / 2, size };
    };
    for (let size = biggest; size > MIN_SIZE; size -= STEP) {
      const spot = spotOf(size);
      const box = { left: spot.left, top: spot.top, width: size, height: size };
      if (!obstacles.some((text) => overlap(text, box))) {
        return spot;
      }
    }
    return spotOf(MIN_SIZE);
  });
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
