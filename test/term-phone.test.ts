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
  assert.match(set("body.termview .termhost"), /height: 100%; min-height: 0;/);
  // With the keyboard up the page is put back to its top, as the conversation is.
  assert.match(page, /classList\.contains\("termview"\) && phoneTerm\(\)\)\) scrollTo\(0, 0\);/);
});

test("only the terminal scrolls: at its top or its end the finger's move is not handed on", () => {
  assert.equal(set("body.termview .termhost .xterm-viewport"), "overscroll-behavior: contain;");
  assert.match(set("body.termview .termhost"), /overscroll-behavior: contain;/);
  assert.match(set("body.termview #term"), /overscroll-behavior: contain;/, "the terminal as text, where it cannot be drawn live");
});

test("the way back and every key are as large as a finger needs, and the keys are one line moved sideways", () => {
  assert.match(set("body.termview .phonehead"), /height: 44px;/);
  assert.match(set("body.termview .phonehead button"), /min-width: 44px; min-height: 44px;/);
  assert.match(set("body.termview .phonekeys button"), /min-width: 44px; min-height: 44px;/);
  assert.match(set("body.termview .phonekeys"), /display: flex;.*overflow-x: auto;/);
  assert.match(page, /h\("button", \{ class: "small leave", onclick: \(\) => go\(inside, null\) \}, "← Back"\)/);
  // The desktop keeps its eight keys.
  assert.equal(page.match(/^const KEYS = \[(.*)\];$/m)?.[1].match(/\["[^"]+", \[/g)?.length, 8);
});

test("the mobile header replaces the desktop actions and report", () => {
  assert.equal(set("body.termview #desk > :not(.phonehead, .termbox, .termchoices, .termfoot)"), "display: none;");
  assert.match(page, /^\.termfoot, \.phonehead, \.termjump \{ display: none; \}$/m);
  assert.match(page, /if \(await ask\("Stop this agent\?"\)\) \{ close\(\); stop\(\); \}/);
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

const definition = (name: string) => {
  const start = page.indexOf("\nfunction " + name + "(") + 1;
  assert.ok(start, `${name} is defined in the terminal script`);
  const line = page.slice(start, page.indexOf("\n", start));
  return line.endsWith("}") ? line : page.slice(start, page.indexOf("\n}", start) + 2);
};
const { PHONE_KEYS, ctrlKey, lineBytes, stopKey } = new Function([
  page.match(/^const PHONE_KEYS = \[[\s\S]*?\];/m)?.[0],
  ...["ctrlKey", "lineBytes", "stopKey"].map(definition),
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

const { terminalPeople, waitingPerson, terminalText, termColumns, termFont } = new Function([
  ...["terminalPeople", "waitingPerson", "terminalText", "termColumns", "termFont"].map(definition),
  "return { terminalPeople, waitingPerson, terminalText, termColumns, termFont };",
].join("\n"))();

test("phone switching puts available waiting agents first without changing the office list", () => {
  const people = [
    { id: "a", name: "A", status: "idle" }, { id: "z", name: "Z", status: "waiting" },
    { id: "b", name: "B", status: "waiting" }, { id: "c", name: "C", status: "offline" },
    { id: "d", name: "D", status: "error" },
  ];
  assert.deepEqual(terminalPeople(people), [people[2], people[1], people[0]]);
  assert.equal(people[0].id, "a");
});

test("only a waiting card id resolves to the agent owning the terminal", () => {
  assert.equal(waitingPerson("waiting:agent-123:1234567890"), "agent-123");
  for (const invalid of ["question:agent-123", "waiting::123", "waiting:agent-123:", "waiting:agent-123:123:456"]) {
    assert.equal(waitingPerson(invalid), null);
  }
});

test("terminal text joins wrapped screen rows and retains real line breaks and spaces", () => {
  assert.deepEqual(terminalText([
    { text: "one ", wrapped: false }, { text: "line", wrapped: true },
    { text: "", wrapped: false }, { text: "你好", wrapped: false },
    { text: "", wrapped: false },
  ]), ["one line", "", "你好"]);
  assert.deepEqual(terminalText([{ text: "visible fragment", wrapped: true }]), ["visible fragment"]);
});

test("wide mode never uses a narrow fit and the font stays within the menu limits", () => {
  assert.equal(termColumns(47, true), 80);
  assert.equal(termColumns(105, true), 105);
  assert.equal(termColumns(47, false), 47);
  assert.equal(termFont(9), 10);
  assert.equal(termFont(13), 13);
  assert.equal(termFont(17), 16);
});

const { parseTerminalChoices, terminalChoiceWrites } = new Function([
  ...["parseTerminalChoices", "ctrlKey", "lineBytes", "terminalChoiceWrites"].map(definition),
  "return { parseTerminalChoices, terminalChoiceWrites };",
].join("\n"))();

test("the visible numbered menu preserves wording and ignores the selection cursor", () => {
  assert.deepEqual(parseTerminalChoices(["Choose an action:", " ❯ 1. Keep it", "   2. 原樣保留", "3.Skip this one", "", "  "]), [
    { key: "1", label: "1. Keep it" }, { key: "2", label: "2. 原樣保留" }, { key: "3", label: "3.Skip this one" },
  ]);
  const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}. Choice`);
  assert.equal(parseTerminalChoices(nine).length, 9);
  assert.deepEqual(parseTerminalChoices([...nine, "10. Choice"]), []);
});

test("isolated numbers, incomplete menus and menus followed by output cannot be chosen", () => {
  for (const lines of [
    ["1. First", "2. Second", "Done."],
    ["We first check the following.", "1. Check the log", "Then we continue."],
    ["1. Only"],
    ["2. Second", "3. Third"],
    ["1. First", "3. Third"],
    ["1. First", "", "2. Second"],
    ["0. Zero", "1. First", "2. Second"],
    ["1.25", "2.75"],
    ["", "   "],
  ]) assert.deepEqual(parseTerminalChoices(lines), [], lines.join(" / "));
});

test("only an explicit final yes/no suffix is offered as a choice", () => {
  const yesNo = [{ key: "y", label: "Yes" }, { key: "n", label: "No" }];
  for (const prompt of ["Continue? (y/n)", "Continue? [Y/n]", "Continue? (Y | N)", "Continue? [y, N]", "Continue? (y or n)", "Continue? [N/Y]", "Continue? (y n)"]) {
    assert.deepEqual(parseTerminalChoices(["Previous output", prompt, ""]), yesNo, prompt);
  }
  for (const lines of [
    ["Are you sure?"], ["The (y/n) marker goes here."], ["Continue? (y/n]", "  "],
    ["Continue? [yes/no]"], ["Continue? (yn)"], ["Continue? (y/y)"],
    ["Continue? [Y/N]", "Starting now"],
  ]) assert.deepEqual(parseTerminalChoices(lines), [], lines.join(" / "));
});

test("options are sent alone before an optional second write with the draft and Enter", () => {
  assert.deepEqual(terminalChoiceWrites("2", "你好"), [
    { bytes: [0x32], delay: 0 }, { bytes: [0xe4, 0xbd, 0xa0, 0xe5, 0xa5, 0xbd, 13], delay: 300 },
  ]);
  assert.deepEqual(terminalChoiceWrites("n", " ok "), [
    { bytes: [0x6e], delay: 0 }, { bytes: [32, 111, 107, 32, 13], delay: 300 },
  ]);
  assert.deepEqual(terminalChoiceWrites("2", ""), [{ bytes: [0x32], delay: 0 }]);
  assert.deepEqual(terminalChoiceWrites("n", " \t"), [{ bytes: [0x6e], delay: 0 }]);
});

test("the mounted terminal stays in place when the page is drawn again", () => {
  assert.match(page, /me\.stage = h\("div", \{ class: "termstage" \}, pan,/);
  assert.match(page, /me\.stage\.isConnected \? h\("div", \{ class: "termstage" \}\) : me\.stage/);
  assert.match(page, /\[terminal\.stage, page\.querySelector\("\.termstage"\)\]/);
  assert.match(page, /const stays = settle\([^\n]+, keptTerminal\);/);
});

test("the retained choice hint is refreshed only when its language changes", () => {
  const I18N = { lang: "zh-TW" };
  let translations = 0;
  const tr = (text: string) => { translations++; return I18N.lang === "zh-TW" ? "中文提示" : text; };
  const update = new Function("I18N", "tr", definition("updateTermChoiceHint") + "\nreturn updateTermChoiceHint;")(I18N, tr);
  const hint = { textContent: "", dataset: {} }, buttons = [{}];
  const panel = { dataset: {}, buttons, querySelector(selector: string) { assert.equal(selector, ".muted"); return hint; } };
  update(panel);
  assert.equal(hint.textContent, "中文提示");
  update(panel);
  assert.equal(translations, 1);
  I18N.lang = "en";
  update(panel);
  assert.equal(hint.textContent, "Text in the input box is sent after your choice.");
  assert.equal(panel.buttons, buttons);
});
