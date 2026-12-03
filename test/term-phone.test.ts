// Someone's terminal on a phone is a screen of its own: the page under it does not scroll, it is as
// high as what is seen (so it stands on the keyboard when that is up), only the terminal scrolls, and
// the way back and the keys a phone's keyboard lacks are as large as a finger needs. Elsewhere (a
// desk, a tablet held upright) nothing of this applies. The rules are the page's own, read out of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const WHERE = "(max-width: 700px), (pointer: coarse) and (max-height: 500px)";
/** The rules that hold only where the terminal takes the screen: what stands in that condition's block of the styles. */
const raw = (() => {
  const at = page.indexOf(`@media ${WHERE} {`);
  assert.ok(at >= 0, "the styles have a block for a terminal on a phone");
  let depth = 0, i = page.indexOf("{", at);
  const from = i + 1;
  for (; i < page.length; i++) { if (page[i] === "{") depth++; else if (page[i] === "}" && --depth === 0) break; }
  return page.slice(from, i);
})();
const block = raw.replace(/\/\*[\s\S]*?\*\//g, "");
/** What the rules with this selector (alone, or among their selectors) set there. */
const set = (selector: string) => {
  const sets = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(/,(?![^(]*\))/).map((s) => s.trim()).includes(selector)).map((m) => m[2].trim());
  return sets.length ? sets.join(" ") : assert.fail(`${selector} has a rule for the terminal on a phone`);
};
const focusAtOpen = new Function(`${page.match(/^function focusAtOpen\(.*\}$/m)?.[0] ?? ""}; return focusAtOpen;`)() as (touch: boolean) => boolean;

