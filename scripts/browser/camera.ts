import assert from "node:assert/strict";
import { join } from "node:path";
import { blockRemote, testApp } from "./app.ts";
import { languages } from "./languages.ts";

/** A real video track with a simulated permission prompt and still camera. */
async function installCamera(encoded: string) {
  const png = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const photo = new Blob([png], { type: "image/png" });
  const image = await createImageBitmap(photo);
  const tracks: MediaStreamTrack[] = [];
  const state = {
    tracks,
    grant: undefined as (() => void) | undefined,
    still: true,
    captures: 0,
    width: image.width,
  };
  let prompt = true;
  Object.defineProperty(navigator, "mediaDevices", {
    value: {
      enumerateDevices: async () => [],
      async getUserMedia({ audio, video }: MediaStreamConstraints) {
        if (audio !== false || typeof video !== "object" || video.facingMode !== "environment") {
          throw new Error("Expected just the rear camera");
        }
        if (prompt) {
          prompt = false;
          await new Promise<void>((resolve) => {
            state.grant = resolve;
          });
        }
        const canvas = document.createElement("canvas");
        // Give the preview fewer pixels so we can tell it apart from the still.
        const scale = state.still ? 0.5 : 1;
        canvas.width = image.width * scale;
        canvas.height = image.height * scale;
        const stream = canvas.captureStream();
        tracks.push(...stream.getVideoTracks());
        canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
        return stream;
      },
    },
  });
  Object.defineProperty(window, "ImageCapture", {
    value: class {
      async takePhoto() {
        state.captures++;
        if (!state.still) throw new DOMException("Still unavailable", "NotSupportedError");
        return photo;
      }
    },
  });
  return state;
}

await testApp(async (browser, url) => {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    serviceWorkers: "block",
  });
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await blockRemote(page, url);
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { value: false }));
  await page.goto(url);
  const photo = Bun.file(join(import.meta.dir, "languages/l-french.png"));
  const camera = await page.evaluateHandle(
    installCamera,
    Buffer.from(await photo.bytes()).toString("base64"),
  );
  const start = () => page.locator("#open-camera").click();
  const ready = () => page.locator("#capture:enabled").waitFor();
  const close = () => page.locator("#close-camera").click();
  const checkReleased = async () => {
    assert(
      await camera.evaluate(({ tracks }) => tracks.every((track) => track.readyState === "ended")),
    );
    assert(await page.locator("#camera").evaluate((video: HTMLVideoElement) => !video.srcObject));
    assert(await page.locator("#live").isHidden());
  };

  // Permission for the first request arrives after the second camera is playing.
  await start();
  await page.waitForFunction((state) => !!state.grant, camera);
  assert(await page.locator("#capture").isDisabled());
  await close();
  await start();
  await ready();
  await camera.evaluate((state) => state.grant?.());
  await page.waitForFunction(({ tracks }) => tracks[1]?.readyState === "ended", camera);
  assert.equal(await camera.evaluate(({ tracks }) => tracks[0]?.readyState), "live");
  await close();
  await checkReleased();

  await start();
  await ready();
  const dispatched = await camera.evaluate(({ tracks }) => {
    const track = tracks.at(-1);
    if (!track) throw new Error("Missing camera track");
    // Firefox ignores synthetic events on video tracks, even for our own listener.
    let received = false;
    track.addEventListener(
      "ended",
      () => {
        received = true;
      },
      { once: true },
    );
    track.dispatchEvent(new Event("ended"));
    return received;
  });
  if (dispatched) {
    await page.locator("#home-error").waitFor();
  } else {
    console.log("Skipped disconnection because the browser ignored the simulated event");
    await close();
  }
  await checkReleased();
  await start();
  await ready();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await checkReleased();

  for (const still of [true, false]) {
    await camera.evaluate((state, enabled) => {
      state.still = enabled;
    }, still);
    await start();
    await ready();
    const dir = process.env["SCREENSHOTS"];
    if (dir && still) await page.screenshot({ path: join(dir, "camera-393.png") });
    await page.locator("#capture").click();
    await page.locator("#scan").waitFor();
    await checkReleased();
    assert.equal(await camera.evaluate(({ captures }) => captures), still ? 1 : 2);
    assert.equal(
      await page.locator("#frame").evaluate((frame: HTMLCanvasElement) => frame.width),
      await camera.evaluate(({ width }) => width),
    );
    await page.locator("#switch-view:visible, #recovery:visible").waitFor({ timeout: 120000 });
    assert(
      await page.locator("#switch-view").isVisible(),
      (await page.locator("#status").textContent()) ?? "",
    );
    const dishes = await page.locator("#dish-list .card-label span").allTextContents();
    assert.deepEqual(dishes, languages["french"]?.dishes);
    console.log(`Read ${dishes.length} dishes from a ${still ? "still photo" : "video frame"}`);
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#save-photo").click(),
    ]);
    assert.match(saved.suggestedFilename(), /^menu-[\d-]+\.jpg$/);
    const jpeg = await Bun.file(await saved.path()).bytes();
    assert.deepEqual([...jpeg.slice(0, 2)], [0xff, 0xd8]);
    await page.locator("#new-scan").click();
  }

  // Both photos are still there after a restart, and open without being read again.
  const past = page.locator("#past-list li");
  await past.nth(1).locator("small", { hasText: "6 dishes" }).waitFor();
  await page.reload();
  await past.nth(1).waitFor();
  assert.equal(await past.count(), 2);
  const dir = process.env["SCREENSHOTS"];
  if (dir) await page.screenshot({ path: join(dir, "past-393.png"), fullPage: true });
  const readers: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/models/")) readers.push(request.url());
  });
  await past.first().locator(".past-menu").click();
  await page.locator("#switch-view").waitFor();
  assert.deepEqual(
    await page.locator("#dish-list .card-label span").allTextContents(),
    languages["french"]?.dishes,
  );
  assert.deepEqual(readers, []);
  assert(await page.locator("#save-photo").isEnabled());
  if (dir) await page.screenshot({ path: join(dir, "past-open-393.png") });
  await page.setViewportSize({ width: 320, height: 640 });
  if (dir) await page.screenshot({ path: join(dir, "past-open-320.png") });
  const overflow = await page.evaluate(() => {
    const tools = document.querySelector("#photo-tools");
    return tools ? tools.scrollWidth - tools.clientWidth : 0;
  });
  assert(overflow <= 0, `The photo tools are ${overflow}px too wide`);
  // Turning it replaces the saved photo instead of adding another.
  await page.locator("#rotate").click();
  await page.locator("#new-scan").click();
  page.on("dialog", (dialog) => void dialog.accept());
  for (const left of [1, 0]) {
    await past.first().locator(".icon-button").click();
    await page.waitForFunction(
      (count) => document.querySelectorAll("#past-list li").length === count,
      left,
    );
  }
  assert(await page.locator("#past").isHidden());
  console.log("Opened a past menu, and deleted both");
  assert.deepEqual(errors, []);
});
