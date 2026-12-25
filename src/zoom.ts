/** How the picture is shown: each point of it is scaled, then moved. */
export type View = { scale: number; x: number; y: number };
type Point = { x: number; y: number };
type Range = { start: number; end: number };

const MAX_SCALE = 8;
const DOUBLE_TAP_SCALE = 2.5;
const DOUBLE_TAP_MS = 300;
/** How far a finger can move and still be a tap. */
const TAP_DISTANCE = 8;
const WHOLE: View = { scale: 1, x: 0, y: 0 };

/** Zooms `view` by `factor`, with what's at `from` ending up at `to`. */
export function zoomBy({ scale, x, y }: View, factor: number, from: Point, to: Point): View {
  const next = Math.min(MAX_SCALE, Math.max(1, scale * factor));
  const change = next / scale;
  return { scale: next, x: to.x - (from.x - x) * change, y: to.y - (from.y - y) * change };
}

/** Keeps the part of the picture that's at `picture` when it isn't zoomed from leaving `screen`. */
export function keepInside(offset: number, scale: number, picture: Range, screen: Range): number {
  const atStart = screen.start - picture.start * scale;
  const atEnd = screen.end - picture.end * scale;
  return Math.min(Math.max(atStart, atEnd), Math.max(Math.min(atStart, atEnd), offset));
}

/**
 * Lets the picture in `viewer` be zoomed and moved with fingers, a mouse wheel, or a double tap,
 * instead of the browser zooming the whole page. `limit` keeps a view in bounds, and `onChange` shows it.
 * Buttons can also change the scale around the center of the visible photo.
 */
export function makeZoomable(
  viewer: HTMLElement,
  limit: (view: View) => View,
  onChange: (view: View) => void,
) {
  let view = WHOLE;
  const fingers = new Map<number, Point>();
  let start: Point = { x: 0, y: 0 };
  let moved = false;
  let lastTap: (Point & { time: number }) | undefined;

  function show(next: View) {
    view = next.scale === 1 ? WHOLE : limit(next);
    onChange(view);
  }

  function pointOf(event: MouseEvent): Point {
    const { left, top } = viewer.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  /** The middle of the first two fingers, and how far apart they are. */
  function grip(): Point & { distance: number } {
    const [a = start, b = a] = fingers.values();
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }

  viewer.addEventListener("pointerdown", (event) => {
    if (fingers.size === 0) {
      start = pointOf(event);
      moved = false;
    }
    fingers.set(event.pointerId, pointOf(event));
  });

  viewer.addEventListener("pointermove", (event) => {
    if (!fingers.has(event.pointerId)) {
      return;
    }
    const point = pointOf(event);
    if (!moved) {
      moved = fingers.size > 1 || Math.hypot(point.x - start.x, point.y - start.y) > TAP_DISTANCE;
      if (!moved) {
        return;
      }
    }
    // So that it keeps going when a finger leaves the picture.
    viewer.setPointerCapture(event.pointerId);
    const before = grip();
    fingers.set(event.pointerId, point);
    const after = grip();
    const factor = before.distance > 0 ? after.distance / before.distance : 1;
    show(zoomBy(view, factor, before, after));
  });

  function release(event: PointerEvent) {
    fingers.delete(event.pointerId);
  }
  viewer.addEventListener("pointercancel", release);
  viewer.addEventListener("pointerup", (event) => {
    release(event);
    // Buttons on the picture are for tapping once.
    if (moved || (event.target instanceof Element && event.target.closest("button"))) {
      lastTap = undefined;
      return;
    }
    const tap = { ...pointOf(event), time: event.timeStamp };
    if (
      lastTap &&
      tap.time - lastTap.time < DOUBLE_TAP_MS &&
      Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 4 * TAP_DISTANCE
    ) {
      show(view.scale > 1 ? WHOLE : zoomBy(view, DOUBLE_TAP_SCALE, tap, tap));
      lastTap = undefined;
    } else {
      lastTap = tap;
    }
  });

  // A finger that moved the picture may have been on a button, but didn't tap it.
  viewer.addEventListener(
    "click",
    (event) => {
      if (moved && event.detail !== 0) {
        event.stopPropagation();
        event.preventDefault();
      }
    },
    true,
  );

  viewer.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const point = pointOf(event);
      show(zoomBy(view, Math.exp(-event.deltaY / 300), point, point));
    },
    { passive: false },
  );

  // Safari's own event for zooming the page, which `touch-action` in `style.css` doesn't always stop.
  viewer.addEventListener("gesturestart", (event) => event.preventDefault());
  // The picture is a different size when the phone is turned.
  window.addEventListener("resize", () => show(view));

  return {
    show,
    reset() {
      lastTap = undefined;
      show(WHOLE);
    },
    step(factor: number) {
      const center = { x: viewer.clientWidth / 2, y: viewer.clientHeight / 2 };
      show(zoomBy(view, factor, center, center));
    },
  };
}
