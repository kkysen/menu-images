# Plan

What's left to do, as of `v0.1.40`.

## Test on a phone

The redesign was only tested in a desktop browser, with no camera and with online searches blocked.

- [ ] Take a photo of a menu with the camera, including of a menu on a screen, which can flicker.
- [ ] Scan a menu while online, and check that searching Wikipedia and Wikimedia Commons improves the photos.
- [ ] Scan a second time while offline.
- [ ] Time a scan: the 5 to 7 seconds for about 160 dishes was on a computer.

## Accuracy

On six photos of real menus, 49 of 62 dish names picked by hand are found.
This only counts names, not whether their photos are right.

- [ ] Handwriting: none of the 4 dishes on a chalkboard (`canard`) are found.
- [ ] The French and Vietnamese menu (`rizpai`): only 2 of 9 are found.
- [ ] "Lemonade" (`innout`) and "Chicken Curry" (`carlos`) are missed.
- [ ] "Dal Tarka" is shown as a dosa, since the "SABJI" header above it isn't used (`carlos`).
- [ ] Tamil and Telugu: 3 of 4 dishes are found in each, on generated menus.
- [ ] Check how many of the photos are right, not just the names.

## Speed

- [ ] Handwriting can download the models for every alphabet, 8 to 17 MB each, before giving up.
      Trying only the likeliest alphabet avoids that,
      but then a Korean or Thai menu can't be read on a phone set to English.
      It has to tell messy Latin text apart from another alphabet first.

## Testing

- [ ] The browser tests, the real menus, and the expected names are only in `.scratch/`, which isn't in git.
      Move what's worth keeping into `scripts/`, after checking the licenses of the menu photos
      (`.scratch/menu-samples/notes.md`).
      They're `ui.py` (screens and buttons), `scanbench.py` (scans and their speed),
      `score.ts` (names found), and `langs.mjs` (12 languages).
      The Python ones borrow another project's Playwright, so they need their own.

## Later

- [ ] Live mode: scan continuously instead of on tap, like Translate.
- [ ] A real image search API behind a small server, if Wikipedia and Commons miss too many dishes.
