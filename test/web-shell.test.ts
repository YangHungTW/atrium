// /app2's frame, drawn in node from the very files the page is served (src/hub/web/, with React and htm
// from src/hub/vendor/react/): the ways around, the three columns' names, a part that is not written
// again yet, a part that broke, and the row above that says which page this is. No browser here: what a
// press does is in test/e2e-app2.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { Shell, escCloses } from "../src/hub/web/shell.js";
import { NotYet } from "../src/hub/web/not-yet.js";
import { Boundary, Broke } from "../src/hub/web/boundary.js";
import { TwoBar, askText } from "../src/hub/web/two-bar.js";
import { Office, NOTHING } from "../src/hub/web/office.js";
import { TABS, TITLES, MOVED, PARTS, tabOf, shownTab, sideTabs, oldPage, countOf, liveText, whyNot } from "../src/hub/web/place.js";

const HUB = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "hub");
const NOW = 1_800_000_000_000;
const office = { ...NOTHING, state: {}, needs: [{ id: "n1" }, { id: "n2" }], reports: [{ id: "r1", owed: true }, { id: "r2" }], unread: 2, lastOk: NOW - 1000, live: true };
const two = { page: "old", asking: false, busy: null, cannot: null }, on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {} };
const draw = (props: object) => renderToStaticMarkup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${office} now=${NOW} two=${two} on=${on} ...${props} />`);
/** The part of `page` from `open` up to the end of that element's own tag name. */
const part = (page: string, open: string, tag: string) => { const at = page.indexOf(open); assert.ok(at >= 0, `${open} is on the page`); return page.slice(at, page.indexOf(`</${tag}>`, at)); };
const buttons = (s: string) => [...s.matchAll(/<button[^>]*data-tab="([a-z]+)"[^>]*>/g)].map((m) => m[1]);

test("the ways around: the bar at the side names what is not on the screen already, the tabs at the bottom every tab; the one shown says so", () => {
  const wide = draw({});
  const side = part(wide, '<aside class="nav" role="navigation" aria-label="主選單">', "aside"), tabs = part(wide, '<nav class="tabbar" aria-label="分頁">', "nav");
  assert.deepEqual(buttons(side), ["board", "plan", "docs", "set"]);
  assert.deepEqual(buttons(tabs), ["board", "needs", "chat", "reports", "plan", "docs", "set"]);
  for (const bar of [side, tabs]) {
    assert.equal(bar.match(/aria-current="page"/g)?.length, 1);
    assert.match(bar, /<button type="button" class="on" data-tab="board" aria-current="page">/);
  }
  assert.match(side, /<button type="button" title="重新整理">.*重整<\/button>/);
  for (const [k, name] of TABS) assert.match(tabs, new RegExp(`data-tab="${k}"[^>]*><svg class="i"[^>]*>.*?</svg>${name}`), name);
  // How many wait: the cards of 待辦, the reports that want an answer.
  assert.match(tabs, /data-tab="needs"><svg.*?<\/svg>待辦<span class="badge">2<\/span>/);
  assert.match(tabs, /data-tab="reports"><svg.*?<\/svg>回報<span class="badge">1<\/span>/);
  // Narrower than wide, 待辦 and the front desk are tabs of the bar at the side too.
  assert.deepEqual(buttons(part(draw({ wide: false, tab: "needs", at: "needs" }), '<aside class="nav"', "aside")), ["board", "needs", "chat", "plan", "docs", "set"]);
  assert.match(draw({ wide: false, tab: "needs", at: "needs" }), /class="on" data-tab="needs" aria-current="page"/);
});

test("the columns carry the old page's names, and wide a tab that is on the screen already shows 工作中", () => {
  const page = draw({ tab: "needs", at: "needs" });
  for (const name of ['<section class="col floor" aria-label="主欄">', '<section class="col focus" aria-label="詳情">', '<aside class="col right" aria-label="待辦">']) assert.ok(page.includes(name), name);
  assert.match(page, /<div class="app" data-tab="board">/);
  assert.match(page, /<div class="col-head"><h2>工作中<\/h2><span class="live"><span class="led k-work blink" aria-hidden="true"><\/span><span class="livetext">LIVE<\/span><\/span><span class="chip c-wait">2 等你<\/span><div class="legend">.*?<\/div><\/div>/);
  assert.match(page, /<div class="who-head plain"><div class="nm"><span>前台<\/span><\/div><div class="meta">你和前台、各負責人<\/div><\/div>/);
  assert.match(page, /<aside class="col right" aria-label="待辦"><div class="col-head"><div class="sec">待辦<\/div><\/div>/);
  // A phone: one column; the middle and the right column hold nothing (they are not shown).
  const phone = draw({ wide: false, phone: true, tab: "docs", at: "docs" });
  assert.match(phone, /<div class="app" data-tab="docs">/);
  assert.match(phone, /<section class="col focus" aria-label="詳情"><\/section>/);
  assert.match(phone, /<header class="phead">.*<h1>Atrium<\/h1>.*<button type="button" class="btn" aria-label="重新整理">/);
  assert.equal(phone.match(/這一頁還沒搬到新畫面/g)?.length, 1, "only the tab that is shown");
});

test("a part that is not written again yet says so and leads to the same place in the old page", () => {
  assert.equal(renderToStaticMarkup(html`<${NotYet} what="計畫" at="plan/p-1" />`),
    '<div class="notyet" role="group" aria-label="計畫還沒搬到新畫面"><b>這一頁還沒搬到新畫面</b><span>「計畫」還在舊畫面裡，功能都和原來一樣。</span><a class="btn" href="/app1#plan/p-1">開舊畫面的這一頁</a></div>');
  for (const [tab] of [...TABS, ["set"]]) {
    if (MOVED.includes(tab)) continue;
    const page = draw({ wide: false, phone: true, tab, at: tab });
    assert.ok(page.includes(`aria-label="${TITLES[tab]}還沒搬到新畫面"`), tab);
    assert.ok(page.includes(`<a class="btn" href="/app1#${tab}">開舊畫面的這一頁</a>`), tab);
  }
  // A plan by its id keeps its id; wide, the parts beside the floor lead to their own places.
  assert.ok(draw({ tab: "plan", at: "plan/abc" }).includes('<a class="btn" href="/app1#plan/abc">開舊畫面的這一頁</a>'));
  const wide = draw({});
  for (const at of ["board", "chat", "needs", "reports"]) assert.ok(wide.includes(`href="/app1#${at}">開舊畫面的這一頁</a>`), at);
});

test("a part that broke: that part says so, with the way back to the old page and the same place", () => {
  assert.equal(renderToStaticMarkup(html`<${Broke} what="計畫" error=${new Error("x is not a function")} at="plan" />`),
    '<div class="broke" role="alert" aria-label="計畫出錯"><b>這一塊出錯</b><span>「計畫」畫不出來，其他部分不受影響。舊畫面的功能都還在。</span><code>x is not a function</code><div class="acts"><a class="btn primary" href="/app1#plan">回舊畫面</a></div></div>');
  assert.match(renderToStaticMarkup(html`<${Broke} what="計畫" at="plan" again=${() => {}} />`), /<button type="button" class="btn">再試一次<\/button>/);
  // The boundary keeps what it caught, and draws its children until then.
  const boom = new Error("boom");
  assert.deepEqual(Boundary.getDerivedStateFromError(boom), { error: boom });
  assert.equal(renderToStaticMarkup(html`<${Boundary} what="計畫" at="plan"><p>fine</p><//>`), "<p>fine</p>");
  // Each part of the frame is in a boundary of its own (in a browser one broken part leaves the others: test/e2e-app2.test.ts).
  const shell = readFileSync(join(HUB, "web", "shell.js"), "utf8");
  assert.match(shell, /function Part\([^)]*\) \{[\s\S]*?<\$\{Boundary\} what=\$\{TITLES\[name\]\} at=\$\{at\}>/);
  assert.equal(shell.match(/<\$\{Part\} /g)?.length, 4, "the floor, the middle, 待辦 and 回報");
});

