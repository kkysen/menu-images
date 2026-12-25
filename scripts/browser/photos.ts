import assert from "node:assert/strict";
import type { Page, Route } from "playwright";
import { testApp } from "./app.ts";

const dishes = [
  "Pierogi",
  "Moussaka",
  "Ratatouille",
  "Borscht",
  "Goulash",
  "Paella",
  "Gazpacho",
  "Shakshuka",
  "Baklava",
  "Bibimbap",
  "Couscous",
  "Falafel",
  "Risotto",
  "Carbonara",
  "Bouillabaisse",
  "Feijoada",
];

/** Draws a menu that's long enough for some of its cards to start off screen. */
async function drawMenu(page: Page) {
  const url = await page.evaluate((names) => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = names.length * 90 + 60;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "44px sans-serif";
    names.forEach((name, i) => context.fillText(name, 60, 90 * i + 85));
    return canvas.toDataURL("image/png");
  }, dishes);
  return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}

await testApp(async (browser, url) => {
  const engine = browser.browserType().name();
  const errors: Error[] = [];
  const requested: string[] = [];
  const canceled: string[] = [];
  let held: Route[] = [];
  let hold = true;
  const show = (route: Route) =>
    route.fulfill({ path: "public/images/dishes/gyoza.webp", contentType: "image/webp" });
  const answer = (route: Route) => {
    const src = route.request().url();
    if (src.startsWith(url) || src.startsWith("blob:")) return route.continue();
    if (!src.startsWith("https://upload.wikimedia.org/")) return route.abort();
    requested.push(src);
    if (!hold) return show(route);
    held.push(route);
    return undefined;
  };
  /** Each page has its own cache and storage. */
  async function openApp() {
    const opened = await browser.newPage({
      viewport: { width: 393, height: 852 },
      locale: "en-US",
      serviceWorkers: "block",
    });
    opened.on("pageerror", (error) => errors.push(error));
    opened.on("requestfailed", (request) => {
      if (request.url().startsWith("https://upload.wikimedia.org/")) canceled.push(request.url());
    });
    await opened.context().route("**/*", answer);
    await opened.goto(url);
    return opened;
  }
  let page = await openApp();
  async function requests(count: number) {
    const end = Date.now() + 10000;
    while (requested.length < count && Date.now() < end) await page.waitForTimeout(20);
    // Give any extra requests time to show up too.
    await page.waitForTimeout(300);
    assert.equal(requested.length, count);
  }
  const menu = { name: "menu.png", mimeType: "image/png", buffer: await drawMenu(page) };
  async function scan() {
    await page.locator("#upload").setInputFiles(menu);
    await page.locator("#switch-view:visible, #recovery:visible").waitFor({ timeout: 120000 });
    assert.deepEqual(await page.locator("#dish-list .card-label > span").allTextContents(), dishes);
  }

  await scan();
  await requests(4);
  await page.locator("#new-scan").click();
  await page.waitForTimeout(300);
  // WebKit finishes an image that it has started, even when nothing shows it.
  if (engine !== "webkit") {
    assert.equal(canceled.length, 4, "Leaving a scan must cancel its downloads");
  } else {
    await page.goto(url);
  }
  assert.equal(requested.length, 4, "Leaving a scan must drop the photos that were waiting");
  console.log("A canceled scan released its photos.");

  requested.length = 0;
  held = [];
  await scan();
  await page.locator("#show-dishes").click();
  await requests(4);
  const first = [...requested];
  // Open a dish in the middle, then leave the end of the menu on screen.
  await page.locator("#dish-list li").last().scrollIntoViewIfNeeded();
  await page
    .locator("#dish-list .open-dish")
    .nth(8)
    .evaluate((button: HTMLElement) => {
      button.click();
    });
  await page.waitForTimeout(200);
  assert(await page.locator("#details-image").isHidden());
  const visible = await page.locator("#dish-list li").evaluateAll((rows) => {
    const area = document.querySelector(".dish-scroll")?.getBoundingClientRect();
    return rows.map((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return !!area && bottom > area.top && top < area.bottom;
    });
  });
  await requests(4);
  hold = false;
  await Promise.all(held.map(show));
  await page.waitForFunction((count) => {
    const images = document.querySelectorAll<HTMLImageElement>("#dish-list img");
    return images.length === count && [...images].every((image) => image.naturalWidth > 0);
  }, dishes.length);
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>("#details-image")?.naturalWidth,
  );
  await page.waitForTimeout(300);
  const srcs = await page
    .locator("#dish-list img")
    .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).src));
  assert.deepEqual(first, srcs.slice(0, 4), "The cards on screen load first");
  assert.equal(requested[4], srcs[8], "The open dish loads next");
  // The first four had already started, and the open dish is before both.
  const order = [...new Set(requested)].slice(5).map((src) => visible[srcs.indexOf(src)]);
  assert(order.includes(true) && order.includes(false), "Some cards must be off screen");
  assert(
    order.lastIndexOf(true) < order.indexOf(false),
    "The cards scrolled to load before the ones that aren't on screen",
  );
  assert.equal(await page.locator("#overlay img:not([hidden])").count(), dishes.length);
  // Intercepting requests turns off Chromium's image cache, so there each one is seen again.
  assert.deepEqual(
    (engine === "chromium" ? [...new Set(requested)] : requested).toSorted(),
    [...new Set(srcs)].toSorted(),
    "Each photo is only requested once, for its card, pin, and details",
  );
  console.log("The photos on screen loaded first.");

  await page.close();
  page = await openApp();
  requested.length = 0;
  held = [];
  hold = true;
  await scan();
  await requests(4);
  // Zoom in on the end of the menu while the first photos are still loading.
  for (let i = 0; i < 3; i++) await page.locator("#zoom-in").click();
  await page.locator("#zoom-fit", { hasText: "338%" }).waitFor();
  const viewer = await page.locator("#viewer").boundingBox();
  assert(viewer);
  // Stay in the window: Firefox moves a mouse that's outside of it to the corner.
  const middle = viewer.x + viewer.width / 2;
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(middle, viewer.y + viewer.height - 10);
    await page.mouse.down();
    await page.mouse.move(middle, viewer.y + 10, { steps: 4 });
    await page.mouse.up();
  }
  await page.waitForTimeout(200);
  const onMenu = await page.locator("#overlay .words").evaluateAll((words) => {
    const area = document.querySelector("#viewer")?.getBoundingClientRect();
    return words.map((word) => {
      const { top, bottom, left, right } = word.getBoundingClientRect();
      return (
        !!area && bottom > area.top && top < area.bottom && right > area.left && left < area.right
      );
    });
  });
  // One dish's photo is broken.
  const broken = srcs[0];
  hold = false;
  await Promise.all(
    held.map((route) => (route.request().url() === broken ? route.abort() : show(route))),
  );
  await page.waitForFunction(
    () => !document.querySelector("#dish-list .loading, #overlay .marker[hidden]"),
  );
  const menuOrder = [...new Set(requested)].slice(4).map((src) => onMenu[srcs.indexOf(src)]);
  assert(menuOrder.includes(true) && menuOrder.includes(false), "Some names must be off screen");
  assert(
    menuOrder.lastIndexOf(true) < menuOrder.indexOf(false),
    "The part of the menu on screen loads before the rest",
  );
  const missing = page.locator("#overlay .marker.missing");
  assert.equal(await missing.count(), 1, "A dish without a photo is still marked");
  assert.equal(await missing.getAttribute("aria-label"), dishes[0]);
  assert.equal(await missing.locator("img").isVisible(), false);
  assert.deepEqual(errors, []);
  console.log("The menu on screen loaded first, and a missing photo was marked.");
});
