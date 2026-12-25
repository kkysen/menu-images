import assert from "node:assert/strict";
import { join } from "node:path";
import type { Page } from "playwright";
import { blockRemote, testApp } from "./app.ts";

const sizes = [
  [393, 852],
  [1440, 900],
  [780, 390],
  [320, 640],
  [375, 667],
  [460, 844],
  [820, 1180],
  [1024, 768],
  [1280, 720],
] as const;

async function checkLayout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 0, `${name} is ${overflow}px too wide`);
  const dir = process.env["SCREENSHOTS"];
  if (dir) {
    await page.screenshot({
      path: join(dir, `${name}-${page.viewportSize()?.width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
}

async function checkGallery(page: Page, sample: string) {
  const click = (selector: string) => page.locator(selector).first().click();
  const cards = page.locator("#dish-list li");
  await click(`[data-sample="${sample}"]`);
  await page.waitForFunction(() => {
    const images = document.querySelectorAll<HTMLImageElement>("#dish-list img");
    return images.length === 6 && [...images].every((image) => image.naturalWidth > 0);
  });
  assert.equal(await page.locator("#overlay img:not([hidden])").count(), 6);
  if (await page.locator("#switch-view").isVisible()) {
    assert(await page.locator("#document").isVisible(), "The menu photo must be shown first");
    assert(await page.locator("#results").isHidden(), "The dishes must be behind the switch");
    await checkLayout(page, `menu-${sample}`);
    await click("#show-dishes");
  }
  await checkLayout(page, `results-${sample}`);
  await click("#dish-list .open-dish");
  await checkLayout(page, `details-${sample}`);
  const first = await page.locator("#details-title").innerText();
  await click("#next");
  const second = await page.locator("#details-title").innerText();
  assert.notEqual(first, second);
  await click("#save-detail");
  await click("#details .close");
  await click("#saved-button");
  assert.equal(await page.locator("#saved-list li").count(), 1);
  assert.equal(await page.locator("#saved-list .card-label span").innerText(), second);
  await checkLayout(page, "saved");
  await click("#saved-list .favorite");
  assert(await page.locator("#empty-saved").isVisible());
  await click("#saved .close");
  await click("#list");
  await checkLayout(page, "list");
  await page.locator("#search").fill("zzzzz");
  assert(await page.locator("#nothing-found").isVisible());
  await page.locator("#search").fill("");
  await click("#grid");
  if (await page.locator("#show-photo").isVisible()) await click("#show-photo");
  // The menu may have opened zoomed in, for its photos to be big enough.
  await click("#overlay .marker:visible");
  await click("#details .close");
  await click("#zoom-fit");
  await click("#zoom-in");
  await page.locator("#zoom-fit", { hasText: "150%" }).waitFor();
  await click("#zoom-fit");
  await click("#pins");
  assert(await page.locator("#overlay").isHidden());
  await click("#pins");
  await checkLayout(page, "photo");
  await click("#overlay .words");
  await click("#edit");
  await page.locator("#dish-name").fill("Tiramisu");
  await click("#edit-form [type=submit]");
  assert.equal(await page.locator("#details-title").innerText(), "Tiramisu");
  await click("#details .close");
  if (await page.locator("#show-dishes").isVisible()) await click("#show-dishes");
  await click("#add");
  await page.locator("#dish-name").fill("Butter Chicken");
  await click("#edit-form [type=submit]");
  assert.equal(await cards.count(), 7);
  await click("#edit");
  await click("#remove");
  assert.equal(await cards.count(), 6);
  if (await page.locator("#show-photo").isVisible()) await checkSavedView(page, sample);
  await click("#new-scan");
}

/** The last view chosen is kept for the next scan and the next visit. */
async function checkSavedView(page: Page, sample: string) {
  for (const [button, shown, hidden] of [
    ["#show-photo", "#document", "#results"],
    ["#show-dishes", "#results", "#document"],
  ] as const) {
    await page.locator(button).click();
    for (const next of ["scan", "visit"]) {
      if (next === "scan") await page.locator("#new-scan").click();
      else await page.reload();
      await page.locator(`[data-sample="${sample}"]`).click();
      await page.locator("#switch-view").waitFor();
      assert(await page.locator(shown).isVisible(), `${shown} is hidden after a new ${next}`);
      assert(await page.locator(hidden).isHidden(), `${hidden} is shown after a new ${next}`);
      assert.equal(await page.locator(button).getAttribute("aria-pressed"), "true");
    }
  }
}

await testApp(async (browser, url) => {
  const widths = process.argv.slice(2).map(Number);
  const cases = sizes.filter(([width]) => !widths.length || widths.includes(width));
  assert(cases.length, "Choose a supported viewport width");
  for (const [width, height] of cases) {
    console.log(`Checking ${width} × ${height}`);
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 900,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const errors: Error[] = [];
    const unexpected: string[] = [];
    page.on("pageerror", (error) => errors.push(error));
    page.setDefaultTimeout(10000);
    page.on("request", (request) => {
      const target = new URL(request.url());
      if (
        target.origin !== new URL(url).origin ||
        /\/models\/|\.(?:wasm|tsv|onnx)$/.test(target.pathname)
      ) {
        unexpected.push(target.href);
      }
    });
    await blockRemote(page, url);
    await page.addInitScript(() => {
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException("Denied", "NotAllowedError");
        };
      }
    });
    await page.goto(url);
    await checkLayout(page, "home");
    for (const sample of width === 1440
      ? ["italian", "mexican", "indian", "japanese"]
      : ["japanese"]) {
      await checkGallery(page, sample);
    }
    await page.locator("#help-button").click();
    await checkLayout(page, "help");
    await page.locator("#help .close").click();
    await page.locator("#open-camera").click();
    await page.locator("#home-error").waitFor();
    await checkLayout(page, "denied");
    assert.deepEqual(errors, []);
    assert.deepEqual(
      unexpected,
      [],
      "Samples must work without the reader, catalog, or any external requests",
    );
    await page.close();
  }
});
