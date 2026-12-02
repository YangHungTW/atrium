// An answer in the conversation is laid out the same read as not read: when it is read (one, or all at
// once) nothing on the page moves. What marks it as not read is only painted (a frame, a word that is
// seen or not), and the line above the conversation is as high without the count of what is not read
// as with it. The rules are the page's own styles, read out of the page as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const css = (page.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? assert.fail("the page has its styles")).replace(/\/\*[\s\S]*?\*\//g, "");
/** Every rule of the page, also those inside a media query: its selectors and what it sets. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1].split(",").map((s) => s.trim()).filter(Boolean),
  sets: Object.fromEntries(m[2].split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()])) as Record<string, string>,
}));
/** What the rules with exactly this selector set, the later over the earlier. */
const set = (selector: string) => Object.assign({}, ...rules.filter((r) => r.selectors.includes(selector)).map((r) => r.sets)) as Record<string, string>;
/** What can be set without anything being laid out anew: it changes how a piece is painted, not the room it takes. */
const PAINTED = new Set(["box-shadow", "outline", "outline-color", "outline-offset", "background", "background-color", "color", "border-color", "opacity", "visibility", "transition", "filter"]);

test("what marks an answer as not read is painted only: no border width, padding, margin or size differs from a read one", () => {
  const marked = rules.filter((r) => r.selectors.some((s) => s.includes(".msg") && /\.fresh|\[data-fresh/.test(s)));
  assert.ok(marked.length, "an answer not read looks different");
  for (const r of marked) for (const p of Object.keys(r.sets)) assert.ok(PAINTED.has(p), `${r.selectors.join(", ")} sets ${p}, which takes room`);
  assert.match(set(".msg.fresh .bubble")["box-shadow"] ?? "", /var\(--accent\)/, "the frame is a shadow in the accent colour, clear in the light and the dark theme");
  for (const p of ["border", "border-width", "padding", "margin"]) assert.equal(set(".msg.fresh .bubble")[p], undefined);
});

test("the word new keeps its place in the line of who answered once the answer is read, and is not seen", () => {
  const read = set(".msg [data-new]"), fresh = set(".msg.fresh [data-new]");
  assert.equal(read.visibility, "hidden", "not seen, and not read out");
  assert.equal(read.display, undefined, "it is not taken out of the line");
  assert.equal(fresh.visibility, "visible");
  for (const p of [...Object.keys(read), ...Object.keys(fresh)]) assert.ok(PAINTED.has(p), `the word's ${p} would move the line`);
});

test("the line above the conversation is as high without the count and its button as with them", () => {
  const button = set("button.small")["min-height"], line = set("#chat > .row:first-child")["min-height"];
  assert.match(button ?? "", /^\d+px$/);
  assert.equal(line, button, "the button to mark all read is the highest thing that comes and goes in that line");
  assert.match(page, /unreadBar = \(n\) => \(n \? \[pill\(String\(n\), "info"\), h\("button", \{ class: "small"/, "that button is a small one");
});

test("the frame fades without anything moving, and not at all for who asked for less motion", () => {
  assert.ok(rules.some((r) => r.selectors.includes(".msg .bubble") && /^box-shadow\b/.test(r.sets.transition ?? "")), "only the frame's shadow fades");
  assert.ok(rules.some((r) => r.selectors.includes(".msg [data-new]") && r.sets.transition === "none"), "no fading under prefers-reduced-motion");
});
