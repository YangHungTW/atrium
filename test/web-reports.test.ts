// How /app2 reads the reports (src/hub/web/report-model.js): the list with its earlier pages, its two parts, how many
// are not read, what one line says and in which order it looks for its one sentence, who said it, what went wrong in a
// routine's run (in the old page's own words: ui/duties.js and i18n.js), and what a line is drawn from. Nothing is
// drawn here and no browser is used. A report's words come back to the letter.
// And what the user does on them (src/hub/web/report-store.js), with a window and a clock of the test's own: what each
// press asks of the office, to the letter and once; what is on its way; what is said and put back when the office did
// not take it; a report just marked that a list on its way does not unmark; earlier pages without the same report twice.
// And how the list is drawn (src/hub/web/reports.js), in node from the very file the page is served: its head, 待回覆,
// the lines, 更早的回報; the awkward words as text and no element of theirs; no line drawn again that did not change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore a page module, plain JavaScript
import { PAGE, NO_WORD, TRY_AGAIN, listOf, partsOf, countsOf, since, rowOf, roleOf, troubleOf, drawnOf } from "../src/hub/web/report-model.js";
// @ts-ignore a page module, plain JavaScript
import { DEALT_KEPT, ReportStore, keyOf, storeOf, whyNot } from "../src/hub/web/report-store.js";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
// @ts-ignore a page module, plain JavaScript
import { ReportsView, ReportRow, sameReport, reportProps, NONE, newText, doText } from "../src/hub/web/reports.js";
// @ts-ignore a page module, plain JavaScript
import { ReportView, wholeTime, NOT_HERE, NO_TEXT } from "../src/hub/web/report.js";

