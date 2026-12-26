import { LATIN, OTHER_ALPHABETS } from "./alphabets";
import { onBackButton } from "./backButton";
import { describeCamera, openCamera, stopStream, takePicture } from "./camera";
import { type Dish, findDishes } from "./dishes";
import { element, setupDialogs } from "./dom";
import { reduceFlicker } from "./flicker";
import { clearGallery, setupGallery, showDishes } from "./gallery";
import { setupHistory, showHistory } from "./history";
import { deleteOldLookups, prepareMatches } from "./images";
import { loadOcr, readText } from "./ocr";
import { type PastMenu, pastPhoto, saveMenu, updateMenu } from "./pastMenus";
import { drawSample } from "./samples";
import { savePhoto, toJpeg, toThumbnail } from "./savePhoto";
import { loadText, pictureKey, saveText, TEXT_VERSION } from "./savedTexts";
import type { TextLine } from "./textBoxes";
import { offerUpdates } from "./update";
import { showVersion } from "./version";
import { frame, resetViewer } from "./viewer";

/** Keep enough pixels to read 4K video and bound memory on large phone photos. */
const MAX_FRAME_SIZE = 3840;
const home = element("home");
const homeError = element("home-error");
const live = element("live");
const camera = element<HTMLVideoElement>("camera");
const capture = element<HTMLButtonElement>("capture");
const cameraStatus = element("camera-status");
const cameraInfo = element("camera-info");
const upload = element<HTMLInputElement>("upload");
const scan = element("scan");
const reading = element("reading");
const status = element("status");
const hint = element("read-hint");
const progress = element<HTMLProgressElement>("progress");
const recovery = element("recovery");
const alphabet = element<HTMLSelectElement>("alphabet");
const rotate = element<HTMLButtonElement>("rotate");
const savePhotoButton = element<HTMLButtonElement>("save-photo");
const newScan = element<HTMLButtonElement>("new-scan");
const drop = element("drop");

let stream: MediaStream | undefined;
let currentFile: File | undefined;
let rotation = 0;
/** The menu that's open, unless it's a sample, and its photo as it is now. */
let menu: { id: string; savedAt: number; photo: Promise<Blob>; saving: Promise<void> } | undefined;
let task = new AbortController();
let ignoreBack: (() => void) | undefined;

function closeCamera() {
  if (stream) {
    stopStream(stream);
    stream = undefined;
  }
  camera.srcObject = null;
  live.hidden = true;
}

function reset() {
  task.abort();
  task = new AbortController();
  closeCamera();
  ignoreBack?.();
  ignoreBack = undefined;
  clearGallery();
  resetViewer();
  homeError.hidden = true;
  return task.signal;
}

function showHome(error?: string) {
  reset();
  currentFile = undefined;
  menu = undefined;
  void showHistory();
  frame.width = frame.height = 1;
  document.body.classList.remove("scanning", "filming");
  scan.hidden = newScan.hidden = true;
  home.hidden = false;
  if (error) {
    homeError.textContent = error;
    homeError.hidden = false;
  }
  element("open-camera").focus({ preventScroll: true });
}

function cameraError(error: unknown) {
  if (!navigator.mediaDevices || !window.isSecureContext) {
    return "The camera needs a secure connection. You can still upload a menu photo.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Camera access is off. Allow it in your browser settings or upload a menu photo.";
  }
  return "We couldn’t open the camera. Try again or upload a menu photo.";
}

async function startCamera() {
  const signal = reset();
  document.body.classList.add("filming");
  home.hidden = true;
  live.hidden = false;
  cameraStatus.textContent = "Opening camera…";
  capture.disabled = true;
  ignoreBack = onBackButton(() => showHome());
  element("close-camera").focus();
  try {
    const opened = await openCamera();
    if (signal.aborted) {
      stopStream(opened);
      return;
    }
    stream = opened;
    camera.srcObject = stream;
    const description = describeCamera(stream);
    cameraInfo.textContent = description;
    const [track] = stream.getVideoTracks();
    if (track) {
      track.addEventListener(
        "ended",
        () => {
          if (!signal.aborted) showHome("The camera disconnected. Try again or upload a photo.");
        },
        { signal },
      );
      void reduceFlicker(track, camera, (exposure) => {
        if (!signal.aborted) {
          cameraInfo.textContent = exposure
            ? `${description} · ${exposure} for a screen`
            : description;
        }
      });
    }
    // Warm the models while the camera is being aimed.
    prepareMatches();
    void loadOcr().catch(() => undefined);
    await camera.play();
    if (!signal.aborted) {
      capture.disabled = false;
      cameraStatus.textContent = "Fit the menu in the frame";
    }
  } catch (error) {
    if (!signal.aborted) {
      showHome(cameraError(error));
    }
  }
}

