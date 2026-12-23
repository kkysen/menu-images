/** The brightness of a square image, as `size` rows of `size` pixels, each from 0 to 1. */
export type Brightness = { size: number; pixels: Float64Array };

/** The most bands to look for across the image; more than this are too fine to tell from text. */
const MAX_BANDS = 12;
/** How much brighter and darker the bands have to be, on average, as a fraction. */
const MIN_STRENGTH = 0.04;
/** How much of what changes has to be the bands. */
const MIN_SHARE = 0.65;
/** How many times stronger the changes have to be in the direction of the bands. */
const MIN_DIRECTION = 3;

/**
 * Whether there are bands moving across a video, as there are when filming a screen:
 * a phone's camera reads its sensor a line at a time, while the screen keeps flashing.
 * Moving the phone also changes the image, but not as a single wave in only one direction.
 */
export function hasMovingBands(frames: readonly Brightness[]): boolean {
  const rows = findBands(frames.map((frame) => profile(frame, "rows")));
  const columns = findBands(frames.map((frame) => profile(frame, "columns")));
  const [banded, other] = rows.strength > columns.strength ? [rows, columns] : [columns, rows];
  return (
    banded.strength >= MIN_STRENGTH &&
    banded.share >= MIN_SHARE &&
    banded.strength >= MIN_DIRECTION * other.strength
  );
}

/**
 * The brightness of the bright parts of each row or column, as a logarithm, so that bands add to it the same anywhere.
 * That's the paper around any text: lines of text are evenly spaced too, so they'd look like bands when the phone moves,
 * but only real bands make the paper itself darker.
 */
function profile({ size, pixels }: Brightness, direction: "rows" | "columns"): number[] {
  return Array.from({ length: size }, (_, line) => {
    const values = Float64Array.from({ length: size }, (_, i) => {
      return pixels[direction === "rows" ? line * size + i : i * size + line] ?? 0;
    });
    const brightest = values.sort().slice(Math.floor(size * 0.85), Math.floor(size * 0.97));
    // The addition keeps the noise of nearly black lines small.
    return Math.log(average(brightest) + 0.05);
  });
}

function average(values: ArrayLike<number>): number {
  return Array.from(values).reduce((sum, value) => sum + value, 0) / values.length;
}

function averageSquare(values: readonly number[]): number {
  return average(values.map((value) => value * value));
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
}

/** `values` without the part of them that's along `direction`, which has a length of 1. */
function without(values: readonly number[], direction: readonly number[]): number[] {
  const amount = dot(values, direction);
  return values.map((value, i) => value - amount * (direction[i] ?? 0));
}

/** Measures what changes between `profiles`, and how much of that is one wave, wherever it is in each. */
function findBands(profiles: readonly number[][]): { strength: number; share: number } {
  const length = profiles[0]?.length ?? 0;
  // What stays the same is what's being filmed.
  const still = Array.from({ length }, (_, x) => average(profiles.map((p) => p[x] ?? 0)));
  const changes = profiles.map((p) => {
    const change = p.map((value, x) => value - (still[x] ?? 0));
    const overall = average(change);
    return change.map((value) => value - overall);
  });
  const power = average(changes.map(averageSquare));
  if (power === 0) {
    return { strength: 0, share: 0 };
  }

  let leastLeft = power;
  // A 60 Hz screen has less than one whole band in the image.
  for (let bands = 0.5; bands <= MAX_BANDS; bands += 0.25) {
    const wave = waveDirections(length, bands);
    const left = average(changes.map((change) => averageSquare(wave.reduce(without, change))));
    leastLeft = Math.min(leastLeft, left);
  }
  return { strength: Math.sqrt(power), share: 1 - leastLeft / power };
}

/**
 * Perpendicular directions of length 1 that add up to any wave that repeats `bands` times.
 * They include a constant, since part of a wave doesn't average 0.
 */
function waveDirections(length: number, bands: number): number[][] {
  const angles = Array.from({ length }, (_, x) => (2 * Math.PI * bands * x) / length);
  const directions: number[][] = [];
  for (const values of [angles.map(() => 1), angles.map(Math.cos), angles.map(Math.sin)]) {
    const rest = directions.reduce(without, values);
    const size = Math.sqrt(dot(rest, rest));
    directions.push(rest.map((value) => value / size));
  }
  return directions;
}