// The page loads /i18n.js as a plain script before its modules; here it is run the same way (test/duties-ui.test.ts),
// and named where a module finds it.
const I18N = new Function(`${readFileSync(new URL("../src/hub/i18n.js", import.meta.url), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
I18N.lang = "zh-TW";
(globalThis as { I18N?: unknown }).I18N = I18N;

const NOW = Date.UTC(2026, 11, 23, 4, 0, 0), MIN = 60_000;
type Line = Record<string, unknown> & { id: string; at: number };
/** One report as GET /api/reports gives it: a routine's run, read, nothing asked. */
const rep = (id: string, more: Record<string, unknown> = {}): Line => ({
  id, at: NOW - 5 * MIN, employeeId: "e1", name: "Ann", role: "manager", seed: 7, platform: "claude", gender: "f", office: "Shop", officeId: "shop",
  text: "", taskId: id, tags: [], read: true, marks: [id], run: true, ...more,
});
const STATE = { offices: [{ id: "main", name: "Main" }, { id: "shop", name: "Shop" }, { id: "post", name: "LINE", standing: true, within: "shop" }] };

/** The awkward words: eight lines with an empty one and no line break at the end, three of square brackets, three of angle brackets, and 2,000 characters without a space. */
const EIGHT = ["第一行", "第二行", "", "第四行：有空行在前面", "  第五行前面有兩個空白", "第六行", "第七行", "第八行沒有換行"].join("\n");
const SQUARE = ["[Atrium message 1a2b3c4d from Yuna]", "[x](y)", "[[雙層]]"];
const ANGLE = ["<b>粗體</b>", "<img src=x>", "a < b > c"];
const LONG = "長".repeat(2000);
const SAMPLES = [EIGHT, ...SQUARE, ...ANGLE, LONG];

test("listOf: the newest reports and the earlier pages, one id once, newest first", () => {
  const a = rep("a", { at: NOW - 1 * MIN }), b = rep("b", { at: NOW - 2 * MIN }), c = rep("c", { at: NOW - 3 * MIN }), d = rep("d", { at: NOW - 4 * MIN });
  assert.deepEqual(listOf([a, b], [c, d]).map((r: Line) => r.id), ["a", "b", "c", "d"]);
  // given out of order: put in order by time
  assert.deepEqual(listOf([b, a], [d, c]).map((r: Line) => r.id), ["a", "b", "c", "d"]);
  assert.equal(PAGE, 30);
});

test("listOf: an id that is there twice is one line, and the newest reading of it is the one kept", () => {
  const fresh = rep("b", { at: NOW - 2 * MIN, read: true, text: "新讀到的" }), stale = rep("b", { at: NOW - 2 * MIN, read: false, text: "更早那一頁的" });
  const list = listOf([rep("a", { at: NOW - MIN }), fresh], [stale, rep("c", { at: NOW - 3 * MIN })]);
  assert.deepEqual(list.map((r: Line) => r.id), ["a", "b", "c"]);
  assert.equal(list[1], fresh);
  // twice in the same page too
  assert.equal(listOf([fresh, stale], []).length, 1);
});

test("listOf: nothing at all is an empty list, whatever stands where the reports should", () => {
  assert.deepEqual(listOf([], []), []);
  assert.deepEqual(listOf(undefined, undefined), []);
  assert.deepEqual(listOf(null, "x"), []);
  assert.deepEqual(listOf([null, {}, { id: 3 }], []), []);
});

test("listOf: only earlier pages (the newest have not come yet) are a list all the same", () => {
  const list = listOf([], [rep("y", { at: NOW - 9 * MIN }), rep("x", { at: NOW - 8 * MIN })]);
  assert.deepEqual(list.map((r: Line) => r.id), ["x", "y"]);
  assert.deepEqual(listOf(undefined, [rep("z")]).map((r: Line) => r.id), ["z"]);
});

test("partsOf: what still asks something of the user stands apart, both parts in the list's order", () => {
  const list = listOf([rep("a", { at: NOW - 1 * MIN }), rep("b", { at: NOW - 2 * MIN, needs: "請回信", owed: true }), rep("c", { at: NOW - 3 * MIN, needs: "已經回了", owed: false }),
    rep("d", { at: NOW - 4 * MIN, needs: "請付款", owed: true })], []);
  const { owed, rest } = partsOf(list);
  assert.deepEqual(owed.map((r: Line) => r.id), ["b", "d"]);
  assert.deepEqual(rest.map((r: Line) => r.id), ["a", "c"]);
  assert.deepEqual(partsOf([]), { owed: [], rest: [] });
  assert.deepEqual(partsOf(undefined), { owed: [], rest: [] });
});

test("countsOf: how many, how many not read, how many that wait for an answer", () => {
  const list = [rep("a", { read: false }), rep("b", { read: false, needs: "請回信", owed: true }), rep("c", { needs: "請付款", owed: true }), rep("d")];
  assert.deepEqual(countsOf(list), { all: 4, unread: 2, owed: 2 });
  assert.deepEqual(countsOf([]), { all: 0, unread: 0, owed: 0 });
  assert.deepEqual(countsOf(undefined), { all: 0, unread: 0, owed: 0 });
});

test("since: minutes, hours and days as the old page writes them", () => {
  const APP = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
  // the old page's own since(), run on the same times
  const old = new Function("at", "now", /function since\(at\) \{([\s\S]*?)\n\}/.exec(APP)![1].replace("Date.now()", "now")) as (at: number, now: number) => string;
  for (const [ago, said] of [[0, "0m"], [5, "5m"], [59, "59m"], [60, "1h"], [125, "2h"], [1439, "23h"], [1440, "1d"], [3 * 1440 + 7, "3d"]] as [number, string][]) {
    assert.equal(since(NOW - ago * MIN, NOW), said);
    assert.equal(old(NOW - ago * MIN, NOW), said, "the old page says the same");
  }
  assert.equal(since(NOW + 10 * MIN, NOW), "0m", "a clock that is ahead is no time ago");
});

test("rowOf: the run's own sentence is the one said, whatever else it has", () => {
  const row = rowOf(rep("a", { gist: "三封新信，一封要回", text: "內文很長", trouble: { kind: "failed", officeLabel: "Shop" }, tags: ["Shop", "信箱"], read: false }), STATE, NOW);
  assert.equal(row.said, "三封新信，一封要回");
  assert.equal(row.from, "gist");
  assert.equal(row.status, "執行失敗", "what the run came to stands before the sentence");
  assert.deepEqual({ id: row.id, name: row.name, office: row.office, role: row.role, ago: row.ago, read: row.read, owed: row.owed, needs: row.needs },
    { id: "a", name: "Ann", office: "Shop", role: "例行工作", ago: "5m", read: false, owed: false, needs: "" });
  assert.deepEqual(row.tags, ["Shop", "信箱"]);
  assert.deepEqual({ employeeId: row.employeeId, seed: row.seed, platform: row.platform, at: row.at }, { employeeId: "e1", seed: 7, platform: "claude", at: NOW - 5 * MIN });
});

test("rowOf: no sentence of its own and it went wrong: why it went wrong is said", () => {
  const row = rowOf(rep("a", { text: "內文", trouble: { kind: "failed", officeLabel: "Shop" } }), STATE, NOW);
  assert.equal(row.from, "trouble");
  assert.equal(row.said, "它沒做完、也沒說原因就結束了（沒有回報或逾時）。");
  assert.equal(row.status, "執行失敗");
});

test("rowOf: no sentence and nothing wrong: its text is said, and one that went wrong without a reason says its text too", () => {
  const row = rowOf(rep("a", { text: "今天沒有新訂單。" }), STATE, NOW);
  assert.deepEqual([row.said, row.from, row.status], ["今天沒有新訂單。", "text", ""]);
  // a connection's error the office kept no word of: there is no why, so the text stands
  const bare = rowOf(rep("b", { text: "讀到一半斷了", trouble: { kind: "conn_error", officeLabel: "Shop" } }), STATE, NOW);
  assert.deepEqual([bare.said, bare.from, bare.status], ["讀到一半斷了", "text", "連線出錯"]);
});

test("rowOf: nothing at all: it says the run ended and left no report", () => {
  const row = rowOf(rep("a"), STATE, NOW);
  assert.deepEqual([row.said, row.from], [NO_WORD, "none"]);
  assert.equal(NO_WORD, "結束了，沒有留下回報");
  assert.match(readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8"), new RegExp(`"${NO_WORD}"`), "the old page's own words");
});

test("rowOf: the front desk's office is 前台; what the user has to do shows only while it waits", () => {
  assert.equal(rowOf(rep("a", { role: "desk", office: "Main", officeId: "main" }), STATE, NOW).office, "前台");
  assert.equal(rowOf(rep("a", { office: undefined }), STATE, NOW).office, "");
  const waits = rowOf(rep("a", { needs: "請回信給客人", owed: true }), STATE, NOW), done = rowOf(rep("a", { needs: "請回信給客人", owed: false }), STATE, NOW);
  assert.deepEqual([waits.needs, waits.owed], ["請回信給客人", true]);
  assert.deepEqual([done.needs, done.owed], ["", false]);
  assert.equal(rowOf(rep("a", { at: NOW - 3 * 60 * MIN }), STATE, NOW).ago, "3h");
});

test("roleOf: the front desk, a routine, whoever holds a post, an office's manager (never the English word)", () => {
  assert.equal(roleOf(rep("a", { role: "desk" }), STATE), "前台");
  assert.equal(roleOf(rep("a", { role: "desk", run: undefined }), STATE), "前台");
  assert.equal(roleOf(rep("a"), STATE), "例行工作");
  assert.equal(roleOf(rep("a", { run: undefined, officeId: "post" }), STATE), "值班");
  assert.equal(roleOf(rep("a", { run: undefined, officeId: "shop" }), STATE), "負責人");
  assert.equal(roleOf(rep("a", { run: undefined, officeId: "gone" }), STATE), "負責人");
  assert.equal(roleOf(rep("a", { run: undefined }), undefined), "負責人");
});

test("troubleOf: each of the five ways a run goes wrong is three sentences in Chinese; one that did its work is null", () => {
  const post = "助理 · LINE", until = new Date(2026, 11, 24, 8, 0).getTime();
  const five: [Record<string, unknown>, { status: string; why: string; todo: string; connect?: true }][] = [
    [{ kind: "refused", officeLabel: post, refused: { connection: "line" } },
      { status: "讀不到 line", why: "line 連線沒有開給「助理 · LINE」。", todo: "到「連接」頁把它勾給「助理 · LINE」，在本機或區網登入後才能勾。", connect: true }],
    [{ kind: "spent", officeLabel: post, spent: { platform: "claude", model: "opus", until } },
      { status: "額度用完", why: "Claude Code (opus) 額度用完，12/24 08:00 重置", todo: "額度重置後會自動恢復。" }],
    [{ kind: "not_given", officeLabel: post, notGiven: { kind: "no-manager" } },
      { status: "沒能派出去", why: "「助理 · LINE」沒有主管，排程交不出去。", todo: "先替「助理 · LINE」雇一位主管，再手動執行一次。" }],
    [{ kind: "conn_error", officeLabel: post, connError: "line", undone: "line 沒有回應" },
      { status: "連線出錯", why: "line 沒有回應", todo: "到「連接」頁在本機重新測試或重新登入 line。", connect: true }],
    [{ kind: "failed", officeLabel: post },
      { status: "執行失敗", why: "它沒做完、也沒說原因就結束了（沒有回報或逾時）。", todo: TRY_AGAIN }],
  ];
  for (const [trouble, said] of five) {
    const got = troubleOf(rep("a", { trouble, office: "LINE" }));
    assert.deepEqual(got, said, String(trouble.kind));
    for (const s of [got.status, got.why, got.todo]) assert.match(s, /\p{Script=Han}/u, `${trouble.kind}: ${s}`);
  }
  assert.equal(TRY_AGAIN, "到設定的例行工作，可以按「立刻執行」再試一次。");
  assert.ok(readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8").includes(`"${TRY_AGAIN}"`), "the old page's own sentence");
  // a connection's error with no connection named: the run is tried again
  assert.equal(troubleOf(rep("a", { trouble: { kind: "conn_error", officeLabel: post, undone: "斷了" } })).todo, TRY_AGAIN);
  assert.equal(troubleOf(rep("a")), null);
  assert.equal(troubleOf(rep("a", { trouble: undefined, gist: "沒事" })), null);
  assert.equal(troubleOf(undefined), null);
});

test("troubleOf: the other reasons a routine was not given to anyone, and a connection with no tools open", () => {
  const post = "Shop", t = (trouble: Record<string, unknown>) => troubleOf(rep("a", { trouble: { officeLabel: post, ...trouble } }));
  assert.deepEqual(t({ kind: "not_given", notGiven: { kind: "away", who: "Ann", status: "offline" } }),
    { status: "沒能派出去", why: "Ann 目前離線，排程沒有交給它。", todo: "等 Ann 恢復，或讓它離開、改雇別人，再手動執行一次。" });
  assert.deepEqual(t({ kind: "not_given", notGiven: { kind: "nobody" } }),
    { status: "沒能派出去", why: "沒辦法替「Shop」雇到人。", todo: "到設定確認有平台可以當主管、而且已經登入，再手動執行一次。" });
  assert.deepEqual(t({ kind: "not_given", notGiven: { kind: "staffing" } }), { status: "沒能派出去", why: "「Shop」正在補人。", todo: "稍等一下再手動執行一次。" });
  assert.deepEqual(t({ kind: "refused", refused: { connection: "line", noTools: true } }),
    { status: "讀不到 line", why: "line 連線已經開給「Shop」，但一個工具都沒有開。", todo: "到「連接」頁打開 line 要用的讀取工具。", connect: true });
  assert.deepEqual(t({ kind: "refused", refused: {} }),
    { status: "讀不到任何連線", why: "沒有任何連線開給「Shop」。", todo: "到「連接」頁把它要用的連線勾給「Shop」，在本機或區網登入後才能勾。", connect: true });
});

test("the awkward words come back to the letter: the sentence, the text, what is asked, the tags", () => {
  for (const s of SAMPLES) {
    const name = `${s.slice(0, 12)}…`;
    assert.equal(rowOf(rep("a", { gist: s, text: "別的" }), STATE, NOW).said, s, `gist ${name}`);
    assert.equal(rowOf(rep("a", { text: s }), STATE, NOW).said, s, `text ${name}`);
    assert.equal(rowOf(rep("a", { text: s, trouble: { kind: "conn_error", officeLabel: "Shop" } }), STATE, NOW).said, s, `text of a run gone wrong ${name}`);
    assert.equal(rowOf(rep("a", { needs: s, owed: true }), STATE, NOW).needs, s, `needs ${name}`);
    assert.deepEqual(rowOf(rep("a", { tags: [s, "別的"] }), STATE, NOW).tags, [s, "別的"], `tags ${name}`);
    // the list hands on the very report: nothing of it is rewritten on the way
    const r = rep("a", { gist: s, text: s, needs: s, owed: true, tags: [s] }), before = JSON.stringify(r), list = listOf([r], []);
    assert.equal(list[0], r);
    assert.equal(partsOf(list).owed[0], r);
    assert.equal(JSON.stringify(r), before);
  }
  assert.equal(EIGHT.split("\n").length, 8);
  assert.ok(EIGHT.includes("\n\n") && !EIGHT.endsWith("\n"));
  assert.equal(LONG.length, 2000);
  assert.ok(!/\s/.test(LONG));
  // why a connection went wrong is the office's own words (kept by the run): to the letter too
  for (const s of SAMPLES) assert.equal(troubleOf(rep("a", { trouble: { kind: "conn_error", officeLabel: "Shop", undone: s } })).why, s);
});

test("drawnOf: alike while nothing shown changed; another string once the words, read, 待回覆 or the person's state did", () => {
  const r = rep("a", { gist: "三封新信", text: "內文", needs: "請回信", owed: true, read: false, tags: ["信箱"] }), who = { id: "e1", name: "Ann", state: "idle" };
  const base = drawnOf(r, who);
  assert.equal(typeof base, "string");
  assert.equal(drawnOf({ ...r }, { ...who }), base, "another object with the same in it");
  assert.equal(drawnOf({ ...r, marks: ["x"], gender: "m" }, { ...who, since: 5 }), base, "what is not shown does not count");
  const others = [drawnOf({ ...r, gist: "四封新信" }, who), drawnOf({ ...r, text: "內文改了" }, who), drawnOf({ ...r, needs: "請付款" }, who), drawnOf({ ...r, read: true }, who),
    drawnOf({ ...r, owed: false }, who), drawnOf({ ...r, tags: ["信箱", "急"] }, who), drawnOf({ ...r, trouble: { kind: "failed" } }, who), drawnOf({ ...r, docs: [{ root: "docs", path: "a.md" }] }, who),
    drawnOf({ ...r, name: "Bea" }, who), drawnOf(r, { ...who, state: "working" }), drawnOf(r, undefined)];
  for (const o of others) assert.notEqual(o, base);
  assert.equal(new Set(others).size, others.length, "each change is its own");
});

test("300 reports are worked out in less than 50 ms", () => {
  const kinds = [{}, { trouble: { kind: "failed", officeLabel: "Shop" } }, { needs: "請回信", owed: true }, { gist: "一句話" },
    { trouble: { kind: "spent", officeLabel: "Shop", spent: { platform: "claude", until: NOW } } }];
  const make = (n: number, from: number) => Array.from({ length: n }, (_, i) => rep(`t${from + i}`, { at: NOW - (from + i) * MIN, text: `第 ${from + i} 則\n${"字".repeat(400)}`, read: i % 3 > 0, tags: ["Shop", `#${i}`], ...kinds[i % kinds.length] }));
  const first = make(PAGE, 0), extra = make(300 - PAGE + 10, PAGE - 10), who = { state: "idle", name: "Ann" };
  const once = () => {
    const list = listOf(first, extra), parts = partsOf(list), counts = countsOf(list);
    const rows = list.map((r: Line) => rowOf(r, STATE, NOW)), drawn = list.map((r: Line) => drawnOf(r, who));
    return { list, parts, counts, rows, drawn };
  };
  once(); // the first run also reads the words in
  const t = performance.now(), got = once(), took = performance.now() - t;
  assert.equal(got.list.length, 300);
  assert.equal(got.rows.length, 300);
  assert.equal(got.counts.all, 300);
  assert.equal(got.parts.owed.length + got.parts.rest.length, 300);
  assert.ok(took < 50, `took ${took.toFixed(1)} ms`);
});

