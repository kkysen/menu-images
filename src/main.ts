import "./style.css";
import { onBackButton } from "./backButton";
import { describeCamera, openCamera, takePicture } from "./camera";
import { dishKey } from "./dishKey";
import { type Dish, findDishes } from "./dishes";
import { reduceFlicker } from "./flicker";
import type { DishInfo } from "./dishList";
import { deleteOldLookups, lookUpDish } from "./images";
import { type Box, placeMarkers } from "./markers";
import { loadOcr, readText } from "./ocr";
import { loadText, pictureKey, saveText } from "./savedTexts";
import { makeDraggable } from "./sheet";
import { offerUpdates } from "./update";
import { showVersion } from "./version";
import { keepInside, makeZoomable, type View } from "./zoom";

/**
 * Pictures are scaled down to this many pixels on their longest side, to save memory.
 * It's the size of 4K video, so that a frame of it is used at its full size.
 */
const MAX_FRAME_SIZE = 3840;

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const viewer = element<HTMLElement>("viewer");
const camera = element<HTMLVideoElement>("camera");
const frame = element<HTMLCanvasElement>("frame");
const overlay = element<HTMLDivElement>("overlay");
const status = element<HTMLParagraphElement>("status");
const results = element<HTMLElement>("results");
const resultsHandle = element<HTMLButtonElement>("results-handle");
const raiseResults = makeDraggable(results, resultsHandle);
const dishList = element<HTMLUListElement>("dish-list");
const capture = element<HTMLButtonElement>("capture");
const retake = element<HTMLButtonElement>("retake");
const upload = element<HTMLInputElement>("upload");
const details = element<HTMLDialogElement>("details");
const cameraInfo = element<HTMLSpanElement>("camera-info");

let scanId = 0;
let stream: MediaStream | undefined;
let ignoreBackButton: (() => void) | undefined;
let view: View = { scale: 1, x: 0, y: 0 };
/** What's over the frame for each dish. */
const placed = new Map<Dish, { marker: HTMLElement; words: HTMLElement }>();
/** All of the text in the frame, which markers shouldn't cover. */
let textBoxes: Box[] = [];
const showWhole = makeZoomable(
  viewer,
  limitView,
  // The live camera isn't zoomed.
  (next) => showView(frame.hidden ? { scale: 1, x: 0, y: 0 } : next),
);

function setStatus(text: string) {
  status.textContent = text;
  status.hidden = !text;
}

async function startCamera() {
  try {
    stream = await openCamera();
    camera.srcObject = stream;
    const description = describeCamera(stream);
    cameraInfo.textContent = description;
    setStatus("");
    const [track] = stream.getVideoTracks();
    if (track) {
      void reduceFlicker(track, camera, (exposure) => {
        cameraInfo.textContent = exposure
          ? `${description} · ${exposure} for a screen`
          : description;
      });
    }
  } catch (error) {
    console.error(error);
    // With the error, since it's the only way to tell why from a phone.
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    setStatus(`Camera unavailable (${reason}). Use "Photo" to pick a picture of a menu instead.`);
    capture.disabled = true;
  }
}

function showLive() {
  ignoreBackButton?.();
  ignoreBackButton = undefined;
  scanId++;
  frame.hidden = true;
  camera.hidden = false;
  clearOverlay();
  dishList.replaceChildren();
  results.hidden = true;
  retake.hidden = true;
  capture.hidden = false;
  setStatus("");
}

function clearOverlay() {
  placed.clear();
  textBoxes = [];
  overlay.replaceChildren();
  showWhole();
}

/** Draws `source` onto the frame canvas, scaled down to at most `MAX_FRAME_SIZE`, and freezes the view on it. */
function freeze(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(width, height));
  frame.width = Math.round(width * scale);
  frame.height = Math.round(height * scale);
  frame.getContext("2d")?.drawImage(source, 0, 0, frame.width, frame.height);
  frame.hidden = false;
  camera.hidden = true;
  capture.hidden = true;
  retake.hidden = false;
  // Go back to the camera, rather than closing the app.
  ignoreBackButton ??= onBackButton(showLive);
}

/** Waits until the page has been drawn with the changes made so far. */
async function nextPaint() {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve));
}