test("the row above: this is the new page, which page /app is, the way back; changing over is asked in the page, and what could not be done is said", () => {
  const bar = (t: object, at = "plan") => renderToStaticMarkup(html`<${TwoBar} two=${{ ...two, ...t }} on=${on} at=${at} />`);
  const old = bar({});
  assert.match(old, /^<header class="twobar" role="region" aria-label="新舊畫面"><span class="what">這是新畫面（改寫中）<\/span><span class="is">\/app 現在開的是：<b>舊畫面<\/b><\/span>/);
  assert.match(old, /<button type="button" class="btn sm">把 \/app 換成新畫面<\/button><a class="btn sm" href="\/app1#plan">回舊畫面<\/a>/);
  assert.doesNotMatch(old, /確認換成新畫面|role="alert"/);
  assert.match(bar({ page: null }), /<b>讀取中…<\/b>.*<button type="button" class="btn sm" disabled="">把 \/app 換成新畫面/);
  const isNew = bar({ page: "new" });
  assert.match(isNew, /<b>新畫面<\/b>/);
  assert.doesNotMatch(isNew, /把 \/app 換成新畫面/);
  assert.match(isNew, /<a class="btn sm" href="\/app1#plan">回舊畫面<\/a>/);
  // Asked in the page: what is moved so far, and that the way back is always there.
  const asking = bar({ asking: true });
  assert.ok(asking.includes(`<div class="ask" role="group" aria-label="確認換成新畫面"><span>${askText()}</span><button type="button" class="btn sm primary">確定換成新畫面</button><button type="button" class="btn sm">先不要</button></div>`));
  assert.match(askText(), /隨時可以按「回舊畫面」換回來/);
  assert.match(askText(), MOVED.length ? new RegExp(`現在只搬了${MOVED.map((t) => `「${(TITLES as any)[t] ?? (PARTS as any)[t]}」`).join("、")}`) : /現在還沒有分頁搬完，「工作中」正在搬/);
  // Not taken: why and what to do, beside the buttons, with a way to the old page that changes nothing.
  for (const status of [0, 401, 403, 500]) {
    const said = bar({ cannot: whyNot(status) });
    assert.ok(said.includes(`<div class="cannot" role="alert">${whyNot(status)} <a href="/app1#plan">只開舊畫面（不改 /app）</a></div>`), String(status));
    assert.match(whyNot(status), /[\u4e00-\u9fff]/);
  }
  assert.match(whyNot(401), /還沒有登入.*先開舊畫面.*登入.*再回來按一次/);
  assert.match(whyNot(403), /Atrium 拒絕.*那台 Mac 上/);
  assert.match(whyNot(0), /連不到 Atrium.*再按一次/);
  assert.equal(new Set([0, 401, 403, 500].map(whyNot)).size, 4);
  // The frame has it above everything else.
  assert.match(draw({}), /^(<link rel="preload" as="image" href="\/icon\.svg"\/>)?<div class="page"><header class="twobar"/);
});

