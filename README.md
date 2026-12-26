# menu-images

Point your phone camera at a menu and see pictures of the dishes,
like Google Translate's camera mode but for food photos.

It's a PWA (a web app you can add to your home screen), so it works on both iPhone and Android
with no app store, Mac, or Apple account.
If the web version turns out to be too limited, the fallback is a Flutter app.

## How it works

1. Take a photo of the menu, or upload, drop, or paste one.
   The camera only starts when it's asked for.
   Four sample menus (`src/samples.ts`) are drawn with their text already known, so they skip the next step.
2. PaddleOCR's models read the text on the phone itself, with ONNX Runtime Web:
   PP-OCRv4 finds the lines of text, and PP-OCRv5's model for the Latin alphabet reads them,
   several at once in workers (`src/ocr.ts`).
   When many lines are uncertain, a small local model (`data/alphabets.onnx`) looks at up to five crops
   to choose which reader to try first.
   The reader must still recognize the script.
   If the prediction is wrong or unavailable, scanning continues with previous menus' scripts,
   the phone's languages, and the remaining readers in `src/alphabets.ts`.
   Each is 8 to 17 MB, and only downloaded when it's first tried.
   They can also be chosen by hand.
   The text of an uploaded picture is saved, so the same one is instant the next time.
   The Latin reader skips Chinese on the same line as English without being any less sure,
   so wide parts of lines without letters are also checked for another alphabet.
3. `src/dishes.ts` drops prices, section headers, and descriptions, keeping the dish names.
   It also finds which names are the same dish in another alphabet, beside or under each other.
   `src/gallery.ts` merges their cards, unless they're surely two different dishes.
   `src/matches.ts` looks up all of a dish's names, and prefers the original one when it's found as exactly:
   "Boiled Fish" could be anything, but "水煮鱼" is one dish.
4. `src/images.ts` finds a photo of each dish.
   `src/matchWorker.ts` looks them up in the list of dishes in a worker, so the page never freezes,
   and what it finds is shown while `src/images.ts` searches online for something better.
   `data/photos.json` has 24 photos that come with the app, with their authors and licenses.
   `data/menuPhotos.json` adds nine credited photos for dishes with ambiguous or missing catalog entries.
   These JPEGs load from the same site and stay cached after their first use.
   `data/dishes.tsv` has about 23,000 foods and drinks with their names in every language, from Wikidata,
   so most are found without searching.
   For the rest, it searches Wikipedia, in the menu's language, and Wikimedia Commons,
   then shows the most similar dish in the list.
   `src/menuContext.ts` uses the rest of the menu to tell what a dish is, like that "Miso" under "RAMEN" is a ramen.
   No API key or server needed.
5. A photo appears next to each dish on the menu (`src/viewer.ts`) and in a gallery (`src/gallery.ts`);
   tap one, or its name on the menu, for a bigger photo and a description.
   A small icon marks a dish without a photo.
   Phones show the menu first, then whichever of the two was chosen last.
   Menus with small text open zoomed in, and photos without enough room show up when zooming in further.
   `src/photos.ts` loads the photos on screen first, a few at a time, since Wikimedia limits requests.
   Dishes can be searched, saved, added, removed, and renamed if they were misread.
   The last 30 photos and their text are kept in IndexedDB (`src/pastMenus.ts`) to open again from the home screen.
   Changes to a menu's list of dishes aren't kept.
   A photo can also be saved outside of the app (`src/savePhoto.ts`):
   with the share sheet on iPhones, and as a download elsewhere.
   Pinching or double tapping zooms only the menu (`src/zoom.ts`).

The OCR models, runtime, and the list of dishes (about 30 MB) download the first time, then stay cached, so scanning works offline.

## Setup

```sh
mise install
bun install
pre-commit install
```

`bun install` also downloads and copies the OCR models and runtime into `public/` (`scripts/copy-assets.ts`).

- `bun run dev`: serve locally (`--host`, so a phone on the same Wi-Fi can open it;
  the camera needs HTTPS there, so use "Photo" or the deployed site).
- `bun run check`: type-check with `bun check`, then lint and check the formatting with `bun lint` and `bun fmt`.
- `bun run test`: test what doesn't need a browser:
  finding lines of text, choosing photos, and telling the flicker of a screen apart from a moving phone.
- `bun run build`: build into `dist/`.
- `bun run dishes`: get the list of dishes from Wikidata again, which takes a few minutes.
  Delete `.scratch/dishes/` first, or it only gets what's missing.

The version in the corner is `major.minor` from `package.json`, then the number of commits.

CI runs the checks and deploys `main` to GitHub Pages.

## Browser tests

Run `bun run build`, then `bunx playwright install chromium` once to install the test browser.
The tests serve `dist/` under a subpath on loopback and block external photo requests.

- `bun run test:browser` exercises the samples, gallery, editing, saved dishes, zoom, and denied camera access at nine screen sizes.
  Pass widths to run a subset, e.g. `bun run test:browser 393 780`.
  Set `$SCREENSHOTS` to a directory such as `.scratch/screens` to save screenshots.
- `bun run test:camera` uses a simulated camera with a real video track.
  It checks delayed permission, closing the camera, still capture, and video fallback.
  Set `$BROWSER` to `webkit` or `firefox` to test another installed browser.
- `bun run test:offline` loads the production service worker in Chromium, saves a dish,
  disconnects, reloads, and scans a different bilingual menu using the cached models.
  Remote thumbnails use local test images served at their usual URLs.
- `bun run test:photos` scans a drawn menu while holding back its photos.
  It checks that the open dish and the ones on screen load first, and that leaving a scan cancels the rest.
  It also accepts `$BROWSER`.
- `bun run benchmark languages` uploads 14 generated menus on an English browser.
  The images in `scripts/browser/languages/` use Noto Sans and have fixed pixels across platforms.
  The test allows at most one additional reader per menu.
  Use `bun run benchmark thai --without-hints` to block the small model and exercise fallback.
- `bun run benchmark photos --download` fetches the missing Wikimedia Commons originals into `.scratch/menu-samples/` and checks their hashes.
  Omit `--download` on later runs.
  Use `bun run benchmark` to run both sets, or pass menu names such as `bun run benchmark rizpai thai`.
  The photos stay out of Git.
  [The manifest](scripts/browser/menus.json) lists their URLs and the dish names picked by hand.

The benchmark reports how long it took to show the dishes, main-thread stalls, and the readers requested.
It saves OCR output and the names shown in the gallery in `.scratch/benchmark/`.
Generated menus require exact spelling to count a name.
On the six real menus, `src/dishKey.ts` ignores differences such as accents, ligatures, spaces, and capitalization.
These counts measure recall on selected names and say nothing about extra cards.
The benchmark also opens each selected card and checks the photo title against the manifest,
including whether an approximate match is identified as similar.
This measures the local catalog's selections.
External image requests are blocked, so the check cannot tell whether a remote image still loads or depicts the restaurant's version.
The back cover of the Kebabi menu also checks for false positives on a blank page.

## Retraining the optional script classifier

The build uses the checked-in weights.
To regenerate them, run `uv run scripts/train-alphabets.py` and rebuild before benchmarking.
This downloads the script's Python dependencies and open fonts from a pinned Google Fonts revision
into a local environment and `.scratch/script-fonts/`.
The script renders synthetic lines from `data/dishes.tsv` with varied size, contrast, blur, and rotation.
It holds out a separate font and a sixth of the distinct names in each script to choose the weights.
No user photos or browser test images are used for training.

## Plans

See [`PLAN.md`](PLAN.md).