test("the terminal takes the screen on a narrow screen and on a phone lying on its side, and nowhere else", () => {
  // Both cases in the one condition, and the page asks with the same words as the styles.
  assert.match(WHERE, /\(max-width: 700px\)/);
  assert.match(WHERE, /\(pointer: coarse\) and \(max-height: 500px\)/);
  assert.ok(page.includes(`const PHONE_TERM = "${WHERE}"`), "the page's own question is the styles' condition");
  // Outside that block nothing is said about a terminal that takes the screen: a desk is laid out as before.
  const outside = (page.match(/<style>[\s\S]*?<\/style>/)?.[0] ?? "").replace(raw, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(outside.length > 1000 && !outside.includes("termhost .xterm-viewport"), "the block was taken out");
  assert.doesNotMatch(outside, /body\.termview[^{]*\{/);
  // The page says so whenever someone's desk is looked at; the styles decide where it counts.
  assert.match(page, /document\.body\.classList\.toggle\("termview", Boolean\(picked && document\.getElementById\("desk"\)\)\);/);
});

test("the page under the terminal does not scroll, and all of it is as high as what is seen", () => {
  assert.equal(set("body.termview"), "overflow: hidden;");
  assert.match(set("body.termview #desk"), /height: var\(--vvh, 100dvh\);/);
  assert.match(set("body.termview #desk"), /display: flex; flex-direction: column;/);
  // The line at the top of every page, the picture of the office and the rest of the page are not there.
  const gone = block.match(/([^{}]+)\{\s*display: none !important;\s*\}/)?.[1] ?? "";
  for (const s of ["body.termview #top", "body.termview #scene", "body.termview .page:not(:has(#desk))"]) assert.ok(gone.includes(s), `${s} is not shown`);
  // The terminal has what is left between the line at the top and the lines at the foot, from edge to edge.
  assert.match(set("body.termview .termbox"), /flex: 1 1 0; min-height: 0;.*border: 0;/);
  assert.match(set("body.termview .termhost"), /flex: 1 1 0; height: auto; min-height: 0;/);
  // With the keyboard up the page is put back to its top, as the conversation is.
  assert.match(page, /classList\.contains\("termview"\) && phoneTerm\(\)\)\) scrollTo\(0, 0\);/);
});

test("only the terminal scrolls: at its top or its end the finger's move is not handed on", () => {
  assert.equal(set("body.termview .termhost .xterm-viewport"), "overscroll-behavior: contain;");
  assert.match(set("body.termview .termhost"), /overscroll-behavior: contain;/);
  assert.match(set("body.termview #term"), /overscroll-behavior: contain;/, "the terminal as text, where it cannot be drawn live");
});

test("the way back and every key are as large as a finger needs, and the keys are one line moved sideways", () => {
  assert.match(set("body.termview .deskhead"), /height: 44px;/);
  assert.match(set("body.termview .deskhead > .leave"), /min-width: 44px; min-height: 44px;/);
  assert.match(set("body.termview .phonekeys button"), /min-width: 44px; min-height: 44px;/);
  assert.match(set("body.termview .phonekeys"), /display: flex;.*overflow-x: auto;/);
  assert.match(page, /h\("button", \{ class: "small leave", onclick: \(\) => go\(inside, null\) \}, "← Back"\)/);
  // The desktop keeps its eight keys.
  assert.equal(page.match(/^const KEYS = \[(.*)\];$/m)?.[1].match(/\["[^"]+", \[/g)?.length, 8);
});

test("stopping and letting go are not beside the way back: on a phone they stand at the foot", () => {
  assert.equal(set("body.termview .deskhead > .act"), "display: none;");
  assert.match(set("body.termview .termacts"), /display: flex;/);
  assert.match(page, /^\.termfoot, \.termacts \{ display: none; \}$/m, "not there on a desk");
  assert.match(page, /acts\(" act"\)\),/);
  assert.match(page, /h\("div", \{ class: "termacts" \}, acts\(""\)\)\);/);
  // What is done now and the last report take no room.
  assert.equal(set("body.termview #desk > :not(.deskhead, .termbox, .termfoot, .termacts)"), "display: none;");
});

test("a terminal takes the keys by itself when it is opened with a keyboard, and not under a finger", () => {
  assert.equal(focusAtOpen(false), true);
  assert.equal(focusAtOpen(true), false);
  assert.match(page, /me\.connect\(\);\n\s*if \(focusAtOpen\(touch\)\) term\.focus\(\);/);
  assert.doesNotMatch(page, /me\.connect\(\);\n\s*term\.focus\(\);/);
  assert.match(page, /const touch = matchMedia\("\(pointer: coarse\)"\)\.matches/);
});

test("drawn again, the line under the terminal is filled at once: it is not empty for a moment", () => {
  assert.match(page, /h\("div", \{ class: "termnote", id: "termnote" \}, me\.opened \? noted\(\) : null\)/);
  assert.match(set("body.termview .termnote"), /flex: none;.*min-height: 52px;/);
});

const { PHONE_KEYS, ctrlKey, lineBytes, stopKey } = new Function([
  page.match(/^const PHONE_KEYS = \[[\s\S]*?\];/m)?.[0],
  ...["ctrlKey", "lineBytes", "stopKey"].map((name) => page.match(new RegExp(`^function ${name}\\([^\\n]*?(?:\\}\\s*$|\\n[\\s\\S]*?^\\})`, "m"))?.[0]),
  "return { PHONE_KEYS, ctrlKey, lineBytes, stopKey };",
].join("\n"))();

test("phone keys are in order and send the terminal's escape sequences", () => {
  assert.deepEqual(PHONE_KEYS.map(([label, , name]: [string, unknown, string?]) => name ?? label),
    ["↑", "↓", "Enter", "Esc", "Tab", "Shift+Tab", "1", "2", "3", "←", "→", "Ctrl", "PgUp", "PgDn", "Ctrl+C"]);
  assert.deepEqual(PHONE_KEYS[5][1], [27, 91, 90]);
  assert.deepEqual(PHONE_KEYS[12][1], [27, 91, 53, 126]);
  assert.deepEqual(PHONE_KEYS[13][1], [27, 91, 54, 126]);
});

test("the composer sends UTF-8 followed by Enter, including for an empty draft", () => {
  assert.deepEqual(lineBytes("你好", false), { bytes: [0xe4, 0xbd, 0xa0, 0xe5, 0xa5, 0xbd, 13], ctrl: false });
  assert.deepEqual(lineBytes("", false), { bytes: [13], ctrl: false });
  assert.deepEqual(lineBytes("a\r\nb", true), { bytes: [97, 10, 98, 13], ctrl: true });
});

test("Ctrl holds until a letter and sends that letter's control byte alone", () => {
  for (const [letter, byte] of [["c", 3], ["D", 4], ["o", 15]]) {
    assert.deepEqual(lineBytes(letter, true), { bytes: [byte], ctrl: false });
  }
  assert.deepEqual(ctrlKey([27, 91, 65], true), { bytes: [27, 91, 65], ctrl: true });
});

test("Ctrl+C sends only on a second press within two seconds", () => {
  assert.deepEqual(stopKey(0, 100), { send: false, armed: 100 });
  assert.deepEqual(stopKey(100, 2100), { send: true, armed: 0 });
  assert.deepEqual(stopKey(100, 2101), { send: false, armed: 2101 });
});