test("where the page is: the tab an address names, the same place in the old page, what waits, the line to the hub", () => {
  assert.deepEqual(["", "#", "#board", "#plan", "#plan/p1", "#ask", "#set", "#nothing", "docs"].map(tabOf), ["board", "board", "board", "plan", "plan", "chat", "set", "board", "docs"]);
  assert.deepEqual(["needs", "reports", "chat", "plan", "board"].map((t) => shownTab(t, true)), ["board", "board", "board", "plan", "board"]);
  assert.deepEqual(["needs", "reports", "chat"].map((t) => shownTab(t, false)), ["needs", "reports", "chat"]);
  assert.deepEqual([sideTabs(true), sideTabs(false)], [["board", "plan", "docs"], ["board", "needs", "chat", "plan", "docs"]]);
  assert.deepEqual(["", "#", "plan", "#plan/p 1", "#set"].map(oldPage), ["/app1", "/app1", "/app1#plan", "/app1#plan/p 1", "/app1#set"]);
  assert.deepEqual([countOf("needs", office), countOf("reports", office), countOf("reports", { ...office, reports: [] }), countOf("plan", office)], [2, 1, 2, 0]);
  assert.equal(liveText(NOTHING, NOW), "連線中…");
  assert.equal(liveText(office, NOW), "LIVE");
  assert.equal(liveText({ ...office, live: false, lastOk: NOW - 42_000 }, NOW), "42 秒前");
  assert.equal(liveText({ ...office, error: "連不到 Atrium" }, NOW), "離線");
  assert.equal(liveText({ ...office, signIn: true }, NOW), "離線");
});