async function scan() {
  const id = ++scanId;
  clearOverlay();
  dishList.replaceChildren();
  setStatus("Reading menu…");
  let dishes: Dish[];
  let boxes: Box[];
  // Getting the picture's pixels blocks the page for a moment, so show it first.
  await nextPaint();
  const start = performance.now();
  try {
    const key = await pictureKey(frame);
    let lines = loadText(key);
    if (!lines) {
      lines = await readText(frame, (progress) => {
        if (id === scanId) {
          setStatus(progress);
        }
      });
      saveText(key, lines);
    }
    dishes = findDishes(lines);
    boxes = lines.map(({ box }) => box);
  } catch (error) {
    console.error(error);
    setStatus("Could not read the menu. Try again.");
    return;
  }
  if (id !== scanId) {
    return;
  }
  textBoxes = boxes;
  // Shown while we find the best image size for reading small text quickly on real phones.
  const timing = `Read ${frame.width}×${frame.height} in ${((performance.now() - start) / 1000).toFixed(1)} s.`;
  if (dishes.length === 0) {
    setStatus(`No dishes found. Try getting closer or holding the phone steadier. ${timing}`);
    return;
  }
  setStatus(`Found ${dishes.length} dishes. ${timing}`);
  resultsHandle.textContent = `${dishes.length} dishes`;
  raiseResults();
  results.hidden = false;
  for (const dish of dishes) {
    showDish(dish, dishes, id);
  }
  placeDishes();
}

/** Adds a marker over `dish` in the frame and a row for it in the list, then fills in its picture. */
function showDish(dish: Dish, menu: readonly Dish[], id: number) {
  const marker = document.createElement("button");
  marker.className = "marker loading";
  marker.setAttribute("aria-label", dish.name);
  // The words on the menu do the same as the dish in the list, which is what a keyboard or screen reader uses.
  const words = document.createElement("button");
  words.className = "words";
  words.tabIndex = -1;
  words.setAttribute("aria-hidden", "true");
  placed.set(dish, { marker, words });
  overlay.append(words, marker);

  const row = document.createElement("li");
  const rowButton = document.createElement("button");
  const thumbnail = document.createElement("img");
  thumbnail.alt = "";
  const name = document.createElement("span");
  name.textContent = dish.name;
  const match = document.createElement("small");
  name.append(match);
  rowButton.append(thumbnail, name);
  words.addEventListener("click", () => rowButton.click());
  row.append(rowButton);
  row.className = "loading";
  dishList.append(row);

  lookUpDish(dish, menu).then(
    (info) => {
      if (id !== scanId) {
        return;
      }
      marker.classList.remove("loading");
      row.classList.remove("loading");
      if (!info) {
        marker.remove();
        row.classList.add("missing");
        rowButton.addEventListener("click", () => showDetails(dish, undefined));
        return;
      }
      const markerImage = document.createElement("img");
      markerImage.alt = "";
      marker.append(markerImage);
      loadPhoto(thumbnail, info.imageUrl, () => {
        marker.remove();
        row.classList.add("missing");
      });
      // Once it's loaded for the list, so that each photo is only asked for once.
      thumbnail.addEventListener("load", () => {
        markerImage.src = info.imageUrl;
      });
      match.textContent = matchText(dish, info);
      const open = () => showDetails(dish, info);
      marker.addEventListener("click", open);
      rowButton.addEventListener("click", open);
    },
    (error) => {
      console.error(error);
      marker.remove();
      row.classList.replace("loading", "missing");
      rowButton.addEventListener("click", () => showDetails(dish, undefined));
    },
  );
}

/** How long to wait before each time a photo that didn't load is tried again. */
const PHOTO_RETRY_MS = [2000, 6000, 15000];

/** Shows the photo at `url`, trying again if it doesn't load: Wikimedia refuses some when there are many at once. */
function loadPhoto(image: HTMLImageElement, url: string, onFailed: () => void) {
  let attempt = 0;
  image.addEventListener("error", () => {
    const wait = PHOTO_RETRY_MS[attempt++];
    if (wait === undefined) {
      onFailed();
      return;
    }
    setTimeout(() => {
      // Not for a menu that's no longer shown.
      if (image.isConnected) {
        image.src = "";
        image.src = url;
      }
    }, wait);
  });
  image.src = url;
}

/** Where the frame is in `viewer` when it isn't zoomed, and how many screen pixels each of its own is. */
function frameArea() {
  const [width, height] = [viewer.clientWidth, viewer.clientHeight];
  const scale = Math.min(width / frame.width, height / frame.height);
  const left = (width - frame.width * scale) / 2;
  const top = (height - frame.height * scale) / 2;
  return { scale, left, top, right: width - left, bottom: height - top };
}

