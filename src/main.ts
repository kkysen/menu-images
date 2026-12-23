import "./style.css";
import { onBackButton } from "./backButton";
import { describeCamera, openCamera, takePicture } from "./camera";
import { dishKey } from "./dishKey";
import { type Dish, findDishes } from "./dishes";
import { reduceFlicker } from "./flicker";
import type { DishInfo } from "./dishList";
import { deleteOldLookups, lookUpDish } from "./images";
import { loadOcr, readText } from "./ocr";
import { loadText, pictureKey, saveText } from "./savedTexts";
import { makeDraggable } from "./sheet";
import { offerUpdates } from "./update";
import { showVersion } from "./version";

/**
 * Pictures are scaled down to this many pixels on their longest side, to save memory.
 * It's the size of 4K video, so that a frame of it is used at its full size.
 */
const MAX_FRAME_SIZE = 3840;

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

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
  overlay.replaceChildren();
  dishList.replaceChildren();
  results.hidden = true;
  retake.hidden = true;
  capture.hidden = false;
  setStatus("");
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
  overlay.replaceChildren();
  dishList.replaceChildren();
  setStatus("Reading menu…");
  let dishes: Dish[];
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
  } catch (error) {
    console.error(error);
    setStatus("Could not read the menu. Try again.");
    return;
  }
  if (id !== scanId) {
    return;
  }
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
    showDish(dish, id);
  }
}

/** Adds a marker over `dish` in the frame and a row for it in the list, then fills in its picture. */
function showDish(dish: Dish, id: number) {
  const marker = document.createElement("button");
  marker.className = "marker loading";
  marker.setAttribute("aria-label", dish.name);
  positionMarker(marker, dish);
  overlay.append(marker);

  const row = document.createElement("li");
  const rowButton = document.createElement("button");
  const thumbnail = document.createElement("img");
  thumbnail.alt = "";
  const name = document.createElement("span");
  name.textContent = dish.name;
  const match = document.createElement("small");
  name.append(match);
  rowButton.append(thumbnail, name);
  row.append(rowButton);
  row.className = "loading";
  dishList.append(row);

  lookUpDish(dish.name).then(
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

/** Width of a marker, which `style.css` sets too. */
const MARKER_SIZE = 44;

/**
 * Places `marker` just right of the dish's line, but still on screen,
 * mapping frame pixels to where the frame is shown.
 */
function positionMarker(marker: HTMLElement, dish: Dish) {
  const rect = frame.getBoundingClientRect();
  const scale = Math.min(rect.width / frame.width, rect.height / frame.height);
  const offsetX = (rect.width - frame.width * scale) / 2;
  const offsetY = (rect.height - frame.height * scale) / 2;
  const { left, top, width, height } = dish.line.box;
  const x = offsetX + (left + width) * scale + 4;
  marker.style.left = `${Math.min(x, rect.width - MARKER_SIZE - 4)}px`;
  marker.style.top = `${offsetY + (top + height / 2) * scale}px`;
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