test("the office is read from the answers the old page reads, only the parts asked for; signed out and a hub that does not answer are said, and what was read stays", async () => {
  const asked: string[] = [];
  let answer = (path: string): { status: number; ok: boolean; json: () => Promise<any> } => ({ status: 200, ok: true, json: async () => (path === "/api/state" ? { employees: [] } : path === "/api/needs" ? { needs: [{ id: "n1" }], pending: 1 } : { reports: [{ id: "r1" }], unread: 3, more: true }) });
  const o = new Office({ fetch: async (path: string) => { asked.push(path); return answer(path); } });
  let heard = 0;
  o.subscribe(() => heard++);
  assert.equal(o.snapshot(), NOTHING);
  await o.load();
  assert.deepEqual(asked.sort(), ["/api/needs", "/api/reports?limit=30", "/api/state"]);
  assert.deepEqual([o.now.state, o.now.needs, o.now.pending, o.now.reports, o.now.unread, o.now.more, o.now.error, o.now.signIn], [{ employees: [] }, [{ id: "n1" }], 1, [{ id: "r1" }], 3, true, null, false]);
  assert.ok(o.now.lastOk > 0 && heard === 1);
  asked.length = 0;
  await o.load(["needs"]);
  assert.deepEqual(asked, ["/api/needs"]);
  // Asked again while an answer is on its way: one more reading after it, of everything asked meanwhile, not one each.
  asked.length = 0;
  await Promise.all([o.load(["state"]), o.load(["needs"]), o.load(["needs"]), o.load(["reports"])]);
  assert.deepEqual(asked.sort(), ["/api/needs", "/api/reports?limit=30", "/api/state"]);
  answer = () => ({ status: 401, ok: false, json: async () => ({}) });
  await o.load();
  assert.equal(o.now.signIn, true);
  assert.deepEqual(o.now.needs, [{ id: "n1" }], "what was read stays");
  answer = () => ({ status: 500, ok: false, json: async () => ({}) });
  await o.load();
  assert.equal(o.now.error, "連不到 Atrium");
  // A drawing of it: said on the floor, with the way to sign in.
  assert.match(draw({ office: { ...office, signIn: true } }), /這個瀏覽器還沒有登入，讀不到辦公室。<a href="\/login\?next=%2Fapp2">去登入<\/a>/);
  assert.match(draw({ office: { ...office, error: "連不到 Atrium" } }), /<div class="banner"[^>]*>連不到 Atrium：連上後會自己更新。<\/div>/);
});