/** Keeps the frame on screen, and lets all of it be moved out from under the list. */
function limitView({ scale, x, y }: View): View {
  const { left, top, right, bottom } = frameArea();
  const shown = results.hidden ? viewer.clientHeight : results.offsetTop;
  return {
    scale,
    x: keepInside(x, scale, { start: left, end: right }, { start: 0, end: viewer.clientWidth }),
    y: keepInside(y, scale, { start: top, end: bottom }, { start: 0, end: shown }),
  };
}

function showView(next: View) {
  view = next;
  // It would cover part of what was zoomed in on.
  status.classList.toggle("covering", view.scale > 1);
  frame.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  placeDishes();
}

/** Where a part of the frame is on screen. */
function onScreen({ left, top, width, height }: Box): Box {
  const area = frameArea();
  const scale = area.scale * view.scale;
  return {
    left: view.x + area.left * view.scale + left * scale,
    top: view.y + area.top * view.scale + top * scale,
    width: width * scale,
    height: height * scale,
  };
}

/** Places each dish's words over its line, and its marker next to that. */
function placeDishes() {
  const dishes = [...placed.keys()].map(({ line }) => onScreen(line.box));
  const spots = placeMarkers(dishes, textBoxes.map(onScreen), viewer.clientWidth);
  [...placed.values()].forEach(({ marker, words }, i) => {
    const [box, spot] = [dishes[i], spots[i]];
    if (!box || !spot) {
      return;
    }
    words.style.left = `${box.left}px`;
    words.style.top = `${box.top}px`;
    words.style.width = `${box.width}px`;
    words.style.height = `${box.height}px`;
    marker.style.left = `${spot.left}px`;
    marker.style.top = `${spot.top}px`;
    marker.style.width = `${spot.size}px`;
    marker.style.height = `${spot.size}px`;
  });
}

/** What the photo is of, if that isn't just the name on the menu. */
function matchText({ name }: Dish, { title, similar }: DishInfo): string {
  if (similar) {
    return `similar: ${title}`;
  }
  return dishKey(title) === dishKey(name) ? "" : title;
}

/** Shows a dish's photo and description, or just its name when no photo was found. */
function showDetails(dish: Dish, info: DishInfo | undefined) {
  const image = element<HTMLImageElement>("details-image");
  const link = element<HTMLAnchorElement>("details-link");
  image.hidden = !info;
  link.hidden = !info;
  if (info) {
    image.src = info.imageUrl;
    link.href = info.pageUrl;
  }
  const match = info && matchText(dish, info);
  element<HTMLHeadingElement>("details-title").textContent = match
    ? `${dish.name} (${match})`
    : dish.name;
  element<HTMLParagraphElement>("details-summary").textContent = info?.summary ?? "No photo found.";
  // A search the viewer opens themselves, which needs no API, unlike showing Google's results here.
  element<HTMLAnchorElement>("details-google").href =
    `https://www.google.com/search?${new URLSearchParams({ q: dish.name, udm: "2" })}`;
  details.showModal();
}

capture.addEventListener("click", async () => {
  // Until the first frame, there's nothing to draw.
  if (!stream || camera.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    return;
  }
  capture.disabled = true;
  try {
    const { source, width, height } = await takePicture(stream, camera, MAX_FRAME_SIZE);
    freeze(source, width, height);
    if (source instanceof ImageBitmap) {
      source.close();
    }
  } finally {
    capture.disabled = false;
  }
  void scan();
});

retake.addEventListener("click", showLive);

upload.addEventListener("change", async () => {
  const file = upload.files?.[0];
  upload.value = "";
  if (!file) {
    return;
  }
  const image = await createImageBitmap(file);
  freeze(image, image.width, image.height);
  image.close();
  void scan();
});

details.addEventListener("click", (event) => {
  if (event.target === details) {
    details.close(); // tapped the backdrop
  }
});

showVersion(element<HTMLDetailsElement>("version"));
offerUpdates(element<HTMLDivElement>("update"), element<HTMLButtonElement>("reload"));
deleteOldLookups();
void startCamera();
loadOcr().catch((error) => {
  console.error(error);
  setStatus("Could not load the text reader. Check your connection and reload.");
});