// ---- what the user does on them (report-store.js) ----

type Asked = { url: string; method: string; body: string | undefined; headers: unknown };
type Answer = { status: number; json?: unknown } | "unreachable";
/** A window whose fetch keeps what was asked and answers when the test says so (`answer`), or at once with what is `next`. */
function fakeWin() {
  const asked: Asked[] = [], waiting: ((a: Answer) => void)[] = [];
  const win = {
    asked, next: null as Answer | null,
    fetch(url: string, init: { method?: string; body?: string; headers?: unknown } = {}) {
      asked.push({ url, method: init.method ?? "GET", body: init.body, headers: init.headers });
      const give = (a: Answer) => (a === "unreachable" ? Promise.reject(new TypeError("fetch failed")) : Promise.resolve({ ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.json ?? {} }));
      if (win.next) return give(win.next);
      return new Promise<Answer>((done) => waiting.push(done)).then(give);
    },
    /** Answers the oldest request that waits. */
    answer(a: Answer) { const done = waiting.shift(); assert.ok(done, "a request waits"); done(a); },
    waits: () => waiting.length,
  };
  return win;
}
/** Lets what was answered be taken in. */
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
const OK: Answer = { status: 200, json: { ok: true } };
/** A store with a list read in: a (not read), b (not read, asks something), c (read, asked and answered), d (read). */
function withList(extra: Record<string, unknown> = {}) {
  const win = fakeWin(), clock = { t: NOW }, store = new ReportStore(win, { now: () => clock.t });
  const reports = [rep("a", { at: NOW - 1 * MIN, read: false, marks: ["a", "said:1"] }), rep("b", { at: NOW - 2 * MIN, read: false, needs: "請回信", owed: true }),
    rep("c", { at: NOW - 3 * MIN, needs: "請付款", owed: false }), rep("d", { at: NOW - 4 * MIN })];
  store.take({ reports, more: true, unread: 2, ...extra });
  let drawn = 0;
  store.subscribe(() => drawn++);
  const of = (id: string) => store.snapshot().list.find((r: Line) => r.id === id);
  return { win, clock, store, reports, of, drawn: () => drawn };
}
const JSON_HEAD = { "content-type": "application/json" };

test("the store: a list read in is the snapshot; before that it is empty and not ready", () => {
  const store = new ReportStore(fakeWin());
  assert.deepEqual(store.snapshot(), { list: [], more: false, unread: 0, busy: {}, why: null, ready: false });
  const { store: s, reports } = withList();
  assert.deepEqual(s.snapshot().list, reports);
  assert.deepEqual({ more: s.snapshot().more, unread: s.snapshot().unread, ready: s.snapshot().ready }, { more: true, unread: 2, ready: true });
  // one store for one window
  const win = fakeWin();
  assert.equal(storeOf(win), storeOf(win));
  assert.notEqual(storeOf(win), storeOf(fakeWin()));
});

test("read: shown as read at once, and the office is told once, by what the report is marked with", async () => {
  const { win, store, of } = withList();
  const p = store.read(["a"]);
  assert.equal(of("a").read, true, "at once");
  assert.equal(store.snapshot().unread, 1);
  assert.deepEqual(win.asked, [{ url: "/api/read", method: "POST", body: JSON.stringify({ ids: ["a", "said:1"] }), headers: JSON_HEAD }]);
  win.answer(OK);
  assert.equal(await p, true);
  assert.equal(of("a").read, true);
  assert.equal(store.snapshot().unread, 1);
  assert.equal(store.snapshot().why, null);
  assert.equal(win.asked.length, 1, "once");
  // read already: nothing is sent; no marks: its id is what is sent
  assert.equal(await store.read(["a", "d", "nobody"]), false);
  assert.equal(win.asked.length, 1);
  const { win: w2, store: s2 } = withList({ reports: [rep("x", { read: false, marks: [] }), rep("y", { read: false, marks: undefined, at: NOW - 9 * MIN })], unread: 2 });
  w2.next = OK;
  await s2.read(["x", "y"]);
  assert.deepEqual(w2.asked.map((a) => [a.url, a.method, a.body]), [["/api/read", "POST", JSON.stringify({ ids: ["x", "y"] })]]);
  assert.equal(s2.snapshot().unread, 0);
});

test("readAll: every report of the list that is not read, in one request", async () => {
  const { win, store, of } = withList();
  const p = store.readAll();
  assert.deepEqual([of("a").read, of("b").read, store.snapshot().unread, store.busy("all")], [true, true, 0, true]);
  assert.deepEqual(win.asked, [{ url: "/api/read", method: "POST", body: JSON.stringify({ ids: ["a", "said:1", "b"] }), headers: JSON_HEAD }]);
  win.answer(OK);
  assert.equal(await p, true);
  assert.equal(win.asked.length, 1, "nothing else is not read: the list is not read again");
  assert.deepEqual([store.snapshot().unread, store.busy("all"), of("b").owed], [0, false, true]);
  // nothing not read: nothing sent
  assert.equal(await store.readAll(), false);
  assert.equal(win.asked.length, 1);
});

