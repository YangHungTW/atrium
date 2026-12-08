// The office page can be laid out three ways, chosen in the header's menu: the conversation as it
// always was, what waits on the user beside the conversation, or a terminal with the conversation
// narrow beside it. Each device keeps its own choice; a page never opened before is the conversation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

const line = (re: RegExp) => page.match(re)?.[0] ?? "";
/** The page's own lines that choose the layout, run against a storage of the test's. */
const kept = [line(/^const LAYOUTS = .*$/m), line(/^function layoutOf\(.*\}$/m)].join("\n");
const read = line(/^try \{ layout = layoutOf\(localStorage\.getItem\("atrium-layout"\)\); \} catch \{\}$/m);
function opened(localStorage: { getItem(k: string): string | null }): string {
  return new Function("localStorage", `${kept}\nlet layout = "chat";\n${read}\nreturn layout;`)(localStorage);
}
const storage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)) };
};

test("a page never opened before is laid out as the conversation", () => {
  assert.ok(kept && read, "the page reads its layout through layoutOf");
  assert.equal(opened(storage()), "chat");
  // A device whose storage cannot be read is the conversation too.
  assert.equal(opened({ getItem: () => { throw new Error("blocked"); } }), "chat");
});

test("the layout chosen is kept on the device and is the one a page opened anew has", () => {
  const s = storage();
  // What choosing does: the layout is written under the key it is read from.
  const set = line(/^function setLayout\(l\) \{[\s\S]*?^\}$/m);
  assert.match(set, /try \{ localStorage\.setItem\("atrium-layout", layout\); \} catch \{\}/);
  for (const l of ["needs", "terminal", "chat"]) {
    s.setItem("atrium-layout", l);
    assert.equal(opened(s), l);
  }
});

test("a layout the page does not know is the conversation", () => {
  const s = storage();
  for (const bad of ["grid", "", "Needs", "office", "__proto__", "null"]) {
    s.setItem("atrium-layout", bad);
    assert.equal(opened(s), "chat", bad);
  }
});

test("the conversation's layout is the page as it was: the other two are drawn only where the page is wide", () => {
  assert.match(page, /if \(layout !== "chat" && WIDE\.matches\) return \[top, h\("div", \{\}, stopped, laidOut\(\)\)\];/);
  // Wide is the page's own breakpoint for two columns, and the same in the styles and in the script; a phone on its side is not wide.
  const media = "(min-width: 880px) and (min-height: 501px), (min-width: 880px) and (pointer: fine)";
  assert.match(page, /@media \(min-width: 880px\) \{ \.page \{ grid-template-columns/);
  assert.ok(page.includes(`const WIDE = matchMedia("${media}");`));
  assert.ok(page.includes(`@media ${media} {\n  .page.lay-needs { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }`));
  assert.match(page, /\.page\.lay-terminal \{ grid-template-columns: minmax\(0, 1fr\) minmax\(280px, 360px\);/);
  // What waits on the user on the left, the conversation on the right; the terminal on the left, the conversation beside it.
  assert.match(page, /h\("div", \{ class: "page lay-needs" \}, h\("div", \{ class: "col" \}, waiting\(\), office\(\)\), h\("div", \{ class: "col" \}, withFiles\(chat\(\)\)\)\)/);
  assert.match(page, /h\("div", \{ class: "page lay-terminal" \},\n\s+h\("div", \{ class: "col" \}, picked \? desk\(\) :/);
  // On a phone the layout says only which screen a page opened anew begins on.
  const first = page.indexOf('if (layout !== "chat" && !WIDE.matches && !placeOf(location.hash).view) view = firstScreen(layout);\nreadPlace();');
  assert.ok(first > 0, "the phone's first screen is chosen just before the address is read");
  // The address is read with VIEWS, a const: asked before it is declared, the page would stop as it loads.
  assert.ok(first > page.indexOf("const VIEWS = "), "after VIEWS is declared");
});

test("the header's menu has the layouts, on a computer and on a phone, the one in use ticked", () => {
  const choices = line(/^function layoutChoices\(\) \{[\s\S]*?^\}$/m);
  assert.match(choices, /LAYOUTS\.map\(/);
  assert.match(choices, /"aria-checked": String\(l === layout\)/);
  assert.match(choices, /l === layout \? "✓" : ""/);
  assert.match(page, /const LAYOUT_NAMES = \{ chat: "Talk", needs: "Waiting on you", terminal: "Terminal" \};/);
  // On a computer: a button of its own in the header. On a phone: in the menu behind the button with three lines.
  assert.match(page, /h\("button", \{ "aria-expanded": String\(open\), "aria-haspopup": "menu", onclick: flip \}, "Layout"\)/);
  assert.match(page, /D \? layoutPicker\(\) : null,/);
  assert.match(page, /D \? \[h\("div", \{ class: "menuhead", role: "presentation" \}, "Layout"\), layoutChoices\(\), h\("hr", \{\}\)\] : null,/);
});

test("the layouts are named in English and in Chinese", () => {
  const names = ["Layout", "Talk", "Waiting on you", "Terminal", "Open someone's terminal from the office below; it takes this side of the page."];
  I18N.lang = "en";
  for (const n of names) assert.equal(I18N.tr(n), n);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Layout"), "排法");
  assert.equal(I18N.tr("Talk"), "對話");
  assert.equal(I18N.tr("Waiting on you"), "待你處理");
  assert.equal(I18N.tr("Terminal"), "終端機");
  for (const n of names) assert.notEqual(I18N.tr(n), n, n);
  I18N.lang = "en";
});