function drawFrame(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(width, height));
  frame.width = Math.max(1, Math.round(width * scale));
  frame.height = Math.max(1, Math.round(height * scale));
  const context = frame.getContext("2d");
  if (!context) {
    throw new Error("Could not open the photo");
  }
  context.fillStyle = "white";
  context.fillRect(0, 0, frame.width, frame.height);
  context.drawImage(source, 0, 0, frame.width, frame.height);
}

/** Keeps the photo to open again, even if the app is closed before it's read. */
function keepPhoto(id: string, savedAt = Date.now()) {
  const photo = toJpeg(frame);
  const thumbnail = toThumbnail(frame);
  const previous = menu?.saving;
  const save = async () => {
    const [full, small] = await Promise.all(
      [photo, thumbnail].map(async (jpeg) => (await jpeg).arrayBuffer()),
    );
    await previous;
    if (full && small) await saveMenu({ id, savedAt, thumbnail: small }, full);
    if (!home.hidden) void showHistory();
  };
  // Without storage, menus can still be read.
  const saving = save().catch((error) => console.warn("Could not save the photo", error));
  menu = { id, savedAt, photo, saving };
}

/** Adds what was read to the saved menu. */
async function keepText(lines: TextLine[], dishes: readonly Dish[]) {
  if (!menu) return;
  const { id, saving } = menu;
  await saving;
  try {
    await updateMenu(id, {
      text: { lines, version: TEXT_VERSION },
      dishes: { names: dishes.slice(0, 3).map(({ name }) => name), count: dishes.length },
    });
    if (!home.hidden) void showHistory();
  } catch (error) {
    console.warn("Could not save the menu", error);
  }
}

async function takePhoto() {
  if (!stream || !camera.videoWidth || capture.disabled) {
    return;
  }
  const signal = task.signal;
  capture.disabled = true;
  cameraStatus.textContent = "Taking photo…";
  try {
    const { source, width, height } = await takePicture(stream, camera, MAX_FRAME_SIZE);
    try {
      if (signal.aborted) {
        return;
      }
      drawFrame(source, width, height);
    } finally {
      if (source instanceof ImageBitmap) {
        source.close();
      }
    }
    currentFile = undefined;
    rotation = 0;
    menu = undefined;
    keepPhoto(crypto.randomUUID());
    void readMenu();
  } catch {
    if (!signal.aborted) {
      capture.disabled = false;
      cameraStatus.textContent = "Couldn’t take the photo. Try again.";
    }
  }
}

function startReading() {
  const signal = reset();
  document.body.classList.remove("filming");
  document.body.classList.add("scanning");
  home.hidden = true;
  scan.hidden = newScan.hidden = reading.hidden = progress.hidden = false;
  scan.classList.add("reading");
  recovery.hidden = true;
  status.textContent = "Opening your menu";
  hint.textContent = "";
  progress.value = 0;
  ignoreBack = onBackButton(() => showHome());
  newScan.focus({ preventScroll: true });
  return signal;
}

async function readMenu(sample?: string, saved?: TextLine[]) {
  const signal = startReading();
  if (sample) menu = undefined;
  alphabet.disabled = rotate.disabled = savePhotoButton.disabled = !!sample;
  hint.textContent = sample
    ? ""
    : "The first scan downloads the text reader. Your photo stays on this device.";
  try {
    let lines: TextLine[];
    if (sample) {
      lines = await drawSample(frame, sample);
    } else if (saved) {
      prepareMatches();
      lines = saved;
    } else {
      prepareMatches();
      const key = currentFile && (await pictureKey(currentFile, `${alphabet.value}:${rotation}`));
      signal.throwIfAborted();
      const cached = key && loadText(key);
      if (cached) {
        lines = cached;
      } else {
        lines = await readText(
          frame,
          (message, fraction) => {
            if (!signal.aborted) {
              status.textContent = message;
              progress.value = fraction;
              if (fraction > 0.1) {
                hint.textContent = "Reading on this device";
              }
            }
          },
          signal,
          alphabet.value,
        );
        if (key && lines.length) {
          saveText(key, lines);
        }
      }
    }
    signal.throwIfAborted();
    scan.classList.remove("reading");
    const dishes = findDishes(lines);
    void keepText(lines, dishes);
    if (!dishes.length) {
      showProblem(
        "No dishes found",
        "Try a closer photo, rotate the menu, or choose its writing system with the globe.",
      );
      return;
    }
    status.textContent = `Found ${dishes.length} ${dishes.length === 1 ? "dish" : "dishes"}`;
    reading.hidden = true;
    resetViewer(lines.map(({ box }) => box));
    const title = sample ? `${sample[0]?.toUpperCase()}${sample.slice(1)} menu` : "Your dishes";
    showDishes(dishes, title);
  } catch (error) {
    if (!signal.aborted) {
      console.error(error);
      showProblem(
        "Couldn’t read this menu",
        "Check your connection if this is your first scan, or try another photo.",
      );
    }
  }
}