test("readAll: the office has others not read, earlier than the list: the list is read again, once", async () => {
  const { win, store } = withList({ unread: 5 });
  const p = store.readAll();
  assert.equal(store.snapshot().unread, 3);
  win.answer(OK);
  await settle();
  assert.deepEqual(win.asked.map((a) => [a.url, a.method, a.body]), [["/api/read", "POST", JSON.stringify({ ids: ["a", "said:1", "b"] })], ["/api/reports?limit=30", "GET", undefined]]);
  win.answer({ status: 200, json: { reports: [rep("a", { at: NOW - MIN }), rep("z", { at: NOW - 50 * MIN, read: false })], more: true, unread: 3 } });
  assert.equal(await p, true);
  assert.deepEqual(store.snapshot().list.map((r: Line) => r.id), ["a", "z"]);
  assert.equal(store.snapshot().unread, 3);
  assert.equal(win.asked.length, 2);
});

test("dealt and undo: what each sends, to the letter and once; the report changes once the office took it", async () => {
  const { win, store, of } = withList();
  const b = of("b"), p = store.dealt(b);
  assert.deepEqual([of("b").owed, of("b").read, store.busy(keyOf("dealt", b))], [true, false, true], "not before the office took it");
  assert.deepEqual(win.asked, [{ url: "/api/read", method: "POST", body: JSON.stringify({ ids: ["did:b", "b"] }), headers: JSON_HEAD }]);
  win.answer(OK);
  assert.equal(await p, true);
  assert.deepEqual([of("b").owed, of("b").read, of("b").needs, store.snapshot().unread, store.busy(keyOf("dealt", b))], [false, true, "請回信", 1, false]);
  assert.equal(win.asked.length, 1);

  const q = store.undo(of("b"));
  assert.equal(store.busy(keyOf("undo", b)), true);
  assert.deepEqual(win.asked[1], { url: "/api/read/undo", method: "POST", body: JSON.stringify({ ids: ["did:b"] }), headers: JSON_HEAD });
  win.answer(OK);
  assert.equal(await q, true);
  assert.deepEqual([of("b").owed, of("b").read, store.snapshot().unread, store.busy(keyOf("undo", b))], [true, true, 1, false]);
  assert.equal(win.asked.length, 2);
  assert.equal(keyOf("dealt", b), "dealt:b");
});

