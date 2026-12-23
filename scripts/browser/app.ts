import assert from "node:assert/strict";
import { resolve, sep } from "node:path";
import { type Browser, chromium, firefox, type Page, type Route, webkit } from "playwright";

/** WebKit routes local `blob:` reads through the network hook too, including OCR model data. */
export async function blockRemote(
  page: Page,
  url: string,
  local: (route: Route) => Promise<void> = (route) => route.continue(),
) {
  const origin = new URL(url).origin;
  await page
    .context()
    .route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? local(route) : route.abort(),
    );
}

/** Run the actual build under a subpath, including workers, the manifest, and offline storage. */
export async function testApp(run: (browser: Browser, url: string) => Promise<void>) {
  const build = resolve(process.env["BUILD_DIR"] ?? "dist");
  assert(await Bun.file(resolve(build, "index.html")).exists(), "Run `bun run build` first");
  const prefix = "/menu-images-app/";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const file = resolve(build, path.slice(prefix.length) || "index.html");
      if (
        !path.startsWith(prefix) ||
        !file.startsWith(build + sep) ||
        !(await Bun.file(file).exists())
      ) {
        return new Response(null, { status: 404 });
      }
      return new Response(Bun.file(file));
    },
  });
  try {
    const engine = process.env["BROWSER"] ?? "chromium";
    const launcher = { chromium, firefox, webkit }[engine];
    assert(launcher, `Unknown browser ${engine}`);
    const browser = await launcher.launch();
    try {
      await run(browser, new URL(prefix, server.url).href);
    } finally {
      await browser.close();
    }
  } finally {
    await server.stop(true);
  }
}
