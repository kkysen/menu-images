import { type Brightness, hasMovingBands } from "./bands";

/** Manual exposure, which Chrome on Android has, but TypeScript's DOM types don't. */
type Range = { min: number; max: number };
type ExposureCapabilities = MediaTrackCapabilities & {
  exposureMode?: string[];
  /** In units of 100 µs. */
  exposureTime?: Range;
  iso?: Range;
};
type ExposureConstraints = MediaTrackConstraintSet & {
  focusMode?: string;
  exposureMode?: string;
  exposureTime?: number;
  iso?: number;
};

/**
 * Exposures that last for whole flashes of a screen, so every line of the image gets the same light.
 * 1/60 s works for any multiple of 60 Hz, but can be too bright, and then 1/120 s works for most screens.
 */
const EXPOSURES = [60, 120];

const SAMPLE_SIZE = 64;
/** Uneven, so that bands can't move by exactly one band each time, and seem not to move. */
const SAMPLE_DELAYS = [70, 110, 90, 130, 80, 120, 100, 140, 75, 115, 95];
/** How long a change of exposure takes to show up in the video. */
const SETTLE_MS = 500;
const CHECK_EVERY_MS = 1500;
/** How long to leave the exposure alone after failing to stop the flicker. */
const RETRY_AFTER_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Watches for the flicker of a screen in `video`, and matches the exposure to the screen while there is any.
 * Calls `onChange` with the exposure, or `undefined` once it's automatic again.
 * Returns once the camera is closed, or right away if its exposure can't be set.
 */
export async function reduceFlicker(
  track: MediaStreamTrack,
  video: HTMLVideoElement,
  onChange: (exposure: string | undefined) => void,
) {
  const { exposureMode, exposureTime, iso } = (track.getCapabilities?.() ??
    {}) as ExposureCapabilities;
  if (!exposureMode?.includes("manual") || !exposureMode.includes("continuous")) {
    return;
  }
  if (!exposureTime || !iso) {
    return;
  }

  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }

  const isLive = () => !document.hidden && !video.hidden && video.readyState >= 2;

  function sample(): Brightness {
    context?.drawImage(video, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = context?.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data ?? [];
    const pixels = new Float64Array(SAMPLE_SIZE * SAMPLE_SIZE);
    for (let i = 0; i < pixels.length; i++) {
      const [r = 0, g = 0, b = 0] = [data[4 * i], data[4 * i + 1], data[4 * i + 2]];
      // Undo the video's gamma, so that twice the light is twice the number.
      pixels[i] = ((r + g + b) / (3 * 255)) ** 2.2;
    }
    return { size: SAMPLE_SIZE, pixels };
  }

  /** The average brightness over a few frames, since flicker changes each one. */
  async function measureBrightness(): Promise<number> {
    let sum = 0;
    for (const delay of SAMPLE_DELAYS.slice(0, 3)) {
      const { pixels } = sample();
      sum += pixels.reduce((a, b) => a + b, 0) / pixels.length;
      await sleep(delay);
    }
    return sum / 3;
  }

  async function flickers(): Promise<boolean> {
    const frames = [sample()];
    for (const delay of SAMPLE_DELAYS) {
      await sleep(delay);
      if (!isLive()) {
        return false;
      }
      frames.push(sample());
    }
    return hasMovingBands(frames);
  }

  async function apply(exposure: ExposureConstraints) {
    // Constraints replace all of the earlier ones, so ask for autofocus again too.
    const constraints: ExposureConstraints = { focusMode: "continuous", ...exposure };
    await track.applyConstraints({ advanced: [constraints] });
    await sleep(SETTLE_MS);
  }

  /** Sets the exposure to 1/`perSecond` s, about as bright as `target`, if it can be that dark. */
  async function expose(perSecond: number, target: number, isoRange: Range): Promise<boolean> {
    let sensitivity = isoRange.min;
    for (let attempt = 0; attempt < 5; attempt++) {
      await apply({
        exposureMode: "manual",
        exposureTime: 10_000 / perSecond,
        iso: Math.round(sensitivity),
      });
      const ratio = target / Math.max(await measureBrightness(), 0.001);
      if (ratio > 0.7 && ratio < 1.3) {
        return true;
      }
      const next = Math.min(Math.max(sensitivity * ratio, isoRange.min), isoRange.max);
      if (Math.round(next) === Math.round(sensitivity)) {
        // As dark or as bright as it goes; slightly too bright is still better than flicker.
        return ratio > 0.5 && ratio < 2;
      }
      sensitivity = next;
    }
    return false;
  }

  /** Returns the exposure that stopped the flicker, or `undefined` if none did. */
  async function stopFlicker(isoRange: Range, timeRange: Range): Promise<number | undefined> {
    const target = await measureBrightness();
    for (const perSecond of EXPOSURES) {
      const time = 10_000 / perSecond;
      if (time < timeRange.min || time > timeRange.max) {
        continue;
      }
      if ((await expose(perSecond, target, isoRange)) && isLive() && !(await flickers())) {
        return perSecond;
      }
    }
    return undefined;
  }

  while (track.readyState === "live") {
    await sleep(CHECK_EVERY_MS);
    // Twice, so that a moment that only looks like flicker isn't enough.
    if (!isLive() || !(await flickers()) || !(await flickers())) {
      continue;
    }
    try {
      const perSecond = await stopFlicker(iso, exposureTime);
      if (perSecond !== undefined) {
        onChange(`1/${perSecond} s`);
        const brightness = await measureBrightness();
        // A manual exposure doesn't adapt, so go back to automatic once the light changes.
        let ratio = 1;
        while (track.readyState === "live" && ratio > 0.6 && ratio < 1.6) {
          await sleep(300);
          ratio = isLive() ? (await measureBrightness()) / brightness : 1;
        }
      }
      await apply({ exposureMode: "continuous" });
      onChange(undefined);
      if (perSecond === undefined) {
        await sleep(RETRY_AFTER_MS);
      }
    } catch (error) {
      console.warn("Could not set the exposure", error);
      return;
    }
  }
}
