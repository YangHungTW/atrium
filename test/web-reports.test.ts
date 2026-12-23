// How /app2 reads the reports (src/hub/web/report-model.js): the list with its earlier pages, its two parts, how many
// are not read, what one line says and in which order it looks for its one sentence, who said it, what went wrong in a
// routine's run (in the old page's own words: ui/duties.js and i18n.js), and what a line is drawn from. Nothing is
// drawn here and no browser is used. A report's words come back to the letter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore a page module, plain JavaScript
import { PAGE, NO_WORD, TRY_AGAIN, listOf, partsOf, countsOf, since, rowOf, roleOf, troubleOf, drawnOf } from "../src/hub/web/report-model.js";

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
