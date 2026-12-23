import assert from "node:assert/strict";
import { join } from "node:path";
import type { Page } from "playwright";
import { testApp } from "./app.ts";
import { languages } from "./languages.ts";

async function scan(page: Page, id: "chinese" | "mixed") {
  const fixture = languages[id];
  assert(fixture);
  await page.locator("#upload").setInputFiles(join(import.meta.dir, "languages", `l-${id}.png`));
  await page.locator("#results:visible, #recovery:visible").waitFor({ timeout: 120000 });
  assert.deepEqual(
    await page.locator("#dish-list .card-label span").allTextContents(),
    fixture.dishes,
    await page.locator("#status").innerText(),
  );
  await page.waitForFunction((count) => {
    const images = document.querySelectorAll<HTMLImageElement>("#dish-list img");
    return images.length === count && [...images].every((image) => image.naturalWidth > 0);
  }, fixture.dishes.length);
}

await testApp(async (browser, url) => {
  // Chromium lets Playwright intercept the service worker's own network requests.
  assert.equal(browser.browserType().name(), "chromium", "Run this test with Chromium");
  const page = await browser.newPage({ locale: "en-US", serviceWorkers: "allow" });
  const context = page.context();
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  let offline = false;
  const downloads = new Set<string>();
  await context.route("**/*", (route) => {
    const src = route.request().url();
    if (offline) return route.abort("internetdisconnected");
    if (src.startsWith(url)) {
      if (/\/(models|ort)\/|\.(tsv|onnx)$/.test(src)) downloads.add(src);
      return route.continue();
    }
    // Keep the app's real thumbnail URLs and cache behavior, but use a local image.
    if (src.startsWith("https://upload.wikimedia.org/")) {
      downloads.add(src);
      return route.fulfill({ path: "public/images/dishes/gyoza.webp", contentType: "image/webp" });
    }
    return route.abort();
  });
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
  await scan(page, "chinese");
  assert([...downloads].some((src) => src.startsWith("https://upload.wikimedia.org/")));
  await page.locator("#dish-list .favorite").first().click();
  // Cache writes can finish after the response has already reached the page.
  await page.waitForFunction(
    async (urls) => {
      const cacheNames = await caches.keys();
      const entries = await Promise.all(
        cacheNames.map(async (name) => (await caches.open(name)).keys()),
      );
      const cached = new Set(entries.flat().map((entry) => entry.url));
      return urls.every((src) => cached.has(src));
    },
    [...downloads],
  );
  offline = true;
  await context.setOffline(true);
  const response = await page.reload();
  assert(response?.fromServiceWorker(), "The service worker must serve navigation offline");
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await page.locator("#saved-button").click();
  assert.equal(await page.locator("#saved-list .card-label span").innerText(), "宫保鸡丁");
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>("#saved-list img")?.naturalWidth,
  );
  await page.locator("#saved .close").click();
  // A different photograph forces fresh OCR while reusing the same two readers and three dishes.
  await scan(page, "mixed");
  assert.deepEqual(errors, []);
  console.log("Offline reload, saved photo, and fresh bilingual scan passed.");
});