function showProblem(title: string, message: string) {
  scan.classList.remove("reading");
  status.textContent = title;
  hint.textContent = message;
  recovery.hidden = false;
  progress.hidden = true;
}

async function openFile(file: File) {
  const signal = startReading();
  alphabet.disabled = rotate.disabled = savePhotoButton.disabled = true;
  rotation = 0;
  currentFile = file;
  menu = undefined;
  try {
    const image = await createImageBitmap(file);
    try {
      if (signal.aborted) {
        return;
      }
      drawFrame(image, image.width, image.height);
    } finally {
      image.close();
    }
    // The same file again replaces its last scan.
    const id = (await pictureKey(file, "")) ?? String(Date.now());
    if (signal.aborted) {
      return;
    }
    keepPhoto(id);
    void readMenu();
  } catch {
    if (!signal.aborted) {
      showHome("That file couldn’t be opened. Choose a menu image such as a JPEG, PNG, or WebP.");
    }
  }
}

async function openPastMenu({ id, savedAt, text }: PastMenu) {
  const signal = startReading();
  alphabet.disabled = rotate.disabled = savePhotoButton.disabled = true;
  rotation = 0;
  currentFile = undefined;
  try {
    const photo = await pastPhoto(id);
    if (!photo) {
      throw new Error("Missing photo");
    }
    const image = await createImageBitmap(photo);
    try {
      if (signal.aborted) {
        return;
      }
      drawFrame(image, image.width, image.height);
    } finally {
      image.close();
    }
    menu = { id, savedAt, photo: Promise.resolve(photo), saving: Promise.resolve() };
    // A newer version of the app may read it better.
    void readMenu(undefined, text?.version === TEXT_VERSION ? text.lines : undefined);
  } catch {
    if (!signal.aborted) {
      showHome("That menu couldn’t be opened. Its photo may have been cleared by the browser.");
    }
  }
}

function turnPhoto() {
  const rotated = document.createElement("canvas");
  rotated.width = frame.height;
  rotated.height = frame.width;
  const context = rotated.getContext("2d");
  if (!context) {
    return;
  }
  context.translate(frame.height, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(frame, 0, 0);
  drawFrame(rotated, rotated.width, rotated.height);
  rotation = (rotation + 1) % 4;
  if (menu) keepPhoto(menu.id, menu.savedAt);
  void readMenu();
}

element("open-camera").addEventListener("click", () => void startCamera());
capture.addEventListener("click", () => void takePhoto());
element("close-camera").addEventListener("click", () => showHome());
newScan.addEventListener("click", () => showHome());
rotate.addEventListener("click", turnPhoto);
savePhotoButton.addEventListener("click", () => {
  void menu?.photo.then(savePhoto).catch(console.error);
});
element("retry").addEventListener("click", () => void readMenu());
element("help-button").addEventListener("click", () =>
  element<HTMLDialogElement>("help").showModal(),
);
document.querySelector(".brand")?.addEventListener("click", (event) => {
  event.preventDefault();
  showHome();
});

for (const { name, id } of [{ name: "Auto", id: "auto" }, LATIN, ...OTHER_ALPHABETS]) {
  alphabet.add(new Option(name, id));
}
alphabet.addEventListener("change", () => {
  element("language-name").textContent = alphabet.selectedOptions[0]?.text ?? "Auto";
  void readMenu();
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-sample]")) {
  button.addEventListener("click", () => void readMenu(button.dataset["sample"]));
}
for (const button of document.querySelectorAll("[data-upload]")) {
  button.addEventListener("click", () => upload.click());
}
upload.addEventListener("change", () => {
  const file = upload.files?.[0];
  upload.value = "";
  if (file) {
    void openFile(file);
  }
});

document.addEventListener("dragover", (event) => {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
    drop.hidden = !!document.querySelector("dialog[open]");
  }
});
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) drop.hidden = true;
});
document.addEventListener("drop", (event) => {
  event.preventDefault();
  drop.hidden = true;
  const file = event.dataTransfer?.files[0];
  if (file && !document.querySelector("dialog[open]")) {
    void openFile(file);
  }
});
document.addEventListener("paste", (event) => {
  const photo = event.clipboardData?.files[0];
  if (photo && photo.type.startsWith("image/") && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    void openFile(photo);
  }
});
window.addEventListener("pagehide", () => {
  if (!live.hidden) showHome();
});
setupDialogs();
setupGallery();
setupHistory((past) => void openPastMenu(past));
showVersion(element<HTMLDetailsElement>("version"));
offerUpdates(element("update"), element<HTMLButtonElement>("reload"));
deleteOldLookups();
