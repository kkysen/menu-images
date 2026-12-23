import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "bun:test";
import menuPhotos from "../data/menuPhotos.json";
import photos from "../data/photos.json";
import { findListed, parseDishList } from "../src/dishList.ts";
import { localPhoto, photoCredit } from "../src/photoCatalog.ts";

test("every bundled example has a real photo, source, license, and catalog match", () => {
  const root = join(import.meta.dir, "..");
  const list = parseDishList(readFileSync(join(root, "data/dishes.tsv"), "utf8"));
  assert.equal(photos.length, 24);
  for (const photo of photos) {
    const result = localPhoto(photo.name);
    assert.ok(result);
    assert.equal(result.title, photo.name);
    assert.equal(photoCredit(result.pageUrl), photo);
    assert.ok(findListed(list, photo.name), photo.name);
    assert.ok(photo.author && photo.license);
    assert.equal(new URL(photo.source).hostname, "commons.wikimedia.org");
    assert.equal(new URL(photo.licenseUrl).hostname, "creativecommons.org");
    const bytes = readFileSync(join(root, "public", result.imageUrl));
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  }
});

test("additional menu photos have a local JPEG, a source, and credits for every alias", () => {
  const root = join(import.meta.dir, "..");
  for (const photo of menuPhotos) {
    assert.ok(photo.author && photo.license);
    assert.equal(new URL(photo.licenseUrl).hostname, "creativecommons.org");
    assert.equal(new URL(photo.source).hostname, "commons.wikimedia.org");
    for (const name of [photo.name, ...(photo.aliases ?? [])]) {
      const result = localPhoto(name);
      assert(result);
      assert.equal(result.title, photo.name);
      assert.equal(photoCredit(result.pageUrl), photo);
      const bytes = readFileSync(join(root, "public", result.imageUrl));
      assert.equal(bytes.readUInt16BE(), 0xffd8);
      assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9);
    }
  }
});
