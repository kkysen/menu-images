import assert from "node:assert/strict";
import { test } from "bun:test";
import { photoLoader } from "../src/photos.ts";

/** Downloads that finish when the test says so. */
function setup() {
  const started: string[] = [];
  const canceled: string[] = [];
  const running = new Map<string, (ok: boolean) => void>();
  const load = photoLoader(
    (url, signal) =>
      new Promise((resolve) => {
        started.push(url);
        running.set(url, resolve);
        signal.addEventListener("abort", () => {
          canceled.push(url);
          resolve(false);
        });
      }),
  );
  async function finish(url: string, ok = true) {
    running.get(url)?.(ok);
    await Bun.sleep(0);
  }
  return { load, started, canceled, finish };
}

const { signal } = new AbortController();
const normal = () => 0;

test("loads the most urgent photos first, even when that changes while they wait", async () => {
  const { load, started, finish } = setup();
  let visible = ["e", "f"];
  for (const url of "abcdefgh") {
    void load(url, signal, () => (visible.includes(url) ? 1 : 0));
  }
  await Bun.sleep(0);
  assert.deepEqual(started, ["e", "f", "a", "b"]);
  visible = ["h"];
  await finish("e");
  await finish("a");
  assert.deepEqual(started.slice(4), ["h", "c"]);
});

test("shares one download, at the highest priority of what needs it", async () => {
  const { load, started, finish } = setup();
  for (const url of "abcd") void load(url, signal, normal);
  const both = [load("z", signal, normal), load("z", signal, () => 1)];
  await Bun.sleep(0);
  assert.deepEqual(started, ["z", "a", "b", "c"]);
  await finish("z");
  assert.deepEqual(await Promise.all(both), [true, true]);
});

test("cancels a download only once nothing needs it", async () => {
  const { load, started, canceled, finish } = setup();
  const first = new AbortController();
  const second = new AbortController();
  const a = load("a", first.signal, normal);
  const b = load("a", second.signal, normal);
  await Bun.sleep(0);
  first.abort();
  assert.equal(await a, false);
  assert.deepEqual(canceled, []);
  await finish("a");
  assert.equal(await b, true);
  second.abort();
  assert.deepEqual(canceled, []);
  assert.deepEqual(started, ["a"]);
});

test("a canceled scan frees its places, and doesn't fail the same photo in the next scan", async () => {
  const { load, started, canceled, finish } = setup();
  const scan = new AbortController();
  const old = [..."abcdef"].map((url) => load(url, scan.signal, normal));
  await Bun.sleep(0);
  scan.abort();
  const next = load("a", signal, normal);
  assert.deepEqual(await Promise.all(old), Array(6).fill(false));
  await Bun.sleep(0);
  assert.deepEqual(canceled, ["a", "b", "c", "d"]);
  assert.deepEqual(started, ["a", "b", "c", "d", "a"]);
  await finish("a");
  assert.equal(await next, true);
  assert.equal(await load("b", scan.signal, normal), false);
});

test("a failed photo can be asked for again", async () => {
  const { load, started, finish } = setup();
  const failed = load("a", signal, normal);
  await Bun.sleep(0);
  await finish("a", false);
  assert.equal(await failed, false);
  const again = load("a", signal, normal);
  await Bun.sleep(0);
  await finish("a");
  assert.equal(await again, true);
  assert.deepEqual(started, ["a", "a"]);
});