test("the new page's files keep the pages' rules: no markup put in as a string, no browser dialog, the translations loaded, a thin page, one React", () => {
  const web = readdirSync(join(HUB, "web")).filter((f) => f.endsWith(".js"));
  assert.ok(web.length >= 10);
  for (const f of ["app2.html", ...web.map((f) => `web/${f}`)]) {
    const code = readFileSync(join(HUB, f), "utf8");
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML/, f);
    assert.doesNotMatch(code, /\b(alert|confirm|prompt)\(/, f);
    // React comes through lib.js alone (main.js, which starts the page, also takes createRoot).
    if (f.startsWith("web/") && f !== "web/lib.js") assert.deepEqual([...code.matchAll(/from "([^"]*vendor\/react[^"]*)"/g)].map((m) => m[1]), f === "web/main.js" ? ["../vendor/react/react-dom-client.js"] : [], f);
  }
  const page = readFileSync(join(HUB, "app2.html"), "utf8");
  assert.match(page, /<script src="\/i18n\.js"><\/script>\n<script type="module" src="\/web\/main\.js"><\/script>\n<\/body>/);
  assert.equal(page.match(/<script/g)?.length, 3, "the theme, the translations, and the one line that starts the page");
  assert.ok(page.split("\n").length < 60, "the page stays thin");
  // The way to the old page that needs no script: in the page itself, shown by a style after a few seconds; it does not say
  // failed, which is said only when it did or much later (test/web-talk.test.ts has the whole of it).
  assert.match(page, /<div class="late">\s*<span class="still">還在載入…<\/span>\s*<a href="\/app1">開舊畫面<\/a>/);
  assert.match(page, /\.boot2 \.late \{[^}]*visibility: hidden;[^}]*animation: boot2-late \.3s 5s forwards; \}/);
  assert.match(page, /@keyframes boot2-late \{ to \{ visibility: visible; opacity: 1; \} \}/);
  // The old page's files are not the new page's to change, and do not know of it.
  for (const f of ["app.html", ...readdirSync(join(HUB, "ui")).map((f) => `ui/${f}`)]) assert.doesNotMatch(readFileSync(join(HUB, f), "utf8"), /\/web\/|app2/, f);
});

test("a report that is opened takes the column a person's panel opens in: the middle wide, a sheet over the page narrower; a person's panel comes before it; not without reports in MOVED", () => {
  const withReport = { ...office, reports: [{ id: "r9", at: NOW - 60_000, employeeId: "gone", name: "Yusuf", role: "post", seed: 1, office: "Main", text: "三封新信", tags: [], read: true, marks: ["r9"], run: true }] };
  const focus = (page: string) => part(page, '<section class="col focus', "section");
  const wide = draw({ office: withReport, report: "r9" });
  assert.match(focus(wide), /^<section class="col focus" aria-label="詳情"><div class="who-head report-open">.*<span>Yusuf<\/span><span class="chip c-dim">例行工作<\/span>.*<button type="button" class="btn sm">關閉<\/button>.*<div class="col-body report-full" role="group" aria-label="回報內容"><div class="md"><p>三封新信<\/p><\/div><\/div>$/);
  assert.doesNotMatch(focus(wide), /你和前台、各負責人/, "the front desk gives the middle up while it is open");
  assert.doesNotMatch(wide, /<div class="scrim open"/);
  // Nothing opened: the middle is the front desk's, as before.
  assert.match(focus(draw({ office: withReport })), /你和前台、各負責人/);
  // Narrower: over the page, with the scrim that closes it.
  const phone = draw({ office: withReport, report: "r9", wide: false, phone: true, tab: "reports", at: "reports" });
  assert.match(phone, /<div class="scrim open"><\/div>/);
  assert.match(focus(phone), /^<section class="col focus open" aria-label="詳情"><div class="who-head report-open">/);
  assert.match(focus(draw({ office: withReport, wide: false, phone: true, tab: "reports", at: "reports" })), /^<section class="col focus" aria-label="詳情">$/);
  // One that is not in the list any more says so, and can be closed.
  assert.match(focus(draw({ office: withReport, report: "nope" })), /<div class="who-head plain report-open"><div class="meta">這則回報不在最近的清單裡了<\/div><button type="button" class="btn sm">關閉<\/button><\/div>$/);
  // A person's panel is the one shown when both are named.
  const both = focus(draw({ office: withReport, report: "r9", person: { id: "p1", name: "Mio", state: "idle" } }));
  assert.match(both, /<span>Mio<\/span>/);
  assert.doesNotMatch(both, /report-open/);
  // The switch: without reports in MOVED no report is opened. Put back after.
  const at = MOVED.indexOf("reports");
  assert.ok(at >= 0, "reports is in MOVED");
  MOVED.splice(at, 1);
  try { assert.doesNotMatch(draw({ office: withReport, report: "r9" }), /report-open/); } finally { MOVED.splice(at, 0, "reports"); }
});

