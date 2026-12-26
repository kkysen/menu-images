import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Page } from "playwright";
import { dishKey } from "../../src/dishKey.ts";
import { blockRemote, testApp } from "./app.ts";
import { languages } from "./languages.ts";
import photos from "./menus.json";

const output = process.env["RESULTS_DIR"] ?? ".scratch/benchmark";
const args = process.argv.slice(2);
const withoutHints = args.includes("--without-hints");
const requested = new Set(args.filter((arg) => arg !== "--download" && arg !== "--without-hints"));

type Subject = { name: string; photo: string; similar?: boolean };
type Menu = {
  id: string;
  image: string;
  minimum: number;
  dishes: string[];
  generated: boolean;
  subjects?: Subject[];
};

async function getPhoto({ file, url, sha256 }: (typeof photos)[number]) {
  const path = join(".scratch/menu-samples", file);
  const image = Bun.file(path);
  if (!(await image.exists())) {
    assert(
      args.includes("--download"),
      `Use \`--download\` to fetch the missing original at \`${path}\`.`,
    );
    const response = await fetch(url);
    assert(response.ok, `${url} returned ${response.status}`);
    await Bun.write(image, response);
  }
  const hash = createHash("sha256");
  for await (const chunk of image.stream()) hash.update(chunk);
  assert.equal(hash.digest("hex"), sha256, `Unexpected image at ${path}`);
  return path;
}

async function menusToScan() {
  const menus: Menu[] = [];
  const include = (id: string, group: string) =>
    !requested.size || requested.has(id) || requested.has(group);
  for (const photo of photos) {
    const id = photo.file.replace(/\.jpg$/, "");
    if (include(id, "photos")) {
      menus.push({
        id,
        image: await getPhoto(photo),
        dishes: photo.dishes.map(({ name }) => name),
        minimum: photo.minimum,
        subjects: photo.dishes,
        generated: false,
      });
    }
  }
  for (const [id, sample] of Object.entries(languages)) {
    if (include(id, "languages")) {
      menus.push({
        dishes: sample.dishes,
        minimum: sample.minimum,
        subjects: sample.dishes.flatMap((name, i) => {
          const photo = sample.photos?.[i];
          return photo ? [{ name, photo }] : [];
        }),
        id,
        image: join(import.meta.dir, "languages", `l-${id}.png`),
        generated: true,
      });
    }
  }
  for (const id of requested) {
    assert(
      id === "photos" || id === "languages" || menus.some((menu) => menu.id === id),
      `Unknown menu ${id}`,
    );
  }
  return menus;
}

/** Read the title and the qualification shown in the actual dialog.
 * Do this after timing the scan, without downloading the remote images.
 */
async function inspectSubjects(page: Page, targets: Subject[], names: string[]) {
  const indices = targets.map(({ name }) =>
    names.findIndex((other) => dishKey(other) === dishKey(name)),
  );
  const shown = await page.evaluate((indices) => {
    const buttons = document.querySelectorAll<HTMLButtonElement>("#dish-list .open-dish");
    return indices.map((index) => {
      const button = buttons[index];
      if (!button) return null;
      button.click();
      const dialog = document.querySelector<HTMLDialogElement>("#details");
      const available = !document.querySelector<HTMLButtonElement>("#save-detail")?.disabled;
      const photo = available
        ? document.querySelector<HTMLImageElement>("#details-image")?.alt
        : "";
      const similar = document
        .querySelector("#details-match")
        ?.textContent?.includes("Similar to ");
      dialog?.close();
      return { photo, similar };
    });
  }, indices);
  return targets.map(({ name, photo, similar }, i) => ({
    name,
    selected: shown[i],
    correct: photo === shown[i]?.photo && !!similar === !!shown[i]?.similar,
  }));
}

