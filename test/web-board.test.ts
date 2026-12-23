// /app2's 工作中, drawn in node from the files the page is served (src/hub/web/) and the board the hub's
// state makes (herdr-app/mods/atrium-board/model.js, the one the old page and Herdr's panel draw): who is
// there, their state, face, role and clock, the rooms, and what changes when the state or the time does.
// In a browser, beside the old page and while the hub changes: test/e2e-app2.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
import { html } from "../src/hub/web/lib.js";
import { Board } from "../src/hub/web/board.js";
import { Room, roomTone } from "../src/hub/web/room.js";
import { Person, Face, STATE, faceUrl } from "../src/hub/web/person.js";
import { Shell } from "../src/hub/web/shell.js";
import { VIEWS } from "../src/hub/web/views.js";
import { MOVED, onTheFloor } from "../src/hub/web/place.js";
import { NOTHING } from "../src/hub/web/office.js";
import { askText } from "../src/hub/web/two-bar.js";

const NOW = 1_800_000_000_000, MIN = 60_000;
const emp = (name: string, role: string, officeId: string | undefined, more: object = {}) => ({ id: name.toLowerCase(), name, role, officeId, platform: "claude", status: "idle", seed: name, updatedAt: NOW - 3 * MIN, ...more });
const HUB = {
  offices: [{ id: "main", name: "Main", projects: [] }, { id: "o1", name: "atrium", projects: ["/p/atrium"], team: true }, { id: "o2", name: "shop", projects: ["/p/shop"], team: true }],
  employees: [
    emp("Ines", "desk", undefined),
    emp("Nils", "manager", "o1", { status: "working", currentTaskId: "tl" }),
    emp("Mio", "worker", "o1", { status: "working", currentTaskId: "t1", platform: "pi", model: "openrouter/qwen-3" }),
    emp("Kai", "worker", "o1", { status: "working", currentTaskId: "t2", platform: "agy" }),
    emp("Mika", "worker", "o1", { status: "waiting", currentTaskId: "tm" }),
    emp("Sora", "worker", "o1", { updatedAt: NOW - 25 * MIN }),
    emp("Lena", "manager", "o2"),
  ],
  tasks: [
    { id: "tl", title: "讀回報", assigneeId: "nils", status: "running", updatedAt: NOW - MIN },
    { id: "t1", title: "輸入框", planId: "p1", itemId: "i1", status: "running", updatedAt: NOW - 5 * MIN },
    { id: "t2", title: "檢查輸入框", planId: "p1", itemId: "i2", status: "running", updatedAt: NOW - 3 * MIN },
    { id: "tm", title: "要不要刪 <b>舊資料</b>", status: "running", updatedAt: NOW - 4 * MIN },
  ],
  plans: [{ id: "p1", officeId: "o1", title: "打字不中斷", status: "running", updatedAt: NOW, items: [
    { id: "i1", to: "Mio", kind: "work", status: "running" }, { id: "i2", to: "Kai", kind: "check", status: "running", taskId: "t2" }, { id: "i3", to: "Mio", kind: "work", status: "done" }, { id: "i4", to: "Mio", kind: "work", status: "planned" }] }],
};
const boardOf = (state: object, needs: object[] = []) => onTheFloor(buildBoard({ state, needs, now: NOW }));
const office = (state: object, more: object = {}) => ({ ...NOTHING, state, lastOk: NOW, live: true, ...more });
/** What React draws, without the lines it puts first to fetch the pictures early. */
const markup = (what: unknown) => renderToStaticMarkup(what).replace(/<link rel="preload" as="image" href="[^"]*"\/>/g, "");
const draw = (state: object, props: object = {}, more: object = {}) => markup(html`<${Board} board=${boardOf(state)} office=${office(state, more)} now=${NOW} ...${props} />`);
/** Each person drawn, by name: their button, whole. */
const people = (page: string) => new Map([...page.matchAll(/<button type="button" class="node[^"]*" data-id="[^"]*">.*?<\/button>/g)].map((m) => [/<span class="nm"><span>([^<]*)</.exec(m[0])![1], m[0]]));
const BLOB = 'src="blob:[^"]+"';

