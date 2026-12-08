// The place to write in on the office page takes little room: sending is a drawn mark and no
// word, and the box stands close to the lower edge without going under what a phone keeps free.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const keysUp = new Function(`${page.match(/^function keysUp\(.*\}$/m)?.[0] ?? ""}; return keysUp;`)() as (seen: number, whole: number) => boolean;

test("sending is a mark that still says what it is", () => {
  // One button for it, with the word it used to show as its name for a reader and on hover.
  assert.match(page, /const sendButton = \(onclick, primary\) => h\("button", \{ class: primary \? "primary icon" : "icon", title: "Send", "aria-label": "Send", onclick \}, mark\(SEND\)\);/);
  // Both places a message is sent from use it, and none shows the word.
  assert.match(page, /sendButton\(send, true\)\) : null,/);
  assert.match(page, /sendButton\(\(\) => \(typed\(key\) \? answer\(typed\(key\)\) : toast\("Write the answer first\.", true\)\)\)\)\n\s*\/\/[^\n]*\n\s*: h\("div", \{ class: "why" \}/);
  assert.doesNotMatch(page, /\}, "Send"\)/);
  // The mark is drawn in the page itself, in the colour of the button's text, and is not read out.
  assert.match(page, /stroke: "currentColor"/);
  assert.match(page, /"aria-hidden": "true"/);
  assert.doesNotMatch(page, /<link[^>]+(icon-font|fontawesome)|@font-face/i);
});

test("the mark's button is as large as a finger needs", () => {
  const rule = page.match(/^button\.icon \{[^}]*\}/m)?.[0] ?? "";
  assert.match(rule, /width: 44px; height: 44px; min-height: 44px;/);
  // At the foot of a box that has grown to several lines.
  assert.match(rule, /align-self: flex-end;/);
});

test("the box is close to the lower edge, above what a phone keeps free there, and on the keyboard when that is up", () => {
  // The larger of the two, not their sum: nothing is added where a phone keeps nothing free.
  assert.match(page, /body\.chatview #chat \{[^}]*padding: 6px 12px max\(6px, env\(safe-area-inset-bottom\)\); \}/);
  assert.match(page, /body\.chatview\.keys #chat \{ padding-bottom: 6px; \}/);
  assert.equal(keysUp(844, 844), false);
  assert.equal(keysUp(790, 844), false); // a browser's bar coming and going
  assert.equal(keysUp(508, 844), true);
  assert.equal(keysUp(300, 430), true);
});