test("more: the page before the last report of the list, put after the others; whether there are earlier ones is as that page says", async () => {
  const { win, store, reports } = withList();
  const p = store.more();
  assert.equal(store.busy("more"), true);
  assert.deepEqual(win.asked, [{ url: `/api/reports?limit=30&before=${reports[3].at}`, method: "GET", body: undefined, headers: undefined }]);
  win.answer({ status: 200, json: { reports: [rep("e", { at: NOW - 5 * MIN }), rep("f", { at: NOW - 6 * MIN, read: false })], more: false, unread: 2 } });
  assert.equal(await p, true);
  assert.deepEqual(store.snapshot().list.map((r: Line) => r.id), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual([store.snapshot().more, store.busy("more"), store.snapshot().unread], [false, false, 2]);
  assert.equal(win.asked.length, 1);
  // the newest read again: the earlier page stays, and so does what it said of earlier ones
  store.take({ reports, more: true, unread: 2 });
  assert.equal(store.snapshot().list.length, 6);
  assert.equal(store.snapshot().more, false);
  // a report named: the page before that one
  win.next = { status: 200, json: { reports: [], more: false } };
  await store.more({ id: "q", at: 12345 });
  assert.equal(win.asked[1].url, "/api/reports?limit=30&before=12345");
  // an empty list has no page before it
  const none = new ReportStore(fakeWin());
  assert.equal(await none.more(), false);
});

test("more: reports the list has already are not there twice", async () => {
  const { win, store, of } = withList();
  win.next = { status: 200, json: { reports: [rep("d", { at: NOW - 4 * MIN, text: "更早那一頁的" }), rep("c", { at: NOW - 3 * MIN }), rep("e", { at: NOW - 5 * MIN }), rep("e", { at: NOW - 5 * MIN })], more: true } };
  assert.equal(await store.more(), true);
  assert.deepEqual(store.snapshot().list.map((r: Line) => r.id), ["a", "b", "c", "d", "e"]);
  assert.equal(of("d").text, "", "the newest reading of it is the one kept");
  // the same page read in again (pressed again after the list moved): still once each
  assert.equal(await store.more(of("d")), true);
  assert.deepEqual(store.snapshot().list.map((r: Line) => r.id), ["a", "b", "c", "d", "e"]);
});

test("pressed twice, sent once: while one is on its way it is busy and no other is taken; after, it is not busy", async () => {
  const { win, store, of } = withList();
  const b = of("b");
  // 標示已回覆
  const p1 = store.dealt(b), p2 = store.dealt(b);
  assert.equal(store.busy("dealt:b"), true);
  assert.equal(store.snapshot().busy["dealt:b"], true);
  assert.equal(win.asked.length, 1, "the second press asked nothing");
  assert.equal(await p2, false);
  win.answer(OK); await p1;
  assert.equal(store.busy("dealt:b"), false);
  assert.deepEqual(store.snapshot().busy, {});
  // 改回待回覆
  const u1 = store.undo(b), u2 = store.undo(b);
  assert.equal(store.busy("undo:b"), true);
  assert.equal(win.asked.length, 2, "the second press asked nothing");
  assert.equal(await u2, false);
  win.answer(OK); await u1;
  assert.equal(store.busy("undo:b"), false);
  assert.equal(win.asked.length, 2);
  // 更早的回報
  const m1 = store.more(), m2 = store.more();
  assert.equal(store.busy("more"), true);
  assert.equal(win.asked.length, 3, "the second press asked nothing");
  assert.equal(await m2, false);
  win.answer({ status: 200, json: { reports: [], more: false } }); await m1;
  assert.equal(store.busy("more"), false);
  assert.equal(win.asked.length, 3);
  // 全部已讀
  const a1 = store.readAll(), a2 = store.readAll();
  assert.equal(store.busy("all"), true);
  assert.equal(win.asked.length, 4, "the second press asked nothing");
  assert.equal(await a2, false);
  win.answer(OK); await a1;
  assert.equal(store.busy("all"), false);
  assert.equal(win.asked.length, 4);
  // one report opened twice in a row: told to the office once
  const { win: w, store: s } = withList();
  const r1 = s.read(["a"]), r2 = s.read(["a"]);
  assert.equal(s.busy("read:a"), true);
  assert.equal(w.asked.length, 1, "the second press asked nothing");
  assert.equal(await r2, false);
  w.answer(OK); await r1;
  assert.equal(s.busy("read:a"), false);
  assert.equal(w.asked.length, 1);
  assert.equal(w.waits(), 0);
});

test("not reached, 401, 500: as it was before the press, why is said in Chinese, and nothing is sent again by itself", async () => {
  const cases: [Answer, RegExp][] = [
    ["unreachable", /^連不到 Atrium，/],
    [{ status: 401, json: { error: "sign in first" } }, /^這個瀏覽器還沒有登入，/],
    [{ status: 500, json: { error: "disk is full" } }, /^辦公室沒有收下（disk is full），/],
  ];
  for (const [answer, begins] of cases) {
    const name = answer === "unreachable" ? answer : String(answer.status);
    const acts: [string, (s: InstanceType<typeof ReportStore>, of: (id: string) => Line) => Promise<boolean>, string, string][] = [
      ["read", (s) => s.read(["a"]), "read:a", "沒有標成已讀"], ["readAll", (s) => s.readAll(), "all", "沒有標成已讀"],
      ["dealt", (s, of) => s.dealt(of("b")), "dealt:b", "沒有標示成已回覆"], ["undo", (s, of) => s.undo(of("c")), "undo:c", "沒有改回待回覆"],
      ["more", (s) => s.more(), "more", "沒有讀到"],
    ];
    for (const [what, act, key, not] of acts) {
      const { win, store, of } = withList(), before = JSON.stringify({ list: store.snapshot().list, more: store.snapshot().more, unread: store.snapshot().unread });
      const p = act(store, of);
      win.answer(answer);
      assert.equal(await p, false, `${what} ${name}`);
      await settle();
      const now = store.snapshot();
      assert.equal(JSON.stringify({ list: now.list, more: now.more, unread: now.unread }), before, `${what} ${name}: as before the press`);
      assert.deepEqual(now.busy, {}, `${what} ${name}: can be pressed again`);
      assert.equal(now.why.key, key);
      assert.match(now.why.text, begins, `${what} ${name}`);
      assert.ok(now.why.text.includes(not), `${what} ${name}: ${now.why.text}`);
      assert.match(now.why.text, /\p{Script=Han}/u);
      assert.ok(!/\bhub\b/i.test(now.why.text));
      assert.equal(win.asked.length, 1, `${what} ${name}: not sent again by itself`);
      assert.equal(win.waits(), 0);
      // pressed again and taken: why is said no longer
      win.next = what === "more" ? { status: 200, json: { reports: [], more: false } } : OK;
      assert.equal(await act(store, of), true, `${what} ${name}: again`);
      assert.equal(store.snapshot().why, null);
      assert.equal(win.asked.length, 2);
    }
  }
  assert.equal(whyNot("dealt", 500, ""), "辦公室沒有收下（回了 500），沒有標示成已回覆。可以再按一次。");
  assert.equal(whyNot("read", 0), "連不到 Atrium，沒有標成已讀。連上後再按一次。");
  assert.match(whyNot("more", -1), /^Atrium 20 秒沒有回應，沒有讀到。/);
});

test("just marked as answered: a list that still says 待回覆 does not unmark it within the minute; after it, the office's word stands", async () => {
  const { win, clock, store, reports, of } = withList();
  win.next = OK;
  assert.equal(await store.dealt(of("b")), true);
  assert.equal(of("b").owed, false);
  const stale = { reports: reports.map((r) => ({ ...r })), more: true, unread: 1 };
  clock.t = NOW + 30_000;
  store.take(stale);
  assert.equal(of("b").owed, false, "30 s after: still answered");
  assert.equal(stale.reports[1].owed, true, "what the office gave is not written on");
  clock.t = NOW + DEALT_KEPT;
  store.take(stale);
  assert.equal(of("b").owed, false, "at the minute: still");
  clock.t = NOW + 61_000;
  store.take(stale);
  assert.equal(of("b").owed, true, "61 s after: as the office says");
  assert.equal(DEALT_KEPT, 60_000);

  // the other way round: put back to 待回覆, and a list that says answered does not undo that within the minute
  const o = withList();
  o.win.next = OK;
  assert.equal(await o.store.undo(o.of("c")), true);
  o.clock.t = NOW + 30_000;
  o.store.take({ reports: o.reports.map((r) => ({ ...r })), more: true, unread: 2 });
  assert.equal(o.of("c").owed, true);
  o.clock.t = NOW + 61_000;
  o.store.take({ reports: o.reports.map((r) => ({ ...r })), more: true, unread: 2 });
  assert.equal(o.of("c").owed, false);
  // a list that agrees is left as it is: the very reports the office gave
  const agree = o.reports.map((r) => ({ ...r }));
  o.store.take({ reports: agree, more: true, unread: 2 });
  assert.equal(o.of("c"), agree[2]);
});

test("a list that comes while a report is being marked read does not show it as not read, and the number is not counted twice", async () => {
  const { win, store, reports, of } = withList();
  const p = store.read(["a"]);
  store.take({ reports: reports.map((r) => ({ ...r })), more: true, unread: 2 });
  assert.deepEqual([of("a").read, store.snapshot().unread], [true, 1]);
  win.answer(OK); await p;
  assert.deepEqual([of("a").read, store.snapshot().unread], [true, 1]);
  // the office's next list has it read
  store.take({ reports: reports.map((r) => ({ ...r, read: r.id === "a" ? true : r.read })), more: true, unread: 1 });
  assert.deepEqual([of("a").read, store.snapshot().unread], [true, 1]);
});

test("whoever listens is told of each change, and no longer once it stops listening", async () => {
  const { win, store, drawn } = withList();
  const heard: number[] = [], stop = store.subscribe(() => heard.push(store.snapshot().unread));
  const before = store.snapshot();
  win.next = OK;
  await store.read(["a"]);
  assert.ok(drawn() >= 2);
  assert.deepEqual([...new Set(heard)], [1]);
  assert.notEqual(store.snapshot(), before);
  assert.ok(Object.isFrozen(store.snapshot()) && Object.isFrozen(store.snapshot().list));
  stop();
  const n = heard.length;
  await store.readAll();
  assert.equal(heard.length, n);
});

// ---- how the list is drawn (reports.js) ----

const CSS = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
type Snap = { list: Line[]; more: boolean; unread: number; busy: Record<string, boolean>; why: { key: string; text: string } | null; ready: boolean };
const snapOf = (list: Line[], more: Partial<Snap> = {}): Snap => ({ list, more: false, unread: list.filter((r) => !r.read).length, busy: {}, why: null, ready: true, ...more });
/**
 * The list drawn, the faces' addresses (a blob: each, made anew every run) cut to their beginning. What React puts before
 * the markup to have a picture fetched early (a link, when drawn to a string) is no part of the list and is left out.
 */
const draw = (snap: Snap | null, more: Record<string, unknown> = {}) =>
  renderToStaticMarkup(html`<${ReportsView} snap=${snap} state=${STATE} now=${NOW} ...${more} />`).replace(/blob:[^"]*/g, "blob:").replace(/^(<link rel="preload" as="image" href="blob:"\/>)+/, "");
const tagsOf = (markup: string) => [...markup.matchAll(/<([a-z][a-z0-9]*)/g)].map((m) => m[1]);
const wordsOf = (markup: string) => markup.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
/** One line as it is drawn: its dot (not read, or read), the face, who, the sentence, and what follows it. */
const line = (id: string, { unread = false, name = "Ann", office = "Shop", ago = "5m", at = NOW - 5 * MIN, said = "", after = "", on = false, state = "待命", ring = "idle" } = {}) =>
  `<button type="button" class="report${on ? " on" : ""}${unread ? " unread" : ""}" data-id="${id}"${on ? ' aria-current="true"' : ""}>`
  + (unread ? '<span class="report-dot" role="img" aria-label="未讀"></span>' : '<span class="report-dot read"></span>')
  + `<div class="av s-${ring}" role="img" aria-label="${state}"><img src="blob:" alt="" draggable="false"/></div>`
  + `<span class="report-who"><span class="nm">${name}</span><span class="ro">${office}</span><span class="ro ago" data-at="${at}">${ago}</span></span>`
  + `<span class="report-txt">${said}</span>${after}</button>`;
const HEAD = '<div class="sec report-head"><span>回報</span></div>';

test("drawn: before a list was read, nothing; no report at all, the sentence that says where answers are", () => {
  assert.equal(draw(null), "");
  assert.equal(draw({ ...snapOf([]), ready: false }), "");
  assert.equal(draw(snapOf([])), `<div class="reports">${HEAD}<div class="report-none">還沒有回報。例行工作跑完的結果會出現在這裡；同事回答你的話在前台。</div></div>`);
  assert.equal(NONE, "還沒有回報。例行工作跑完的結果會出現在這裡；同事回答你的話在前台。");
});

test("drawn: reports that ask nothing, all read: the head and a button a line, newest first", () => {
  const list = [rep("a", { gist: "三封新信" }), rep("b", { at: NOW - 3 * 60 * MIN, text: "今天沒有新訂單。", tags: ["Shop", "訂單"] }), rep("c", { at: NOW - 2 * 1440 * MIN, role: "desk", office: "Main", name: "Dana" })];
  assert.equal(draw(snapOf(list)), `<div class="reports">${HEAD}`
    + line("a", { said: "三封新信" })
    + line("b", { said: "今天沒有新訂單。", ago: "3h", at: NOW - 3 * 60 * MIN, after: '<span class="report-tags"><span class="tag">#Shop</span><span class="tag">#訂單</span></span>' })
    + line("c", { said: "結束了，沒有留下回報", ago: "2d", at: NOW - 2 * 1440 * MIN, name: "Dana", office: "前台" })
    + "</div>");
});

test("drawn: reports that still ask something stand first, in 待回覆, each with ✓ 標示已回覆; one answered stands with the rest", () => {
  const list = [rep("a", { gist: "一般的" }), rep("b", { gist: "客人來信", needs: "請回信給客人", owed: true }), rep("c", { gist: "已經付了", needs: "請付款", owed: false }), rep("d", { gist: "帳單到了", needs: "請看帳單", owed: true })];
  const owed = (id: string, said: string, needs: string, off = false) => `<div class="report-owedrow">${line(id, { said, after: `<span class="report-txt do">要你做：${needs}</span>` })}<button type="button" class="btn sm"${off ? ' disabled=""' : ""}>✓ 標示已回覆</button></div>`;
  const head = '<section class="report-owed" aria-label="待回覆"><div class="report-owed-h"><span>待回覆</span><span class="n">2</span></div>';
  assert.equal(draw(snapOf(list)), `<div class="reports">${HEAD}${head}${owed("b", "客人來信", "請回信給客人")}${owed("d", "帳單到了", "請看帳單")}</section>${line("a", { said: "一般的" })}${line("c", { said: "已經付了" })}</div>`);
  // the one on its way cannot be pressed again; the other can
  assert.equal(draw(snapOf(list, { busy: { "dealt:b": true } })), `<div class="reports">${HEAD}${head}${owed("b", "客人來信", "請回信給客人", true)}${owed("d", "帳單到了", "請看帳單")}</section>${line("a", { said: "一般的" })}${line("c", { said: "已經付了" })}</div>`);
  assert.equal(doText("x"), "要你做：x");
});

test("drawn: reports not read: N 新 and 全部已讀 in the head, a dot named 未讀 on each; a run that went wrong says what it came to first", () => {
  const list = [rep("a", { gist: "三封新信", read: false }), rep("b", { read: false, trouble: { kind: "failed", officeLabel: "Shop" } }), rep("c", { gist: "看過的" })];
  const head = (n: number, off = false) => `<div class="sec report-head"><span>回報</span><span class="report-new">${n} 新</span><button type="button" class="btn sm report-all"${off ? ' disabled=""' : ""}>全部已讀</button></div>`;
  const lines = line("a", { said: "三封新信", unread: true }) + line("b", { said: '<span class="st bad">執行失敗</span> 它沒做完、也沒說原因就結束了（沒有回報或逾時）。', unread: true }) + line("c", { said: "看過的" });
  assert.equal(draw(snapOf(list)), `<div class="reports">${head(2)}${lines}</div>`);
  // the number is the office's (it counts earlier ones too), not the list's
  assert.equal(draw(snapOf(list, { unread: 7, busy: { all: true } })), `<div class="reports">${head(7, true)}${lines}</div>`);
  assert.equal(newText(3), "3 新");
  // the one that is open is marked; someone on the floor has the ring of what they do now, and the face is named by it
  const people = new Map([["e1", { id: "e1", seed: 7, state: "working" }]]);
  assert.equal(draw(snapOf([list[2]]), { current: "c", people }), `<div class="reports">${HEAD}${line("c", { said: "看過的", on: true, state: "工作中", ring: "working" })}</div>`);
  assert.equal(draw(snapOf([list[2]]), { people, states: new Map([["e1", { key: "trouble", word: "出問題" }]]) }), `<div class="reports">${HEAD}${line("c", { said: "看過的", state: "出問題", ring: "trouble" })}</div>`);
});

test("drawn: earlier ones to read: 更早的回報 after the lines; not read in, why is said under it", () => {
  const list = [rep("a", { gist: "三封新信" })], more = '<button type="button" class="btn report-more">更早的回報</button>';
  assert.equal(draw(snapOf(list, { more: true })), `<div class="reports">${HEAD}${line("a", { said: "三封新信" })}${more}</div>`);
  assert.equal(draw(snapOf(list, { more: true, busy: { more: true } })), `<div class="reports">${HEAD}${line("a", { said: "三封新信" })}<button type="button" class="btn report-more" disabled="">更早的回報</button></div>`);
  const why = whyNot("more", 0);
  assert.equal(draw(snapOf(list, { more: true, why: { key: "more", text: why } })),
    `<div class="reports">${HEAD}${line("a", { said: "三封新信" })}${more}<div class="report-why" role="alert">讀不到更早的回報：${why}</div></div>`);
  assert.equal(why, "連不到 Atrium，沒有讀到。連上後再按一次。", "which is said once, before it");
  // why one was not marked as answered is said in its own line of 待回覆, after its button
  const asks = [rep("b", { gist: "客人來信", needs: "請回信", owed: true })], notDealt = whyNot("dealt", 0);
  assert.equal(draw(snapOf(asks, { why: { key: "dealt:b", text: notDealt } })), `<div class="reports">${HEAD}<section class="report-owed" aria-label="待回覆"><div class="report-owed-h"><span>待回覆</span><span class="n">1</span></div>`
    + `<div class="report-owedrow">${line("b", { said: "客人來信", after: '<span class="report-txt do">要你做：請回信</span>' })}<button type="button" class="btn sm">✓ 標示已回覆</button><div class="report-why" role="alert">${notDealt}</div></div></section></div>`);
  // why something else was not done (全部已讀; a report that is in no line of 待回覆) is said under the head
  const other = whyNot("dealt", 500, "");
  assert.equal(draw(snapOf(list, { why: { key: "dealt:a", text: other } })), `<div class="reports">${HEAD}<div class="report-why" role="alert">${other}</div>${line("a", { said: "三封新信" })}</div>`);
});

test("drawn: the awkward words are text in the sentence, in what is asked and in the tags: every character there, no element of theirs", () => {
  for (const s of SAMPLES) {
    const name = s.slice(0, 12);
    const markup = draw(snapOf([rep("a", { gist: s, needs: s, owed: true, tags: [s], read: false }), rep("b", { text: s, tags: [s, "別的"] })]));
    assert.doesNotMatch(markup, /<(b|a|script)[\s>/]/i, name);
    assert.deepEqual([...new Set(tagsOf(markup))].sort(), ["button", "div", "img", "section", "span"], `${name}: the page's own elements and no other`);
    // The only pictures are the two faces, each the page's own (a blob: address).
    assert.deepEqual(markup.match(/<img [^>]*>/g), Array(2).fill('<img src="blob:" alt="" draggable="false"/>'), name);
    const words = wordsOf(markup);
    // the sentence of a, what it asks, its tag; the text of b, its tag
    assert.equal(words.split(s).length - 1, 5, `${name}: to the letter, five times`);
    assert.ok(words.includes(`要你做：${s}`) && words.includes(`#${s}`), name);
  }
  // long words wrap where they stand and do not make the column wider
  assert.match(CSS, /\n\.report-txt \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere; \}/);
  assert.match(CSS, /\.report-tags \.tag \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/);
  assert.match(CSS, /\n\.report \{[^}]*grid-template-columns: 8px auto minmax\(0, 1fr\);[^}]*min-width: 0;/);
});

test("the same list drawn again draws no line again; one report read, that line alone", () => {
  assert.equal((ReportRow as any).compare, sameReport, "a line is drawn again only when sameReport says it is another");
  const { type: Row, compare } = ReportRow as any;
  const on = { open() {} }, people = new Map([["e1", { id: "e1", seed: 7, state: "idle" }]]);
  const make = () => [rep("a", { gist: "三封新信", read: false }), rep("b", { gist: "客人來信", needs: "請回信", owed: true, read: false }), rep("c", { text: "內文" }), rep("d", { trouble: { kind: "failed", officeLabel: "Shop" } })];
  const given = (list: Line[], more: Record<string, unknown> = {}) => list.map((r) => reportProps(r, { people, state: STATE, current: null, on, now: NOW, ...more }));
  /**
   * The lines drawn when the list given before (`was`) is given so now, counted as React counts them for a memo component:
   * a line of a key it has is drawn (its function called, here too) unless compare(what it had, what it has) holds.
   */
  let renders = 0;
  const again = (was: any[], now: any[]) => now.filter((n) => { const w = was.find((x) => x.r.id === n.r.id); if (w && compare(w, n)) return false; Row(n); renders++; return !!w; }).map((n) => n.r.id);
  const first = given(make());
  assert.deepEqual(again(first, first), []);
  assert.equal(renders, 0, "the same list a second time: no line's function is called");
  // the office read again: other objects, the same in them; and a later time
  const second = given(make(), { now: NOW + 10 * MIN, people: new Map([["e1", { id: "e1", seed: 7, state: "idle" }]]) });
  assert.ok(second.every((n, i) => n.r !== first[i].r && n.who !== first[i].who), "made anew");
  assert.deepEqual(again(first, second), []);
  assert.equal(renders, 0, "nor when the office is read again and says the same, ten minutes on");
  // one report read: that line, alone
  const read = make(); read[0] = { ...read[0], read: true };
  assert.deepEqual(again(first, given(read)), ["a"]);
  assert.equal(renders, 1);
  // marked as answered, its words changed, the one opened, its person at work: each its own line
  const dealt = make(); dealt[1] = { ...dealt[1], owed: false, read: true };
  assert.deepEqual(again(first, given(dealt)), ["b"]);
  const said = make(); said[2] = { ...said[2], text: "內文改了" };
  assert.deepEqual(again(first, given(said)), ["c"]);
  assert.deepEqual(again(first, given(make(), { current: "d" })), ["d"]);
  assert.deepEqual(again(first, given(make(), { people: new Map([["e1", { id: "e1", seed: 7, state: "working" }]]) })), ["a", "b", "c", "d"], "all four are of the one person");
  // a report more: the others are not drawn again
  renders = 0;
  assert.deepEqual(again(first, given([rep("n", { at: NOW }), ...make()])), []);
  assert.equal(renders, 1, "the new line, drawn once");
  // drawn whole twice, the list is the same to the character
  assert.equal(draw(snapOf(make())), draw(snapOf(make())));
});

test("what can be pressed in the list is 44px tall at least, and the page's own colours are used", () => {
  assert.match(readFileSync(new URL("../src/hub/ui/theme.css", import.meta.url), "utf8"), /--tap: 44px/);
  for (const rule of [/\n\.report \{[^}]*min-height: var\(--tap\);/, /\n\.report-head \.btn \{[^}]*min-height: var\(--tap\);/, /\.report-owedrow > \.btn \{[^}]*min-height: var\(--tap\); \}/, /\n\.report-more \{[^}]*min-height: var\(--tap\);/]) assert.match(CSS, rule);
  // every button the list draws is one of those four
  const markup = draw(snapOf([rep("a", { read: false }), rep("b", { needs: "x", owed: true })], { more: true }));
  const buttons = (markup.match(/<button [^>]*class="([^"]*)"/g) ?? []).map((b) => /class="([^"]*)"/.exec(b)![1].split(" "));
  assert.equal(buttons.length, 5);
  for (const c of buttons) assert.ok(c.includes("report") || c.includes("report-all") || c.includes("report-more") || (c.includes("btn") && c.includes("sm")), c.join(" "));
  // the rules this part adds all begin with .report, and name no colour of their own
  const mine = CSS.slice(CSS.indexOf("/* 回報 (reports.js)"));
  for (const l of mine.split("\n").slice(1).filter(Boolean)) assert.match(l, /^\.reports? ?|^\.report[-.: ]/, l);
  assert.doesNotMatch(mine, /#[0-9a-f]{3,8}\b/i);
});

// ---- one report, opened (report.js) ----

const opened = (r: Line | null, more: Record<string, unknown> = {}) =>
  renderToStaticMarkup(html`<${ReportView} r=${r} state=${STATE} now=${NOW} ...${more} />`).replace(/blob:[^"]*/g, "blob:").replace(/^(<link rel="preload" as="image" href="blob:"\/>)+/, "");
const CLOSE_BTN = '<button type="button" class="btn sm">關閉</button>';
/** The head of an opened report: the face, who, the role, how long ago, 找他 when they are on the floor, 關閉, the office, the whole time. */
const headOf = ({ name = "Ann", role = "例行工作", office = "Shop", at = NOW - 5 * MIN, find = false, ring = "idle", state = "待命" } = {}) =>
  `<div class="who-head report-open"><div class="av s-${ring}" role="img" aria-label="${state}"><img src="blob:" alt="" draggable="false"/></div>`
  + `<div class="nm"><span>${name}</span><span class="chip c-dim">${role}</span><span class="ro ago" data-at="${at}">5m</span></div>`
  + `<div class="btns">${find ? '<button type="button" class="btn sm"><svg[^>]*>.*?</svg><span>找他</span></button>' : ""}${CLOSE_BTN}</div>`
  + `<div class="meta">${office}</div><div class="meta">${wholeTime(at)}</div></div>`;
const BODY = '<div class="col-body report-full" role="group" aria-label="回報內容">';

test("opened: who said it and when, its tags and its text as written; no 找他 for someone who left; a report gone from the list says so", () => {
  const r = rep("a", { text: "今天沒有新訂單。\n\n明天再看。", tags: ["Shop", "訂單"] });
  assert.equal(opened(r), `${headOf()}${BODY}<div class="report-tags"><span class="tag">#Shop</span><span class="tag">#訂單</span></div><div class="md"><p>今天沒有新訂單。</p><p>明天再看。</p></div></div>`);
  assert.match(wholeTime(NOW), /^2026\/12\/23 \d\d:00:00$/);
  // on the floor: 找他, and the face as they are now
  const who = { id: "e1", seed: 7, state: "working" };
  assert.match(opened(rep("a", { text: "好了" }), { who }), new RegExp(`^${headOf({ find: true, ring: "working", state: "工作中" }).replace(/[()|]/g, "\\$&")}`));
  assert.doesNotMatch(opened(r), /找他/);
  // who said it: the front desk, whoever holds a post, an office's manager (not the English word)
  assert.ok(opened(rep("a", { role: "desk", office: "Main", run: undefined })).startsWith(headOf({ role: "前台", office: "前台" })));
  assert.ok(opened(rep("a", { run: undefined, officeId: "post", office: "LINE" })).startsWith(headOf({ role: "值班", office: "LINE" })));
  assert.ok(opened(rep("a", { run: undefined })).startsWith(headOf({ role: "負責人" })));
  assert.doesNotMatch(opened(rep("a", { run: undefined })), /lead/i);
  // nothing said, nothing wrong
  assert.equal(opened(rep("a")), `${headOf()}${BODY}<div class="report-none">結束了，沒有留下回報。</div></div>`);
  assert.equal(NO_TEXT, "結束了，沒有留下回報。");
  // not in the list any more
  assert.equal(opened(null), `<div class="who-head plain report-open"><div class="meta">這則回報不在最近的清單裡了</div>${CLOSE_BTN}</div>`);
  assert.equal(NOT_HERE, "這則回報不在最近的清單裡了");
});

test("opened: what went wrong is three sentences before the text; with no text, no line says it left none", () => {
  const bad = '<div class="report-block bad" role="group" aria-label="出錯"><div class="h st bad">沒能派出去</div><div class="note bad">「Shop」沒有主管，排程交不出去。</div><div class="note">先替「Shop」雇一位主管，再手動執行一次。</div></div>';
  assert.equal(opened(rep("a", { trouble: { kind: "not_given", officeLabel: "Shop", notGiven: { kind: "no-manager" } } })), `${headOf()}${BODY}${bad}</div>`);
  const failed = opened(rep("a", { text: "做到一半", trouble: { kind: "failed", officeLabel: "Shop" } }));
  assert.ok(failed.endsWith('<div class="report-block bad" role="group" aria-label="出錯"><div class="h st bad">執行失敗</div><div class="note bad">它沒做完、也沒說原因就結束了（沒有回報或逾時）。</div><div class="note">到設定的例行工作，可以按「立刻執行」再試一次。</div></div><div class="md"><p>做到一半</p></div></div>'));
});

test("opened: what it asks of the user is a part of its own, 待回覆 with ✓ 標示已回覆 or 已回覆 with 改回待回覆; on its way the button is off; why it was not taken is said under it", () => {
  const part = (owed: boolean, off = false, why = "") => `<div class="report-block${owed ? " owed" : ""}" role="group" aria-label="${owed ? "待回覆" : "已回覆"}"><div class="h">${owed ? "待回覆" : "已回覆"}</div><div class="note">請回信給客人</div>`
    + `<div class="line"><button type="button" class="btn sm${owed ? " primary" : ""}"${off ? ' disabled=""' : ""}>${owed ? "✓ 標示已回覆" : "改回待回覆"}</button></div>${why ? `<div class="report-why" role="alert">${why}</div>` : ""}</div>`;
  const waits = rep("b", { needs: "請回信給客人", owed: true, text: "客人來信" }), done = { ...waits, owed: false };
  assert.equal(opened(waits), `${headOf()}${BODY}${part(true)}<div class="md"><p>客人來信</p></div></div>`);
  assert.equal(opened(done), `${headOf()}${BODY}${part(false)}<div class="md"><p>客人來信</p></div></div>`);
  assert.ok(opened(waits, { busy: { "dealt:b": true } }).includes(part(true, true)));
  assert.ok(opened(done, { busy: { "undo:b": true } }).includes(part(false, true)));
  assert.ok(opened(waits, { busy: { "undo:b": true, "dealt:x": true } }).includes(part(true)), "another's, or the other button's, does not turn this one off");
  const why = whyNot("dealt", 0);
  assert.ok(opened(waits, { why: { key: "dealt:b", text: why } }).includes(part(true, false, why)));
  assert.ok(opened(done, { why: { key: "undo:b", text: whyNot("undo", 500, "") } }).includes(part(false, false, "辦公室沒有收下（回了 500），沒有改回待回覆。可以再按一次。")));
  assert.ok(!opened(waits, { why: { key: "all", text: why } }).includes('role="alert"'), "why something else was not done is not said here");
  // the order: tags, what went wrong, what is asked, the text, the documents
  const all = opened(rep("c", { tags: ["信箱"], trouble: { kind: "failed", officeLabel: "Shop" }, needs: "請看", owed: true, text: "內文", docs: [{ root: "~/docs", path: "Shop/a.md" }] }));
  const at = ['class="report-tags"', 'aria-label="出錯"', 'aria-label="待回覆"', 'class="md"', 'class="doc-cards"'].map((x) => all.indexOf(x));
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), at.join());
  assert.match(all, /<button type="button" class="doc-card" aria-label="打開文件 a\.md">/);
});

test("opened: the awkward words are text, in what is asked and in the text; the only link is an address that begins with http, opened in a tab of its own", () => {
  for (const s of SAMPLES) {
    const markup = opened(rep("a", { needs: s, owed: true, text: s, tags: [s] }));
    assert.doesNotMatch(markup, /<(b|script|a)[\s>/]/i, s.slice(0, 12));
    assert.deepEqual(markup.match(/<img [^>]*>/g), ['<img src="blob:" alt="" draggable="false"/>'], "the face and no other picture");
    const words = wordsOf(markup);
    assert.ok(words.includes(s), `what is asked, to the letter: ${s.slice(0, 12)}`);
    // The text is written out by md.js (a line end is a break, an empty line a paragraph's end): each line's words are there
    // three times over, in what is asked, in the text and in the tag.
    for (const l of s.split("\n").map((x) => x.trim()).filter(Boolean)) assert.equal(words.split(l).length - 1, 3, l.slice(0, 12));
  }
  // md.js makes a link of [words](address) only when the address begins with http: any other is left as written.
  const linked = opened(rep("a", { text: "看 [說明](https://example.com/a?b=1) 和 [別的](javascript:void) 還有 [x](y)" }));
  assert.ok(wordsOf(linked).includes("[別的](javascript:void) 還有 [x](y)"));
  assert.deepEqual(linked.match(/<a [^>]*>/g), ['<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">']);
  assert.match(CSS, /\n\.report-block \.h \{[^}]*\} \.report-block \.note \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere; \}/);
  for (const rule of [/\.report-open \.btn \{ min-height: var\(--tap\); \}/, /\.report-block \.btn \{ min-height: var\(--tap\); \}/]) assert.match(CSS, rule);
});