test("everyone on the floor: the name, the state said by the face, the platform's badge, the role's chip, what they do and their clock", () => {
  const all = people(draw(HUB));
  assert.deepEqual([...all.keys()].sort(), ["Ines", "Kai", "Mika", "Mio", "Nils", "Sora"], "the free of a room at work are listed too; the quiet room's lead is folded");
  const b = boardOf(HUB), member = (name: string) => [...b.desk, ...b.offices.flatMap((c: any) => c.members)].find((m: any) => m.name === name)!;
  // At work: the cyan tone, the clock since the task moved, what they do with a cursor.
  assert.match(all.get("Nils")!, new RegExp(`^<button type="button" class="node k-work st-working" data-id="nils"><div class="av s-working" role="img" aria-label="工作中"><img ${BLOB} alt="" draggable="false"/><span class="pf pf-claude" title="Claude Code">C</span></div><span class="nm"><span>Nils</span><span class="chip c-dim">負責人</span></span><span class="st st-working"><span class="st-sign" aria-hidden="true">◠</span><span class="st-word">工作中</span><b class="tick">${clockOf(member("Nils"))}</b></span><span class="act">讀回報<span class="cursor" aria-hidden="true"></span></span></button>$`));
  // A check is green, and Pi's badge names the provider and the model.
  assert.match(all.get("Kai")!, /class="node k-check st-working" data-id="kai"><div class="av s-working check" role="img" aria-label="工作中">.*<span class="pf pf-agy" title="Antigravity">G<\/span>.*<span class="chip c-check">驗收 #2<\/span>/);
  assert.match(all.get("Mio")!, /<span class="pf pf-pi" title="Pi · [^"]*openrouter[^"]*qwen-3">π<\/span>.*<span class="chip c-work">開發 #1<\/span>/);
  // Waiting for the user: red, 等你 and how long, and what is asked as text (never as markup).
  assert.match(all.get("Mika")!, /class="node k-wait st-waiting" data-id="mika"><div class="av s-waiting" role="img" aria-label="等你">.*<span class="st st-waiting"><span class="st-sign" aria-hidden="true">\?<\/span><span class="st-word">等你<\/span><b class="tick">\d+:\d\d<\/b><\/span><span class="act">要不要刪 &lt;b&gt;舊資料&lt;\/b&gt;<\/span><\/button>$/);
  // Free: said so with how long; nothing of what they did, no cursor.
  assert.match(all.get("Ines")!, /class="node k-idle st-idle" data-id="ines"><div class="av s-idle" role="img" aria-label="待命">.*<span class="chip c-dim">前台<\/span><\/span><span class="st st-idle"><span class="st-sign" aria-hidden="true">–<\/span><span class="st-word">待命<\/span><\/span><\/button>$/);
  // The names of the states, for who cannot see the ring: the old page's.
  assert.deepEqual(STATE, { working: "工作中", waiting: "等你", idle: "待命", offline: "離線" });
  for (const [state, name] of Object.entries(STATE)) assert.match(markup(html`<${Face} m=${{ id: "x", state, platform: "codex" }} />`), new RegExp(`^<div class="av s-${state}" role="img" aria-label="${name}"><img ${BLOB} alt="" draggable="false"/><span class="pf pf-codex" title="Codex">X</span></div>$`));
  // The same face every time, another for another seed.
  assert.equal(faceUrl("Mio"), faceUrl("Mio"));
  assert.notEqual(faceUrl("Mio"), faceUrl("Kai"));
});
const clockOf = (m: { since?: number }) => { const s = Math.floor((NOW - m.since!) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

test("the clocks go on by themselves: the same state at a later time shows later times, and nothing else is another", () => {
  const b = boardOf(HUB), at = (now: number) => markup(html`<${Board} board=${b} office=${office(HUB)} now=${now} />`);
  const one = at(NOW), two = at(NOW + 61_000), later = at(NOW + 8 * MIN);
  const nils = (page: string) => /class="st-word">工作中<\/span><b class="tick">([^<]*)</.exec(people(page).get("Nils")!)![1];
  assert.deepEqual([nils(one), nils(two), nils(later)], ["1:00", "2:01", "9:00"]);
  // Free: how long, once the board says since when.
  const free = (now: number) => markup(html`<${Person} m=${{ id: "x", name: "X", state: "idle", since: NOW - 3 * MIN }} now=${now} />`);
  assert.match(free(NOW), /class="node k-idle st-idle" data-id="x">.*<span class="st-word">待命<\/span><\/span><\/button>$/);
  assert.match(free(NOW + 61_000), /<span class="st-word">待命<\/span><\/span><\/button>$/);
  assert.match(people(two).get("Mika")!, /等你<\/span><b class="tick">5:01</);
  // Free for ten minutes and more: asleep, dimmer.
  assert.match(free(NOW + 8 * MIN), /class="node k-idle st-idle asleep".*<span class="st-word">待命<\/span><span class="st-free">11 分鐘<\/span><\/span><\/button>$/);
  // Only the times differ.
  const noTimes = (page: string) => page.replace(/\d+:\d\d|\d+h\d\d|\d+m\b|\d+ (分鐘|小時)/g, "T");
  assert.equal(noTimes(two), noTimes(one));
  assert.notEqual(two, one);
  // More than an hour is said in hours.
  assert.match(markup(html`<${Person} m=${{ id: "x", name: "X", state: "working", since: NOW - 125 * MIN }} now=${NOW} />`), /<b class="tick">2h05<\/b>/);
  assert.match(markup(html`<${Person} m=${{ id: "x", name: "X", state: "idle", checking: { since: NOW - 30_000 } }} now=${NOW} />`), /class="node k-idle st-working" data-id="x"><div class="av s-working" role="img" aria-label="工作中">.*<span class="st-word">工作中<\/span><b class="tick">0:30<\/b><\/span><span class="act">辦公室驗證中：<\/span>/);
  assert.match(markup(html`<${Person} m=${{ id: "x", name: "X", state: "offline" }} now=${NOW} />`), /class="node k-idle st-offline" data-id="x"><div class="av s-offline" role="img" aria-label="離線">.*<span class="st st-offline"><span class="st-sign" aria-hidden="true">×<\/span><span class="st-word">離線<\/span><\/span><\/button>$/);
});

test("the rooms: the front desk first, an office with its plan, its progress and its heartbeat, the lead above the others; quiet offices folded in one line", () => {
  const page = draw(HUB);
  // The order on the page: the front desk, the office at work (lead, then the others by urgency), then the quiet ones' line.
  assert.deepEqual([...page.matchAll(/data-id="([a-z]+)"|class="(quietbtn)"/g)].map((m) => m[1] ?? m[2]), ["ines", "nils", ...boardOf(HUB).offices[0].members.filter((m: any) => m.role !== "manager").map((m: any) => m.id), "quietbtn"]);
  assert.match(page, /^<div class="hud k-idle" style="padding:8px"><button type="button" class="node k-idle st-idle" data-id="ines">/);
  assert.match(page, /<section class="hud k-wait"><div class="hud-head"><span class="led k-wait" aria-hidden="true"><\/span><span class="hud-name">atrium<\/span>\s*<span class="hud-plan">打字不中斷<\/span>\s*<span class="ro"><b>1\/4<\/b><\/span><\/div>\s*<div style="margin-top:9px"><div class="segs" role="img" aria-label="1\/4"><i class="active"><\/i><i class="active"><\/i><i class="done"><\/i><i class="todo"><\/i><\/div><\/div>\s*<div style="margin:8px 0 4px"><svg class="ecg flat" viewBox="0 0 160 24" preserveAspectRatio="none" aria-hidden="true"><path d="M0 12L160\.0 12"><\/path><\/svg><\/div>\s*<div style="margin-top:6px"><button type="button" class="node k-work st-working" data-id="nils">/);
  assert.match(page, /<div style="display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,240px\),1fr\)\);gap:8px;margin-top:8px"><button type="button" class="node k-wait st-waiting" data-id="mika">/);
  assert.match(page, /<button type="button" class="quietbtn" aria-expanded="false"><span>待命中的辦公室：shop<\/span><span>展開<\/span><\/button>$/);
  // A heartbeat with something in it is not flat; a room with news says so; one with nobody says so.
  const card = boardOf(HUB).offices[0];
  const room = markup(html`<${Room} card=${card} beats=${[0, 2, 0.3]} fresh=${true} now=${NOW} />`);
  assert.match(room, /<span class="ro new">● 新回報<\/span>/);
  assert.match(room, /<svg class="ecg" viewBox="0 0 160 24"[^>]*><path d="M0 12L53\.3 12L69\.3 12L77\.3 1\.0/);
  assert.match(markup(html`<${Room} card=${{ id: "e", name: "empty", kind: "team", members: [] }} now=${NOW} />`), /<div class="ro" style="margin-top:6px">還沒有人<\/div><\/section>$/);
  assert.equal(markup(html`<${Room} card=${{ id: "q", name: "shop", kind: "team", members: [] }} quiet=${true} now=${NOW} />`), '<section class="hud k-idle" style="padding:9px 12px"><div class="hud-head"><span class="led k-idle" aria-hidden="true"></span><span class="hud-name">shop</span><span class="hud-plan">待命</span></div></section>');
  assert.deepEqual([{ attention: "waiting" }, { attention: "working", members: [{ state: "working", tag: "檢查 #1" }] }, { attention: "working", members: [{ state: "working", tag: "開發 #1" }] }, { members: [] }].map(roomTone), ["wait", "check", "work", "idle"]);
  // A report not read yet lights its office's room (a post's report, its group's).
  const news = draw(HUB, {}, { reports: [{ id: "r", officeId: "o1" }, { id: "r2", officeId: "o2", read: true }] });
  assert.equal(news.match(/● 新回報/g)?.length, 1);
});

test("what the hub says changed is what the page draws: another state, another board; nothing read yet, nobody there, a phone", () => {
  // Mika was answered and works on; Kai is gone; shop's lead starts on something.
  const next = { ...HUB,
    employees: HUB.employees.filter((e) => e.name !== "Kai").map((e) => (e.name === "Mika" ? { ...e, status: "working" } : e.name === "Lena" ? { ...e, status: "working", currentTaskId: "ts" } : e)),
    tasks: [...HUB.tasks, { id: "ts", title: "盤點", status: "running", updatedAt: NOW - 2000 }] };
  const was = people(draw(HUB)), now = people(draw(next));
  assert.deepEqual([...now.keys()].sort(), ["Ines", "Lena", "Mika", "Mio", "Nils", "Sora"]);
  assert.match(now.get("Mika")!, /class="node k-work st-working" data-id="mika"><div class="av s-working" role="img" aria-label="工作中">/);
  assert.match(now.get("Lena")!, /<span class="st-word">工作中<\/span><b class="tick">0:02<\/b><\/span><span class="act">盤點</);
  // Who did not change is drawn as before, to the letter: React has nothing to do there.
  for (const name of ["Ines", "Nils", "Mio", "Sora"]) assert.equal(now.get(name), was.get(name), name);
  assert.doesNotMatch(draw(next), /quietbtn/);
  // Main, the hub's own fallback, is no room of the user's: with nobody in it, it is not among the quiet ones.
  assert.deepEqual([buildBoard({ state: HUB, now: NOW }).quiet.map((c: any) => c.name), boardOf(HUB).quiet.map((c: any) => c.name)], [["Main", "shop"], ["shop"]]);
  // Not read yet: said so. Not reachable or signed out: the frame says that, the floor nothing.
  const none = (more: object) => markup(html`<${Board} board=${null} office=${{ ...NOTHING, ...more }} now=${NOW} />`);
  assert.equal(none({}), '<div class="loading" role="status"><img src="/icon-loading.svg" alt="" width="96" height="96"/><div>正在讀取辦公室的狀態</div></div>');
  assert.deepEqual([none({ error: "連不到 Atrium" }), none({ signIn: true })], ["", ""]);
  // Nobody anywhere: said so.
  assert.match(draw({ offices: [{ id: "main", name: "Main" }], employees: [], tasks: [], plans: [] }), /^<div class="empty"><b>大家都在待命<\/b>/);
  // The front desk at work, alone: its own state lights it, and the floor is not called quiet; nothing is written out as null or undefined.
  const desk = draw({ offices: [{ id: "main", name: "Main" }], employees: [emp("Ines", "desk", undefined, { status: "working" })], tasks: [], plans: [] });
  assert.match(desk, /^<div class="hud k-work" style="padding:8px"><button type="button" class="node k-work st-working" data-id="ines">.*<span class="st-word">工作中<\/span><\/span><\/button><\/div>$/);
  assert.doesNotMatch(desk, /大家都在待命/);
  for (const page of [desk, draw(HUB), draw(next)]) assert.doesNotMatch(page, /null|undefined/);
  // A phone has no column of 待辦 beside the floor: what waits is one line above it.
  assert.match(draw(HUB, { phone: true }, { needs: [{ id: "n1" }, { id: "n2" }] }), /^<button type="button" class="banner" style="text-align:left;display:flex;min-height:44px;align-items:center"><span style="flex:1">2 件事等你決定<\/span>›<\/button>/);
  assert.doesNotMatch(draw(HUB, {}, { needs: [{ id: "n1" }] }), /件事等你決定/);
});

test("in the frame: 工作中 is written again, with how many work and the platforms beside its title; a person pressed opens their conversation in the middle", () => {
  assert.deepEqual(MOVED, ["board", "talk", "say", "cards", "links", "needs", "states", "gates", "chat", "reports", "fresh", "reply", "queue", "person", "stop"]);
  assert.equal(VIEWS.board, Board);
  const two = { page: "old", asking: false, busy: null, cannot: null }, on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {}, person() {}, closePerson() {} };
  const b = boardOf(HUB), shell = (props: object) => markup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${office(HUB, { needs: [{ id: "n1" }] })} board=${b} now=${NOW} two=${two} on=${on} views=${VIEWS} ...${props} />`);
  const page = shell({});
  assert.match(page, /<div class="col-head"><h2>工作中<\/h2><span class="live">.*?LIVE<\/span><\/span><span class="chip c-work">3 運作<\/span><span class="chip c-wait">1 等你<\/span><div class="legend"><span><span class="pf pf-claude">C<\/span>Claude Code<\/span><span><span class="pf pf-agy">G<\/span>Antigravity<\/span><span><span class="pf pf-pi">π<\/span>Pi<\/span><\/div><\/div>/);
  assert.equal(b.counts.working, 3);
  // A phone has no such title: the same two numbers are beside the page's name, at the top.
  assert.match(page, /<header class="phead">.*?<span class="pcounts"><span class="chip c-work">3 運作<\/span><span class="chip c-wait">1 等你<\/span><\/span>/);
  assert.match(shell({ board: null }), /<span class="pcounts"><span class="chip c-wait">1 等你<\/span><\/span>/);
  assert.match(page, /<div class="col-body"><div class="hud k-idle" style="padding:8px"><button type="button" class="node k-idle st-idle" data-id="ines">/);
  assert.doesNotMatch(page, /aria-label="工作中還沒搬到新畫面"/);
  // The reports are written again (test/web-reports.test.ts): the list is under 待辦 at the right, and nothing says it is not yet.
  assert.doesNotMatch(page, /aria-label="回報還沒搬到新畫面"/);
  assert.match(page, /<div class="sec">回報<\/div><div class="reports"><div class="sec report-head"><span>回報<\/span><\/div>/);
  // The switch: reports taken out of MOVED, and they say they are not moved yet and lead to the old page. Put back after.
  const reportsAt = MOVED.indexOf("reports");
  assert.ok(reportsAt >= 0, "reports is in MOVED");
  MOVED.splice(reportsAt, 1);
  try {
    assert.ok(shell({}).includes('<div class="sec">回報</div><div class="notyet" role="group" aria-label="回報還沒搬到新畫面"><b>這一頁還沒搬到新畫面</b><span>「回報」還在舊畫面裡，功能都和原來一樣。</span><a class="btn" href="/app1#reports">開舊畫面的這一頁</a></div>'));
  } finally { MOVED.splice(reportsAt, 0, "reports"); }
  // The front desk is written again (test/web-front.test.ts): its conversation is in the middle, and nothing says it is not yet.
  assert.doesNotMatch(page, /aria-label="前台還沒搬到新畫面"/);
  assert.match(page, /<div class="col-body"><div class="front-part">/);
  // 待辦 is written again (test/web-needs.test.ts): its one card is drawn at the right, and nothing says it is not yet.
  assert.doesNotMatch(page, /aria-label="待辦還沒搬到新畫面"/);
  assert.match(page, /<section class="needs-sec" aria-label="要你決定"><div class="sec"><span>要你決定<\/span><b>1<\/b><\/div><article class="need n-decide"/);
  assert.doesNotMatch(shell({ tab: "plan", at: "plan" }), /class="legend"|data-id="ines"/);
  // A person pressed: their conversation takes the middle (test/web-talk.test.ts), with a way to close it. Before the hub has answered it says it is reading.
  const mio = b.offices[0].members.find((m: any) => m.name === "Mio");
  const wide = shell({ person: mio });
  assert.match(wide, /<section class="col focus" aria-label="詳情"><div class="who-head plain"><div class="nm"><span>Mio<\/span><\/div><button type="button" class="btn sm">關閉<\/button><\/div>\s*<div class="talk-box"><div class="talk" role="log" aria-label="Mio 的對話"><div class="talk-note" role="status">讀取對話中…<\/div><\/div><\/div>/);
  // A frame given no component for it says it is not written again, as every part does.
  assert.match(shell({ person: mio, views: { board: Board } }), /<div class="col-body"><div class="notyet" role="group" aria-label="Mio 的面板還沒搬到新畫面"><b>這一頁還沒搬到新畫面<\/b><span>「Mio 的面板」還在舊畫面裡，功能都和原來一樣。<\/span><a class="btn" href="\/app1#board">開舊畫面的這一頁<\/a><\/div><\/div>/);
  assert.doesNotMatch(wide, /aria-label="前台還沒搬到新畫面"/);
  // Narrower, the middle is a sheet over the page: open with the person, the page behind it shaded.
  const narrow = shell({ person: mio, wide: false });
  assert.match(narrow, /<div class="scrim open"><\/div>/);
  assert.match(narrow, /<section class="col focus open" aria-label="詳情"><div class="who-head plain"><div class="nm"><span>Mio<\/span>/);
  assert.match(shell({ wide: false }), /<div class="scrim"><\/div>.*<section class="col focus" aria-label="詳情"><\/section>/s);
  // What changing /app over says is moved: this tab, and a person's conversation.
  assert.match(askText(), /^現在只搬了「工作中」、「個人對話」、「對一個人說話」、「訊息卡」、「跳到對方的對話」、「待辦」、「人的狀態」、「放行和合併」、「前台」、「回報」、「有新結果」、「回覆對象」、「收回排隊的話」、「終端機」、「停止」，其他分頁會請你開舊畫面的那一頁。/);
});

test("the board is the shared one's, and the old page's own files are as they were", () => {
  const web = (f: string) => readFileSync(new URL(`../src/hub/web/${f}`, import.meta.url), "utf8");
  // One model for the old page, the new page and Herdr's panel: the page takes the hub's /ui/board-model.js, and works nothing out again.
  assert.match(web("app.js"), /import \{ buildBoard \} from "\.\.\/ui\/board-model\.js";/);
  assert.match(readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8"), /import \{ buildBoard \} from "\/ui\/board-model\.js";/);
  for (const f of ["person.js", "room.js", "board.js"]) {
    assert.doesNotMatch(web(f), /innerHTML|dangerouslySetInnerHTML|\b(alert|confirm|prompt)\(/, f);
    assert.doesNotMatch(web(f), /fetch\(|EventSource|\/api\//, `${f} draws what it is given, and asks the hub nothing`);
  }
  // What a person's tone, rest and role's chip are comes from the files the old page uses.
  assert.match(web("person.js"), /import \{ tone, restOf \} from "\.\.\/ui\/signals\.js";\nimport \{ PLATFORMS, platformTitle, tagClass \} from "\.\.\/ui\/people\.js";\nimport \{ clock \} from "\.\.\/ui\/needs\.js";/);
  assert.match(web("room.js"), /import \{ tone, planSegments, heartbeat, flat \} from "\.\.\/ui\/signals\.js";/);
});

test("an office where everyone is free and someone has a report not read: with the sixth state on it is not among the folded ones, so who is 有新結果 is seen; without it, with no such report, or once it is read, it is folded as before", () => {
  const base = buildBoard({ state: HUB, needs: [], now: NOW }), shop = base.quiet.find((c: any) => c.name === "shop")!, lead = shop.members[0];
  const ALL = [...MOVED.filter((x) => x !== "fresh" && x !== "reports"), "reports", "fresh"], names = (b: any) => [b.offices.map((c: any) => c.name), b.quiet.map((c: any) => c.name)];
  const two = [{ id: "r1", employeeId: lead.id, read: false }, { id: "r2", employeeId: lead.id, read: false }, { id: "r3", employeeId: "someone-else", read: false }];
  const folded = [base.offices.map((c: any) => c.name), ["shop"]];
  // The four: the sixth state on or not, someone with a report not read or not.
  assert.deepEqual(names(onTheFloor(base, { reports: two, moved: ALL })), [[...folded[0], "shop"], []], "on, and someone has: after the offices at work, not folded");
  assert.deepEqual(names(onTheFloor(base, { reports: two.map((r) => ({ ...r, read: true })), moved: ALL })), folded, "on, and all are read: folded");
  assert.deepEqual(names(onTheFloor(base, { reports: two, moved: ALL.filter((x) => x !== "fresh") })), folded, "without fresh: folded");
  assert.deepEqual(names(onTheFloor(base, { reports: [], moved: ALL.filter((x) => x !== "fresh") })), folded, "without fresh, and no report: folded");
  // Without reports in MOVED there is no sixth state either; with no list of reports given (as the tests of the other parts draw the floor), as before.
  assert.deepEqual(names(onTheFloor(base, { reports: two, moved: ALL.filter((x) => x !== "reports") })), folded);
  assert.deepEqual(names(onTheFloor(base, { moved: ALL })), folded); assert.deepEqual(names(onTheFloor(base)), folded);
  // A report of someone who is not in a folded office changes nothing; nor one of someone whose terminal is gone (they are 離線, not 有新結果).
  assert.deepEqual(names(onTheFloor(base, { reports: [two[2]], moved: ALL })), folded);
  const gone = { ...base, quiet: base.quiet.map((c: any) => (c === shop ? { ...c, members: c.members.map((m: any) => ({ ...m, state: "offline" })) } : c)) };
  assert.deepEqual(names(onTheFloor(gone, { reports: two, moved: ALL })), folded);
  // The office is the very card it was, and Main with nobody in it is still left out.
  assert.equal(onTheFloor(base, { reports: two, moved: ALL }).offices.at(-1), shop);
  const withMain = { ...base, quiet: [...base.quiet, { id: "main", name: "Main", kind: "team", members: [] }] };
  assert.deepEqual(names(onTheFloor(withMain, { reports: two, moved: ALL })), [[...folded[0], "shop"], []]);
  // Drawn (the page's own MOVED has both): the lead is on the floor with 有 2 則新回報, and no line of folded offices; read, the line is back and they are under it.
  if (MOVED.includes("fresh") && MOVED.includes("reports")) {
    const page = (reports: object[]) => markup(html`<${Board} board=${onTheFloor(base, { reports })} office=${office(HUB, { reports })} now=${NOW} />`);
    const shown = page(two);
    assert.match(shown, new RegExp(`data-id="${lead.id}"`)); assert.ok(shown.includes("有 2 則新回報")); assert.doesNotMatch(shown, /quietbtn/);
    const read = page(two.map((r) => ({ ...r, read: true })));
    assert.doesNotMatch(read, new RegExp(`data-id="${lead.id}"`)); assert.match(read, /待命中的辦公室：shop/);
  }
});
