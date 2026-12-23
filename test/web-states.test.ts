// The state a person on the floor is in, as /app2 says it (src/hub/web/state.js): one of five, each a
// sign of its own shape and a word, and a line in Chinese of what they are at. Asked directly, and drawn
// in node: the six states the hub has, someone whose work the office verifies, and someone whose work
// has not started. And without "states" among what is written again, a person drawn to the letter as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
import { html } from "../src/hub/web/lib.js";
import { Board } from "../src/hub/web/board.js";
import { Person, Face, STATE } from "../src/hub/web/person.js";
import { STATES, LONG_FREE, stateOf, sayOf, tagOf, freeFor } from "../src/hub/web/state.js";
import { MOVED, PARTS, onTheFloor } from "../src/hub/web/place.js";
import { NOTHING } from "../src/hub/web/office.js";
import { OWN, officeTitles } from "./office-titles.ts";

const NOW = 1_800_000_000_000, MIN = 60_000;
const emp = (name: string, status: string, more: object = {}) => ({ id: name.toLowerCase(), name, role: "worker", officeId: "o1", platform: "claude", status, seed: name, updatedAt: NOW - 3 * MIN, ...more });
// One of each: the hub's six states, Vera whose work the office verifies (free in her terminal, her task still running), and Hugo whose work has not started.
const STATE_OF = {
  offices: [{ id: "o1", name: "shop", projects: ["/p/shop"], team: true }],
  employees: [
    emp("Lena", "idle", { role: "manager" }),
    emp("Stella", "starting"),
    emp("Ida", "idle", { updatedAt: NOW - 3 * MIN }),
    emp("Wim", "working", { currentTaskId: "tw" }),
    emp("Mika", "waiting", { currentTaskId: "tm" }),
    emp("Erin", "error"),
    emp("Otto", "offline"),
    emp("Vera", "idle", { currentTaskId: "tv" }),
    emp("Hugo", "idle", { updatedAt: NOW - 25 * MIN }),
    emp("Kai", "working", { currentTaskId: "tk" }),
  ],
  tasks: [
    { id: "tw", title: "Report from Kai: 輸入框", assigneeId: "wim", status: "running", updatedAt: NOW - 5 * MIN },
    { id: "tm", title: "要不要刪 <b>舊資料</b>", assigneeId: "mika", status: "running", updatedAt: NOW - 4 * MIN },
    { id: "tv", title: "寫盤點腳本", assigneeId: "vera", status: "running", updatedAt: NOW - 2 * MIN },
    { id: "tk", title: "檢查輸入框", planId: "p1", itemId: "i2", assigneeId: "kai", status: "running", updatedAt: NOW - 3 * MIN },
  ],
  plans: [{ id: "p1", officeId: "o1", title: "打字不中斷", status: "running", updatedAt: NOW, items: [{ id: "i1", to: "Wim", kind: "work", status: "done" }, { id: "i2", to: "Kai", kind: "check", status: "running", taskId: "tk" }] }],
  questions: [{ id: "q1", employeeId: "mika", text: "要不要刪舊資料？" }],
};
const NEEDS = [
  { id: "question:q1", kind: "question", title: "Mika 提問", text: "要不要刪舊資料？", options: [], office: "shop" },
  { id: "held:hugo:t9:office", kind: "held", title: "Hugo 的工作沒有開始", text: "Atrium：Hugo 的工作（「數箱子」）已經排隊 31 分鐘，因為同時進行的工作到了上限（整個 office 同時最多 6 個）。", options: [], office: "shop" },
  { id: "plan:p9", kind: "plan", title: "核准計畫：別的", text: "", options: [], office: "shop" },
];
const board = onTheFloor(buildBoard({ state: STATE_OF, needs: NEEDS, now: NOW }));
const members = new Map<string, any>(board.offices.flatMap((c: any) => c.members).map((m: any) => [m.name, m]));
const of = (name: string, needs: object[] = NEEDS) => stateOf(members.get(name), needs, STATE_OF.questions, NOW);
const markup = (what: unknown) => renderToStaticMarkup(what).replace(/<link rel="preload" as="image" href="[^"]*"\/>/g, "");
const read = { ...NOTHING, state: STATE_OF, needs: NEEDS, lastOk: NOW, live: true };
const people = (page: string) => new Map([...page.matchAll(/<button type="button" class="node[^"]*" data-id="[^"]*">.*?<\/button>/g)].map((m) => [/<span class="nm"><span>([^<]*)</.exec(m[0])![1], m[0]]));
/** A person's card as text: what is read of it, in order (the platform's badge apart). */
const textOf = (card: string) => card.replace(/<span class="pf[^>]*>[^<]*<\/span>/, "").replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

test("the five states: a sign and a word each, the signs all different characters, in the glossary's words (section 3)", () => {
  assert.deepEqual(STATES, { waiting: { word: "等你", sign: "?" }, error: { word: "出問題", sign: "!" }, working: { word: "工作中", sign: "◠" }, idle: { word: "待命", sign: "–" }, offline: { word: "離線", sign: "×" } });
  const signs = Object.values(STATES).map((s) => s.sign), words = Object.values(STATES).map((s) => s.word);
  assert.deepEqual([new Set(signs).size, new Set(words).size, signs.every((s) => [...s].length === 1)], [5, 5, true]);
  // No sign is a letter, a digit or a shape that only its colour would tell from another (a filled dot is 有新結果's, which comes later).
  for (const s of signs) assert.doesNotMatch(s, /[\p{L}\p{N}●○•]/u);
  assert.ok(MOVED.includes("states"));
  assert.equal(PARTS.states, "人的狀態");
});

test("stateOf: the hub's six states, someone verified and someone held back, each as its state and the line beside it", () => {
  // What the board made of them (Herdr's and the old page's own model, not changed here).
  assert.deepEqual(Object.fromEntries([...members].map(([name, m]) => [name, [m.state, m.tag, !!m.checking]])), {
    Lena: ["idle", "lead", false], Mika: ["waiting", "開發 · 臨時", false], Erin: ["error", "", false], Kai: ["working", "檢查 #2", false], Stella: ["working", "", false], Wim: ["working", "開發 · 臨時", false],
    Hugo: ["idle", "", false], Ida: ["idle", "", false], Vera: ["idle", "開發 · 臨時", true], Otto: ["offline", "", false],
  });
  const said = (name: string) => { const s = of(name); return [s.key, s.sign, s.word, s.says, s.since, s.free]; };
  // starting and working are 工作中; what the office gave to do is said in Chinese.
  assert.deepEqual(said("Stella"), ["working", "◠", "工作中", "", null, ""]);
  assert.deepEqual(said("Wim"), ["working", "◠", "工作中", "Kai 的回報：輸入框", NOW - 5 * MIN, ""]);
  assert.deepEqual(said("Kai"), ["working", "◠", "工作中", "檢查輸入框", NOW - 3 * MIN, ""]);
  // Free in her terminal while the office verifies what she handed in: at work, and said so.
  assert.deepEqual(said("Vera"), ["working", "◠", "工作中", "辦公室驗證中：驗證、整合交出的工作", NOW - 2 * MIN, ""]);
  // Waiting: the title of their card, as 待辦 has it. Without the card (not read yet), what they were at.
  assert.deepEqual(said("Mika"), ["waiting", "?", "等你", "Mika 問你：要不要刪舊資料？", NOW - 4 * MIN, ""]);
  assert.deepEqual([of("Mika", []).key, of("Mika", []).says], ["waiting", "要不要刪 <b>舊資料</b>"]);
  // Something is wrong: their terminal stopped on an error, or their work has not started, with why.
  assert.deepEqual(said("Erin"), ["error", "!", "出問題", "終端機出錯停住了。點開看對話，或到舊畫面重新啟動。", null, ""]);
  assert.deepEqual(said("Hugo"), ["error", "!", "出問題", "Hugo 的工作還沒開始：同時最多 6 位在工作", null, ""]);
  assert.deepEqual([of("Hugo", []).key, of("Hugo", []).says], ["idle", ""], "without the card he is only free");
  // Free for long says for how long, when the board says since when (it gives no such time for someone free today).
  assert.deepEqual([stateOf({ ...members.get("Ida"), since: NOW - 25 * MIN }, [], [], NOW).free, stateOf({ ...members.get("Ida"), since: NOW - 9 * MIN }, [], [], NOW).free, of("Ida").free], ["25 分鐘", "", ""]);
  assert.deepEqual(said("Otto"), ["offline", "×", "離線", "", null, ""]);
  // Free: nothing more is said until it is long.
  assert.deepEqual(said("Ida"), ["idle", "–", "待命", "", null, ""]);
  assert.deepEqual(said("Lena"), ["idle", "–", "待命", "", null, ""]);
  assert.deepEqual([LONG_FREE, freeFor(null), freeFor(0), freeFor(9), freeFor(10), freeFor(59), freeFor(60), freeFor(185)], [10, "", "", "", "10 分鐘", "59 分鐘", "1 小時", "3 小時"]);
  // Who waits comes before what is wrong: someone waiting whose other work is held back still waits on the user.
  assert.equal(stateOf({ ...members.get("Mika"), id: "hugo" }, NEEDS, [], NOW).key, "waiting");
  // Nothing given, or something that is no member: free, and nothing thrown.
  for (const m of [null, undefined, {}, { state: "new-state" }, "x"]) assert.equal(stateOf(m as never).key, "idle");
  assert.equal(stateOf(members.get("Mika"), null as never, "x" as never, NOW).key, "waiting");
});

test("the board's and the office's words in the user's: lead, 檢查 #n, the office's English titles, anything else as it is", () => {
  assert.deepEqual(["lead", "檢查 #2", "檢查 #12", "開發 #1", "開發 · 臨時", "前台", "值班 · 市場", "", "leader", "檢查清單"].map(tagOf), ["負責人", "驗收 #2", "驗收 #12", "開發 #1", "開發 · 臨時", "前台", "值班 · 市場", "", "leader", "檢查清單"]);
  assert.deepEqual([tagOf(null), tagOf(undefined), tagOf(7)], ["", "", ""]);
  const titles: [string, string][] = [
    ["Report from Kai: 輸入框", "Kai 的回報：輸入框"],
    ["Question from Kai", "Kai 的提問"],
    ["Message from Mona", "Mona 的訊息"],
    ["Meeting: 下一季", "會議：下一季"],
    ["Meeting results: 下一季", "會議結果：下一季"],
    ["Routine: 每天早上看訂單", "例行工作：每天早上看訂單"],
    ["Answer from Shop: 匯出訂單", "Shop 的回答：匯出訂單"],
    ["Reply from Main: 好", "Main 的回答：好"],
    ["Review Sora's work: 盤點腳本", "審查 Sora 的工作：盤點腳本"],
    ["Fix: 盤點腳本", "修正：盤點腳本"],
    ["Briefing", "到職說明"],
    ["Handover", "交接"],
    ['Plan "把盤點做成每週例行" rejected', "計畫「把盤點做成每週例行」被退回"],
    ['Plan "把盤點做成每週例行" cancelled', "計畫「把盤點做成每週例行」已取消"],
    ["Plan stuck: 修測試", "計畫卡住：修測試"],
    ["Plan finished: 看一下庫存", "計畫做完了：看一下庫存"],
    ["About the stuck plan 修測試: 再跑一次", "關於卡住的計畫 修測試: 再跑一次"],
    ["About checkout.html", "關於 checkout.html"],
    ["Not passed on to Shop", "沒有轉交給 Shop"],
    ["Not passed on to the other office", "沒有轉交給另一間辦公室"],
    ["檢查、整合交出的工作", "驗證、整合交出的工作"],
  ];
  for (const [from, to] of titles) assert.equal(sayOf(from), to, from);
  // Every title the office writes, as its source has it (test/office-titles.ts reads them out of it, so one added there is asked here):
  // said in Chinese, with nothing of its English left, and somebody's own words in it kept.
  const written = officeTitles();
  assert.ok(written.length >= 20, `the office's titles were found in its source: ${written.length}`);
  for (const { sample, start, at } of written) {
    const said = sayOf(sample);
    assert.ok(start, `${at}: ${sample}`);
    assert.doesNotMatch(said, /[A-Za-z]{2,}/, `${at}: "${sample}" is said "${said}"`);
    assert.equal(said.split(OWN).length, sample.split(OWN).length, `${at}: what is somebody's own is kept in "${said}"`);
  }
  // The table above is those very titles: each of its English ones begins as one the source has.
  for (const [from] of titles) if (/^[A-Z]/.test(from)) assert.ok(written.some((w) => from.startsWith(w.start)), from);
  // What is somebody's own stays as written: a task's title, a terminal's, English or not; one line, not without end.
  for (const own of ["盤點庫存", "Fix the login page", "Reporting dashboard", "Planning", "Meetings with Kai", "跑驗收指令", "跑關卡：npm test", "About"]) assert.equal(sayOf(own), own);
  assert.deepEqual([sayOf(""), sayOf(null), sayOf(undefined), sayOf(5), sayOf("a\nb"), sayOf("x".repeat(5000)).length <= 201], ["", "", "", "", "a b", true]);
});

test("drawn: each of the eight says its word beside a sign that is not read out, the face is named by that word, and no word of the board's or English title of the office's is on the floor", () => {
  const page = markup(html`<${Board} board=${board} office=${read} now=${NOW} />`), all = people(page);
  assert.deepEqual([...all.keys()].sort(), [...members.keys()].sort());
  const row = (name: string) => textOf(all.get(name)!);
  assert.deepEqual(Object.fromEntries([...all.keys()].map((name) => [name, row(name)])), {
    Lena: "Lena 負責人 – 待命",
    Mika: "Mika 開發 · 臨時 ? 等你 4:00 Mika 問你：要不要刪舊資料？",
    Erin: "Erin ! 出問題 終端機出錯停住了。點開看對話，或到舊畫面重新啟動。",
    Hugo: "Hugo ! 出問題 Hugo 的工作還沒開始：同時最多 6 位在工作",
    Kai: "Kai 驗收 #2 ◠ 工作中 3:00 檢查輸入框",
    Stella: "Stella ◠ 工作中",
    Wim: "Wim 開發 · 臨時 ◠ 工作中 5:00 Kai 的回報：輸入框",
    Vera: "Vera 開發 · 臨時 ◠ 工作中 2:00 辦公室驗證中：驗證、整合交出的工作",
    Ida: "Ida – 待命",
    Otto: "Otto × 離線",
  });
  for (const [name, card] of all) {
    const st = of(name);
    // The face's name, for who cannot see it, is the word itself; the sign beside the word is for the eye only.
    assert.ok(card.includes(`<div class="av s-${st.key}${name === "Kai" ? " check" : ""}" role="img" aria-label="${st.word}">`), `${name}: ${card.slice(0, 200)}`);
    assert.ok(card.includes(`<span class="st st-${st.key}"><span class="st-sign" aria-hidden="true">${st.sign}</span><span class="st-word">${st.word}</span>`), name);
    assert.equal(card.match(/aria-label="/g)?.length, 1, `${name}: one name, the word`);
    assert.match(card, new RegExp(`^<button type="button" class="node k-(work|check|wait|idle) st-${st.key}( asleep)?" data-id="${name.toLowerCase()}">`));
  }
  // Someone free for long says for how long.
  const long = markup(html`<${Person} m=${{ ...members.get("Ida"), since: NOW - 75 * MIN }} now=${NOW} />`);
  assert.equal(textOf(long), "Ida – 待命 1 小時");
  // Nothing of the board's own words, nor an English title of the office's, on the floor; a task's title that looks like markup is text.
  assert.doesNotMatch(page.replace(/<[^>]+>/g, " "), /\blead\b|檢查 #|測試中|檢查、整合|Report from|Question from|Message from|null|undefined/);
  assert.doesNotMatch(page, /<b>舊資料/);
  const bare = markup(html`<${Board} board=${board} office=${{ ...read, needs: [] }} now=${NOW} />`);
  assert.ok(bare.includes("要不要刪 &lt;b&gt;舊資料&lt;/b&gt;"));
});

test("without \"states\" among what is written again, a person is drawn to the letter as before", () => {
  const was = (name: string) => markup(html`<${Person} m=${members.get(name)} now=${NOW} states=${false} needs=${NEEDS} questions=${STATE_OF.questions} />`);
  const face = (name: string, s: string, label: string) => `<div class="av s-${s}" role="img" aria-label="${label}"><img src="BLOB" alt="" draggable="false"/><span class="pf pf-claude" title="Claude Code">C</span></div><span class="nm"><span>${name}</span>`;
  const blob = (x: string) => x.replace(/src="blob:[^"]+"/, 'src="BLOB"');
  assert.deepEqual(STATE, { working: "工作中", waiting: "等你", idle: "待命", offline: "離線" });
  assert.equal(blob(was("Lena")), `<button type="button" class="node k-idle" data-id="lena">${face("Lena", "idle", "待命")}<span class="chip c-dim">lead</span></span><span class="ro">待命</span></button>`);
  assert.equal(blob(was("Wim")), `<button type="button" class="node k-work" data-id="wim">${face("Wim", "working", "工作中")}<span class="chip c-work">開發 · 臨時</span></span><span class="ro"><b class="tick">5:00</b></span><span class="act">› Report from Kai: 輸入框<span class="cursor" aria-hidden="true"></span></span></button>`);
  assert.equal(blob(was("Kai")), `<button type="button" class="node k-check" data-id="kai">${face("Kai", "working check", "工作中")}<span class="chip c-check">檢查 #2</span></span><span class="ro"><b class="tick">3:00</b></span><span class="act">› 檢查輸入框<span class="cursor" aria-hidden="true"></span></span></button>`);
  assert.equal(blob(was("Mika")), `<button type="button" class="node k-wait" data-id="mika">${face("Mika", "waiting", "等你")}<span class="chip c-wait">開發 · 臨時</span></span><span class="bubble"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-7.5a1.5 1.5 0 0 1 3 0V12m0-6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.6-2.2L4.2 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14.5"></path></svg><span class="tick">等你 4:00</span></span><span class="act">› 要不要刪 &lt;b&gt;舊資料&lt;/b&gt;</span></button>`);
  assert.equal(blob(was("Vera")), `<button type="button" class="node k-idle" data-id="vera">${face("Vera", "idle", "待命")}<span class="chip c-dim">開發 · 臨時</span></span><span class="ro checking">測試中 <b class="tick">2:00</b></span></button>`);
  assert.equal(blob(was("Erin")), `<button type="button" class="node k-idle" data-id="erin">${face("Erin", "error", "error")}</span><span class="ro">待命</span></button>`);
  assert.equal(blob(was("Otto")), `<button type="button" class="node k-idle" data-id="otto">${face("Otto", "offline", "離線")}</span><span class="ro">待命</span></button>`);
  assert.equal(blob(was("Hugo")), `<button type="button" class="node k-idle" data-id="hugo">${face("Hugo", "idle", "待命")}</span><span class="ro">待命</span></button>`);
  assert.equal(blob(markup(html`<${Person} m=${{ ...members.get("Hugo"), since: NOW - 25 * MIN }} now=${NOW} states=${false} />`)), `<button type="button" class="node k-idle asleep" data-id="hugo">${face("Hugo", "idle", "待命")}</span><span class="ro">z  25m</span></button>`);
  // The face alone, as other parts draw it, is as it was when no state is given.
  assert.equal(blob(markup(html`<${Face} m=${members.get("Mika")} />`)), `<div class="av s-waiting" role="img" aria-label="等你"><img src="BLOB" alt="" draggable="false"/><span class="pf pf-claude" title="Claude Code">C</span></div>`);
  // The old drawing is one function the switch chooses, not a copy kept in step by hand: the switch is MOVED's "states" and nothing else.
  const src = readFileSync(new URL("../src/hub/web/person.js", import.meta.url), "utf8");
  assert.match(src, /export function Person\(\{ states = MOVED\.includes\("states"\), \.\.\.given \}\) \{\n  return states \? html`<\$\{PersonNow\} \.\.\.\$\{given\} \/>` : html`<\$\{PersonWas\} \.\.\.\$\{given\} \/>`;\n\}/);
});

// ---- the sixth state, 有新結果: free, with a report of theirs not read ("fresh" in MOVED, with "reports") ----

// @ts-ignore a page module, plain JavaScript
import { FRESH, ORDER, freshOf } from "../src/hub/web/state.js";
// @ts-ignore a page module, plain JavaScript
import { Fresh } from "../src/hub/web/person.js";

const report = (id: string, employeeId: string, read = false) => ({ id, at: NOW - MIN, employeeId, name: employeeId, officeId: "o1", office: "shop", text: "好了", read, marks: [id], run: true });
// Not read: two of Ida's, one of Lena's, and one each of everyone who is not free. Read: one of Hugo's (without his card he is free).
const REPORTS = [report("r1", "ida"), report("r2", "ida"), report("r3", "ida", true), report("r4", "lena"), report("r5", "hugo", true),
  ...["stella", "wim", "kai", "vera", "mika", "erin", "otto"].map((id, i) => report(`w${i}`, id))];

test("有新結果: a sixth sign of a shape no other has, after who waits and what is wrong and before who works; the five are as they were", () => {
  assert.deepEqual(FRESH, { word: "有新結果", sign: "●" });
  assert.deepEqual(ORDER, ["waiting", "error", "fresh", "working", "idle", "offline"]);
  assert.deepEqual(ORDER.filter((k) => k !== "fresh"), Object.keys(STATES), "the five, in their order");
  const signs = [...Object.values(STATES).map((s) => s.sign), FRESH.sign], words = [...Object.values(STATES).map((s) => s.word), FRESH.word];
  assert.deepEqual([new Set(signs).size, new Set(words).size, [...FRESH.sign].length], [6, 6, 1]);
  // Another shape, not another colour of one: the only filled circle among them, and no letter or digit.
  assert.deepEqual(signs.filter((s) => /[●○•◉◯]/u.test(s)), ["●"]);
  assert.doesNotMatch(FRESH.sign, /[\p{L}\p{N}]/u);
  assert.ok(MOVED.includes("fresh") && MOVED.indexOf("fresh") > MOVED.indexOf("reports"));
  assert.equal(PARTS.fresh, "有新結果");
  // The switch is a line of its own, after the reports'.
  const place = readFileSync(new URL("../src/hub/web/place.js", import.meta.url), "utf8");
  assert.match(place, /\nMOVED\.push\("reports"\);\n(\/\/[^\n]*\n)+MOVED\.push\("fresh"\);\n/);
});

test("freshOf and stateOf: free with reports not read is 有新結果 and says how many; whoever is not free stays as they are; none not read, or none given, is as before", () => {
  const n = freshOf(REPORTS);
  assert.deepEqual([n.get("ida"), n.get("lena"), n.get("hugo"), n.get("wim"), n.size], [2, 1, undefined, 1, 9]);
  for (const x of [null, undefined, "x", {}, [null, 3, {}, { read: false }]]) assert.equal(freshOf(x as never).size, 0);
  const st = (name: string, fresh?: number, needs: object[] = NEEDS) => { const s = stateOf(members.get(name), needs, STATE_OF.questions, NOW, fresh); return [s.key, s.sign, s.word, s.says, s.since, s.free]; };
  // Free, with reports not read.
  assert.deepEqual(st("Ida", 2), ["fresh", "●", "有新結果", "有 2 則新回報", null, ""]);
  assert.deepEqual(st("Lena", 1), ["fresh", "●", "有新結果", "有 1 則新回報", null, ""]);
  assert.deepEqual(st("Hugo", 3, []), ["fresh", "●", "有新結果", "有 3 則新回報", null, ""], "free once his card is gone");
  // Not free: at work (three ways), verified by the office, waiting, wrong (two ways), gone. Each is what it is without the count.
  for (const name of ["Stella", "Wim", "Kai", "Vera", "Mika", "Erin", "Hugo", "Otto"]) assert.deepEqual(st(name, 4), st(name), name);
  assert.deepEqual(["Wim", "Vera", "Mika", "Erin", "Hugo", "Otto"].map((x) => st(x, 4)[0]), ["working", "working", "waiting", "error", "error", "offline"]);
  // None not read, or a count that is none: the five, to the letter.
  for (const name of members.keys()) for (const none of [0, undefined, null, NaN, -1]) assert.deepEqual(st(name, none as never), [of(name).key, of(name).sign, of(name).word, of(name).says, of(name).since, of(name).free], `${name} ${none}`);
  // Free for long, with a report not read: the report is what is said.
  assert.deepEqual(stateOf({ ...members.get("Ida"), since: NOW - 75 * MIN }, [], [], NOW, 1).free, "");
});

test("drawn: on the floor, someone free with reports not read says ● 有新結果 and how many, their face named so; read, they are 待命 again; everyone else is as without the reports", () => {
  const withReports = { ...read, reports: REPORTS }, page = markup(html`<${Board} board=${board} office=${withReports} now=${NOW} />`), all = people(page);
  const plain = people(markup(html`<${Board} board=${board} office=${read} now=${NOW} />`));
  assert.equal(textOf(all.get("Ida")!), "Ida ● 有新結果 有 2 則新回報");
  assert.equal(textOf(all.get("Lena")!), "Lena 負責人 ● 有新結果 有 1 則新回報");
  for (const name of ["Ida", "Lena"]) {
    const card = all.get(name)!;
    assert.match(card, new RegExp(`^<button type="button" class="node k-idle st-fresh" data-id="${name.toLowerCase()}"><div class="av s-fresh" role="img" aria-label="有新結果">`));
    assert.ok(card.includes('<span class="st st-fresh"><span class="st-sign" aria-hidden="true">●</span><span class="st-word">有新結果</span></span><span class="act">有 '));
    assert.equal(card.match(/aria-label="/g)?.length, 1);
  }
  // Whoever is not free, with a report not read all the same: the very markup as without the reports.
  for (const name of ["Stella", "Wim", "Kai", "Vera", "Mika", "Erin", "Hugo", "Otto"]) assert.equal(all.get(name), plain.get(name), name);
  // Read (the one opened, or all of them): free again, the very markup as without the reports.
  const read1 = people(markup(html`<${Board} board=${board} office=${{ ...read, reports: REPORTS.map((r) => (r.employeeId === "ida" ? { ...r, read: true } : r)) }} now=${NOW} />`));
  assert.equal(read1.get("Ida"), plain.get("Ida"));
  assert.equal(textOf(read1.get("Lena")!), "Lena 負責人 ● 有新結果 有 1 則新回報");
  const readAll = markup(html`<${Board} board=${board} office=${{ ...read, reports: REPORTS.map((r) => ({ ...r, read: true })) }} now=${NOW} />`);
  assert.equal(readAll, markup(html`<${Board} board=${board} office=${read} now=${NOW} />`));
  // The styles: a rule for the sign's line and one for the face's ring.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.st\.st-fresh \{ color: var\(--check\); \} \.node\.st-fresh \{ opacity: 1; \}\n\.av\.s-fresh \{[^}]*\} \.av\.s-fresh img \{[^}]*border-color: var\(--check\); \}\n/);
});

test("without \"fresh\" or without \"reports\" among what is written again, the floor is to the letter as it is with no report: five states", () => {
  const withReports = { ...read, reports: REPORTS }, draw = (o: object) => markup(html`<${Board} board=${board} office=${o} now=${NOW} />`);
  const five = draw(read);
  assert.match(draw(withReports), /有新結果/);
  for (const name of ["fresh", "reports"]) {
    const at = MOVED.indexOf(name);
    assert.ok(at >= 0, name);
    MOVED.splice(at, 1);
    try {
      // The room's own mark that a report of its office is not read (room.js, there before this state) is all the reports add.
      const page = draw(withReports), ROOM_MARK = '<span class="ro new">● 新回報</span>';
      assert.equal(page.split(ROOM_MARK).length - 1, 1);
      assert.equal(page.replace(ROOM_MARK, ""), five, `without ${name}`);
      assert.doesNotMatch(page, /有新結果|st-fresh|s-fresh/);
      assert.deepEqual([...people(page)], [...people(five)], "every person, to the letter");
    } finally { MOVED.splice(at, 0, name); }
  }
  assert.match(draw(withReports), /有新結果/, "put back");
  // A person drawn outside the floor (nothing gives the counts) is in one of the five; given them, in the sixth.
  const alone = markup(html`<${Person} m=${members.get("Ida")} now=${NOW} />`);
  assert.equal(textOf(alone), "Ida – 待命");
  assert.equal(textOf(markup(html`<${Fresh} value=${new Map([["ida", 1]])}><${Person} m=${members.get("Ida")} now=${NOW} /><//>`)), "Ida ● 有新結果 有 1 則新回報");
  assert.equal(markup(html`<${Fresh} value=${new Map([["ida", 1]])}><${Person} m=${members.get("Ida")} now=${NOW} states=${false} /><//>`), markup(html`<${Person} m=${members.get("Ida")} now=${NOW} states=${false} />`), "without \"states\" a person is as before all the same");
});
