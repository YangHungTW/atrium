// A box to write in is as high as what is written in it: how high, and from where it scrolls.
// The rule is the office page's own; it is taken out of the page as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const source = page.match(/^function tall\([\s\S]*?^}$/m)?.[0] ?? "";
const tall = new Function(`${source}; return tall;`)() as (text: number, line: number, screen: number) => [number, boolean];

test("a box shows all of its text until that is eight lines, and scrolls from there", () => {
  assert.deepEqual(tall(24, 24, 900), [24, false]);
  assert.deepEqual(tall(72, 24, 900), [72, false]);
  assert.deepEqual(tall(192, 24, 900), [192, false]);
  assert.deepEqual(tall(216, 24, 900), [192, true]);
  assert.deepEqual(tall(2400, 24, 900), [192, true]);
});

test("on a low screen a box takes two fifths of it at most, in whole lines, and never less than two", () => {
  // A phone with the keyboard up: 2/5 of 340px is 136px, five lines of 24px.
  assert.deepEqual(tall(96, 24, 340), [96, false]);
  assert.deepEqual(tall(144, 24, 340), [120, true]);
  assert.deepEqual(tall(48, 24, 60), [48, false]);
  assert.deepEqual(tall(72, 24, 60), [48, true]);
});

test("the boxes for a message grow: what is told to the office, and the answer to what it asks", () => {
  assert.match(page, /field\("tell", grows\(h\("textarea"/);
  assert.match(page, /field\(key, grows\(h\("textarea", \{ class: "wide", rows: 1, placeholder: HINT\[n\.kind\]/);
  // Sending is as it was: Enter without Shift, not on a touch screen, and not while a word is being composed.
  assert.match(page, /e\.key === "Enter" && !touch && !e\.shiftKey && !e\.isComposing && e\.keyCode !== 229\) \{ e\.preventDefault\(\); send\(\); \}/);
});
