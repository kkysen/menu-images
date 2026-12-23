import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import packageJson from "./package.json" with { type: "json" };
import type { BuildInfo } from "./src/version.ts";

export default defineConfig({
  define: { __BUILD_INFO__: JSON.stringify(buildInfo()) },
  // Relative, so the same build works at a domain root or under a GitHub Pages repo path.
  base: "./",
  resolve: {
    // Just ONNX Runtime's WebAssembly (CPU) backend, which `scripts/copy-assets.js` copies:
    // the default build also has WebGPU, which needs a different, larger WebAssembly file.
    alias: [{ find: /^onnxruntime-web$/, replacement: "onnxruntime-web/wasm" }],
  },
  // The dev server bundles dependencies separately, without `plugins`, so it needs the fix too.
  optimizeDeps: { rolldownOptions: { plugins: [latin1JsClipper()] } },
  // The OCR chunk bundles OpenCV, which can't be split, so only warn about chunks bigger than it.
  build: { chunkSizeWarningLimit: 12 * 1024 },
  plugins: [
    latin1JsClipper(),
    VitePWA({
      // `src/update.ts` registers the service worker, and offers new versions.
      injectRegister: false,
      manifest: {
        name: "Menu Images",
        short_name: "Menu Images",
        description: "Point your camera at a menu and see pictures of the dishes.",
        display: "standalone",
        orientation: "portrait",
        background_color: "#111111",
        theme_color: "#111111",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon.svg", sizes: "any", type: "image/svg+xml" },
        ],
      },
      workbox: {
        // So that the OCR models are cached on the first visit, not just once the app is reopened.
        clientsClaim: true,
        // The OCR script bundles OpenCV, so it's over the 2 MiB default; precache it anyway, for offline use.
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,svg,png}"],
        // The OCR models and runtime are too big to precache, so cache them the first time they load.
        runtimeCaching: [
          {
            urlPattern: /\/(models|ort)\//,
            handler: "CacheFirst",
            options: { cacheName: "ocr-assets" },
          },
          // `src/images.ts` saves its own lookups, so only the photos themselves are cached here.
          // A thumbnail's URL never shows a different photo, so the cached one is always right.
          {
            urlPattern: /^https:\/\/upload\.wikimedia\.org\//,
            handler: "CacheFirst",
            options: {
              cacheName: "dish-photos",
              expiration: { maxEntries: 1000, maxAgeSeconds: 90 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
});

/**
 * Loads `js-clipper`, which the OCR library uses, as Latin-1:
 * a comment in it has Latin-1 superscripts, which aren't valid UTF-8, so the bundler can't read it.
 */
function latin1JsClipper(): Plugin {
  return {
    name: "latin1-js-clipper",
    enforce: "pre",
    load(id) {
      if (id.endsWith("/js-clipper/clipper.js")) {
        return readFileSync(id, "latin1");
      }
      return undefined;
    },
  };
}

function git(...args: readonly string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** The version is `major.minor` from `package.json`, then the number of commits, so every push has a new one. */
function buildInfo(): BuildInfo {
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error(
      "the version counts commits, so it needs the full git history, not a shallow clone",
    );
  }
  const [major, minor] = packageJson.version.split(".");
  return {
    version: `${major}.${minor}.${git("rev-list", "--count", "HEAD")}`,
    commit: git("rev-parse", "HEAD"),
    commitDate: git("log", "-1", "--format=%cI"),
    modified: git("status", "--porcelain") !== "",
  };
}