test("take: once earlier pages were read in, the reports that newer ones push out of the newest thirty stay in the list; with no earlier page read in, the list is the newest thirty as before", async () => {
  const at = (n: number) => NOW - n * MIN, ids = (s: InstanceType<typeof ReportStore>) => s.snapshot().list.map((r: Line) => r.id);
  // 35 reports, r35 the newest: the office gives the newest 30 (r35…r6), then the 5 before them.
  const all = Array.from({ length: 35 }, (_, i) => rep(`r${35 - i}`, { at: at(i + 1) })), newest = all.slice(0, 30), earlier = all.slice(30);
  const win = fakeWin(), store = new ReportStore(win, { now: () => NOW });
  store.take({ reports: newest, more: true, unread: 0 });
  win.next = { status: 200, json: { reports: earlier, more: false } };
  assert.equal(await store.more(), true);
  assert.equal(ids(store).length, 35);
  const whole = (s: InstanceType<typeof ReportStore>, n: number, what: string) => {
    const list = s.snapshot().list;
    assert.equal(list.length, n, what);
    assert.equal(new Set(list.map((r: Line) => r.id)).size, n, `${what}: none twice`);
    assert.deepEqual(list.map((r: Line) => r.at), list.map((r: Line) => r.at).sort((x: number, y: number) => y - x), `${what}: newest first`);
  };
  // One new report: the office's newest 30 are n1 and r35…r7. r6, which was the 30th, is still in the list, 31st now.
  const n1 = rep("n1", { at: at(0), read: false });
  store.take({ reports: [n1, ...newest.slice(0, 29)], more: true, unread: 1 });
  whole(store, 36, "one new");
  assert.deepEqual(ids(store).slice(0, 2), ["n1", "r35"]);
  assert.equal(ids(store)[30], "r6", "the one pushed out is where it was, one further down");
  assert.deepEqual(ids(store).slice(31), ["r5", "r4", "r3", "r2", "r1"]);
  assert.equal(store.snapshot().more, false, "what the last page read in said of earlier ones still holds");
  // Three more at once: r7, r8 and r9 are pushed out, and stay.
  const three = [rep("n4", { at: at(-3) }), rep("n3", { at: at(-2) }), rep("n2", { at: at(-1) })];
  store.take({ reports: [...three, n1, ...newest.slice(0, 26)], more: true, unread: 1 });
  whole(store, 39, "three more");
  assert.deepEqual(ids(store).slice(0, 5), ["n4", "n3", "n2", "n1", "r35"]);
  for (const id of ["r9", "r8", "r7", "r6", "r1"]) assert.ok(ids(store).includes(id), id);
  // The same thirty read again (nothing new): nothing more, nothing less.
  store.take({ reports: [...three, n1, ...newest.slice(0, 26)], more: true, unread: 1 });
  whole(store, 39, "read again");
  // One that was pushed out is marked read: it is the kept one that is marked, and it stays so when the newest are read again.
  const r7 = { ...all.find((r) => r.id === "r7")!, read: false };
  const mwin = fakeWin(), marked = new ReportStore(mwin, { now: () => NOW });
  marked.take({ reports: newest.map((r) => (r.id === "r7" ? r7 : r)), more: true, unread: 1 });
  mwin.next = { status: 200, json: { reports: earlier, more: false } };
  await marked.more();
  marked.take({ reports: [...three, n1, ...newest.slice(0, 26)], more: true, unread: 2 });
  assert.equal(marked.snapshot().list.find((r: Line) => r.id === "r7")!.read, false);
  mwin.next = { status: 200, json: {} };
  assert.equal(await marked.read(["r7"]), true);
  marked.take({ reports: [...three, n1, ...newest.slice(0, 26)], more: true, unread: 1 });
  assert.equal(marked.snapshot().list.find((r: Line) => r.id === "r7")!.read, true, "still read");
  // A report the office has no more (it is not in the newest thirty, and is newer than the last of them) is not kept: it was not pushed out, it is gone.
  store.take({ reports: [...three, n1, ...newest.slice(1, 27)], more: true, unread: 1 });
  assert.ok(!ids(store).includes("r35"), "gone from the office, gone from the list");
  whole(store, 38, "one gone");
  // The office has none at all: none of the newest is kept.
  store.take({ reports: [], more: false, unread: 0 });
  assert.ok(!ids(store).includes("n4") && !ids(store).includes("r20"));

  // No earlier page read in: the newest thirty, and the thirtieth goes when a new one comes (更早的回報 has it).
  const plain = new ReportStore(fakeWin(), { now: () => NOW });
  plain.take({ reports: newest, more: true, unread: 0 });
  plain.take({ reports: [n1, ...newest.slice(0, 29)], more: true, unread: 1 });
  whole(plain, 30, "no earlier page");
  assert.ok(!ids(plain).includes("r6"));
  assert.equal(plain.snapshot().more, true);
});

