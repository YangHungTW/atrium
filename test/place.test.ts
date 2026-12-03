// Where one is on the office page is in its address: the office, who is looked at there, and
// on a phone which screen. The rules are the page's own, taken out of it as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);
type Place = { office: string | null; person: string | null; view: string | null };
const { VIEWS, placeOf, hashOf } = new Function(`${line("const VIEWS = ")}\n${fn("placeOf")}\n${fn("hashOf")}; return { VIEWS, placeOf, hashOf };`)() as {
  VIEWS: string[]; placeOf(hash: string): Place; hashOf(office: string | null, person: string | null, view?: string | null): string;
};

test("an address says the office, who is looked at there, and the screen; and is read back as it was written", () => {
  assert.deepEqual(VIEWS, ["chat", "reports", "office", "settings"]);
  assert.equal(hashOf(null, null, "chat"), "#/?chat");
  assert.equal(hashOf("d4136643", null, "office"), "#/d4136643?office");
  assert.equal(hashOf("d4136643", "e7ae6006-9b9e", "reports"), "#/d4136643/e7ae6006-9b9e?reports");
  assert.equal(hashOf(null, "e7ae6006", "chat"), "#//e7ae6006?chat", "someone looked at from all offices");
  for (const office of [null, "main", "d4136643", "交易研究", "信箱 / 帳單", "a?b#c&d=e", "100%", "名字 有 空白"]) for (const person of [null, "e7ae6006-9b9e", "王 小明/二"]) for (const view of VIEWS) {
    assert.deepEqual(placeOf(hashOf(office, person, view)), { office, person, view }, JSON.stringify([office, person, view]));
  }
  // Names are written so that nothing in them is taken for part of the address.
  assert.equal(hashOf("交易", null, "chat"), "#/%E4%BA%A4%E6%98%93?chat");
  assert.equal(hashOf("a?b/c", null, "chat"), "#/a%3Fb%2Fc?chat");
  // A screen there is not, is not written.
  assert.equal(hashOf("main", null, "nonsense"), "#/main");
  assert.equal(hashOf("main", null, null), "#/main");
  assert.equal(hashOf("main", null), "#/main");
});

test("the addresses of before still lead where they led, and say nothing of the screen", () => {
  assert.deepEqual(placeOf(""), { office: null, person: null, view: null });
  assert.deepEqual(placeOf("#"), { office: null, person: null, view: null });
  assert.deepEqual(placeOf("#/"), { office: null, person: null, view: null });
  assert.deepEqual(placeOf("#/d4136643"), { office: "d4136643", person: null, view: null });
  assert.deepEqual(placeOf("#/d4136643/e7ae6006"), { office: "d4136643", person: "e7ae6006", view: null });
  assert.deepEqual(placeOf("#//e7ae6006"), { office: null, person: "e7ae6006", view: null });
  assert.deepEqual(placeOf("#/%E4%BA%A4%E6%98%93"), { office: "交易", person: null, view: null }, "a Chinese name, as a browser writes it");
  assert.deepEqual(placeOf("#/交易/王小明"), { office: "交易", person: "王小明", view: null }, "and as a person types it");
  // What cannot be read as it was written is taken as it stands; a screen there is not, is none.
  assert.deepEqual(placeOf("#/100%"), { office: "100%", person: null, view: null });
  assert.deepEqual(placeOf("#/main?nonsense"), { office: "main", person: null, view: null });
  assert.deepEqual(placeOf("#/main?chat"), { office: "main", person: null, view: "chat" });
  assert.deepEqual(placeOf("#/?office"), { office: null, person: null, view: "office" });
  // The link to a post in the page is such an address.
  assert.match(page, /h\("a", \{ href: "#\/" \+ encodeURIComponent\(roomOf\(o\)\.id\)/);
});

test("the page goes by the address: a screen chosen is a place to come back to, and an address without one is completed", () => {
  // Choosing a screen changes the address (the browser remembers it), not only what is shown.
  assert.match(page, /const see = \(v\) => \{ try \{ localStorage\.setItem\("atrium-view", v\); \} catch \{\} if \(v === "chat"\) chatAt\.bottom = true; go\(inside, null, v\); \};/);
  assert.match(page, /function go\(office, person, screen\) \{ const next = hashOf\(office, person, screen \|\| view\);/);
  const read = fn("readPlace");
  assert.match(read, /if \(p\.view\) view = p\.view;/);
  assert.match(read, /else try \{ history\.replaceState\(null, "", hashOf\(inside, picked, view\)\); \} catch \{\}/, "completed where it stands: no step is added to the way back");
  // The screen is known before the address is first read.
  assert.ok(page.indexOf('let view = "chat", menu = false;') < page.indexOf("\nreadPlace();"));
  // Whose conversation it is, and the way out of an office, on the conversation itself.
  assert.match(page, /inside \? h\("button", \{ class: "back", title: "All offices", "aria-label": "All offices", onclick: \(\) => go\(null, null\) \}, plain\("←"\)\) : null,/);
  assert.match(page, /where: tr\("Front desk"\)/);
  assert.match(page, /where: \(who\.within \? roomOf\(who\)\.name \+ " · " : ""\) \+ who\.name/, "a duty is said by its own name, with the office it is in");
  assert.match(page, /^button\.back \{[^}]*min-width: 44px; min-height: 44px;/m);
  assert.match(page, /^h2\.whose > \.where \{[^}]*overflow: hidden; text-overflow: ellipsis;/m);
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Front desk"), "櫃台");
  assert.equal(I18N.tr("All offices"), "所有辦公室");
});
