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
  // and the way to /app, on both: h("a", …) so that it is a page of its own in the history
  assert.equal(head.match(/href: "\/app" \}, "New interface"\)/g)?.length, 2);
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

// ---- how much waits on the user: a count everywhere, a reminder, and its settings ----------

test("'Waiting on you N' stands in the header, at the top of the phone's conversation and on each office, and is nothing at 0", () => {
  const badge = fn("pendingBadge");
  assert.match(badge, /if \(!w\.total\) return null;/, "nothing takes room when nothing waits");
  assert.match(fn("head"), /D \? pendingBadge\("head", D\.needs, "end wide"\) : null,/);
  // On a phone the header has no room: the count heads the conversation, which takes the screen there.
  assert.match(fn("chat"), /inHere\(\)\.length \? h\("div", \{ class: "row pending-row narrow" \}, pendingBadge\("chat", inHere\(\), ""\)\) : null,/);
  assert.match(fn("drawScene"), /pendingBadge\("office:" \+ o\.id, D\.needs\.filter\(\(n\) => names\.has\(n\.office\)\), "", o\.id\),/);
  // Its four kinds, each leading to the first of its cards.
  assert.match(badge, /GROUPS\.map\(\(\[g, label\]\) => h\("button", \{ role: "menuitem", disabled: !w\.groups\[g\], onclick: \(\) => toNeed\(list\.find\(\(n\) => groupOf\(n\) === g\), office\) \}/);
  assert.match(fn("toNeed"), /go\(office === undefined \? inside : office, null, "office"\);[\s\S]*\[data-need=/);
});

test("the page sorts what waits into the hub's own four kinds", async () => {
  const { groupOf: hub } = await import("../src/hub/needs.ts");
  const page = new Function(`${fn("groupOf")}; return groupOf;`)() as typeof hub;
  const kinds = [["plan", "plan:1"], ["referral", "referral:1"], ["question", "question:1"], ["waiting", "waiting:e:1"], ["stuck", "stuck:p:1"], ["refused", "refused:1"], ["setup", "setup:o"], ["land", "land:p"], ["pr", "pr:p:ready"], ["pr", "pr:p:stuck:0"]] as const;
  for (const [kind, id] of kinds) {
    const n = { id, kind, title: "", text: "", options: [], office: "Main" };
    assert.equal(page(n), hub(n), id);
  }
  const labels = line("const GROUPS = ");
  for (const g of ["approve", "answer", "stuck", "merge"]) assert.ok(labels.includes(`["${g}", `), g);
});

test("the reminder banner says how many and why, and once closed stays closed for that count within the repeat hours", () => {
  const closed = new Function(`${fn("reminderClosed")}; return reminderClosed;`)() as (c: unknown, total: number, now: number, hours: number) => boolean;
  const H = 3_600_000;
  assert.equal(closed(null, 6, 0, 4), false);
  assert.equal(closed({ count: 6, at: 0 }, 6, 3 * H, 4), true);
  assert.equal(closed({ count: 6, at: 0 }, 6, 4 * H, 4), false, "after the repeat hours it is shown again");
  assert.equal(closed({ count: 6, at: 0 }, 7, H, 4), false, "a new count is shown at once");
  const words = new Function("tr", `${fn("reminderWords")}; return reminderWords;`)((s: string) => I18N.tr(s)) as (rem: unknown, hours: number) => string;
  const rem = { reasons: [{ kind: "count", count: 6, threshold: 6 }, { kind: "stale", hours: 30 }] };
  assert.equal(words(rem, 24), "6 things are waiting on you · One has waited over 24 hours");
  I18N.lang = "zh-TW";
  assert.equal(words(rem, 24), "已有 6 件在等你 · 有一件等超過 24 小時");
  I18N.lang = "en";
  const banner = fn("reminderBanner");
  assert.match(banner, /if \(!rem\?\.banner \|\| !r \|\| reminderClosed\(closedReminder\(\), p\.total, Date\.now\(\), r\.repeatHours\)\) return \[\];/);
  assert.match(banner, /"aria-label": "Close the reminder", onclick: shut/);
  assert.match(fn("paint"), /document\.getElementById\("top"\)\.replaceChildren\(top, \.\.\.reminderBanner\(\), \.\.\.notices\(\)\);/);
});

test("the settings have a Reminders part that sets every rule through the settings API", () => {
  assert.match(fn("settings"), /\n\s*reminders\(\),\n/);
  const r = fn("reminders");
  for (const part of ["{ reminders: { thresholds: counts } }", "set({ staleHours: v })", "set({ repeatHours: v })", "set({ quiet: { from: e.target.value, to: r.quiet.to } })", "set({ quiet: { from: r.quiet.from, to: e.target.value } })", "set({ quiet: v ? { from: \"22:00\", to: \"09:00\" } : null })", "set({ banner: v })", "set({ mac: !r.mac })"]) assert.ok(r.includes(part), part);
  assert.match(line("const patch = "), /api\("\/api\/settings", body\)/);
});

test("what cannot be changed says why and what to do right beside it, on a phone too", () => {
  const r = fn("reminders");
  // The Mac's notifications are off: the switch cannot be pressed, and the reason is right under it.
  assert.match(r, /disabled: !mac, "aria-describedby": mac \? null : "reminders-mac-why"/);
  assert.match(r, /!mac \? h\("div", \{ class: "note warn small why", id: "reminders-mac-why" \}, "Notifications on the Mac are off\. Turn on \\"Notify on this Mac when something waits on you\\" above first\."\) : null/);
  // An older hub has no reminders: the way to a restart, or why there is none from here.
  assert.match(r, /if \(!r\) return \[\.\.\.head, h\("div", \{ class: "note warn small why", id: "reminders-why" \},/);
  assert.ok(r.includes(`D.restart?.can ? h("a", { href: "#hub-restart", onclick: (e) => { e.preventDefault(); goToRestart(); } }, "Go to the restart") : whyNoRestart(D.restart)`));
  assert.doesNotMatch(page, /\.why[^{]*\{[^}]*display: none/);
});

test("the count, its kinds and the reminder are said in both languages, and nothing of them is cut off", () => {
  I18N.lang = "zh-TW";
  const zh: Record<string, string> = {
    "Waiting on you": "待你處理", "Plans to approve": "待核准計畫", "Questions to answer": "待回答提問", "Stuck, needs you": "卡住需處理", "To merge": "待合併",
    "1 thing is waiting on you": "已有 1 件在等你", "See them": "去看看", "Close the reminder": "關閉提醒", "Reminders": "提醒",
  };
  for (const [en, t] of Object.entries(zh)) assert.equal(I18N.tr(en), t, en);
  const r = fn("reminders"), said = [...r.matchAll(/"([A-Z](?:[^"\\]|\\.){8,})"/g)].map((m) => m[1].replace(/\\"/g, '"')).filter((t) => !/^#/.test(t));
  assert.ok(said.length >= 8);
  for (const t of said) assert.notEqual(I18N.tr(t), t, t);
  I18N.lang = "en";
  // English is longer: the count and its kinds keep to one line, and the list keeps inside a phone's width.
  assert.match(page, /^\.pending > button \{ white-space: nowrap; \}/m);
  assert.match(page, /^\.pending-list \{[^}]*max-width: calc\(100vw - 24px\);/m);
  assert.doesNotMatch(page, /\.pending[^{]*\{[^}]*(text-overflow|overflow: hidden)/);
});
