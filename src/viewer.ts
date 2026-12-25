import type { Dish } from "./dishes";
import { element, icon, pressed } from "./dom";
import { type Box, openingDish, openingScale, placeMarkers } from "./markers";
import { keepInside, makeZoomable, type View } from "./zoom";

export const frame = element<HTMLCanvasElement>("frame");
const viewer = element("viewer");
const overlay = element("overlay");
const pins = element<HTMLButtonElement>("pins");
const fit = element("zoom-fit");
const zoomIn = element<HTMLButtonElement>("zoom-in");
const zoomOut = element<HTMLButtonElement>("zoom-out");
type Pin = { marker: HTMLButtonElement; words: HTMLButtonElement; photo: HTMLImageElement };
/** Big enough to notice, without drawing attention away from the photos. */
const MISSING_SIZE = 24;
/** How far from the corner of the screen the first dish is when zoomed in, with room for its heading. */
const OPENING_MARGIN = { x: 12, y: 60 };
/** Beside the gallery, the whole menu is shown, since the gallery has bigger photos. */
const alone = matchMedia("(max-width: 860px)");
const placed = new Map<Dish, Pin>();
let textBoxes: readonly Box[] = [];
let view: View = { scale: 1, x: 0, y: 0 };
let painting = false;
/** Whether the menu hasn't been shown since it was read. It can start behind the gallery. */
let unopened = false;

function frameArea() {
  const width = viewer.clientWidth;
  const height = viewer.clientHeight;
  const scale = Math.min(width / frame.width, height / frame.height);
  const left = (width - frame.width * scale) / 2;
  const top = (height - frame.height * scale) / 2;
  return { width, height, scale, left, top, right: width - left, bottom: height - top };
}

const zoom = makeZoomable(
  viewer,
  ({ scale, x, y }) => {
    const { left, right, top, bottom, width, height } = frameArea();
    return {
      scale,
      x: keepInside(x, scale, { start: left, end: right }, { start: 0, end: width }),
      y: keepInside(y, scale, { start: top, end: bottom }, { start: 0, end: height }),
    };
  },
  (next) => {
    view = next;
    scheduleLayout();
  },
);

/** Starts at the first dish, zoomed in if the photos would be too small. */
function openMenu(area: ReturnType<typeof frameArea>) {
  unopened = false;
  if (!alone.matches) {
    return;
  }
  const onScreen = (box: Box) => ({
    left: area.left + box.left * area.scale,
    top: area.top + box.top * area.scale,
    width: box.width * area.scale,
    height: box.height * area.scale,
  });
  const dishes = [...placed.keys()].map(({ line }) => onScreen(line.box));
  const scale = openingScale(dishes, textBoxes.map(onScreen), area.width);
  const first = openingDish(dishes);
  if (first) {
    zoom.show({
      scale,
      x: OPENING_MARGIN.x - first.left * scale,
      y: OPENING_MARGIN.y - first.top * scale,
    });
  }
}

function scheduleLayout() {
  if (painting) {
    return;
  }
  painting = true;
  requestAnimationFrame(() => {
    painting = false;
    const area = frameArea();
    if (!area.width || !area.height) {
      return;
    }
    if (unopened && placed.size) {
      openMenu(area);
    }
    frame.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    fit.textContent = `${Math.round(view.scale * 100)}%`;
    zoomOut.disabled = view.scale === 1;
    zoomIn.disabled = view.scale >= 8;
    if (!placed.size || overlay.hidden) {
      return;
    }
    const scale = area.scale * view.scale;
    const onScreen = (box: Box) => ({
      left: view.x + area.left * view.scale + box.left * scale,
      top: view.y + area.top * view.scale + box.top * scale,
      width: box.width * scale,
      height: box.height * scale,
    });
    const boxes = [...placed.keys()].map(({ line }) => onScreen(line.box));
    const spots = placeMarkers(
      boxes,
      textBoxes.map(onScreen),
      area.width,
      view.x + area.right * view.scale,
    );
    [...placed.values()].forEach(({ marker, words }, i) => {
      const box = boxes[i];
      const spot = spots[i];
      if (!box) {
        return;
      }
      position(words, box.left, box.top, box.width, box.height);
      marker.classList.toggle("no-room", !spot);
      if (!spot) {
        return;
      }
      const missing = marker.classList.contains("missing");
      const size = missing ? Math.min(spot.size, MISSING_SIZE) : spot.size;
      position(marker, spot.left, spot.top + (spot.size - size) / 2, size, size);
    });
  });
}

function position(node: HTMLElement, x: number, y: number, width: number, height: number) {
  node.style.transform = `translate(${x}px, ${y}px)`;
  node.style.width = `${width}px`;
  node.style.height = `${height}px`;
}

export function resetViewer(boxes: readonly Box[] = []) {
  overlay.replaceChildren();
  placed.clear();
  textBoxes = boxes;
  overlay.hidden = false;
  unopened = boxes.length > 0;
  pins.disabled = boxes.length === 0;
  pressed(pins, true);
  zoom.reset();
}

/** Returns the button over the dish's name, unless the dish isn't on the menu. */
export function addPin(dish: Dish, open: () => void): HTMLElement | undefined {
  if (!dish.line.box.width) {
    return undefined;
  }
  const marker = document.createElement("button");
  const words = document.createElement("button");
  const photo = document.createElement("img");
  photo.alt = "";
  photo.hidden = true;
  marker.className = "marker";
  words.className = "words";
  // The same controls are keyboard accessible in the gallery.
  for (const button of [marker, words]) {
    button.type = "button";
    button.tabIndex = -1;
    button.setAttribute("aria-label", dish.name);
    button.addEventListener("click", open);
  }
  marker.append(icon("dish"), photo);
  marker.hidden = true;
  overlay.append(words, marker);
  placed.set(dish, { marker, words, photo });
  scheduleLayout();
  return words;
}

export function removePin(dish: Dish) {
  const pin = placed.get(dish);
  pin?.words.remove();
  pin?.marker.remove();
  placed.delete(dish);
  scheduleLayout();
}

/** Without a photo, a small icon shows that the dish was still found. */
export function setPinPhoto(dish: Dish, url: string | undefined) {
  const pin = placed.get(dish);
  if (pin) {
    pin.marker.hidden = false;
    pin.marker.classList.toggle("missing", !url);
    pin.photo.hidden = !url;
    if (url) {
      pin.photo.src = url;
    }
    scheduleLayout();
  }
}

new ResizeObserver(scheduleLayout).observe(viewer);
fit.addEventListener("click", zoom.reset);
zoomIn.addEventListener("click", () => zoom.step(1.5));
zoomOut.addEventListener("click", () => zoom.step(1 / 1.5));
pins.addEventListener("click", () => {
  overlay.hidden = !overlay.hidden;
  pressed(pins, !overlay.hidden);
  scheduleLayout();
});
