import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { dishKey } from "../../src/dishKey.ts";
import { testApp } from "./app.ts";
import { languages } from "./languages.ts";
import photos from "./menus.json";

const output = process.env["RESULTS_DIR"] ?? ".scratch/benchmark";
const args = process.argv.slice(2);
const withoutHints = args.includes("--without-hints");
const requested = new Set(args.filter((arg) => arg !== "--download" && arg !== "--without-hints"));

type Menu = { id: string; image: string; minimum: number; dishes: string[]; generated: boolean };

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
      menus.push({ ...photo, id, image: await getPhoto(photo), generated: false });
    }
  }
  for (const [id, sample] of Object.entries(languages)) {
    if (include(id, "languages")) {
      menus.push({
        ...sample,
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
  await page.context().route("**/*", (route) => {
    const src = route.request().url();
    if (withoutHints && /\/assets\/alphabets-[^/]+\.onnx$/.test(src)) {
      skippedHints++;
      return route.abort();
    }
    return src.startsWith(url) ? route.continue() : route.abort();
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
  for (const { id, image, dishes, minimum, generated } of menus) {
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
      JSON.stringify({ ...data, ms, models, missing }, null, 2),
    );
    await page.locator("#new-scan").click();
  }
  if (total) console.log(`Selected names on photos: ${found}/${total}`);
  if (withoutHints) assert(skippedHints, "Choose a menu that needs a second reader");
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, [], "Regressions in menu recognition");
});