test("take, the reader down the list (keep): the report a new one pushes out of the newest thirty stays though no earlier page was read in, and 更早的回報 is as it was; with thirty and none earlier, there is still none earlier", () => {
  const at = (n: number) => NOW - n * MIN, ids = (s: InstanceType<typeof ReportStore>) => s.snapshot().list.map((r: Line) => r.id);
  const newest = Array.from({ length: 30 }, (_, i) => rep(`r${30 - i}`, { at: at(i + 1) })), n1 = rep("n1", { at: at(0) }), n2 = rep("n2", { at: at(-1) });
  const store = new ReportStore(fakeWin(), { now: () => NOW });
  store.take({ reports: newest, more: true, unread: 0 }, { keep: true });
  assert.equal(ids(store).length, 30);
  store.take({ reports: [n1, ...newest.slice(0, 29)], more: true, unread: 0 }, { keep: true });
  assert.deepEqual([ids(store).length, ids(store)[0], ids(store).at(-1), store.snapshot().more], [31, "n1", "r1", true]);
  // The reader back at the top (not kept any more): what was kept stays, and the list goes on as one whose earlier page was read in.
  store.take({ reports: [n2, n1, ...newest.slice(0, 28)], more: true, unread: 0 });
  assert.deepEqual([ids(store).length, ids(store)[0], ids(store).at(-1)], [32, "n2", "r1"]);
  assert.equal(new Set(ids(store)).size, 32);
  // Exactly thirty and none earlier: the one pushed out is the only earlier one, and it is in the list.
  const all = new ReportStore(fakeWin(), { now: () => NOW });
  all.take({ reports: newest, more: false, unread: 0 });
  all.take({ reports: [n1, ...newest.slice(0, 29)], more: true, unread: 0 }, { keep: true });
  assert.deepEqual([ids(all).length, all.snapshot().more], [31, false]);
});