const menus = await menusToScan();
await testApp(async (browser, url) => {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    locale: "en-US",
    serviceWorkers: "block",
  });
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  // Use the local models and catalog without sending dish names or loading remote thumbnails.
  let skippedHints = 0;
  await blockRemote(page, url, (route) => {
    const src = route.request().url();
    if (withoutHints && /\/assets\/alphabets-[^/]+\.onnx$/.test(src)) {
      skippedHints++;
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { value: false }));
  const models: string[] = [];
  page.on("request", (request) => {
    const model = request.url().match(/\/models\/(.+?)_PP-OCRv5_mobile_rec\.onnx/);
    if (model?.[1]) models.push(model[1]);
  });
  await page.goto(url);
  const failures: string[] = [];
  let found = 0;
  let total = 0;
  let direct = 0;
  let related = 0;
  for (const { id, image, dishes, minimum, generated, subjects } of menus) {
    models.length = 0;
    // Forget each menu's script so one successful scan can't mask an Auto regression on the next.
    await page.evaluate(() => {
      localStorage.clear();
      const delays: number[] = [];
      if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
        const observer = new PerformanceObserver((entries) => {
          for (const item of entries.getEntries()) delays.push(Math.round(item.duration));
        });
        observer.observe({ type: "longtask" });
        document
          .querySelector("#new-scan")
          ?.addEventListener("click", () => observer.disconnect(), { once: true });
      }
      Object.assign(window, { delays });
    });
    const start = performance.now();
    await page.locator("#upload").setInputFiles(image);
    await page.waitForFunction(
      () => document.querySelector("#results:not([hidden]), #recovery:not([hidden])"),
      undefined,
      { timeout: 120000 },
    );
    const ms = Math.round(performance.now() - start);
    const status = await page.locator("#status").textContent();
    assert(!status?.includes("Couldn’t"), `${id} failed: ${status}`);
    // A dish's names in two languages are only merged once both are looked up.
    await page.waitForFunction(() => !document.querySelector("#dish-list .loading"));
    const data = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((key) => /^text\d+:/.test(key));
      const cache: unknown = key && JSON.parse(localStorage.getItem(key) ?? "null");
      return {
        texts: cache && typeof cache === "object" && "lines" in cache ? cache.lines : [],
        names: [...document.querySelectorAll("#dish-list .card-label span")].map(
          (el) => el.textContent ?? "",
        ),
        delays: (window as Window & { delays?: number[] }).delays ?? [],
      };
    });
    const normalize = (name: string) => (generated ? name : dishKey(name));
    const names = new Set(data.names.map(normalize));
    const missing = dishes.filter((name) => !names.has(normalize(name)));
    const hits = dishes.length - missing.length;
    if (!generated) {
      found += hits;
      total += dishes.length;
    }
    if (hits < minimum || (!dishes.length && data.names.length)) failures.push(id);
    const photos = subjects?.length ? await inspectSubjects(page, subjects, data.names) : [];
    for (const { name, selected, correct } of photos) {
      if (!correct) failures.push(`${id}: ${name} chose ${selected?.photo || "no photo"}`);
      else if (generated) continue;
      else if (selected?.similar) related++;
      else direct++;
    }
    const extra = models.filter((reader) => reader !== "latin");
    if (!withoutHints && extra.length > (generated && id !== "french" ? 1 : 0)) {
      failures.push(`${id} loaded unnecessary readers: ${extra.join(", ")}`);
    }
    console.log(
      `${id} ${hits}/${dishes.length}, ${data.names.length} cards, ${ms} ms, longest stall ${Math.max(0, ...data.delays)} ms, readers: ${models.join(", ") || "warm"}`,
      missing.length ? `missing ${missing.join(", ")}` : "",
    );
    await Bun.write(
      join(output, id + ".json"),
      JSON.stringify({ ...data, ms, models, missing, photos }, null, 2),
    );
    await page.locator("#new-scan").click();
  }
  if (total) {
    console.log(`Selected names on photos: ${found}/${total}`);
    console.log(`Expected photo subjects: ${direct} direct, ${related} similar, out of ${total}`);
  }
  if (withoutHints) assert(skippedHints, "Choose a menu that needs a second reader");
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, [], "Regressions in menu recognition");
});
