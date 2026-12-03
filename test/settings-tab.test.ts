// The settings are a tab of the office page, beside Office, Review, Skills and Connect: in the
// header on a computer and in the menu on a phone, with a way back to where they were opened from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

test("the settings are a screen of their own, with an address, that a page opened anew never begins on", () => {
  const { placeOf, hashOf } = new Function(`${line("const VIEWS = ")}\n${fn("placeOf")}\n${fn("hashOf")}; return { placeOf, hashOf };`)() as {
    placeOf(hash: string): { office: string | null; person: string | null; view: string | null }; hashOf(o: string | null, p: string | null, v?: string): string;
  };
  assert.equal(hashOf(null, null, "settings"), "#/?settings");
  assert.deepEqual(placeOf("#/main?settings"), { office: "main", person: null, view: "settings" });
  // The screen kept for the next opening is one of the office's own three.
  assert.match(page, /if \(!\["chat", "reports", "office"\]\.includes\(view\)\) view = "chat";/);
  assert.doesNotMatch(line("function toSettings("), /localStorage/);
});

test("into the settings and back out to the screen, and the person, they were opened from", () => {
  const run = new Function(`
    let inside = "main", picked = "e1", view = "chat", menu = true, away = { person: null, view }, went = [];
    const placeOf = () => ({ office: inside, person: picked, view }), hashOf = () => "", history = { replaceState() {} };
    // The address changes, and the page reads it back, as a browser does on its hashchange.
    const go = (o, p, v) => { went.push([o, p, v]); at = { office: o, person: p, view: v }; readPlace(); };
    let at = { office: "main", person: "e1", view: "chat" };
    ${fn("readPlace").replace("placeOf(location.hash)", "at")}
    ${line("function toSettings(")}
    ${line("function fromSettings(")}
    readPlace();
    toSettings();
    const there = [view, picked, menu];
    menu = true;
    fromSettings();
    return { there, went, menu };`) as () => { there: unknown[]; went: unknown[]; menu: boolean };
  const r = run();
  assert.deepEqual(r.there, ["settings", null, false], "the menu closes and the settings are shown alone");
  assert.deepEqual(r.went, [["main", null, "settings"], ["main", "e1", "chat"]], "back is where they were opened from");
  assert.equal(r.menu, false);
});

test("the header has a Settings tab beside the others, on a computer and in a phone's menu, marked when shown", () => {
  const head = fn("head");
  assert.match(head, /h\("div", \{ class: "seg wide" \}, office\(\), h\("a", \{ href: "\/review" \}, "Review"\), h\("a", \{ href: "\/skills" \}, "Skills"\), h\("a", \{ href: "\/connect" \}, "Connect"\), D \? setup\(\) : null\)/);
  assert.match(head, /h\("div", \{ class: "menu narrow"[^\n]*\n\s*office\(\), h\("a", \{ href: "\/review" \}, "Review"\), h\("a", \{ href: "\/skills" \}, "Skills"\), h\("a", \{ href: "\/connect" \}, "Connect"\), D \? setup\(\) : null,/);
  // The one shown is marked as the other tabs mark theirs; the other leads to it.
  assert.match(head, /const setup = \(\) => tune \? h\("span", \{ class: "on", "aria-current": "page" \}, "Settings"\) : h\("a", \{ href: hashOf\(inside, null, "settings"\), onclick: link\(toSettings\) \}, "Settings"\);/);
  assert.match(head, /const office = \(\) => tune \? h\("a", \{[^}]*onclick: link\(fromSettings\) \}, "Office"\) : h\("span", \{ class: "on" \}, "Office"\);/);
  // The phone's Office screen is not marked while the settings are shown.
  assert.match(head, /class: view === "office" \|\| picked \? "on" : ""/);
  // Every line of the menu can be hit with a finger.
  const tall = Number(page.match(/^\.menu > \* \{[^}]*min-height: (\d+)px/m)?.[1]);
  assert.ok(tall >= 44, `menu lines are ${tall}px high`);
});

test("the settings screen holds all of the settings, the hub's restart with them, and leaves the office column", () => {
  const render = fn("render"), settings = fn("settings");
  assert.match(render, /if \(view === "settings"\) return \[top, h\("div", \{\}, stopped, h\("div", \{ class: "page alone" \}, settings\(\)\)\)\];/);
  assert.match(render, /inside \? thisOffice\(\) : null\)\)\)\];/, "no second copy at the bottom of the office");
  assert.match(settings, /h\("section", \{ class: "card", id: "settings" \},\n\s*h\("div", \{ class: "row" \},\n\s*h\("button", \{ class: "back", title: "Back", "aria-label": "Back", onclick: fromSettings \}, plain\("←"\)\),\n\s*h\("h2", \{ class: "grow" \}, "Settings"\)\),/);
  for (const part of ['"Limits"', '"Platforms: who may do what"', '"Offices"', '"What everyone is told"', '"Skills"', '"By the clock"', "otherComputers()", "hubRestart()"]) assert.ok(settings.includes(part), part);
  assert.doesNotMatch(page, /atrium-settings-open|<details[^>]*settings|"details", \{ class: "card", open: open\.settings/);
  assert.match(page, /^body\.settingsview #scene \{ display: none !important; \}/m);
  // The stale notice's link leads into the settings screen, to the restart.
  assert.match(fn("goToRestart"), /if \(view !== "settings"\) toSettings\(\);/);
});

test("a restart that cannot be done says why and what to do, beside the button, on any width", () => {
  const restart = fn("hubRestart");
  assert.match(restart, /"aria-describedby": can \? null : "restart-why"/);
  assert.match(restart, /!can \? h\("div", \{ class: "note warn small restart-why", id: "restart-why" \}, whyNoRestart\(r\)\) : null/);
  // Nothing hides the reason on a phone.
  assert.doesNotMatch(page, /restart-why[^{]*\{[^}]*display: none/);
});

test("the tab and its way back are said in both languages", () => {
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Settings"), "設定");
  assert.equal(I18N.tr("Back"), "返回");
  assert.equal(I18N.tr("Office"), "辦公室");
  I18N.lang = "en";
  assert.equal(I18N.tr("Settings"), "Settings");
});
