# menu-images-app

Point your phone camera at a menu and see pictures of the dishes,
like Google Translate's camera mode but for food photos.

It's a PWA (a web app you can add to your home screen), so it works on both iPhone and Android
with no app store, Mac, or Apple account.
If the web version turns out to be too limited, the fallback is a Flutter app.

## How it works

1. Tap the shutter (or pick a photo) to freeze a frame of the menu.
2. PaddleOCR's models read the text on the phone itself, with ONNX Runtime Web:
   PP-OCRv4 finds the lines of text, and PP-OCRv5's model for the Latin alphabet reads them,
   several at once in workers (`src/ocr.ts`).
   If that doesn't work for many of them, it tries the models for other alphabets (`src/alphabets.ts`),
   until one of them can: Chinese and Japanese, Korean, Thai, Cyrillic, Arabic, Hindi, Greek, Tamil, or Telugu.
   Each is 8 to 17 MB, and only downloaded when it's first tried.
   The text is saved, so the same picture is instant the next time.
3. `src/dishes.ts` drops prices, section headers, and descriptions, keeping the dish names.
4. `src/images.ts` finds a photo of each dish.
   `data/dishes.tsv` has about 23,000 foods and drinks with their names in every language, from Wikidata,
   so most are found without searching.
   For the rest, it searches Wikipedia, in the menu's language, and Wikimedia Commons,
   then shows the most similar dish in the list.
   `src/menuContext.ts` uses the rest of the menu to tell what a dish is, like that "Miso" under "RAMEN" is a ramen.
   No API key or server needed.
5. A photo appears next to each dish and in a list; tap one, or its name on the menu,
   for a bigger photo and a description.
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

## Plans

- Live mode: scan continuously instead of on tap, like Translate.
- A real image search API behind a small server, if Wikipedia and Commons miss too many dishes.