test("the number on the reports' tab: who waits for an answer, else how many are not read, while the reports are here; without reports in MOVED, none (待辦 keeps its own)", () => {
  const WITH = [...MOVED.filter((x) => x !== "reports"), "reports"], WITHOUT = MOVED.filter((x) => x !== "reports");
  assert.deepEqual([countOf("reports", office, WITH), countOf("reports", { ...office, reports: [] }, WITH), countOf("needs", office, WITH)], [1, 2, 2]);
  assert.deepEqual([countOf("reports", office, WITHOUT), countOf("reports", { ...office, reports: [] }, WITHOUT), countOf("needs", office, WITHOUT)], [0, 0, 2]);
  // As the page has it (its own MOVED): the same as with the name.
  assert.equal(countOf("reports", office), MOVED.includes("reports") ? 1 : 0);
});

test("Esc closes a person's panel only where the key means nothing else: not another key or with one held, not while words are composed, not in the live terminal, not in a box with something typed, not while a box, a picture, the front desk's question or a card of 待辦 waits for it", () => {
  /** A document as the rule asks it: where the keys are, and what of the page's own is open. */
  const doc = (at: object | null = null, open: string[] = [], buttons: string[] = []) => ({
    activeElement: at,
    querySelector: (sel: string) => (sel.split(", ").some((x) => open.includes(x)) ? {} : null),
    querySelectorAll: (sel: string) => (sel === ".need-acts button" ? buttons.map((textContent) => ({ textContent })) : []),
  });
  const el = (tagName: string, more: object = {}) => ({ tagName, value: "", isContentEditable: false, closest: () => null, ...more });
  const esc = { key: "Escape", defaultPrevented: false, isComposing: false, keyCode: 27, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  // It closes: the keys nowhere, on the page, on a button, in a box with nothing typed.
  for (const at of [null, el("BODY"), el("BUTTON"), el("TEXTAREA"), el("INPUT")]) assert.equal(escCloses(esc, doc(at)), true, JSON.stringify(at));
  assert.equal(escCloses(esc, doc(null, [], ["合併", "略過"])), true, "cards that ask nothing");
  // It does not: another key; one held with it; taken already; words being composed, said by the key or seen by the page.
  for (const e of [{ ...esc, key: "Enter" }, { ...esc, key: "Esc" }, { ...esc, shiftKey: true }, { ...esc, ctrlKey: true }, { ...esc, metaKey: true }, { ...esc, altKey: true }, { ...esc, defaultPrevented: true }, { ...esc, isComposing: true }, { ...esc, keyCode: 229 }])
    assert.equal(escCloses(e, doc()), false, JSON.stringify(e));
  assert.equal(escCloses(esc, doc(el("TEXTAREA")), true), false, "a composition begun and not ended");
  // The keys in the live terminal (its own box takes them, in a .term-live): Esc is the terminal's.
  const asked: string[] = [];
  assert.equal(escCloses(esc, doc(el("TEXTAREA", { closest: (sel: string) => { asked.push(sel); return {}; } }))), false);
  assert.deepEqual(asked, [".term-live"]);
  // Something typed, a space too; a list to choose from; text being edited.
  for (const at of [el("TEXTAREA", { value: "半句" }), el("TEXTAREA", { value: " " }), el("INPUT", { value: "x" }), el("SELECT"), el("DIV", { isContentEditable: true })]) assert.equal(escCloses(esc, doc(at)), false, JSON.stringify(at));
  // Something of the page's own waits for the key.
  for (const open of ["dialog[open]", '[role="dialog"]', '.need-acts[aria-label="確認略過"]']) assert.equal(escCloses(esc, doc(null, [open])), false, open);
  for (const word of ["先不要", "取消"]) assert.equal(escCloses(esc, doc(null, [], ["合併", word])), false, word);
  // The words the rule knows a card by are the ones the card says.
  const card = readFileSync(join(HUB, "web", "need-card.js"), "utf8");
  for (const word of ["先不要", "取消", 'aria-label="確認略過"']) assert.ok(card.includes(word), word);
  assert.ok(readFileSync(join(HUB, "web", "front-box.js"), "utf8").includes('role="dialog"'));
});
