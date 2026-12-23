// The front desk's conversation on /app2 as it is worked out (src/hub/web/front-model.js), asked directly:
// its rows are the old page's own (ui/talk.js), row for row; what became of a thing said; 現況's lines;
// where the conversation rests once drawn again (the old page's o6 and o7, as numbers); which answers to
// an earlier request are news; and that words of several lines, in brackets of both kinds, or 2,000
// characters with no space come through every one of them as they were written. Nothing is drawn there.
// Then what an answer says, drawn in node from the very file the page is served (src/hub/web/md.js): Markdown
// by the old page's rules, element for element; nothing written becomes markup; and why there is no report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { createElement } from "../src/hub/web/lib.js";
import { Md, Answer, missingWhy } from "../src/hub/web/md.js";
import { conversation, fold } from "../src/hub/ui/talk.js";
import { talkOf, sentStateOf, nowLines, landing, fromEnd, newsOf, inSight, keptNews, newsText, REST, SHOWN, NEWS_MOST } from "../src/hub/web/front-model.js";

const OWN = "# Request from the user\n";
const task = (id: string, x: object) => ({ id, title: id, createdBy: "user", status: "done", assigneeId: "dana", assigneeName: "Dana", assigneeRole: "desk", officeId: "main", createdAt: 1, updatedAt: 2, summary: "好", ...x });
const state = (tasks: object[], more: object = {}) => ({ tasks, employees: [{ id: "dana", name: "Dana", role: "desk" }, { id: "kai", name: "Kai", role: "manager", officeId: "shop" }], offices: [{ id: "main", name: "Main" }, { id: "shop", name: "店" }], ...more });
const keys = (rows: any[]) => rows.map((p) => p.key);

/** The words that are hard to keep: several lines with an empty one and no line end, brackets of both kinds, and a long run with no space. */
const LINES = "第一行\n第二行\n\n第四行\n第五行\n第六行\n第七行\n第八行沒有換行";
const SQUARE = "[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]";
const ANGLE = "<b>粗體</b> 和 <img src=x>，還有 a < b > c";
const LONG = "長".repeat(2000);
const SAMPLES = [LINES, SQUARE, ANGLE, LONG];

/** A desk at work on two things: the first passed on to a lead, whose work came back twice; the second answered; a question open. */
function busy() {
  return state([
    task("q1", { body: `${OWN}修登入`, createdAt: 10, updatedAt: 20, summary: "已轉給店的團隊" }),
    task("lead", { body: "# Request from the user (through the front desk)\n修登入", createdAt: 15, updatedAt: 30, assigneeId: "kai", assigneeName: "Kai", assigneeRole: "manager", officeId: "shop", summary: "交給 Bo" }),
    task("w", { createdBy: "kai", forTask: "lead", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", officeId: "shop", createdAt: 31, updatedAt: 40 }),
    task("f1", { createdBy: "hub", forTask: "q1", createdAt: 41, updatedAt: 50, summary: "還在查" }),
    task("q2", { body: `${OWN}另一件`, createdAt: 60, updatedAt: 70, summary: "另一件好了" }),
    task("f2", { createdBy: "hub", forTask: "q1", createdAt: 80, updatedAt: 90, summary: "修好了，到待辦合併" }),
    task("q3", { body: `${OWN}第三件`, createdAt: 100, updatedAt: 100, status: "running", summary: undefined }),
  ], { questions: [{ id: "ask1", employeeId: "kai", text: "要不要區分大小寫？", options: ["要", "不要"], createdAt: 95 }] });
}

test("talkOf: the rows are the old page's own, key for key and in its order, with every way it is asked", () => {
  const s = busy();
  for (const opts of [{}, { shown: 1 }, { shown: 2 }, { office: "shop" }, { office: "main" }, { open: new Set(["q1"]) }, { keep: (p: any) => p.t.id === "f1" }] as any[]) {
    const mine = talkOf(s, opts), theirs = conversation(s, { office: opts.office ?? null, shown: opts.shown ?? 30 });
    assert.deepEqual(keys(mine.pieces), keys(theirs.pieces), JSON.stringify(Object.keys(opts)));
    assert.deepEqual(mine.rows, fold(theirs.pieces, { open: opts.open ?? new Set(), keep: opts.keep ?? (() => false) }), "each row the very same, whatever it carries");
    assert.deepEqual([mine.more, mine.offices], [theirs.more, theirs.offices]);
  }
  const all = talkOf(s);
  assert.ok(keys(all.rows).includes("question:ask1"), "an open question is in the conversation");
  assert.equal(keys(all.rows).at(-1), "going:q3", "who is at work stands last");
  assert.deepEqual(keys(all.rows).filter((k) => k.startsWith("asked:")), ["asked:q1", "asked:q2", "asked:q3"], "in the order the user said them");
  assert.equal(SHOWN, 30);
  // Nothing read yet, or a state with nothing in it: no rows, and no error.
  assert.deepEqual(talkOf(null).rows, []);
  assert.deepEqual(talkOf({}).rows, []);
});

test("talkOf: two things said one right after the other, nothing between them, are a row each, in their order", () => {
  const rows = talkOf(state([task("a", { body: `${OWN}第一句`, createdAt: 1, updatedAt: 1, status: "running", summary: undefined }), task("b", { body: `${OWN}第二句`, createdAt: 2, updatedAt: 2, status: "queued", summary: undefined })])).rows;
  assert.deepEqual(keys(rows).filter((k) => k.startsWith("asked:")), ["asked:a", "asked:b"]);
  assert.deepEqual(rows.filter((p: any) => p.kind === "asked").map((p: any) => [p.text, sentStateOf(p.t)]), [["第一句", "處理中…"], ["第二句", "排隊中"]]);
});

test("what was written comes through as written: several lines, square brackets, angle brackets, 2,000 characters with no space", () => {
  for (const words of SAMPLES) {
    const s = state([
      task("q", { body: `${OWN}${words}`, title: words.split("\n")[0].slice(0, 80), summary: words, replyTo: { kind: "answer", id: "x", excerpt: words } }),
      task("later", { createdBy: "hub", forTask: "q", createdAt: 3, updatedAt: 4, summary: words }),
    ], { questions: [{ id: "ask", employeeId: "kai", text: words, options: [words], createdAt: 5 }] });
    const { rows } = talkOf(s), asked: any = rows.find((p: any) => p.kind === "asked"), answers: any[] = rows.filter((p: any) => p.kind === "answer"), q: any = rows.find((p: any) => p.kind === "question");
    assert.equal(asked.text, words, "the user's words, without the office's heading and nothing else changed");
    assert.equal(asked.t.replyTo.excerpt, words);
    assert.deepEqual(answers.map((p) => p.t.summary), [words, words]);
    assert.deepEqual([q.q.text, q.q.options], [words, [words]]);
    // 現況 names an office and its people as they are written.
    const [line] = nowLines({ offices: [{ id: "o", name: words, plan: null, members: [{ name: words, state: "working" }] }], quiet: [] }, [{ office: words, kind: "question" }]);
    assert.deepEqual([line.name, line.text], [words, `${words} 在做 · 1 件等你`]);
  }
  // Read once through, however long: 1 MB with no space is back within a second.
  const big = "字".repeat(1_000_000), t0 = performance.now();
  assert.equal(talkOf(state([task("q", { body: `${OWN}${big}`, summary: big })])).rows[0].text, big);
  assert.ok(performance.now() - t0 < 1000);
});

test("sentStateOf: waiting its turn, being done, cancelled; nothing once it is done or failed", () => {
  assert.deepEqual(["queued", "running", "cancelled", "done", "failed", "assigned"].map((status) => sentStateOf({ status })), ["排隊中", "處理中…", "已取消，沒有做", null, null, null]);
  assert.equal(sentStateOf(undefined), null);
});

test("nowLines: a line a project from the office's own state, in the glossary's words; nothing to say is no line", () => {
  const board = {
    offices: [
      { id: "shop", name: "店", plan: { status: "running", done: 2, total: 5 }, members: [{ name: "Kai", state: "working" }, { name: "Bo", state: "idle", checking: { what: "驗證中" } }] },
      { id: "blog", name: "部落格", plan: { status: "proposed", done: 0, total: 3 }, members: [] },
      { id: "gate", name: "關卡", plan: { status: "gating", done: 3, total: 3 }, members: [{ name: "Wim", state: "idle", checking: { what: "關卡" } }] },
      { id: "stuck", name: "卡", plan: { status: "blocked", done: 1, total: 2 }, members: [] },
    ],
    quiet: [{ id: "still", name: "靜", plan: null, members: [{ name: "Ann", state: "idle" }] }, { id: "done", name: "完", plan: null, members: [] }],
  };
  const needs = [{ office: "店", kind: "question" }, { office: "店", kind: "plan" }, { office: "完", kind: "land" }, { office: "完", kind: "branch" }, { office: "別處", kind: "pr" }];
  assert.deepEqual(nowLines(board, needs), [
    { id: "shop", name: "店", text: "計畫 2/5 項完成 · Kai 在做 · Bo 的工作在驗證 · 2 件等你", waits: true },
    { id: "blog", name: "部落格", text: "計畫等你核准", waits: false },
    { id: "gate", name: "關卡", text: "跑關卡中", waits: false },
    { id: "stuck", name: "卡", text: "計畫卡住了", waits: false },
    { id: "done", name: "完", text: "做完了，等你合併", waits: true },
  ]);
  assert.deepEqual(nowLines(null, needs), [], "the board not read yet");
  assert.deepEqual(nowLines({ offices: [], quiet: [] }), []);
});

// The list as numbers: `view` high, what the user said last `lastTop` down its content.
const VIEW = 500;
test("landing, a short answer: the words are within a view of the end, so it rests at the end", () => {
  assert.equal(landing({ lastTop: 1700, lastHeight: 40, listHeight: 2000, viewHeight: VIEW }), 1500);
  assert.equal(fromEnd({ scrollHeight: 2000, scrollTop: 1500, clientHeight: VIEW }), 0);
});
test("landing, a long answer: the words are further than a view from the end, so it rests at them, 8px under the top", () => {
  const at = landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW })!;
  assert.equal(at, 1000 - REST);
  assert.equal(REST, 8);
  assert.equal(fromEnd({ scrollHeight: 3000, scrollTop: at, clientHeight: VIEW }), 3000 - 992 - VIEW, "the end is out of sight: 最新 is for it");
  // Exactly a view from the end is still the end; a pixel more is the words.
  assert.equal(landing({ lastTop: 2500, lastHeight: 40, listHeight: 3000, viewHeight: VIEW }), 2500);
  assert.equal(landing({ lastTop: 2499, lastHeight: 40, listHeight: 3000, viewHeight: VIEW }), 2491);
});
test("landing, the reader went up to read: it is left where it is, whatever came", () => {
  assert.equal(landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW, scrolledUp: true }), null);
  assert.equal(landing({ lastTop: 1700, lastHeight: 40, listHeight: 2000, viewHeight: VIEW, scrolledUp: true, noteHeight: 44 }), null);
});
test("landing, 較早的要求有新回答 would stand over the words: down by no more than shows them whole under it; clear of it, nothing moves", () => {
  // Resting at the words (a long answer): they would be 8px down, under a row that reaches 44px.
  assert.equal(landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW, noteHeight: 44 }), 1000 - REST - 44);
  // At the end with the words right at the top of the view, under the row: they come down under it.
  assert.equal(landing({ lastTop: 1510, lastHeight: 40, listHeight: 2000, viewHeight: VIEW, noteHeight: 44 }), 1510 - REST - 44);
  // At the end with the words well under the row: the end, not a pixel off it (what is under the newest answer stays whole).
  assert.equal(landing({ lastTop: 1700, lastHeight: 40, listHeight: 2000, viewHeight: VIEW, noteHeight: 44 }), 1500);
  // The row beside the words and not over them is no row to this (noteHeight 0).
  assert.equal(landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW, noteHeight: 0 }), 992);
});
test("landing, two things said one right after the other: it rests by the second, the first right above it", () => {
  // The second is 48px under the first and a long answer came to it: the second is 8px under the top, the first out above.
  const first = 952, second = 1000, at = landing({ lastTop: second, lastHeight: 40, listHeight: 3000, viewHeight: VIEW })!;
  assert.equal(second - at, REST);
  assert.ok(first - at < 0, "what was said before is above the view, not half in it under the second");
  // Nothing came after them yet: both are in the view, at the end.
  assert.equal(landing({ lastTop: 1948, lastHeight: 40, listHeight: 2000, viewHeight: VIEW }), 1500);
});
test("landing, the words themselves are higher than the view: it rests at their beginning", () => {
  assert.equal(landing({ lastTop: 1000, lastHeight: 900, listHeight: 1900, viewHeight: VIEW }), 992);
  assert.equal(landing({ lastTop: 0, lastHeight: 900, listHeight: 900, viewHeight: VIEW }), 0, "never above the list's top");
});
test("landing, the list is shorter than the view: there is nowhere to go", () => {
  assert.equal(landing({ lastTop: 100, lastHeight: 40, listHeight: 300, viewHeight: VIEW }), 0);
  assert.equal(landing({ lastTop: 0, lastHeight: 40, listHeight: 300, viewHeight: VIEW, noteHeight: 44 }), 0);
});
test("landing, nothing the user said is in the list: its end", () => {
  assert.equal(landing({ lastTop: null, listHeight: 2000, viewHeight: VIEW }), 1500);
  assert.equal(landing({ listHeight: 200, viewHeight: VIEW }), 0);
});
test("landing, at the end with the words already out of sight (最新 was pressed): the end is kept; seen, it rests at them", () => {
  assert.equal(landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW, wasAtEnd: true, sawLast: false }), 2500);
  assert.equal(landing({ lastTop: 1000, lastHeight: 40, listHeight: 3000, viewHeight: VIEW, wasAtEnd: true, sawLast: true }), 992);
});

test("newsOf: an answer that came to an earlier request since the page had the office's state; not the last request's own, not what is folded, not a question, not what was seen", () => {
  const s = busy(), before = state((s.tasks as any[]).filter((t) => t.id !== "f2" && t.id !== "q3"), { questions: [] });
  const known = new Set(keys(talkOf(before, { shown: Infinity }).pieces));
  const rows = talkOf(s).rows;
  assert.deepEqual(newsOf(rows, known), ["answer:f2"], "q1's later answer; the question that came is none, nor q3's own going");
  assert.deepEqual(newsOf(rows, known, new Set(["answer:f2"])), [], "seen");
  assert.deepEqual(newsOf(rows, null), [], "the office's state not had yet: nothing is news");
  assert.deepEqual(newsOf(rows, new Set(keys(rows))), [], "all of it was there when the page was loaded");
  // The last request's own answer is no news of an earlier one.
  const own = state([task("a", { body: `${OWN}a`, createdAt: 1, updatedAt: 2 }), task("b", { body: `${OWN}b`, createdAt: 3, updatedAt: 9, summary: "很長的回答" })]);
  assert.deepEqual(newsOf(talkOf(own).rows, new Set(["asked:a", "answer:a", "asked:b"])), []);
  // Once something is said after it, it is an earlier request's: but it was the last one's when it came, and the page marks it seen then.
  // What is folded into 更早的 N 則進度 is not among the rows, so it is none; unfolded, it is.
  const folded = state([task("a", { body: `${OWN}a`, createdAt: 1, updatedAt: 2, summary: "收到" }), task("p1", { createdBy: "hub", forTask: "a", createdAt: 3, updatedAt: 4, summary: "進度一" }), task("p2", { createdBy: "hub", forTask: "a", createdAt: 5, updatedAt: 6, summary: "進度二" }), task("p3", { createdBy: "hub", forTask: "a", createdAt: 7, updatedAt: 8, summary: "做完了" }), task("b", { body: `${OWN}b`, createdAt: 9, updatedAt: 10 })]);
  const had = new Set(["asked:a", "asked:b", "answer:b"]);
  assert.deepEqual(keys(talkOf(folded).rows), ["asked:a", "earlier:a", "answer:p3", "asked:b", "answer:b"]);
  assert.deepEqual(newsOf(talkOf(folded).rows, had), ["answer:p3"]);
  assert.deepEqual(newsOf(talkOf(folded, { open: new Set(["a"]) }).rows, had), ["answer:a", "answer:p1", "answer:p2", "answer:p3"]);
  assert.deepEqual([newsText(1), newsText(2), newsText(12)], ["較早的要求有新回答", "較早的要求有 2 則新回答", "較早的要求有 12 則新回答"]);
});

test("inSight: 24px of a row, or all of a shorter one, between the top of the view (under the note) and its bottom", () => {
  const view = { top: 100, bottom: 600 };
  assert.equal(inSight({ top: 300, bottom: 400 }, view), true);
  assert.equal(inSight({ top: 577, bottom: 700 }, view), false, "23px at the bottom");
  assert.equal(inSight({ top: 576, bottom: 700 }, view), true, "24px");
  assert.equal(inSight({ top: 0, bottom: 123 }, view), false);
  assert.equal(inSight({ top: 0, bottom: 124 }, view), true);
  assert.equal(inSight({ top: 110, bottom: 120 }, view), true, "a row of 10px, all of it");
  assert.equal(inSight({ top: 95, bottom: 105 }, view), false, "half of a short one");
  // What stands under the note has not been seen.
  assert.equal(inSight({ top: 60, bottom: 140 }, view, 44), false);
  assert.equal(inSight({ top: 60, bottom: 168 }, view, 44), true);
  assert.equal(inSight({ top: 700, bottom: 800 }, view), false);
});

test("keptNews: what the tab kept is a list of keys, the newest 500; anything else is none, and nothing is thrown", () => {
  assert.deepEqual(keptNews(JSON.stringify(["answer:a", "answer:b"])), ["answer:a", "answer:b"]);
  assert.deepEqual(keptNews(null), []);
  assert.deepEqual(keptNews(undefined), []);
  for (const bad of ["", "{", "{}", "7", '"answer:a"', "null"]) assert.deepEqual(keptNews(bad), [], bad);
  assert.deepEqual(keptNews(JSON.stringify(["answer:a", 7, null, { key: "x" }, "x".repeat(201), "answer:b"])), ["answer:a", "answer:b"], "what is no key, or too long for one, is left out");
  const many = Array.from({ length: 600 }, (_, i) => `answer:${i}`);
  assert.deepEqual(keptNews(JSON.stringify(many)), many.slice(-NEWS_MOST));
  assert.equal(NEWS_MOST, 500);
});

test("talkOf with 100 requests of 20 pieces each is back within 200 ms", () => {
  const tasks: object[] = [];
  for (let r = 0; r < 100; r++) {
    const at = r * 1000;
    tasks.push(task(`q${r}`, { body: `${OWN}要求 ${r}\n第二行`, createdAt: at, updatedAt: at + 1, summary: "已轉給團隊" }));
    // Under each: nine answers that came later, and ten things given to a worker, one of them still being done.
    for (let k = 0; k < 9; k++) tasks.push(task(`f${r}-${k}`, { createdBy: "hub", forTask: `q${r}`, createdAt: at + 10 + k, updatedAt: at + 20 + k, summary: k % 3 ? `進度 ${k}` : `這是第 ${k} 則回答，\n有兩行` }));
    for (let k = 0; k < 9; k++) tasks.push(task(`w${r}-${k}`, { createdBy: "dana", forTask: `q${r}`, assigneeId: `bo${k}`, assigneeName: `Bo${k}`, assigneeRole: "worker", createdAt: at + 40 + k, updatedAt: at + 50 + k }));
    tasks.push(task(`g${r}`, { createdBy: "dana", forTask: `q${r}`, assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", status: "running", createdAt: at + 60, updatedAt: at + 60, summary: undefined }));
  }
  const s = state(tasks), whole = talkOf(s, { shown: 100 });
  assert.equal(whole.pieces.filter((p: any) => p.kind === "asked").length, 100);
  assert.ok(whole.pieces.length >= 2000, `${whole.pieces.length} pieces`);
  // The best of five: what is measured is the work, not whatever else the computer was doing.
  let best = Infinity;
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); talkOf(s, { shown: 100 }); best = Math.min(best, performance.now() - t0); }
  assert.ok(best < 200, `${best.toFixed(1)} ms`);
});

// ---- what an answer says (md.js) ----
const draw = (text: unknown, more: object = {}) => renderToStaticMarkup(createElement(Md, { text, ...more } as any));
const drawAnswer = (text: unknown, report?: object) => renderToStaticMarkup(createElement(Answer, { text, report } as any));
/** The elements of a drawing, in their order, and its words as a reader has them. */
const tagsOf = (markup: string) => [...markup.matchAll(/<([a-z][a-z0-9]*)/g)].map((m) => m[1]);
const wordsOf = (markup: string) => markup.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

// The old page's md.js makes elements of the page itself: elements enough for it, as test/app-talk-ui.test.ts has them.
class Node {
  tag: string; attrs: Record<string, unknown> = {}; kids: unknown[] = [];
  constructor(tag: string) { this.tag = tag; }
  set className(v: string) { this.attrs.class = v; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = v; }
  append(...k: unknown[]) { this.kids.push(...k); }
}
Object.assign(globalThis, { Node, document: { createElement: (t: string) => new Node(t) } });
const old = await import("../src/hub/ui/md.js");
const oldTags = (x: any): string[] => (typeof x === "string" ? [] : [x.tag, ...x.kids.flatMap(oldTags)]);
const oldWords = (x: any): string => (typeof x === "string" ? x : x.kids.map(oldWords).join(""));
const oldLinks = (x: any): unknown[] => (typeof x === "string" ? [] : [...(x.tag === "a" ? [[x.attrs.href, x.attrs.target, x.attrs.rel]] : []), ...x.kids.flatMap(oldLinks)]);

/** The inputs of test/app-talk-ui.test.ts's "Markdown: nothing in it becomes markup", as they are there. */
const OLD_SAMPLES = [
  "**重點**：看 `a.ts` 和 [PR](https://github.com/a/b/pull/1)\n第二行", "# 標題\n\n- 一\n- 二\n  - 細節\n    接著\n1. 甲\n2) 乙", "| 項目 | 數 |\n|---|---|\n| **a** | 1 |\n後面", "```js\nconst a = \"**x**\";\n```\n完",
  "<img src=x onerror=alert(1)> [壞](javascript:alert(1))", "",
];
/** More of what the rules read: every level of heading, a list in a list in a list, a table with nothing under it, code never closed, a line end of another system. */
const MORE_MD = [
  "# 一\n## 二\n### 三\n#### 四\n##### 五\n###### 六", "- 甲\n  - 乙\n    - 丙\n- 丁\n\n1. 一\n   接著的一行\n2. 二", "| 只有標題 |\n|---|", "```\n沒有關起來\n**不是粗體**", "第一行\r\n第二行\r\n\r\n• 點\n* 星",
  "前面 `code` **粗** [字](https://example.com/a?b=1&c=2) 後面\n| 不是表格", "[同一個](https://example.com) 和 [https://example.com](https://example.com)",
  // Brackets that are no link, beside ones that are: read once through here (md.js inline), to the same end as the old page's one pattern.
  "[外[內](https://example.com/1) 和 [沒有位址] 和 [](https://example.com/2) 和 [a `b` c](https://example.com/3) 和 [x](http://y z) [尾", "`[不是](https://example.com)` **[粗裡](https://example.com/4)** ]( [又](https://example.com/5)", "[[[[ ]( [一](https://example.com/6)](https://example.com/7) ]]",
];

test("Md: the elements are the old page's, kind for kind and in its order, with the same words and the same links", () => {
  for (const text of [...OLD_SAMPLES, ...MORE_MD, ...SAMPLES]) {
    for (const links of [true, false]) {
      const was = old.md(text, { links }), now = draw(text, { links });
      // A browser puts a table's rows in a tbody of its own making; the new page writes it, as React asks.
      assert.deepEqual(tagsOf(now).filter((t) => t !== "tbody"), oldTags(was), `${JSON.stringify(text.slice(0, 40))} links ${links}`);
      assert.equal(wordsOf(now), oldWords(was), JSON.stringify(text.slice(0, 40)));
      assert.deepEqual([...now.matchAll(/<a href="([^"]*)" target="([^"]*)" rel="([^"]*)">/g)].map((m) => [wordsOf(m[1]), m[2], m[3]]), oldLinks(was));
    }
  }
  assert.equal(draw(OLD_SAMPLES[0]), '<div class="md"><p><strong>重點</strong>：看 <code>a.ts</code> 和 <a href="https://github.com/a/b/pull/1" target="_blank" rel="noopener noreferrer">PR</a><br/>第二行</p></div>');
  assert.equal(draw(OLD_SAMPLES[1]), '<div class="md"><h3>標題</h3><ul><li>一</li><li>二<ul><li>細節 接著</li></ul></li><li>甲</li><li>乙</li></ul></div>', "a run of items is one list, of the kind its first item is: the old page's rule");
  assert.equal(draw(OLD_SAMPLES[2]), '<div class="md"><div class="tablewrap"><table><tbody><tr><th>項目</th><th>數</th></tr><tr><td><strong>a</strong></td><td>1</td></tr></tbody></table></div><p>後面</p></div>');
  assert.equal(draw(OLD_SAMPLES[3]), '<div class="md"><pre>const a = &quot;**x**&quot;;</pre><p>完</p></div>');
  assert.equal(draw(""), '<div class="md"></div>');
  assert.equal(draw(undefined), '<div class="md"></div>');
  // No link is one where the words are someone's from outside: its words and its address, as text.
  assert.equal(draw("[字](https://example.com/a) 和 [https://example.com](https://example.com)", { links: false }), '<div class="md"><p>字（https://example.com/a） 和 https://example.com</p></div>');
});

test("Md: nothing written becomes markup: angle brackets and square brackets are the words they are, and a link is one only to an http(s) address", () => {
  for (const text of [...SAMPLES, OLD_SAMPLES[4], "<script>x</script> 和 <b>粗</b> 和 <img src=x>", "[字](javascript:x) [字](data:text/html,x) [字](//example.com) [字](file:///etc/hosts)"]) {
    for (const markup of [draw(text), draw(text, { links: false }), drawAnswer(text), drawAnswer(`(no report; last words)\n${text}`), drawAnswer(`做到一半\n(no report; last words)\n${text}`, { missing: "none" })]) {
      assert.doesNotMatch(markup, /<(b|img|script|a)[\s>/]/i, text.slice(0, 40));
      assert.deepEqual(tagsOf(markup).filter((t) => !["div", "p", "br", "details", "summary", "pre"].includes(t)), [], "only the elements a paragraph, or the end of a screen, is made of");
    }
  }
  // As written, each in its place: a line a line, brackets as they are, the long run whole.
  assert.equal(draw(SQUARE), '<div class="md"><p>[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]</p></div>');
  assert.equal(wordsOf(draw(SQUARE)), SQUARE);
  assert.equal(draw(ANGLE), '<div class="md"><p>&lt;b&gt;粗體&lt;/b&gt; 和 &lt;img src=x&gt;，還有 a &lt; b &gt; c</p></div>');
  assert.equal(wordsOf(draw(ANGLE)), ANGLE);
  assert.equal(draw(LINES), '<div class="md"><p>第一行<br/>第二行</p><p>第四行<br/>第五行<br/>第六行<br/>第七行<br/>第八行沒有換行</p></div>');
  assert.equal(draw(LONG), `<div class="md"><p>${LONG}</p></div>`);
  // In code, in a heading, in a list, in a table: the same.
  assert.equal(draw(`\`${ANGLE}\`\n# ${ANGLE}\n- ${SQUARE}\n\n| ${ANGLE} |\n|---|\n| ${SQUARE} |`).includes("<b>"), false);
  assert.equal(wordsOf(draw(`# ${ANGLE}`)), ANGLE);
  assert.equal(wordsOf(draw(`- ${SQUARE}`)), SQUARE);
  // Read once through, however long: 1 MB with no space, and 20,000 short lines, within a second each.
  for (const big of ["字".repeat(1_000_000), "- 一行\n".repeat(20_000), "<".repeat(200_000), "[".repeat(200_000), "**".repeat(100_000)]) { const t0 = performance.now(); draw(big); assert.ok(performance.now() - t0 < 1000, `${big.slice(0, 6)}: ${Math.round(performance.now() - t0)} ms`); }
});

test("Answer: what was reported is drawn as written; with no report, why in Chinese first, then the end of their screen, folded", () => {
  assert.equal(drawAnswer("**好了**\n- 一"), draw("**好了**\n- 一"));
  assert.equal(drawAnswer("(no report; last words)\n⏺ **x**"), '<div class="md"><p class="ro why">沒有正式回報</p><details><summary>終端機最後的畫面</summary><pre>⏺ **x**</pre></details></div>');
  assert.equal(drawAnswer("做到一半\nThe worker reported:\n(no report; last words)\n$ npm test", { missing: "none" }),
    '<div class="md"><p class="ro why">沒有呼叫回報工具</p><p class="ro">做到一半</p><details><summary>終端機最後的畫面</summary><pre>$ npm test</pre></details></div>');
  // The time limit: the office's own words before the screen are what the reason already says.
  assert.equal(drawAnswer("Stopped at the time limit.\n(no report; last words)\n畫面", { missing: "timeout" }), '<div class="md"><p class="ro why">超過時間，辦公室把它停下了，沒有回報</p><details><summary>終端機最後的畫面</summary><pre>畫面</pre></details></div>');
  // The mark in the middle of words that were reported is no mark.
  assert.equal(drawAnswer("我看到 (no report; last words) 這一行"), draw("我看到 (no report; last words) 這一行"));
  // The same elements as the old page's, whatever the reason.
  for (const [text, report] of [["(no report; last words)\n畫面", undefined], ["前面\n(no report; last words)\n畫面", { missing: "cancelled" }], ["(no report; last words)\n畫面", { missing: "timeout" }], ["說了話", { missing: "none" }]] as [string, any][]) {
    assert.deepEqual(tagsOf(drawAnswer(text, report)), oldTags(old.answer(text, report)), text);
  }
});

test("missingWhy: every reason the office notes, in Chinese, with none of the words the glossary no longer uses", () => {
  const until = new Date(2026, 11, 23, 9, 5).getTime();
  const all = ["plan-mode", "spent", "timeout", "cancelled", "none", "something new", undefined].map((missing) => missingWhy(missing ? { missing } : undefined));
  assert.deepEqual(all, ["在計畫模式裡只寫了計畫，沒有回報", "額度用完，沒有回報", "超過時間，辦公室把它停下了，沒有回報", "被取消，沒有回報", "沒有呼叫回報工具", "沒有正式回報", "沒有正式回報"]);
  assert.equal(missingWhy({ missing: "spent", spent: { until } }), "額度用完（12/23 09:05 重置），沒有回報");
  for (const why of [...all, missingWhy({ missing: "spent", spent: { until } }), drawAnswer("(no report; last words)\nx")]) {
    assert.match(why, /\p{Script=Han}/u);
    assert.doesNotMatch(wordsOf(why).replace(/x$/, ""), /terminal|office|hub|plan mode|回覆|逾時/i, why);
  }
});

test("no file of /app2 gives React markup to put in the page as it is", () => {
  const web = new URL("../src/hub/web/", import.meta.url), files = readdirSync(web).filter((f) => f.endsWith(".js"));
  assert.ok(files.includes("md.js") && files.length > 20);
  for (const f of files) assert.ok(!readFileSync(new URL(f, web), "utf8").includes("dangerously" + "SetInnerHTML"), f);
});

// ---- the rows of the conversation (front.js, front-item.js) ----
const { FrontView, rowProps, TALK, EARLIER, EMPTY } = await import("../src/hub/web/front.js");
const { FrontRow, sameRow, dayTime, earlierText, noAnswer } = await import("../src/hub/web/front-item.js");
const NOBODY = { people: new Map(), faces: {} };
// Drawn to a string, React puts a line before the page for every picture to fetch early: no part of the page, left out here.
const view = (rows: any[], more: object = {}) => renderToStaticMarkup(createElement(FrontView, { rows, on: {}, ...NOBODY, ...more } as any)).replace(/^(<link rel="preload" as="image" href="blob:[^"]*"\/>)+/, "");
/** The rows drawn, a piece of markup each (the first is what stands before them). */
const drawnRows = (markup: string) => markup.split(/(?=<(?:article|div|details|button)[^>]* class="fi[ "])/).slice(1);
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime();

test("the conversation is a group named 和前台的對話; with nothing said it says so, and how to begin; 更早的對話 only when there is more", () => {
  const empty = view([]);
  assert.match(empty, /^<div class="front" role="group" aria-label="和前台的對話">/);
  assert.equal(TALK, "和前台的對話");
  assert.equal(empty, '<div class="front" role="group" aria-label="和前台的對話"><div class="front-empty"><b>還沒有對話</b><span>在下面的框說一件要做的事，前台和各負責人的回答會出現在這裡</span></div></div>');
  assert.deepEqual(EMPTY, ["還沒有對話", "在下面的框說一件要做的事，前台和各負責人的回答會出現在這裡"]);
  assert.ok(!empty.includes("更早的對話"));
  const more = view(talkOf(busy()).rows, { more: true });
  assert.ok(more.startsWith('<div class="front" role="group" aria-label="和前台的對話"><button type="button" class="btn sm front-earlier">更早的對話</button>'));
  assert.equal(EARLIER, "更早的對話");
  assert.ok(!more.includes("還沒有對話"));
});

test("each kind of row drawn once, its words as they are to be: what the user said, whom it was passed to, an answer, the desk's relay, who is at work, the fold", () => {
  const said = at(2026, 12, 22, 16, 36), answered = at(2026, 12, 22, 16, 41);
  const s = state([
    task("q1", { body: `${OWN}修登入`, createdAt: said, updatedAt: answered, summary: "已經**轉給**店的團隊，\n有結果再告訴你。", replyTo: { kind: "answer", id: "x", excerpt: "上次說的那件" } }),
    task("lead", { body: "# Request from the user (through the front desk)\n修登入", title: "修登入", createdAt: said + 1, updatedAt: said + 2, assigneeId: "kai", assigneeName: "Kai", assigneeRole: "manager", officeId: "shop", summary: "收到", report: { relayed: true } }),
    task("p1", { createdBy: "hub", forTask: "q1", createdAt: said + 3, updatedAt: said + 4, summary: "進度一" }),
    task("p2", { createdBy: "hub", forTask: "q1", createdAt: said + 5, updatedAt: said + 6, summary: "進度二" }),
    task("last", { createdBy: "hub", forTask: "q1", createdAt: said + 7, updatedAt: answered + 60_000, summary: "修好了" }),
    task("w1", { createdBy: "kai", forTask: "lead", title: "改登入頁", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", officeId: "shop", status: "running", createdAt: answered + 61_000, updatedAt: answered + 61_000, summary: undefined }),
    task("w2", { createdBy: "kai", forTask: "lead", title: "補測試", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", officeId: "shop", status: "queued", createdAt: answered + 62_000, updatedAt: answered + 62_000, summary: undefined }),
    task("w3", { createdBy: "kai", forTask: "lead", title: "寫說明", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", officeId: "shop", status: "queued", createdAt: answered + 63_000, updatedAt: answered + 63_000, summary: undefined }),
    task("q2", { body: `${OWN}另一件`, createdAt: answered + 70_000, updatedAt: answered + 70_000, status: "queued", summary: undefined }),
    task("q3", { body: `${OWN}不做了`, createdAt: answered + 80_000, updatedAt: answered + 80_000, status: "cancelled", summary: undefined }),
    task("q4", { body: `${OWN}沒回報的`, createdAt: answered + 90_000, updatedAt: answered + 90_000, status: "failed", summary: undefined }),
    task("q5", { body: `${OWN}結束了`, createdAt: answered + 95_000, updatedAt: answered + 95_000, status: "done", summary: undefined }),
  ]);
  const open = talkOf(s, { open: new Set(["q1"]) }), shut = talkOf(s);
  const people = new Map([["bo", { id: "bo", seed: 7, state: "working" }]]);
  const markup = view(open.rows, { people }), rows = drawnRows(markup);
  assert.deepEqual([...new Set(open.rows.map((p: any) => p.kind))].sort(), ["answer", "asked", "earlier", "going", "passed", "relayed"], "every kind of row there is");
  assert.equal(rows.length, open.rows.length, "a row of the model, a row on the page");
  const row = (key: string) => rows[keys(open.rows).indexOf(key)];
  const words = (key: string) => wordsOf(row(key));

  // What the user said: to whom and when, what it replied to, the words.
  assert.equal(row("asked:q1"), `<article class="fi me" aria-label="你說的" data-asked="q1"><div class="bub"><div class="who">你 → Dana · <time dateTime="${new Date(said).toISOString()}">12/22 16:36</time></div><div class="quoted">上次說的那件</div><div class="tx">修登入</div></div></article>`);
  assert.equal(wordsOf(row("asked:q1")), "你 → Dana · 12/22 16:36上次說的那件修登入");
  assert.equal(dayTime(at(2026, 1, 5, 9, 7)), "1/5 09:07");
  // Waiting its turn, and cancelled, are said under the words; being done is said by who does it, under it.
  assert.match(row("asked:q2"), /<div class="tx">另一件<\/div><div class="state" role="status">排隊中<\/div>/);
  assert.match(row("asked:q3"), /<div class="tx">不做了<\/div><div class="state off" role="status">已取消，沒有做<\/div>/);
  assert.ok(!row("asked:q1").includes('role="status"') && !row("asked:q5").includes('role="status"'));
  // Whom it was passed to.
  assert.equal(row("passed:w1"), '<div class="fi passed">→ Bo：改登入頁</div>');
  assert.equal(row("passed:lead"), '<div class="fi passed">→ Kai：修登入</div>');
  // An answer: the face, who and when, the words as written.
  assert.match(row("answer:q1"), /^<article class="fi" aria-label="Dana 的回答" data-piece="answer:q1" data-of="q1"><div class="av s-idle" aria-hidden="true"><img src="blob:[^"]+" alt="" draggable="false"\/><\/div><div class="bub"><div class="who"><span class="nm">Dana<\/span><time dateTime="[^"]+">12\/22 16:41<\/time><\/div><div class="md"><p>已經<strong>轉給<\/strong>店的團隊，<br\/>有結果再告訴你。<\/p><\/div><\/div><\/article>$/);
  assert.equal(words("answer:q4"), "Dana12/22 16:42沒有做完");
  assert.equal(words("answer:q5"), "Dana12/22 16:42結束了，沒有留下回報");
  assert.deepEqual([noAnswer({ status: "failed" }), noAnswer({ status: "done" })], ["沒有做完", "結束了，沒有留下回報"]);
  // The report the desk put in its own words: a line that opens to the original.
  assert.equal(row("relayed:lead"), '<details class="fi passed relayed"><summary>Kai 回報了，前台整理給你 · 看原文</summary><div class="bub"><div class="md"><p>收到</p></div></div></details>');
  // Who is at work: a button to them, with how many more of theirs wait; who is not on the floor cannot be opened.
  assert.match(row("going:w1"), /^<div class="fi"><div class="av s-working" aria-hidden="true">.*<\/div><button type="button" class="bub going">Bo · 處理中…　另有 2 件排隊<\/button><\/div>$/);
  assert.match(row("going:q2"), /<button type="button" class="bub going" disabled="">Dana · 排隊中<\/button>/);
  // The fold: open here, shut there; shut, what it folds is not on the page.
  assert.equal(row("earlier:q1"), `<button type="button" class="fi passed fold" data-earlier="q1" aria-expanded="true">收起更早的 ${open.rows.find((p: any) => p.kind === "earlier").n} 則進度</button>`);
  const n = shut.rows.find((p: any) => p.kind === "earlier").n;
  assert.ok(view(shut.rows).includes(`<button type="button" class="fi passed fold" data-earlier="q1" aria-expanded="false">更早的 ${n} 則進度</button>`));
  assert.deepEqual([earlierText(5, false), earlierText(5, true)], ["更早的 5 則進度", "收起更早的 5 則進度"]);
  assert.ok(n >= 2 && !view(shut.rows).includes("進度一") && markup.includes("進度一"));
  // The page's own words, as the glossary has them.
  assert.doesNotMatch(wordsOf(markup), /lead|hub|office|terminal/i);
});

test("the samples are drawn as written, in what the user said, what it replied to, an answer and a title: no element of theirs, every character there", () => {
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  for (const text of SAMPLES) {
    const s = state([
      task("q", { body: `${OWN}${text}`, title: text.split("\n")[0].slice(0, 80), createdAt: 10, updatedAt: 20, summary: text, replyTo: { kind: "answer", id: "x", excerpt: text } }),
      task("w", { createdBy: "dana", forTask: "q", title: text.split("\n")[0], assigneeId: "bo", assigneeName: text.split("\n")[0], assigneeRole: "worker", status: "running", createdAt: 30, updatedAt: 30, summary: undefined }),
    ]);
    const markup = view(talkOf(s).rows), rows = drawnRows(markup), first = text.split("\n")[0];
    assert.doesNotMatch(markup, /<(b|script|a)[\s>/]/i, first.slice(0, 20));
    assert.deepEqual([...new Set(tagsOf(markup))].sort(), ["article", "br", "button", "div", "img", "p", "span", "time"].filter((t) => t !== "br" || text.includes("\n")).sort(), "the page's own elements and no other");
    // The only pictures are the faces of the two rows that have one, each the page's own (a blob: address).
    assert.deepEqual((markup.match(/<img [^>]*>/g) ?? []).map((i) => i.replace(/blob:[^"]*/, "blob:")), Array(2).fill('<img src="blob:" alt="" draggable="false"/>'));
    // What the user said and what it replied to: the very characters, line ends too.
    assert.ok(rows[0].includes(`<div class="quoted">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`));
    assert.equal(/<div class="tx">([^]*?)<\/div>/.exec(rows[0])![1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), text);
    // The answer: every line of it, in its order.
    assert.equal(wordsOf(/<div class="md">([^]*)<\/div><\/div><\/article>/.exec(rows[1])![1].replace(/<br\/>|<\/p><p>/g, "\n")), text.replace(/\n+/g, "\n"));
    // A title and a name: in whom it was passed to, and in who is at work.
    assert.equal(wordsOf(rows[2]), `→ ${first}：${first}`);
    assert.equal(wordsOf(rows[3]), `${first} · 處理中…`);
  }
  // A long run with no space breaks where it must, wherever in a row it is written.
  for (const rule of [".fi {", ".fi .tx {", ".md {", ".front-empty {"]) assert.match(css.slice(css.indexOf(`\n${rule}`), css.indexOf("\n", css.indexOf(`\n${rule}`) + 1)), /overflow-wrap: anywhere/, rule);
  assert.match(css, /\.fi \.tx \{ white-space: pre-wrap;/, "the lines of what was said are kept");
  assert.match(css, /\.fi \{[^}]*min-width: 0; max-width: min\(92%, 760px\)/);
  assert.match(css, /@media \(max-width: 760px\) \{[^}]*\}? ?\.?[^@]*\.fi \{ max-width: 100%; \}/);
});

test("two things said one right after the other: a row each, and the second stands further off what is above it than any other row does", () => {
  // Said twice with no answer between: the first is being done, the second waits. Who does each stands under it, and there is no answer.
  const s = state([task("a", { body: `${OWN}第一句`, createdAt: 1, updatedAt: 1, status: "running", summary: undefined }), task("b", { body: `${OWN}第二句`, createdAt: 2, updatedAt: 2, status: "queued", summary: undefined })]);
  const rows = talkOf(s).rows, drawn = drawnRows(view(rows));
  assert.deepEqual(keys(rows), ["asked:a", "going:a", "asked:b", "going:b"]);
  const mine = drawn.filter((r) => r.startsWith('<article class="fi me"'));
  assert.deepEqual(mine.map((r) => /<div class="tx">([^<]*)</.exec(r)![1]), ["第一句", "第二句"], "a row each");
  assert.deepEqual(mine.map((r) => /data-asked="([^"]*)"/.exec(r)![1]), ["a", "b"]);
  // With nothing at all between them (the first was cancelled before anyone began): the two rows, one right under the other.
  const bare = state([task("a", { body: `${OWN}第一句`, createdAt: 1, updatedAt: 1, status: "cancelled", summary: undefined }), task("b", { body: `${OWN}第二句`, createdAt: 2, updatedAt: 2, status: "cancelled", summary: undefined })]);
  assert.deepEqual(keys(talkOf(bare).rows), ["asked:a", "asked:b"]);
  const two = drawnRows(view(talkOf(bare).rows));
  assert.equal(two.length, 2);
  assert.ok(two.every((r) => r.startsWith('<article class="fi me" aria-label="你說的"')), "the class the rule below is written for");
  // Rows are 12px apart; what the user says, when it is not the first row, is 14px more than that from the row above.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.front \{[^}]*flex-direction: column; gap: 12px;/);
  assert.match(css, /\n\.front > \.fi\.me:not\(:first-child\) \{ margin-top: 14px; \}/);
  assert.equal((css.match(/\.fi[^{\n]*\{[^}]*margin-top/g) ?? []).length, 1, "no other row is given room above it");
});

test("the same conversation read again draws no row again; one that changed is drawn again, alone", () => {
  assert.equal((FrontRow as any).compare, sameRow, "a row is drawn again only when sameRow says it is another");
  const on = { person() {}, fold() {}, earlier() {} }, people = new Map([["dana", { id: "dana", seed: 3, state: "working" }]]);
  const given = (s: object, more: object = {}) => talkOf(s, { open: new Set(["q1"]) }).rows.filter((p: any) => p.kind !== "question").map((p: any) => rowProps(p, { people, faces: {}, on, ...more }));
  /**
   * The rows drawn when the conversation given before (`was`) is given so now, counted as React counts them for a memo
   * component: a row of a key it has is drawn (its function called, here too) unless compare(what it had, what it has) holds.
   * A row of a new key is drawn, and is not one drawn again.
   */
  const { type: Row, compare } = FrontRow as any;
  let renders = 0;
  const again = (was: any[], now: any[]) => now.filter((n) => { const w = was.find((x) => x.p.key === n.p.key); if (w && compare(w, n)) return false; Row(n); renders++; return !!w; }).map((n) => n.p.key);
  const first = given(busy());
  assert.ok(first.length >= 8);
  // The very same rows, and rows made anew from what the office said again (other objects, the same words): none.
  assert.deepEqual(again(first, first), []);
  assert.equal(renders, 0, "the same rows a second time: no row's function is called");
  const second = given(JSON.parse(JSON.stringify(busy())));
  assert.ok(second.every((n, i) => n.p !== first[i].p), "made anew");
  assert.deepEqual(again(first, second), []);
  assert.equal(renders, 0, "nor when the office is read again and says the same");
  // FrontView gives a row what rowProps says and its key: drawn whole twice, the page is the same to the character.
  assert.equal(view(first.map((r) => r.p), { people, on }), view(second.map((r) => r.p), { people, on }));
  // A row more at the end: the others are not drawn again.
  const more = busy(); (more.tasks as any[]).push(task("q9", { body: `${OWN}新的一句`, createdAt: 500, updatedAt: 500, status: "queued", summary: undefined }));
  assert.deepEqual(again(first, given(more)), []);
  assert.equal(renders, 2, "the two new rows, drawn once each");
  assert.equal(given(more).length, first.length + 2, "what was said, and who it waits for");
  // An answer whose words changed, a request that ended, someone who began to work: that row, alone.
  const changed = busy(); Object.assign((changed.tasks as any[]).find((t) => t.id === "f2"), { summary: "修好了，已經合併", updatedAt: 91 });
  assert.deepEqual(again(first, given(changed)), ["answer:f2"]);
  const ended = busy(); Object.assign((ended.tasks as any[]).find((t) => t.id === "q2"), { summary: "另一件好了，還補了測試", updatedAt: 71 });
  assert.deepEqual(again(first, given(ended)), ["answer:q2"]);
  const face = given(busy(), { people: new Map([["dana", { id: "dana", seed: 3, state: "idle" }]]) });
  assert.deepEqual(again(first, face), first.filter((r) => r.face && r.p.t.assigneeId === "dana").map((r) => r.p.key), "the rows with that person's face");
  // Other ways to be told of a press: every row is given them.
  assert.equal(again(first, given(busy(), { on: { ...on } })).length, first.length);
  // The fold shut and opened is another row; what it shows comes and goes with it.
  const shut = talkOf(busy()).rows.filter((p: any) => p.kind !== "question").map((p: any) => rowProps(p, { people, faces: {}, on }));
  assert.deepEqual(again(first, shut), keys(shut.map((r) => r.p)).filter((k) => k.startsWith("earlier:")));
});

// ---- 現況, one office alone, and what someone asks (front.js, front-item.js with need-store.js) ----
const { FrontNow, OnlyOne, terminalRows, nowTitle, onlyText } = await import("../src/hub/web/front.js");
const { AskRow, sameAsk, needOf, picksOf, fill, OWN: OWN_WORDS } = await import("../src/hub/web/front-item.js");
const { NeedStore, NO_WORDS } = await import("../src/hub/web/need-store.js");
const { NeedCard } = await import("../src/hub/web/need-card.js");
const { actionsOf } = await import("../src/hub/web/need-model.js");
const drawn = (type: unknown, props: object) => renderToStaticMarkup(createElement(type as any, props as any)).replace(/^(<link rel="preload" as="image" href="blob:[^"]*"\/>)+/, "");
/** A window of the test's own (as test/web-needs.test.ts has one): what the page sends is kept, and answered as `answer` says. */
function officeWindow(answer: () => { status: number; body?: object } = () => ({ status: 200, body: { ok: true } })) {
  const sent: { path: string; body: any }[] = [];
  return { sent, fetch: async (path: string, init: { body?: string } = {}) => { sent.push({ path, body: JSON.parse(init.body ?? "null") }); const a = answer(); return { ok: a.status < 300, status: a.status, json: async () => a.body ?? {} }; } };
}
const asked = (more: object = {}) => ({ key: "question:ask1", kind: "question", q: { id: "ask1", text: "要不要**區分**大小寫？", options: ["要", "不要"] }, t: { id: "ask1", assigneeId: "kai" }, at: at(2026, 12, 22, 16, 36), name: "Kai", ...more });
const FACE = { seed: 5, state: "waiting" };

test("現況 with no line, one and three: its title says how many, a line is a button to that office's conversation alone, the one shown is marked", () => {
  assert.equal(drawn(FrontNow, { lines: [] }), '<details class="front-now" open=""><summary>現況 · 沒有進行中的工作</summary></details>');
  const lines = [{ id: "main", name: "Main", text: "Dana 在做", waits: false }, { id: "shop", name: "店", text: "計畫等你核准 · 1 件等你", waits: true }, { id: "lab", name: "實驗室", text: "跑關卡中", waits: false }];
  assert.equal(drawn(FrontNow, { lines: lines.slice(0, 1) }), '<details class="front-now" open=""><summary>現況 · 1 個地方有事</summary><button type="button" class="nowline" aria-pressed="false" title="只看 Main 的對話"><b>Main</b><span>Dana 在做</span></button></details>');
  const three = drawn(FrontNow, { lines, office: "shop" });
  assert.ok(three.startsWith('<details class="front-now" open=""><summary>現況 · 3 個地方有事</summary>'));
  assert.deepEqual([...three.matchAll(/<button type="button" class="([^"]*)" aria-pressed="([^"]*)" title="([^"]*)"><b>([^<]*)<\/b><span>([^<]*)<\/span><\/button>/g)].map((m) => m.slice(1)), [
    ["nowline", "false", "只看 Main 的對話", "Main", "Dana 在做"], ["nowline waits on", "true", "看全部的對話", "店", "計畫等你核准 · 1 件等你"], ["nowline", "false", "只看 實驗室 的對話", "實驗室", "跑關卡中"]]);
  assert.deepEqual([nowTitle(0), nowTitle(1), nowTitle(3)], ["現況 · 沒有進行中的工作", "現況 · 1 個地方有事", "現況 · 3 個地方有事"]);
  // Folded, it is drawn folded: whoever draws it keeps how it was left.
  assert.ok(drawn(FrontNow, { lines, open: false }).startsWith('<details class="front-now"><summary>'));
  // From the office's own state, as e1 works it out: the lines of a board are the lines drawn.
  const board = { offices: [{ id: "main", name: "Main", members: [{ name: "Dana", state: "working" }] }], quiet: [] };
  assert.equal(wordsOf(drawn(FrontNow, { lines: nowLines(board, []) })), "現況 · 1 個地方有事MainDana 在做");
  // A name and a line with the samples in them: as written.
  for (const text of SAMPLES) { const m = drawn(FrontNow, { lines: [{ id: "x", name: text, text, waits: false }] }); assert.doesNotMatch(m, /<(img|script|a)[\s>/]/i); assert.ok(m.includes(`<span>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span>`)); }
  // Tall enough to press, 12px from the conversation, and what is long breaks.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8"), rule = (sel: string) => { const i = css.indexOf(`\n${sel} {`); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf("\n", i + 1)); };
  assert.match(rule(".nowline"), /min-height: var\(--tap\)/);
  assert.match(readFileSync(new URL("../src/hub/ui/theme.css", import.meta.url), "utf8"), /--tap: 44px/);
  assert.match(rule(".front-now"), /margin: 0 18px 12px;/);
  assert.match(css, /\.nowline b \{[^}]*overflow-wrap: anywhere; \} \.nowline span \{[^}]*overflow-wrap: anywhere;/);
});

test("one office alone: a line over the conversation says so (role=status), with 看全部, 44px tall", () => {
  assert.equal(drawn(OnlyOne, { name: "店" }), '<div class="front-only" role="status"><span>只看 店 的對話，其他的沒有顯示</span><button type="button" class="btn sm">看全部</button></div>');
  assert.equal(onlyText("店"), "只看 店 的對話，其他的沒有顯示");
  assert.equal(wordsOf(drawn(OnlyOne, { name: ANGLE })), `只看 ${ANGLE} 的對話，其他的沒有顯示看全部`);
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\.front-only span \{[^}]*overflow-wrap: anywhere; \} \.front-only \.btn \{[^}]*min-height: var\(--tap\); \}/);
});

test("a question with answers and one with none; a choice a terminal waits on has its answers and no box", () => {
  const store = new NeedStore(officeWindow());
  const withPicks = drawn(AskRow, { p: asked(), face: FACE, store });
  assert.equal(withPicks, `<article class="fi ask" aria-label="Kai 問你" data-piece="question:ask1"><div class="av s-waiting" aria-hidden="true"><img src="${/src="(blob:[^"]*)"/.exec(withPicks)![1]}" alt="" draggable="false"/></div><div class="bub">`
    + `<div class="who"><span class="nm">Kai 問你</span> · <time dateTime="${new Date(at(2026, 12, 22, 16, 36)).toISOString()}">12/22 16:36</time></div>`
    + '<div class="md"><p>要不要<strong>區分</strong>大小寫？</p></div>'
    + '<div class="picks" role="group" aria-label="可以選的回答"><button type="button" class="btn pick">要</button><button type="button" class="btn pick">不要</button></div>'
    + '<div class="own"><textarea rows="1" aria-label="用自己的話回答" placeholder="或用自己的話回答"></textarea><button type="button" class="btn">送出</button></div></div></article>');
  assert.equal(wordsOf(withPicks), "Kai 問你 · 12/22 16:36要不要區分大小寫？要不要送出");
  const bare = drawn(AskRow, { p: asked({ q: { id: "ask1", text: "要叫什麼名字？" } }), face: FACE, store });
  assert.ok(!bare.includes('class="picks"') && !bare.includes("pick"));
  assert.ok(bare.endsWith('<div class="md"><p>要叫什麼名字？</p></div><div class="own"><textarea rows="1" aria-label="用自己的話回答" placeholder="你的回答"></textarea><button type="button" class="btn">送出</button></div></div></article>'));
  // A terminal's choice, from its card of 待辦: the waiter's name, the screen's words as text (no Markdown), its answers, and nothing to write in.
  const need = { id: "waiting:kai:9", kind: "waiting", office: "店", title: "Kai 在等你選", text: "要 **套用** 嗎？\n1. Yes\n2. No", options: ["Yes", "No"], since: at(2026, 12, 22, 16, 40) };
  const people = new Map([["kai", { id: "kai", name: "Kai", seed: 5, state: "waiting" }]]);
  const rows = terminalRows([need, { id: "waiting:bo:1", kind: "waiting", office: "Main", title: "Bo 在終端機裡等你", text: "x" }, { id: "plan:1", kind: "plan", options: ["approve"] }], { people });
  assert.deepEqual(rows.map((r: any) => [r.key, r.kind, r.terminal, r.need, r.name, r.t.assigneeId]), [["waiting:kai:9", "question", true, "waiting:kai:9", "Kai", "kai"]], "only a terminal that has answers to pick");
  assert.deepEqual(terminalRows([need], { people, only: "Main" }), [], "not while another office's conversation alone is shown");
  assert.equal(terminalRows([need], { people, only: "店" }).length, 1);
  assert.deepEqual(needOf(rows[0]), { id: "waiting:kai:9", kind: "waiting" });
  const terminal = drawn(AskRow, { p: rows[0], face: FACE, store });
  assert.ok(terminal.startsWith('<article class="fi ask" aria-label="Kai 在終端機裡等你選" data-piece="waiting:kai:9">'));
  assert.equal(wordsOf(terminal), "Kai 在終端機裡等你選 · 12/22 16:40要 **套用** 嗎？\n1. Yes\n2. NoYesNo");
  assert.ok(terminal.includes('<div class="tx">要 **套用** 嗎？\n1. Yes\n2. No</div>'));
  assert.deepEqual(tagsOf(terminal).filter((t) => t === "textarea" || t === "input"), [], "no box");
  assert.ok(!terminal.includes("送出"));
  assert.equal((terminal.match(/<button /g) ?? []).length, 2);
  // In the conversation: a question of the office's state is a row of it, and a terminal's choice stands after.
  const s = state([task("q1", { body: `${OWN}修登入`, createdAt: 1, updatedAt: 2 })], { questions: [{ id: "ask1", employeeId: "kai", text: "要不要區分大小寫？", options: ["要", "不要"], createdAt: 5 }] });
  const all = view([...talkOf(s).rows, ...rows], { people, store });
  assert.deepEqual([...all.matchAll(/<article class="fi[^"]*" aria-label="([^"]*)"/g)].map((m) => m[1]), ["你說的", "Dana 的回答", "Kai 問你", "Kai 在終端機裡等你選"]);
  assert.ok(view(talkOf(s).rows, { people, store }).includes(drawn(AskRow, { p: talkOf(s).rows.find((p: any) => p.kind === "question"), face: FACE, store })), "the same card as drawn alone");
  // Read without a store, nothing on it can be pressed.
  assert.equal((drawn(AskRow, { p: asked(), face: FACE }).match(/disabled=""/g) ?? []).length, 4);
});

test("the samples in a question's words and its answers: as written, whole, and no element of theirs", () => {
  const store = new NeedStore(officeWindow());
  for (const text of SAMPLES) {
    for (const terminal of [false, true]) {
      const p = asked({ q: { id: "ask1", text, options: [text, "好"] }, terminal, need: terminal ? "waiting:kai:1" : undefined, name: text.split("\n")[0] });
      const m = drawn(AskRow, { p, face: FACE, store }), safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      assert.doesNotMatch(m, /<(b|script|a)[\s>/]/i, text.slice(0, 20));
      assert.equal((m.match(/<img /g) ?? []).length, 1, "the face and no other picture");
      assert.deepEqual([...new Set(tagsOf(m))].filter((t) => !["article", "div", "img", "span", "time", "p", "br", "button", "textarea"].includes(t)), []);
      // An answer offered is shown whole (a long one too, every line of it), and is what is sent.
      assert.ok(m.includes(`<button type="button" class="btn pick">${safe}</button>`));
      assert.equal(picksOf(p)[0].send, text);
      if (terminal) assert.ok(m.includes(`<div class="tx">${safe}</div>`));
      else assert.equal(wordsOf(/<div class="md">([^]*?)<\/div><div class="picks"/.exec(m)![1].replace(/<br\/>|<\/p><p>/g, "\n")), text.replace(/\n+/g, "\n"));
    }
  }
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.fi \.pick \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
});

test("the card in 待辦 and the card in the conversation are one record of one store: what is half written in one is in the other's box; an answer goes through POST /api/needs/answer", async () => {
  const w = officeWindow(), store = new NeedStore(w), p = asked(), id = needOf(p).id;
  assert.equal(id, "question:ask1", "the id the office gives the question's card");
  const card = { id, kind: "question", title: "Kai 問你", text: "要不要區分大小寫？", options: ["要", "不要"], office: "店", since: 5 };
  const inNeeds = () => drawn(NeedCard, { need: card, now: 10, store, s: store.of(id) }), inTalk = () => drawn(AskRow, { p, face: FACE, store });
  // Written in 待辦's card: its box (need-card.js's Write) keeps every letter with keepDraft(id, text, "own"), and puts back draft(id, "own").
  const own = actionsOf(card).find((a: any) => a.own);
  store.press(card, own);
  assert.ok(inNeeds().includes('aria-label="用自己的話回答"'), "the box of 待辦's card is open");
  store.keepDraft(id, "看情況，帳號要", "own");
  // The conversation's card, drawn after: its box is filled from the same record.
  const box = { value: "" };
  fill(box, store, id);
  assert.equal(box.value, "看情況，帳號要");
  // More is written here; 待辦's box, when it is drawn, puts back the same words.
  store.keepDraft(id, "看情況，帳號要，密碼不要", "own");
  assert.equal(store.draft(id, "own"), "看情況，帳號要，密碼不要");
  const other = { value: "看情況，帳號要" };
  fill(other, store, id);
  assert.equal(other.value, "看情況，帳號要，密碼不要", "a box come back to takes up what the other wrote");
  const same = { value: "看情況，帳號要，密碼不要", set: 0 }; Object.defineProperty(same, "value", { get: () => "看情況，帳號要，密碼不要", set: () => { same.set++; } });
  fill(same, store, id);
  assert.equal(same.set, 0, "a box that has the words already is not written to (the caret stays)");
  // Sent from here: the words whole, to the office's one way in for an answer; both cards say it is on its way, their buttons held.
  const going = store.press(needOf(p), OWN_WORDS);
  assert.equal(store.of(id).sending, "用自己的話");
  assert.ok(inTalk().includes('<button type="button" class="btn" disabled="" aria-busy="true">送出</button>'), "held, its word as it was");
  assert.ok(inTalk().includes('<div class="say" role="status">送出中…</div>') && inNeeds().includes("送出中…"));
  assert.ok(!inTalk().includes('<button type="button" class="btn pick">'), "every answer is held too");
  await going;
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: "question:ask1", text: "看情況，帳號要，密碼不要" } }]);
  assert.equal(store.draft(id, "own"), "", "taken: nothing is half written any more, in either");
  assert.ok(inTalk().includes('<div class="say" role="status">已送出</div>') && inNeeds().includes("已送出"));
  // An answer offered: sent as it is written, once.
  const w2 = officeWindow(), store2 = new NeedStore(w2);
  await store2.press(needOf(p), picksOf(p)[1]);
  assert.deepEqual(w2.sent, [{ path: "/api/needs/answer", body: { id: "question:ask1", text: "不要" } }]);
  // A terminal's choice goes by its own card's id.
  const w3 = officeWindow(), store3 = new NeedStore(w3), t = asked({ terminal: true, need: "waiting:kai:9", key: "waiting:kai:9" });
  await store3.press(needOf(t), picksOf(t)[0]);
  assert.deepEqual(w3.sent, [{ path: "/api/needs/answer", body: { id: "waiting:kai:9", text: "要" } }]);
});

test("an answer the office does not take: why stays on the card (role=alert) and what was written is still there, in both cards; with nothing written it says so and sends nothing", async () => {
  const w = officeWindow(() => ({ status: 500, body: { error: "boom" } })), store = new NeedStore(w), p = asked(), id = needOf(p).id;
  const inTalk = () => drawn(AskRow, { p, face: FACE, store });
  // Nothing written.
  assert.equal(store.press(needOf(p), OWN_WORDS), undefined);
  assert.deepEqual(w.sent, []);
  assert.ok(inTalk().includes(`<div class="say bad" role="alert">${NO_WORDS}</div>`));
  store.keepDraft(id, "看情況", "own");
  assert.ok(!inTalk().includes('role="alert"'), "gone once there are words");
  // Not taken.
  await store.press(needOf(p), OWN_WORDS);
  assert.equal(w.sent.length, 1);
  const why = store.of(id).why;
  assert.ok(why && /\p{Script=Han}/u.test(why));
  const after = inTalk();
  assert.ok(after.includes(`<div class="say bad" role="alert">${why}</div>`));
  assert.ok(!after.includes("disabled") && !after.includes("送出中") && !after.includes("已送出"), "it can be sent again");
  assert.equal(store.draft(id, "own"), "看情況");
  const box = { value: "" };
  fill(box, store, id);
  assert.equal(box.value, "看情況", "the words are put back in a box drawn anew");
  // No answer from the office at all, and an office that is not reached: said on the card, the words kept.
  for (const fails of [() => { throw Object.assign(new Error("x"), { name: "TimeoutError" }); }, () => { throw new TypeError("x"); }]) {
    const st = new NeedStore({ sent: [], fetch: async () => fails() } as any);
    st.keepDraft(id, "看情況", "own");
    await st.press(needOf(p), OWN_WORDS);
    const m = drawn(AskRow, { p, face: FACE, store: st });
    assert.match(m, /<div class="say bad" role="alert">[^<]*Atrium[^<]*<\/div>/);
    assert.equal(st.draft(id, "own"), "看情況");
  }
  // Answered somewhere else meanwhile: said, and nothing more can be pressed.
  const gone = new NeedStore(officeWindow(() => ({ status: 400, body: { error: "that is no longer waiting" } })));
  await gone.press(needOf(p), picksOf(p)[0]);
  const m = drawn(AskRow, { p, face: FACE, store: gone });
  assert.ok(m.includes('<div class="say bad" role="alert">這張卡已經在別處處理掉了</div>'));
  assert.equal((m.match(/disabled=""/g) ?? []).length, 4);
});

test("a question is drawn again when it is another or its own record in the store changes, and not when the office is read again", () => {
  assert.equal((AskRow as any).compare, sameAsk);
  const store = new NeedStore(officeWindow()), a = { p: asked(), face: { ...FACE }, store };
  assert.equal(sameAsk(a, { p: asked(), face: { ...FACE }, store }), true, "made anew, the same words");
  assert.equal(sameAsk(a, { p: asked({ q: { id: "ask1", text: "要不要**區分**大小寫？", options: ["要", "不要", "都可以"] } }), face: FACE, store }), false);
  assert.equal(sameAsk(a, { p: asked({ q: { id: "ask1", text: "別的", options: ["要", "不要"] } }), face: FACE, store }), false);
  assert.equal(sameAsk(a, { p: asked(), face: { ...FACE, state: "idle" }, store }), false);
  assert.equal(sameAsk(a, { p: asked(), face: FACE, store: new NeedStore(officeWindow()) }), false);
  // Another card's record is no news to this one: its own is the same object until it changes.
  const mine = store.of("question:ask1");
  store.keepDraft("question:other", "x", "own");
  store.press({ id: "question:other", kind: "question" }, OWN_WORDS);
  assert.equal(store.of("question:ask1"), mine);
});

// ---- the box the front desk is asked with, and its store (front-box.js, front-store.js) ----
const { FrontStore, whyNotAsked, ASKED_STATE, NOTHING_ASKED, FRONT_DRAFT, ASK_WAIT } = await import("../src/hub/web/front-store.js");
const { FrontBox, AskedRows, givenTo } = await import("../src/hub/web/front-box.js");
// The rows of what was just said, as the page draws them (front.js gives the conversation front-item.js's SaidRows as its end).
const { SaidRows: SaidNow } = await import("../src/hub/web/front-item.js");
type Said = { status: number; body?: unknown } | Error;
/** A window of the test's own: fetch answers what `answer` says (an Error is thrown), every call is kept; sessionStorage is a Map (or throws). */
function askWindow(answer: (n: number) => Said | Promise<Said> = () => ({ status: 200, body: { id: "t1" } }), opts: { kept?: Map<string, string>; noStorage?: boolean } = {}) {
  const calls: { path: string; init: any; body: any }[] = [], kept = opts.kept ?? new Map<string, string>();
  const no = () => { throw new Error("storage is off"); };
  return {
    calls, kept,
    fetch: async (path: string, init?: any) => {
      calls.push({ path, init, body: JSON.parse(init.body) });
      const a = await answer(calls.length);
      if (a instanceof Error) throw a;
      return { status: a.status, ok: a.status >= 200 && a.status < 300, json: async () => a.body ?? {} };
    },
    sessionStorage: opts.noStorage ? { getItem: no, setItem: no, removeItem: no } : { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  };
}
const rowsOf = (s: any) => s.now.rows.map((r: any) => [r.state, r.why]);
const refused = (status: number, error?: string) => () => ({ status, body: error ? { error } : {} });

test("asked: sent once to POST /api/instruct as { text } (with office and attachmentIds only when there are any); sending, then taken with the id the office gave", async () => {
  const w = askWindow((n) => ({ status: 200, body: { id: n === 1 ? "task-9" : "task-10", title: "修登入" } })), store = new FrontStore(w, { now: () => 1000 });
  assert.equal(store.now, NOTHING_ASKED);
  let heard = 0; store.subscribe(() => heard++);
  const r = store.send("  修登入\n第二行  ");
  assert.equal(r.ok, true);
  assert.deepEqual(store.now.rows.map((x: any) => [x.key, x.text, x.office, x.state, x.id]), [[r.key, "修登入\n第二行", "", "sending", null]]);
  assert.equal(ASKED_STATE.sending, "送出中…");
  await r.done;
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].path, "/api/instruct");
  assert.equal(w.calls[0].init.method, "POST");
  assert.equal(w.calls[0].init.headers["content-type"], "application/json");
  assert.deepEqual(w.calls[0].body, { text: "修登入\n第二行" }, "no office, no files, and no replyTo (not in this plan)");
  assert.ok(w.calls[0].init.signal instanceof AbortSignal, `waited ${ASK_WAIT / 1000} s at most`);
  assert.deepEqual(store.now.rows.map((x: any) => [x.state, x.id, x.why]), [["taken", "task-9", null]]);
  assert.ok(heard >= 2);
  // Given to an office by name, with files the office already has.
  await store.send("另一件", { office: "店", attachmentIds: ["u1", "u2"] }).done;
  assert.deepEqual(w.calls[1].body, { text: "另一件", office: "店", attachmentIds: ["u1", "u2"] });
  // The conversation has the request now: its row leaves, the other stays.
  assert.deepEqual(store.settle(["x", "task-9"]), [r.key]);
  assert.deepEqual(store.now.rows.map((x: any) => x.text), ["另一件"]);
  assert.deepEqual(store.settle(["x"]), []);
});

test("asked: not taken, each way: the row says 沒送出 and why in Chinese, whole; nothing is sent again by itself", async () => {
  const cases: [string, () => Said, string, object?][] = [
    ["401", refused(401, "sign in"), "這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。", { signIn: true }],
    ["413", refused(413), "太長了，辦公室沒有收下。分成幾則再送。"],
    ["400 too long", refused(400, "request body exceeds 1048576 bytes"), "太長了，辦公室沒有收下。分成幾則再送。"],
    ["no desk and no lead", refused(400, "no manager hired"), "還沒有前台，也沒有負責人可以接，沒有送出。先請一位，再按「重送」。"],
    ["several offices", refused(400, "which office? 店, 實驗室"), "有好幾間辦公室，要先選交給誰，沒有送出。按「放回輸入框」，在「交給」選一間再交辦。"],
    ["that office has no lead", refused(400, "店 has no manager yet"), "「店」還沒有負責人，沒有送出。先替那一間請一位，或按「放回輸入框」改交給別間。"],
    ["no such office", refused(400, "no office 舊的店"), "找不到「舊的店」這間辦公室，沒有送出。按「放回輸入框」，在「交給」重選。"],
    ["nothing said", refused(400, "say what you want or attach a file"), "沒有寫字，所以沒有送出。"],
    ["something else", refused(500, "boom"), "辦公室沒有收下（boom）。可以按「重送」。"],
    ["nothing said of why", refused(502), "辦公室沒有收下（回了 502）。可以按「重送」。"],
    ["not reached", () => new TypeError("fetch failed"), "連不到 Atrium，沒有送出。連上後按「重送」。"],
    ["no answer in time", () => Object.assign(new Error("timed out"), { name: "TimeoutError" }), "Atrium 20 秒沒有回應，不確定有沒有送出。先看對話裡有沒有出現，沒有再按「重送」。", { unsure: true }],
  ];
  for (const [name, answer, why, more] of cases) {
    const w = askWindow(answer), store = new FrontStore(w);
    const r = store.send("修登入");
    assert.deepEqual(rowsOf(store), [["sending", null]], name);
    await r.done;
    assert.deepEqual(rowsOf(store), [["failed", why]], name);
    assert.equal(ASKED_STATE[store.now.rows[0].state as "failed"], "沒送出");
    assert.deepEqual([store.now.rows[0].signIn, store.now.rows[0].unsure], [!!(more as any)?.signIn, !!(more as any)?.unsure], name);
    assert.equal(w.calls.length, 1, `${name}: sent once, and not again by itself`);
    assert.equal(store.draft().text, "修登入", `${name}: the words are kept`);
    if (!/boom|502/.test(why)) assert.doesNotMatch(why.replace(/Atrium/g, ""), /[a-z]{3,}/, "no word of the office's own left in it");
  }
  assert.equal(whyNotAsked(400, "x".repeat(300) + " has no manager yet"), `辦公室沒有收下（${"x".repeat(300)} has no manager yet）。可以按「重送」。`, "a name no office has is not read as one");
  // Sent again only when asked, and then it is taken; what is not a failed row is not sent again.
  const w = askWindow((n) => (n === 1 ? { status: 500, body: { error: "boom" } } : { status: 200, body: { id: "t2" } })), store = new FrontStore(w);
  const r = store.send("修登入", { office: "店" });
  await r.done;
  const again = store.resend(r.key);
  assert.deepEqual(rowsOf(store), [["sending", null]]);
  assert.equal(store.resend(r.key), undefined, "not while it is on its way");
  await again;
  assert.deepEqual(w.calls.map((c) => c.body), [{ text: "修登入", office: "店" }, { text: "修登入", office: "店" }]);
  assert.deepEqual(store.now.rows.map((x: any) => [x.state, x.id]), [["taken", "t2"]]);
  assert.equal(store.resend(r.key), undefined);
  assert.equal(store.takeBack(r.key), undefined);
  assert.equal(w.calls.length, 2);
  // Taken back to be written on: the row goes, the words and whom they were for are the draft.
  const w2 = askWindow(refused(400, "which office? 店, 實驗室")), s2 = new FrontStore(w2), r2 = s2.send("修登入");
  await r2.done;
  assert.deepEqual(s2.takeBack(r2.key), { text: "修登入", office: "" });
  assert.deepEqual(s2.now.rows, []);
  assert.deepEqual(s2.draft(), { text: "修登入", office: "" });
});

test("asked: the draft (the words and whom they are for) outlives the page, and goes only once the office has taken it; a browser that keeps nothing breaks nothing", async () => {
  const kept = new Map<string, string>();
  const first = new FrontStore(askWindow(undefined, { kept }));
  assert.deepEqual(first.draft(), { text: "", office: "" });
  first.keepDraft("修登", "店");
  assert.deepEqual(JSON.parse(kept.get("atrium.front.draft")!), { text: "修登", office: "店" });
  assert.equal(FRONT_DRAFT, "atrium.front.draft");
  // The page loaded again: another store, the same browser.
  let release!: (a: Said) => void;
  const w = askWindow(() => new Promise<Said>((r) => { release = r; }), { kept }), again = new FrontStore(w);
  assert.deepEqual(again.draft(), { text: "修登", office: "店" });
  // On its way it is still kept; loaded again meanwhile, the words are there.
  const r = again.send("修登入", { office: "店" });
  assert.deepEqual(new FrontStore(askWindow(undefined, { kept })).draft(), { text: "修登入", office: "店" });
  await new Promise((f) => setImmediate(f));
  release({ status: 200, body: { id: "t1" } });
  await r.done;
  assert.equal(kept.has("atrium.front.draft"), false, "taken: kept no longer");
  assert.deepEqual(again.draft(), { text: "", office: "" });
  // Something else written while it was on its way is not thrown away when the first is taken.
  const w3 = askWindow(() => new Promise<Said>((f) => { release = f; }), { kept }), s3 = new FrontStore(w3), r3 = s3.send("第一件");
  s3.keepDraft("第二件寫到一半", "");
  await new Promise((f) => setImmediate(f));
  release({ status: 200, body: { id: "t3" } });
  await r3.done;
  assert.deepEqual(s3.draft(), { text: "第二件寫到一半", office: "" });
  s3.keepDraft("", "");
  assert.equal(kept.has("atrium.front.draft"), false);
  // Only whom it is for, and nothing written: kept too.
  s3.keepDraft("", "店");
  assert.deepEqual(s3.draft(), { text: "", office: "店" });
  // What is kept there is not this: read as nothing.
  for (const junk of ["{", "[1]", '"x"', '{"text":5,"office":{}}']) { kept.set("atrium.front.draft", junk); assert.deepEqual(s3.draft(), { text: "", office: "" }, junk); }
  // No storage at all.
  const off = askWindow(undefined, { noStorage: true }), s4 = new FrontStore(off);
  assert.deepEqual(s4.draft(), { text: "", office: "" });
  s4.keepDraft("修登入", "店");
  const r4 = s4.send("修登入");
  await r4.done;
  assert.deepEqual(s4.now.rows.map((x: any) => x.state), ["taken"]);
});

test("asked: 交辦 pressed twice is sent once; nothing written, or only white space, is not sent", async () => {
  let release!: (a: Said) => void;
  const w = askWindow(() => new Promise<Said>((r) => { release = r; })), store = new FrontStore(w);
  // The press itself, as the box makes it: what is in the box is sent and the box emptied; the second press finds it empty.
  const box = { value: "修登入" }, press = () => { const r = store.send(box.value); if (r.ok) box.value = ""; return r; };
  const a = press(), b = press();
  assert.equal(a.ok, true);
  assert.deepEqual(b, { ok: false, why: "" });
  // And were the very same words sent again while the first are on their way (a box not yet emptied): that one, not another.
  const c = store.send("修登入");
  assert.equal(c.key, a.key);
  assert.equal(store.now.rows.length, 1);
  await new Promise((f) => setImmediate(f));
  assert.equal(w.calls.length, 1, "fetch is called once");
  release({ status: 200, body: { id: "t1" } });
  await a.done; await c.done;
  assert.equal(w.calls.length, 1);
  // To another office they are another thing asked.
  store.send("修登入", { office: "店" });
  assert.equal(store.now.rows.length, 2);
  // Nothing.
  const w2 = askWindow(), s2 = new FrontStore(w2);
  for (const nothing of ["", "   ", "\n\n", "\t \n", undefined, null]) assert.deepEqual(s2.send(nothing as any), { ok: false, why: "" });
  assert.deepEqual(s2.now.rows, []);
  assert.equal(w2.calls.length, 0);
  assert.equal(w2.kept.size, 0);
});

test("asked: the samples are sent as written, to the character: several lines with an empty one, square brackets, angle brackets, a long run", async () => {
  for (const text of SAMPLES) {
    const w = askWindow(), store = new FrontStore(w);
    await store.send(text, { office: text.split("\n")[0].slice(0, 40) }).done;
    assert.equal(w.calls[0].body.text, text);
    assert.equal(JSON.parse(w.calls[0].init.body).text.length, text.length);
    assert.equal(w.calls[0].body.office, text.split("\n")[0].slice(0, 40));
    assert.equal(store.now.rows[0].text, text);
    // Not sent, it is shown as written and comes back as written.
    const bad = askWindow(refused(500, text)), s2 = new FrontStore(bad), r = s2.send(text);
    await r.done;
    const m = drawn(SaidNow, { rows: s2.now.rows });
    assert.doesNotMatch(m, /<(b|img|script)[\s>/]/i);
    assert.ok(m.includes(`<div class="tx">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`));
    assert.equal(s2.takeBack(r.key).text, text);
    assert.equal(s2.draft().text, text);
  }
});

test("the box: a textarea named 交辦 whose content is not React's, the button 交辦, 交給 with the front desk and the offices that can be named, the keys' hint", () => {
  const offices = [{ id: "main", name: "Main" }, { id: "shop", name: "店" }, { id: "lab", name: "實驗室" }, { id: "posts", name: "崗位", group: true }, { id: "idle", name: "待命的", standing: true }];
  assert.deepEqual(givenTo(offices).map((o: any) => o.name), ["店", "實驗室"], "the old page's rule (app.html fillOffices)");
  assert.deepEqual(givenTo(undefined), []);
  const m = drawn(FrontBox, { offices, on: { draft: () => ({ text: "寫到一半", office: "實驗室" }) } });
  assert.equal(m, '<div class="fbox" role="group" aria-label="交辦給前台"><div class="fbox-row">'
    + '<textarea rows="1" placeholder="說一件要做的事…" aria-label="交辦" enterkeyhint="send"></textarea><button type="button" class="btn primary">交辦</button></div>'
    + '<div class="fbox-foot"><label>交給<select><option value="">前台（自動分派）</option><option value="店">店</option><option value="實驗室" selected="">實驗室</option></select></label>'
    + '<span class="fbox-keys" aria-hidden="true">↵ 送出 · ⇧↵ 換行</span></div></div>');
  // What was half written is not in what React draws: the browser's box has it (put there once, when the box appears).
  assert.ok(!m.includes("寫到一半"));
  const src = readFileSync(new URL("../src/hub/web/front-box.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /<textarea[^>]*\svalue=/, "the box is given no value by React");
  assert.doesNotMatch(src, /<textarea[^>]*\sdefaultValue=/);
  assert.match(src, /enterToSend\(el, \(\) => doing\.current\(\), \{ touch: touchy \}\)/, "Enter by the old page's own rule");
  // An office kept from before that is not there any more: the front desk.
  assert.ok(drawn(FrontBox, { offices, on: { draft: () => ({ text: "", office: "收掉的那間" }) } }).includes('<option value="" selected="">前台（自動分派）</option>'));
  assert.ok(drawn(FrontBox, {}).includes("<select><option value=\"\" selected=\"\">前台（自動分派）</option></select>"));
  // Names with the samples in them are text.
  for (const name of [SQUARE, ANGLE]) assert.ok(drawn(FrontBox, { offices: [{ id: "x", name }] }).includes(`>${name.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</option>`));
  // The hint is not shown on a phone; the box is tall enough to press and its letters do not make a phone zoom.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width: 760px\), \(pointer: coarse\) \{ \.fbox-keys \{ display: none; \} \}/);
  assert.match(css, /\n\.fbox textarea \{[^}]*min-height: var\(--tap\);[^}]*font-size: 16px;/);
  assert.match(css, /\n\.fbox \.btn \{ min-height: var\(--tap\); min-width: var\(--tap\); \}/);
});

test("what was asked and waits: a row each with its state; not sent, why (role=alert) and 重送, 放回輸入框, and 去登入 when that is why", async () => {
  assert.equal(drawn(SaidNow, { rows: [] }), "");
  const w = askWindow((n) => (n === 1 ? { status: 200, body: { id: "t1" } } : n === 2 ? { status: 401, body: { error: "sign in" } } : new Promise<Said>(() => {}))), store = new FrontStore(w);
  await store.send("第一件").done; await store.send("第二件", { office: "店" }).done; store.send("第三件\n第二行");
  const rows = drawn(SaidNow, { rows: store.now.rows }).split(/(?=<article )/), keys = store.now.rows.map((r: { key: string }) => r.key);
  assert.equal(new Set(keys).size, 3);
  assert.equal(rows[0], `<article class="fi me pending s-taken" aria-label="你剛說的" data-said="${keys[0]}">` + '<div class="bub"><div class="who">你 → 前台 · <span class="chip" role="status">辦公室收下了</span></div><div class="tx">第一件</div></div></article>');
  assert.equal(rows[1], `<article class="fi me pending s-failed" aria-label="你剛說的" data-said="${keys[1]}">` + '<div class="bub"><div class="who">你 → 店 · <span class="chip bad" role="status">沒送出</span></div><div class="tx">第二件</div>'
    + '<div class="say bad" role="alert">這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。</div>'
    + '<div class="asked-acts"><a class="btn sm" href="/login?next=%2Fapp2">去登入</a><button type="button" class="btn sm">重送</button><button type="button" class="btn sm">放回輸入框</button></div></div></article>');
  assert.equal(rows[2], `<article class="fi me pending s-sending" aria-label="你剛說的" data-said="${keys[2]}">` + '<div class="bub"><div class="who">你 → 前台 · <span class="chip" role="status">送出中…</span></div><div class="tx">第三件\n第二行</div></div></article>');
  // A very long one shown in part, saying how much more there is: only front-box.js's AskedRows does that, which no page draws. What
  // the page draws (SaidRows) shows it whole, as the test of 你剛說的 below has it; this line is kept as it was, with AskedRows.
  assert.ok(drawn(AskedRows, { rows: [{ key: "k", text: "字".repeat(5000), office: "", state: "sending" }] }).includes(`${"字".repeat(4000)}…（還有 1,000 字）</div>`));
});

// ---- the part on the page (front.js Front, in shell.js's frame; "chat" in MOVED of place.js) ----
const { Front, BoxBroke, whyNoAsk, READING } = await import("../src/hub/web/front.js");
const { Shell } = await import("../src/hub/web/shell.js");
const { VIEWS } = await import("../src/hub/web/views.js");
const { MOVED } = await import("../src/hub/web/place.js");
const { NOTHING } = await import("../src/hub/web/office.js");
const keptFor = () => ({ store: new FrontStore(askWindow()), view: Object.freeze({ office: null, nowOpen: true, shown: SHOWN, open: new Set() }) });
const frontOf = (office: object, more: object = {}) => drawn(Front, { office: { ...NOTHING, ...office }, kept: keptFor(), ...more });

test("the front desk on the page: 現況, the conversation and the box under it; before the office is read it says so; signed out or not reached, the box is held and says why", () => {
  assert.ok(MOVED.includes("chat"));
  assert.equal((VIEWS as any).chat, Front);
  const s = state([task("q1", { body: `${OWN}修登入`, createdAt: 1, updatedAt: 2 })], { offices: [{ id: "main", name: "Main" }, { id: "shop", name: "店" }] });
  const page = frontOf({ state: s, lastOk: 1 });
  assert.match(page, /^<div class="front-part"><details class="front-now" open=""><summary>現況 · 沒有進行中的工作<\/summary><\/details><div class="front-scroll"><div class="front" role="group" aria-label="和前台的對話"><article class="fi me" aria-label="你說的" data-asked="q1">/);
  // Under the conversation, and not in it: the box, with the offices that can be named.
  assert.ok(page.endsWith('</div></div><fieldset class="fbox-set"><div class="fbox" role="group" aria-label="交辦給前台"><div class="fbox-new" role="status">新的一件事</div><div class="fbox-row"><textarea rows="1" placeholder="說一件要做的事…" aria-label="交辦" enterkeyhint="send"></textarea><button type="button" class="btn primary">交辦</button></div>'
    + '<div class="fbox-foot"><label>交給<select><option value="" selected="">前台（自動分派）</option><option value="店">店</option></select></label><span class="fbox-keys" aria-hidden="true">↵ 送出 · ⇧↵ 換行</span></div></div></fieldset></div>'));
  assert.ok(!page.includes("disabled") && !page.includes("fbox-why"));
  // Not read yet.
  const reading = frontOf({});
  assert.equal(READING, "讀取對話中…");
  assert.ok(reading.startsWith('<div class="front-part"><div class="front-scroll"><div class="front" role="group" aria-label="和前台的對話"><div class="talk-note" role="status">讀取對話中…</div></div></div><fieldset class="fbox-set">'));
  assert.ok(!reading.includes("還沒有對話") && !reading.includes("現況"));
  // Signed out; not reached: why, right over the box, and everything in the box held.
  const out = frontOf({ signIn: true });
  assert.ok(out.includes('<div class="fbox-why" role="note">這個瀏覽器還沒有登入，所以不能交辦。<a href="/login?next=%2Fapp2">去登入</a>登入後回到這一頁就可以交辦，寫到一半的字會留著。</div><fieldset class="fbox-set" disabled="">'));
  const off = frontOf({ state: s, error: "連不到 Atrium" });
  assert.ok(off.includes('<div class="fbox-why" role="note">連不到 Atrium，現在送不出去。連上後這裡會自己恢復，寫到一半的字會留著。</div><fieldset class="fbox-set" disabled="">'));
  assert.ok(off.includes('data-asked="q1"'), "what was read is still shown");
  assert.equal(whyNoAsk({ ...NOTHING, state: s }), null);
  // The box broke: that alone says so, with the way to ask from the old page.
  assert.equal(drawn(BoxBroke, { again() {} }), '<div class="fbox fbox-broke" role="alert" aria-label="交辦框出錯"><span>輸入框出錯了，上面的對話不受影響。</span><a class="btn" href="/app1#chat">開舊畫面交辦</a><button type="button" class="btn">再試一次</button></div>');
  assert.match(readFileSync(new URL("../src/hub/web/front.js", import.meta.url), "utf8"), /<\$\{Boundary\} what=\$\{`\$\{ASK\}框`\} at="chat" instead=/, "in a boundary of its own");
  // What was asked and is not in the conversation yet stands at its end, inside it; then it is not empty.
  const kept = keptFor(); kept.store.send("剛說的一句");
  const waiting = frontOf({ state: state([]), lastOk: 1 }, { kept });
  assert.ok(waiting.includes('<div class="front" role="group" aria-label="和前台的對話"><article class="fi me pending s-sending" aria-label="你剛說的" data-said="asked-1">') && !waiting.includes("還沒有對話"));
  // One office alone, kept from before: the line over the conversation, and only its rows.
  const two = state([task("a", { body: `${OWN}給前台的`, createdAt: 1, updatedAt: 2 }), task("b", { body: "# Instruction from the user\n給店的", title: "給店的", createdAt: 3, updatedAt: 4, assigneeId: "kai", assigneeName: "Kai", assigneeRole: "manager", officeId: "shop" })], { offices: [{ id: "main", name: "Main" }, { id: "shop", name: "店" }] });
  const one = keptFor(); one.view = Object.freeze({ ...one.view, office: "shop" });
  const shop = frontOf({ state: two, lastOk: 1 }, { kept: one });
  assert.ok(shop.includes('<div class="front-only" role="status"><span>只看 店 的對話，其他的沒有顯示</span><button type="button" class="btn sm">看全部</button></div><div class="front-scroll">'));
  assert.ok(shop.includes("給店的") && !shop.includes("給前台的"));
  // An office that is gone shows all again.
  const gone = keptFor(); gone.view = Object.freeze({ ...gone.view, office: "closed" });
  const all = frontOf({ state: two, lastOk: 1 }, { kept: gone });
  assert.ok(!all.includes("front-only") && all.includes("給店的") && all.includes("給前台的"));
  // The conversation scrolls by itself and the box stays: the frame's column gives its room to the part.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.col-body:has\(> \.front-part\) \{ padding: 0; gap: 0; overflow: hidden; \}/);
  assert.match(css, /\n\.front-scroll \{ flex: 1; min-height: 0; overflow-y: auto;/);
  assert.match(css, /\.kb-open \.front-now, \.kb-open \.front-only \{ display: none; \}/);
  assert.match(readFileSync(new URL("../src/hub/web/main.js", import.meta.url), "utf8"), /if \(MOVED\.includes\("say"\)\) trackKeyboard\(window, document\);\nelse if \(MOVED\.includes\("chat"\)\) trackKeyboard\(window, document\);/);
});

test("in the frame: wide, the front desk is the middle while no one's panel is open; narrower it is the tab 前台; without \"chat\" in MOVED it says, to the letter, that the page is not moved yet", () => {
  const two = { page: "old", asking: false, busy: null, cannot: null }, on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {} };
  const office = { ...NOTHING, state: state([task("q1", { body: `${OWN}修登入`, createdAt: 1, updatedAt: 2 })]), lastOk: 1, live: true };
  const shell = (props: object) => drawn(Shell, { tab: "board", at: "", wide: true, phone: false, office, now: 10, two, on, views: VIEWS, ...props });
  const NOT_YET = '<div class="notyet" role="group" aria-label="前台還沒搬到新畫面"><b>這一頁還沒搬到新畫面</b><span>「前台」還在舊畫面裡，功能都和原來一樣。</span><a class="btn" href="/app1#chat">開舊畫面的這一頁</a></div>';
  const wide = shell({}), phone = shell({ wide: false, phone: true, tab: "chat", at: "chat" });
  assert.match(wide, /<section class="col focus" aria-label="詳情"><div class="who-head plain"><div class="nm"><span>前台<\/span><\/div><div class="meta">你和前台、各負責人<\/div><\/div>\s*<div class="col-body"><div class="front-part">/);
  assert.equal((wide.match(/aria-label="交辦"/g) ?? []).length, 1, "one box on the page");
  assert.match(phone, /<section class="col floor" aria-label="主欄">.*<div class="col-body"><div class="front-part">.*aria-label="交辦".*<\/section><section class="col focus" aria-label="詳情"><\/section>/s);
  assert.equal((phone.match(/aria-label="交辦"/g) ?? []).length, 1);
  // Narrower on another tab: no front desk on the page at all.
  assert.ok(!shell({ wide: false, phone: true, tab: "needs", at: "needs" }).includes("front-part"));
  for (const page of [wide, phone]) assert.ok(!page.includes("前台還沒搬到新畫面"));
  // The switch off: as it was before this part was written, to the letter; on again, the part.
  const at = MOVED.indexOf("chat");
  MOVED.splice(at, 1);
  let offWide = "", offPhone = "";
  try { offWide = shell({}); offPhone = shell({ wide: false, phone: true, tab: "chat", at: "chat" }); } finally { MOVED.splice(at, 0, "chat"); }
  assert.ok(offWide.includes(`<div class="col-body">${NOT_YET}</div>`) && offPhone.includes(`<div class="col-body">${NOT_YET}</div>`));
  for (const page of [offWide, offPhone]) assert.ok(!page.includes("front-part") && !page.includes('aria-label="交辦"') && !page.includes("和前台的對話"));
  assert.equal(shell({}), wide);
});

// ---- the files of the box (front-files.js, with front-store.js and front-box.js) ----
const { Files, FileTray, whyUnfit, whyNotUp, acceptOf, carried, STILL_UP, NOT_UP, ATTACH } = await import("../src/hub/web/front-files.js");
const RULES = { enabled: true, maxFileBytes: 1000, maxPerMessage: 3, extensions: ["png", "txt", "pdf"] };
/** A window for files: every XMLHttpRequest made is kept and answered by the test (`up[i].answer(status, body)`, `.progress(loaded, total)`, `.fail()`); fetch is kept too. */
function filesWindow(kept = new Map<string, string>()) {
  const up: any[] = [], asked: { path: string; method: string }[] = [], made: string[] = [], freed: string[] = [];
  class XHR {
    upload: any = {}; headers: Record<string, string> = {}; status = 0; responseText = ""; aborted = false; body: any; method = ""; path = ""; onload: any; onerror: any;
    open(method: string, path: string) { this.method = method; this.path = path; }
    setRequestHeader(k: string, v: string) { this.headers[k] = v; }
    send(body: any) { this.body = body; up.push(this); }
    abort() { this.aborted = true; }
    answer(status: number, body: object) { this.status = status; this.responseText = JSON.stringify(body); this.onload(); }
    progress(loaded: number, total: number) { this.upload.onprogress({ lengthComputable: true, loaded, total }); }
    fail() { this.onerror(); }
  }
  const w = askWindow(undefined, { kept });
  return { ...w, up, asked, made, freed, XMLHttpRequest: XHR, URL: { createObjectURL: (f: any) => { made.push(f.name); return `blob:test/${made.length}`; }, revokeObjectURL: (u: string) => void freed.push(u) },
    fetch: async (path: string, init: any = {}) => { if (init.method === "DELETE") { asked.push({ path, method: "DELETE" }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; } return w.fetch(path, init); } };
}
const file = (name: string, size = 10, type = "") => ({ name, size, type });
const shownFiles = (f: any) => f.now.map((x: any) => [x.name, x.state, x.id]);

test("files: each one the office would take goes up at once (POST /api/uploads, its name in X-Filename); how far it is, then its id; one it would not take says why and nothing is sent for it", () => {
  const w = filesWindow(), keeps: any[] = [], files = new Files(w, { keep: (l: any) => keeps.push(l) });
  assert.deepEqual(files.now, []);
  let heard = 0; files.subscribe(() => heard++);
  assert.deepEqual(files.add([file("報告.pdf", 500), file("shot.png", 20, "image/png")], RULES), []);
  assert.deepEqual(w.up.map((x) => [x.method, x.path, decodeURIComponent(x.headers["X-Filename"]), x.headers["Content-Type"], x.body.name]), [["POST", "/api/uploads", "報告.pdf", "application/octet-stream", "報告.pdf"], ["POST", "/api/uploads", "shot.png", "application/octet-stream", "shot.png"]]);
  assert.deepEqual(shownFiles(files), [["報告.pdf", "up", null], ["shot.png", "up", null]]);
  assert.deepEqual([files.busy(), files.failed(), files.up()], [true, false, []]);
  // A picture is shown small from the file itself; another kind is not.
  assert.deepEqual([files.now[0].url, files.now[1].url, w.made], [null, "blob:test/1", ["shot.png"]]);
  w.up[0].progress(250, 500);
  assert.equal(files.now[0].sent, 0.5);
  w.up[0].answer(200, { id: "u1", name: "報告.pdf", size: 500 });
  w.up[1].answer(200, { id: "u2", name: "shot.png", size: 21 });
  assert.deepEqual(shownFiles(files), [["報告.pdf", "done", "u1"], ["shot.png", "done", "u2"]]);
  assert.deepEqual([files.busy(), files.up()], [false, [{ id: "u1", name: "報告.pdf", size: 500 }, { id: "u2", name: "shot.png", size: 21 }]]);
  assert.deepEqual(keeps.at(-1), files.up(), "those that are up are given to be kept");
  assert.ok(heard >= 4);
  // Not taken: too big, a kind the office does not take, empty, one too many, and before the office has said what it takes. Nothing goes up.
  const n = w.up.length;
  assert.deepEqual(files.add([file("大.pdf", 1001), file("a.exe"), file("空.txt", 0), file("好.txt", 5), file("多.txt", 5)], RULES), ["太大了，最多 1000 B：大.pdf", "不能附這種檔案：a.exe", "檔案是空的：空.txt", "一次最多附 3 個檔案"]);
  assert.equal(w.up.length, n + 1, "only the one that fits went up");
  assert.deepEqual(new Files(filesWindow()).add([file("a.txt")], null), ["還讀不到辦公室能收哪些檔案，等一下再試"]);
  assert.equal(whyUnfit(file("a.txt"), 0, RULES), null);
  assert.equal(acceptOf(RULES), "image/*,.png,.txt,.pdf");
  assert.equal(acceptOf(null), null);
  assert.deepEqual(carried({ files: [1, 2] }), [1, 2]);
  assert.deepEqual(carried({}), []);
});

test("files: one that did not get there says why and can be put up again; taken off, what was going up stops and what was up the office is told to throw away", () => {
  const w = filesWindow(), files = new Files(w);
  files.add([file("a.txt"), file("b.txt"), file("c.txt")], RULES);
  w.up[0].answer(413, { error: "file exceeds the 1 KB limit" });
  w.up[1].fail();
  assert.deepEqual(files.now.map((x: any) => [x.state, x.why]), [["failed", "太大了，辦公室沒有收下"], ["failed", "連線斷了"], ["up", null]]);
  assert.deepEqual([files.failed(), files.busy()], [true, true]);
  assert.deepEqual([whyNotUp(401), whyNotUp(400, "extension not allowed"), whyNotUp(500)], ["還沒登入", "辦公室沒有收下：extension not allowed", "辦公室沒有收下：回了 500"]);
  // Again: the same file, another request.
  files.retry(files.now[1].key);
  assert.equal(w.up.length, 4);
  assert.equal(w.up[3].body.name, "b.txt");
  w.up[3].answer(200, { id: "u-b", size: 10 });
  assert.deepEqual(files.now[1].state, "done");
  files.retry(files.now[1].key);
  assert.equal(w.up.length, 4, "one that is up is not put up again");
  // Taken off while it goes up: stopped; if the office answers all the same, it is told to throw that away.
  const c = files.now[2].key;
  files.remove(c);
  assert.equal(w.up[2].aborted, true);
  w.up[2].answer(200, { id: "u-c", size: 10 });
  assert.deepEqual(w.asked, [{ path: "/api/uploads/u-c", method: "DELETE" }]);
  assert.deepEqual(shownFiles(files), [["a.txt", "failed", null], ["b.txt", "done", "u-b"]]);
  // Taken off once up: thrown away; one that never got there asks nothing.
  files.remove(files.now[1].key); files.remove(files.now[0].key);
  assert.deepEqual(w.asked.map((a) => a.path), ["/api/uploads/u-c", "/api/uploads/u-b"]);
  assert.deepEqual(files.now, []);
});

test("files and what is asked: sent as attachmentIds; kept with what is being written and there again on a page loaded again; dropped from it once the office has taken them; given back with what was not sent", async () => {
  const kept = new Map<string, string>();
  const page = (answer?: Parameters<typeof askWindow>[0]) => { const w = filesWindow(kept), aw = askWindow(answer, { kept }); const win = { ...w, fetch: async (p: string, i: any = {}) => (i.method === "DELETE" ? w.fetch(p, i) : aw.fetch(p, i)) }; const store = new FrontStore(win); return { w, aw, store, files: new Files(win, { keep: (l: any) => store.keepFiles(l), kept: store.draftFiles() }) }; };
  const a = page();
  a.store.keepDraft("看這兩個", "店");
  a.files.add([file("[x](y) <b>粗</b>.txt"), file("shot.png", 20, "image/png")], RULES);
  assert.deepEqual(a.store.draftFiles(), [], "nothing is kept of a file until it is up");
  a.w.up[0].answer(200, { id: "u1", size: 10 }); a.w.up[1].answer(200, { id: "u2", size: 20 });
  assert.deepEqual(JSON.parse(kept.get("atrium.front.draft")!), { text: "看這兩個", office: "店", files: [{ id: "u1", name: "[x](y) <b>粗</b>.txt", size: 10 }, { id: "u2", name: "shot.png", size: 20 }] });
  // Typing on keeps the files; the files changing keeps the words.
  a.store.keepDraft("看這兩個檔", "店");
  assert.equal(a.store.draftFiles().length, 2);
  // The page loaded again: the same two, up, and nothing sent again. The file is not in the page's hands: the picture is shown small from the office's own copy, the other has none.
  const b = page(() => ({ status: 500, body: { error: "attachment not found: u1" } }));
  assert.deepEqual(shownFiles(b.files), [["[x](y) <b>粗</b>.txt", "done", "u1"], ["shot.png", "done", "u2"]]);
  assert.deepEqual([b.files.now[1].url, b.w.up.length, b.store.draft()], ["/api/uploads/u2", 0, { text: "看這兩個檔", office: "店" }]);
  assert.equal(b.files.now[0].url, null);
  // Sent, as the box sends it: the ids go with the words; the box has no file any more.
  const r = b.store.send("看這兩個檔", { office: "店", files: b.files.up() });
  b.files.sent();
  assert.deepEqual(b.files.now, []);
  assert.equal(b.store.draftFiles().length, 2, "kept until the office has taken them");
  await r.done;
  assert.deepEqual(b.aw.calls[0].body, { text: "看這兩個檔", office: "店", attachmentIds: ["u1", "u2"] });
  // Not taken (the office no longer has one of them): said, and taken back with its files.
  assert.deepEqual(rowsOf(b.store), [["failed", "附的檔案已經不在辦公室了，沒有送出。按「放回輸入框」，拿掉那個檔再附一次。"]]);
  assert.equal(whyNotAsked(400, "at most 10 attachments per message"), "一次最多附 10 個檔案，沒有送出。按「放回輸入框」，拿掉幾個再交辦。");
  const back = b.store.takeBack(r.key);
  assert.deepEqual(back, { text: "看這兩個檔", office: "店", files: [{ id: "u1", name: "[x](y) <b>粗</b>.txt", size: 10 }, { id: "u2", name: "shot.png", size: 20 }] });
  b.files.restore(back.files);
  assert.deepEqual(shownFiles(b.files).map((x: any) => x[2]), ["u1", "u2"]);
  b.files.restore(back.files);
  assert.equal(b.files.now.length, 2, "not twice");
  // Taken: nothing of it is kept any more. Files alone, with no words, are sent too.
  const c = page(() => ({ status: 200, body: { id: "t9" } }));
  assert.equal(c.files.now.length, 2);
  c.store.keepDraft("", "");
  const only = c.store.send("", { files: c.files.up() });
  assert.equal(only.ok, true, "files and no words");
  c.files.sent();
  await only.done;
  assert.deepEqual(c.aw.calls[0].body, { text: "", attachmentIds: ["u1", "u2"] });
  assert.equal(kept.has("atrium.front.draft"), false);
  assert.deepEqual(page().files.now, []);
  assert.deepEqual(c.store.send("   ", { files: [] }), { ok: false, why: "" }, "neither words nor files: nothing");
  // A file put up while the first was on its way is not dropped when the first is taken.
  let release!: (a: Said) => void;
  const d = page(() => new Promise<Said>((f) => { release = f; }));
  d.files.add([file("一.txt")], RULES); d.w.up[0].answer(200, { id: "f1", size: 10 });
  const first = d.store.send("第一件", { files: d.files.up() }); d.files.sent();
  d.files.add([file("二.txt")], RULES); d.w.up[1].answer(200, { id: "f2", size: 10 });
  await new Promise((f) => setImmediate(f));
  release({ status: 200, body: { id: "t1" } });
  await first.done;
  assert.deepEqual(d.store.draftFiles(), [{ id: "f2", name: "二.txt", size: 10 }]);
});

test("the tray and the box with files: a chip each with the name as written, how far it is or its size, 拿掉 and 再傳一次 by name; the button 附檔; what waits says which files it carries", () => {
  const w = filesWindow(), files = new Files(w);
  assert.equal(drawn(FileTray, { files }), "");
  files.add([file(`${SQUARE}.txt`, 2048), file(`${ANGLE}.png`, 300, "image/png"), file("壞.pdf", 10)], { ...RULES, maxFileBytes: 5000 });
  w.up[0].answer(200, { id: "u1", size: 2048 }); w.up[1].progress(150, 300); w.up[2].fail();
  const tray = drawn(FileTray, { files }), safe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  assert.equal(tray, '<div class="ftray" role="list" aria-label="附上的檔案">'
    + `<div class="fchip" role="listitem" title="${safe(SQUARE)}.txt"><span class="k" aria-hidden="true">TXT</span><span class="n">${safe(SQUARE)}.txt</span><small>2 KB</small><button type="button" class="btn sm" aria-label="拿掉 ${safe(SQUARE)}.txt">×</button></div>`
    + `<div class="fchip" role="listitem" title="${safe(ANGLE)}.png"><img src="blob:test/1" alt=""/><span class="n">${safe(ANGLE)}.png</span><small>50%</small><button type="button" class="btn sm" aria-label="拿掉 ${safe(ANGLE)}.png">×</button></div>`
    + '<div class="fchip bad" role="listitem" title="壞.pdf：連線斷了"><span class="k" aria-hidden="true">PDF</span><span class="n">壞.pdf</span><small>沒有傳上去：連線斷了</small><button type="button" class="btn sm" aria-label="再傳一次 壞.pdf">↻</button><button type="button" class="btn sm" aria-label="拿掉 壞.pdf">×</button></div></div>');
  assert.doesNotMatch(tray, /<(b|script|a)[\s>/]/);
  assert.deepEqual([STILL_UP, NOT_UP, ATTACH], ["檔案還在傳，傳完再送出", "有檔案沒有傳上去：再傳一次，或先拿掉", "附檔"]);
  // The box: the button beside it, and the picker, which is not shown; the tray over the row. Without files, as before (the test of the box above).
  const box = drawn(FrontBox, { files, rules: RULES });
  assert.match(box, /^<div class="fbox" role="group" aria-label="交辦給前台"><div class="ftray" role="list" aria-label="附上的檔案">.*<\/div><div class="fbox-row"><button type="button" class="btn fbox-clip" aria-label="附檔" title="附檔"><svg .*<\/svg><\/button><input type="file" multiple="" hidden="" tabindex="-1" aria-hidden="true"\/><textarea rows="1" placeholder="說一件要做的事…" aria-label="交辦" enterkeyhint="send"><\/textarea><button type="button" class="btn primary">交辦<\/button><\/div>/s);
  assert.ok(!drawn(FrontBox, {}).includes("fbox-clip"));
  // A row that waits: its files by name, as written; files alone make a row with no words.
  const rows = drawn(SaidNow, { rows: [{ key: "k", text: "", office: "", state: "sending", files: [{ id: "u1", name: `${ANGLE}.png`, size: 3 }, { id: "u2", name: "b.txt", size: 3 }] }] });
  assert.equal(rows, `<article class="fi me pending s-sending" aria-label="你剛說的" data-said="k"><div class="bub"><div class="who">你 → 前台 · <span class="chip" role="status">送出中…</span></div><div class="asked-files">附了 2 個檔案：${safe(ANGLE)}.png、b.txt</div></div></article>`);
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.fbox-clip \{[^}]*min-height: var\(--tap\); min-width: var\(--tap\);/);
  assert.match(css, /\n\.fchip \.btn \{[^}]*min-height: var\(--tap\); min-width: var\(--tap\);/);
  assert.match(css, /\n\.fchip \.n \{[^}]*overflow-wrap: anywhere;/);
});

// ---- under a row: the files a thing said carried, and the documents an answer shared (front-files.js, front-item.js) ----
const { SentFiles, DocCards, saveFile, openDoc, goneText, docName, docPlace, NO_TAB, DOC_GONE, NOT_REACHED, SIGN_IN } = await import("../src/hub/web/front-files.js");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const noPreload = (markup: string) => markup.replace(/<link rel="preload"[^>]*\/>/g, "");
const PIC = { id: "u-pic", name: `${ANGLE.replace(/\//g, "")}.png`, mime: "image/png", size: 2048 }, TXT = { id: "u-txt", name: `${SQUARE}.txt`, mime: "text/plain", size: 12 };

test("the files a thing said carried: a picture is shown small and is a button to see it large, anything else a chip that is saved; names as written; each keyed by its id", () => {
  assert.equal(drawn(SentFiles, { list: [] }), "");
  assert.equal(drawn(SentFiles, {}), "");
  const markup = noPreload(drawn(SentFiles, { list: [PIC, TXT] }));
  assert.equal(markup, '<div class="sent-files">'
    + `<button type="button" class="sent-pic" title="${esc(PIC.name)} · 2 KB" aria-label="放大 ${esc(PIC.name)}"><img src="/api/uploads/u-pic" alt="${esc(PIC.name)}" loading="lazy"/></button>`
    + `<button type="button" class="sent-file" title="${esc(TXT.name)} · 12 B" aria-label="下載 ${esc(TXT.name)}"><span class="k" aria-hidden="true">TXT</span><span class="n">${esc(TXT.name)}</span><small>12 B</small></button></div>`);
  // Nothing of a name is markup: the one picture is the page's own, and no dialog is there until a picture is pressed.
  assert.deepEqual(tagsOf(markup).filter((x) => ["b", "a", "script", "dialog"].includes(x)), []);
  assert.equal(tagsOf(markup).filter((x) => x === "img").length, 1);
  assert.equal(goneText(TXT.name), `${TXT.name}（已經不在了）`);
});

test("a row of what was said has its files under its words, and is drawn again only when they are others; an answer has its documents under it", () => {
  const said = task("r1", { body: `${OWN}看這兩個`, attachments: [PIC, TXT], createdAt: at(2026, 12, 22, 9, 0) });
  const rows = talkOf(state([said])).rows, asked = rows.find((p: any) => p.kind === "asked");
  const markup = noPreload(view(rows));
  assert.match(markup, /<div class="tx">看這兩個<\/div><div class="sent-files"><button type="button" class="sent-pic"/);
  // Files alone: no words, the files all the same.
  const only = talkOf(state([task("r2", { body: OWN, title: "x", attachments: [TXT], createdAt: at(2026, 12, 22, 9, 0) })])).rows;
  assert.match(noPreload(view(only)), /<\/div><div class="sent-files"><button type="button" class="sent-file"/);
  // The same files in a list made anew (the office read again): the row stays, and so does the picture's node. Others: drawn again.
  const again = talkOf(state([{ ...said, attachments: [{ ...PIC }, { ...TXT }] }])).rows.find((p: any) => p.kind === "asked");
  assert.notEqual(again, asked);
  assert.equal(sameRow(rowProps(asked, NOBODY), rowProps(again, NOBODY)), true);
  const fewer = talkOf(state([{ ...said, attachments: [PIC] }])).rows.find((p: any) => p.kind === "asked");
  assert.equal(sameRow(rowProps(asked, NOBODY), rowProps(fewer, NOBODY)), false);
  // An answer's documents.
  const docs = [{ root: "~/Atrium/docs/Shop", path: "flows/結帳 <流程>.html" }];
  const done = task("r3", { body: `${OWN}寫流程`, summary: "寫好了", report: { docs }, createdAt: at(2026, 12, 22, 9, 0), updatedAt: at(2026, 12, 22, 9, 5) });
  const answer = talkOf(state([done])).rows.find((p: any) => p.kind === "answer"), drawnAnswer = view([answer]);
  assert.match(drawnAnswer, /<div class="doc-cards"><button type="button" class="doc-card" aria-label="打開文件 結帳 &lt;流程&gt;.html"><svg .*?<\/svg><span class="t">結帳 &lt;流程&gt;.html<\/span><span class="p">\/Atrium\/docs\/Shop\/flows\/結帳 &lt;流程&gt;.html<\/span><\/button><\/div><\/div><\/article><\/div>$/);
  const more = talkOf(state([{ ...done, report: { docs: [...docs, { root: "shop", path: "docs/b.md" }] } }])).rows.find((p: any) => p.kind === "answer");
  assert.equal(sameRow(rowProps(answer, NOBODY), rowProps(more, NOBODY)), false, "another document: drawn again");
  assert.equal(sameRow(rowProps(answer, NOBODY), rowProps(talkOf(state([{ ...done, report: { docs: [{ ...docs[0] }] } }])).rows.find((p: any) => p.kind === "answer"), NOBODY)), true);
  assert.equal(drawn(DocCards, { docs: [] }), "");
  assert.deepEqual([docName({ root: "shop", path: "docs/b.md" }), docPlace({ root: "shop", path: "docs/b.md" }), docName({ root: "shop", path: "b.md" })], ["b.md", "shop/docs/b.md", "b.md"]);
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  for (const rule of [/\n\.sent-pic \{[^}]*min-height: var\(--tap\)/, /\n\.sent-file \{[^}]*min-height: var\(--tap\)/, /\n\.doc-card \{[^}]*min-height: var\(--tap\)/, /\ndialog\.sent-look \.btn \{[^}]*min-height: var\(--tap\)/]) assert.match(css, rule);
});

test("a document's card opens a tab at the press and sends it to the address the office gives; a file is saved by its name; why not is said in the page's words", async () => {
  const tabs: any[] = [], asked: string[] = [];
  const winOf = (answer: () => any, canOpen = true) => ({
    open: canOpen ? (url: string, target: string) => { const tab = { first: url, target, location: url, closed: false, close() { this.closed = true; } }; tabs.push(tab); return tab; } : () => null,
    fetch: async (path: string) => { asked.push(path); const a = answer(); if (a === "down") throw new Error("down"); return { ok: a.status === 200, status: a.status, json: async () => a.body ?? {}, blob: async () => a.blob }; },
  });
  const doc = { root: "~/Atrium/docs/Shop", path: "flows/結帳 流程.html" };
  assert.equal(await openDoc(winOf(() => ({ status: 200, body: { url: "/doc/k1/flows/x.html" } })), doc), null);
  assert.deepEqual([tabs[0].first, tabs[0].target, tabs[0].location, tabs[0].closed], ["about:blank", "_blank", "/doc/k1/flows/x.html", false]);
  assert.equal(asked[0], `/api/docs/open?root=${encodeURIComponent(doc.root)}&path=${encodeURIComponent(doc.path)}`);
  // Not opened: the tab is closed again, and why is said. An address that is not a document's is not gone to.
  assert.equal(await openDoc(winOf(() => ({ status: 404, body: { error: "no such document: look again" } })), doc), DOC_GONE);
  assert.equal(await openDoc(winOf(() => ({ status: 401 })), doc), SIGN_IN);
  assert.equal(await openDoc(winOf(() => "down"), doc), NOT_REACHED);
  assert.equal(await openDoc(winOf(() => ({ status: 200, body: { url: "https://elsewhere.example/x" } })), doc), "辦公室沒有打開這份文件（回了 200）。");
  assert.deepEqual(tabs.slice(1).map((x) => [x.closed, x.location]), [[true, "about:blank"], [true, "about:blank"], [true, "about:blank"], [true, "about:blank"]]);
  const n = asked.length;
  assert.equal(await openDoc(winOf(() => ({ status: 200 }), false), doc), NO_TAB);
  assert.equal(asked.length, n, "no tab: the office is not asked");
  // A file: fetched from the office and handed over by its name; the office no longer has it: "gone".
  const made: any[] = [], links: any[] = [];
  const page = (answer: () => any) => ({ ...winOf(answer), URL: { createObjectURL: (b: any) => { made.push(b); return "blob:test/1"; }, revokeObjectURL() {} }, setTimeout() {},
    document: { createElement: () => { const link: any = { clicked: 0, click() { this.clicked++; }, remove() { this.removed = true; } }; links.push(link); return link; }, body: { append() {} } } });
  assert.equal(await saveFile(page(() => ({ status: 200, blob: "bytes" })), TXT), null);
  assert.deepEqual([asked.at(-1), made, links[0].href, links[0].download, links[0].clicked, links[0].removed], ["/api/uploads/u-txt", ["bytes"], "blob:test/1", TXT.name, 1, true]);
  assert.equal(await saveFile(page(() => ({ status: 404 })), TXT), "gone");
  assert.equal(await saveFile(page(() => ({ status: 401 })), TXT), SIGN_IN);
  assert.equal(await saveFile(page(() => "down"), TXT), NOT_REACHED);
  assert.equal(links.length, 1);
});

// ---- where the conversation rests on the page, and 最新 (front.js) ----
const { restOf, UNMOVED, LATEST } = await import("../src/hub/web/front.js");
/** What scrolls, as the page measures it: `rows` are [top, height] of what the user said, from the top of the list's content. */
function scrolls({ list, view, at = 0, rows = [] as number[][] }: { list: number; view: number; at?: number; rows?: number[][] }) {
  const said = rows.map(([top, height]) => ({ offsetHeight: height, getBoundingClientRect: () => ({ top: 100 + top - at, bottom: 100 + top - at + height }) }));
  return { scrollHeight: list, clientHeight: view, scrollTop: at, getBoundingClientRect: () => ({ top: 100, bottom: 100 + view }), querySelectorAll: (what: string) => (what === ".fi.me" ? said : []) };
}

test("where the conversation rests, measured on the page: what the user said last is the last row of theirs; no more than a view from the end, the end; further, at those words with 8px over them; a reader who went up is left; wherever it was scrolled to before", () => {
  assert.deepEqual(UNMOVED, { scrolledUp: false, wasAtEnd: false, sawLast: true, fromEnd: 0 });
  assert.equal(LATEST, "↓ 最新");
  // Nothing said, or a conversation shorter than the view: the end (which is the top).
  assert.equal(restOf(scrolls({ list: 300, view: 500 }), UNMOVED), 0);
  assert.equal(restOf(scrolls({ list: 2000, view: 500 }), UNMOVED), 1500);
  // A short answer under what was said: the end.
  assert.equal(restOf(scrolls({ list: 2000, view: 500, rows: [[100, 60], [1700, 60]] }), UNMOVED), 1500);
  // A long one: at those words, 8px under the top. The same from wherever it stands now (the page open, or loaded again at 0).
  for (const at of [0, 700, 1500]) assert.equal(restOf(scrolls({ list: 3000, view: 500, at, rows: [[100, 60], [1700, 60]] }), UNMOVED), 1692, `from ${at}`);
  // Two said one after the other, a long answer after the second: the second.
  assert.equal(restOf(scrolls({ list: 3000, view: 500, rows: [[1630, 60], [1700, 60]] }), UNMOVED), 1692);
  // Exactly a view from the end is the end still; a pixel more is not.
  assert.equal(restOf(scrolls({ list: 2200, view: 500, rows: [[1700, 60]] }), UNMOVED), 1700);
  assert.equal(restOf(scrolls({ list: 2201, view: 500, rows: [[1700, 60]] }), UNMOVED), 1692);
  // Gone up to read: left where they are. 最新 pressed past those words: the end is kept when more comes.
  assert.equal(restOf(scrolls({ list: 3000, view: 500, at: 900, rows: [[1700, 60]] }), { ...UNMOVED, scrolledUp: true }), null);
  assert.equal(restOf(scrolls({ list: 3000, view: 500, at: 2500, rows: [[1700, 60]] }), { ...UNMOVED, wasAtEnd: true, sawLast: false }), 2500);
  // At the end with those words in sight, then a long answer: back at the words.
  assert.equal(restOf(scrolls({ list: 3000, view: 500, at: 1500, rows: [[1700, 60]] }), { ...UNMOVED, wasAtEnd: true, sawLast: true }), 1692);
});

test("最新 is not there until the page has measured that more is under what is in sight; it is a finger high, over the conversation's lower right corner", () => {
  const markup = frontOf({ state: state([task("r1", { body: `${OWN}第一件`, summary: "第一行\n\n第二行\n\n第三行" })]), reachable: true });
  assert.ok(!markup.includes("front-latest"), "drawn without a page: none");
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.front-latest-at \{ position: relative; height: 0;/);
  assert.match(css, /\n\.front-latest \{ position: absolute; right: 16px; bottom: 10px; min-height: var\(--tap\); min-width: var\(--tap\);/);
});

// ---- 較早的要求有新回答 on the page (front.js) ----
const { FRONT_NEWS } = await import("../src/hub/web/front.js");

test("較早的要求有新回答: where the tab keeps what was not seen; the row is not there until the page has measured; it takes no height; under it, what the user said last comes down whole only when the row would stand over it", () => {
  assert.equal(FRONT_NEWS, "atrium.front.news");
  const markup = frontOf({ state: state([task("r1", { body: `${OWN}第一件`, summary: "好" }), task("r2", { body: `${OWN}第二件`, summary: "好", createdAt: 5, updatedAt: 6 })]), reachable: true });
  assert.ok(!markup.includes("front-news"), "drawn without a page: none");
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\n\.front-news-at \{ position: relative; height: 0;/);
  assert.match(css, /\n\.front-news \{ position: absolute; left: 16px; right: 16px; top: 8px; min-height: var\(--tap\);/);
  // The words at the view's top with a long answer under them: the row (52px down the view) would stand over them, so they rest under it. Elsewhere: as without it.
  assert.equal(restOf(scrolls({ list: 3000, view: 500, rows: [[1700, 60]] }), UNMOVED, 52), 1640);
  assert.equal(restOf(scrolls({ list: 3000, view: 500, rows: [[1700, 60]] }), UNMOVED, 0), 1692);
  assert.equal(restOf(scrolls({ list: 2000, view: 500, rows: [[1800, 60]] }), UNMOVED, 52), 1500, "at the end, the words lower than the row: nothing moves");
  assert.equal(restOf(scrolls({ list: 3000, view: 500, at: 900, rows: [[1700, 60]] }), { ...UNMOVED, scrolledUp: true }, 52), null, "a reader who went up is not moved by it");
});

// ---- what became of a thing said (front-item.js, front-store.js, front.js) ----
const { SaidRows, JUST_SAID, LATE, RELOAD, busyText, seeText } = await import("../src/hub/web/front-item.js");
const { isLate, notSent, TAKEN_WAIT } = await import("../src/hub/web/front-store.js");
const { notSentText, GO_SEE } = await import("../src/hub/web/front.js");

test("what was just said, at the end of the conversation: 你剛說的, as written and whole, with its state; taken over a minute ago and not in the conversation says so and offers 重新整理; not sent says why with 重送 and 放回輸入框", () => {
  assert.deepEqual([JUST_SAID, LATE, RELOAD, TAKEN_WAIT], ["你剛說的", "辦公室收下了，還沒在對話裡看到", "重新整理", 60_000]);
  const row = (more: object) => ({ key: "asked-1", text: "修登入", office: "", state: "sending", id: null, why: null, signIn: false, at: 1000, files: [], ...more });
  assert.equal(drawn(SaidRows, { rows: [] }), "");
  assert.equal(drawn(SaidRows, { rows: [row({})], now: 1000 }), '<article class="fi me pending s-sending" aria-label="你剛說的" data-said="asked-1"><div class="bub"><div class="who">你 → 前台 · <span class="chip" role="status">送出中…</span></div><div class="tx">修登入</div></div></article>');
  // Taken: nothing more for a minute; then it is said, with the one thing to do. It is not sent again.
  const taken = row({ state: "taken", id: "t1", office: "店" });
  assert.deepEqual([isLate(taken, 1000 + TAKEN_WAIT - 1), isLate(taken, 1000 + TAKEN_WAIT), isLate(row({}), 1e9), isLate(row({ state: "failed" }), 1e9)], [false, true, false, false]);
  assert.equal(drawn(SaidRows, { rows: [taken], now: 1000 + TAKEN_WAIT - 1 }), '<article class="fi me pending s-taken" aria-label="你剛說的" data-said="asked-1"><div class="bub"><div class="who">你 → 店 · <span class="chip" role="status">辦公室收下了</span></div><div class="tx">修登入</div></div></article>');
  assert.match(drawn(SaidRows, { rows: [taken], now: 1000 + TAKEN_WAIT }), /<div class="tx">修登入<\/div><div class="say" role="status">辦公室收下了，還沒在對話裡看到<\/div><div class="asked-acts"><button type="button" class="btn sm">重新整理<\/button><\/div><\/div><\/article>$/);
  // Not sent.
  const failed = drawn(SaidRows, { rows: [row({ state: "failed", why: "連不到 Atrium，沒有送出。連上後按「重送」。" })], now: 1e9 });
  assert.match(failed, /<span class="chip bad" role="status">沒送出<\/span><\/div><div class="tx">修登入<\/div><div class="say bad" role="alert">連不到 Atrium，沒有送出。連上後按「重送」。<\/div><div class="asked-acts"><button type="button" class="btn sm">重送<\/button><button type="button" class="btn sm">放回輸入框<\/button><\/div>/);
  assert.match(drawn(SaidRows, { rows: [row({ state: "failed", why: "x", signIn: true })] }), /<a class="btn sm" href="\/login\?next=%2Fapp2">去登入<\/a><button/);
  // The samples: every character, none of it markup; the long one is whole.
  for (const text of SAMPLES) {
    const markup = drawn(SaidRows, { rows: [row({ text })] });
    assert.equal(wordsOf(/<div class="tx">(.*)<\/div><\/div><\/article>$/s.exec(markup)![1]), text);
    assert.deepEqual(tagsOf(markup).filter((x) => !["article", "div", "span"].includes(x)), []);
  }
  // Two said one after the other: in the order said, each with its own state.
  const two = drawn(SaidRows, { rows: [row({ key: "asked-1", text: "第一句", state: "taken" }), row({ key: "asked-2", text: "第二句" })], now: 1000 });
  assert.deepEqual([...two.matchAll(/data-said="([^"]+)".*?role="status">([^<]+)<.*?<div class="tx">([^<]+)</g)].map((m) => m.slice(1)), [["asked-1", "辦公室收下了", "第一句"], ["asked-2", "送出中…", "第二句"]]);
  assert.deepEqual([notSent([row({}), row({ state: "failed" }), row({ state: "failed" })]), notSent([]), notSentText(2), GO_SEE], [2, 0, "有 2 則沒送出，在對話最下面", "去看"]);
});

test("a thing said that waits its turn: 排隊中, why (who has it is busy), and the way to their conversation when they are on the floor; being done, no mark on it", () => {
  assert.deepEqual([busyText("Dana"), seeText("Dana")], ["Dana 正在忙，輪到這一則才會讀", "看 Dana 的對話"]);
  const first = task("q1", { body: `${OWN}第一句`, status: "running", summary: undefined, createdAt: at(2026, 12, 22, 9, 0) }), second = task("q2", { body: `${OWN}第二句`, status: "queued", summary: undefined, createdAt: at(2026, 12, 22, 9, 1) });
  const rows = talkOf(state([first, second])).rows, people = new Map([["dana", { id: "dana", seed: 1, state: "working" }]]);
  const here = drawnRows(view(rows, { people })), away = drawnRows(view(rows));
  const of = (list: string[], id: string) => list.find((r) => r.includes(`data-asked="${id}"`))!;
  assert.match(of(here, "q2"), /<div class="tx">第二句<\/div><div class="state" role="status">排隊中<\/div><div class="state-why">Dana 正在忙，輪到這一則才會讀<button type="button" class="btn sm">看 Dana 的對話<\/button><\/div><div class="queued"><div class="queued-acts"><button type="button" class="btn sm">收回<\/button><button type="button" class="btn sm">改<\/button><\/div><\/div><\/div><\/article>$/);
  assert.match(of(away, "q2"), /<div class="state-why">Dana 正在忙，輪到這一則才會讀<\/div><div class="queued"><div class="queued-acts"><button type="button" class="btn sm">收回<\/button><button type="button" class="btn sm">改<\/button><\/div><\/div><\/div><\/article>$/, "not on the floor: no way to their conversation");
  assert.ok(!of(here, "q1").includes("state"), "being done: no mark on what was said; who is at it stands under it");
  assert.ok(here.some((r) => r.includes("Dana · 處理中…")));
  // Its turn come: the mark and the why are gone.
  const then = drawnRows(view(talkOf(state([{ ...first, status: "done", summary: "好" }, { ...second, status: "running" }])).rows, { people }));
  assert.ok(!of(then, "q2").includes("state"));
  // Signed-out, or some not sent: said over the box.
  const kept = keptFor();
  assert.ok(!frontOf({ state: state([]), lastOk: 1 }, { kept }).includes("沒送出"));
});

// ---- replying to one answer ("reply" in MOVED): the button under it, the line over the box, and what the store keeps and sends ----
const { replyText, replyTo, REPLY } = await import("../src/hub/web/front-item.js");
const { replyingText, NO_REPLY } = await import("../src/hub/web/front-box.js");
const { replyOf, firstLine, REPLY_LINE, REPLY_GONE, FRONT_DRAFT: DRAFT_AT, whyNotAsked: whyNot2 } = await import("../src/hub/web/front-store.js");
const { leadsOf } = await import("../src/hub/web/front.js");

test("reply: a switch of its own, on a line of its own after the others, with its name in the page's own words", async () => {
  const { PARTS } = await import("../src/hub/web/place.js");
  assert.equal(MOVED[MOVED.indexOf("fresh") + 1], "reply");
  assert.equal((PARTS as any).reply, "回覆對象");
  const src = readFileSync(new URL("../src/hub/web/place.js", import.meta.url), "utf8");
  assert.equal(src.split("\n").filter((l) => l === 'MOVED.push("reply");').length, 1, "one line, alone");
  assert.ok(!/export const MOVED = \[[^\]]*reply/.test(src), "not in the line the earlier tests change to the letter");
});

test("the first line of what is replied to: the first that has anything on it, as written, 40 characters at most; the samples come through to the letter", () => {
  assert.equal(REPLY_LINE, 40);
  assert.equal(firstLine(LINES), "第一行");
  // The sample in square brackets is longer than 40: its first 40 characters, to the letter, and …
  assert.ok([...SQUARE].length > 40);
  assert.equal(firstLine(`\n\n  ${SQUARE}  \n第二行`), `${SQUARE.slice(0, 40)}…`);
  assert.equal(firstLine("[x](y) 和 [[雙層]]"), "[x](y) 和 [[雙層]]");
  assert.equal(firstLine(ANGLE), ANGLE);
  assert.equal(firstLine(LONG), `${"長".repeat(40)}…`);
  assert.equal(firstLine("字".repeat(40)), "字".repeat(40));
  for (const none of ["", "\n \n", null, undefined]) assert.equal(firstLine(none), "");
  assert.equal(replyingText({ line: SQUARE, name: "Kai" }), `正在回：${SQUARE}・給 Kai`);
  assert.equal(NO_REPLY, "取消回覆對象");
});

test("回覆 under every answer when the rows are given the way to reply, and under nothing else; an answer the desk passed on names the lead; without the way, no button at all", () => {
  const s = busy();
  (s.tasks as any[]).find((t) => t.id === "f2").report = { relayOf: "lead" };
  const talk = talkOf(s, { open: new Set(["q1"]) }), leads = leadsOf(s.tasks);
  assert.equal(leads.get("lead"), "Kai");
  const on = { reply: () => {} };
  const rows = drawnRows(view(talk.rows, { on, leads }));
  const answers = talk.rows.filter((p: any) => p.kind === "answer").length;
  assert.ok(answers >= 3);
  assert.equal(rows.filter((r) => r.includes('class="btn sm reply-to"')).length, answers);
  for (const r of rows) assert.equal(r.includes("reply-to"), /aria-label="[^"]* 的回答"/.test(r), r.slice(0, 80));
  // The button is the last thing of the answer, and named as the old page names it.
  const relayed = rows.find((r) => r.includes("修好了，到待辦合併"))!, plain = rows.find((r) => r.includes("另一件好了"))!;
  assert.ok(relayed.endsWith('<button type="button" class="btn sm reply-to">回覆 Kai</button></div></article>'), relayed.slice(-120));
  assert.ok(plain.endsWith('<button type="button" class="btn sm reply-to">回覆</button></div></article>'), plain.slice(-120));
  assert.deepEqual([REPLY, replyText(null), replyText("Kai")], ["回覆", "回覆", "回覆 Kai"]);
  // Without the way (no "reply" in MOVED): to the letter what it was before.
  const none = view(talk.rows, { leads });
  assert.ok(!none.includes("reply-to") && !none.includes("回覆"));
  assert.equal(view(talk.rows, { on, leads }).replace(/<button type="button" class="btn sm reply-to">回覆(?: Kai)?<\/button>/g, ""), none);
  // What a press keeps: the office's id of the answer, its first line, and whom the reply goes to.
  const p = talk.rows.find((x: any) => x.key === "answer:f2");
  assert.deepEqual(replyTo(p, "Kai"), { task: "f2", line: "修好了，到待辦合併", name: "Kai" });
  assert.deepEqual(replyTo(p), { task: "f2", line: "修好了，到待辦合併", name: "Dana" });
  assert.deepEqual(replyTo({ ...p, t: { ...p.t, summary: "", status: "failed" } }), { task: "f2", line: "沒有做完", name: "Dana" });
  // A row is drawn again when the lead it names is another, and not otherwise.
  const props = rowProps(p, { ...NOBODY, on, leads });
  assert.equal((props as any).lead, "Kai");
  assert.ok(sameRow(props, rowProps(p, { ...NOBODY, on, leads })));
  assert.ok(!sameRow(props, rowProps(p, { ...NOBODY, on, leads: new Map([["lead", "Bo"]]) })));
  assert.ok(!sameRow(props, rowProps(p, { ...NOBODY, on })));
});

test("the answer being replied to is never folded into 更早的 N 則進度", () => {
  const s = busy(), folded = talkOf(s).rows.map((p: any) => p.key);
  assert.ok(!folded.includes("answer:f1"), "folded, as it is");
  const kept = talkOf(s, { keep: (p: any) => p.kind === "answer" && p.t?.id === "f1" }).rows.map((p: any) => p.key);
  assert.ok(kept.includes("answer:f1"));
});

test("the box while replying: a line over it says which message and to whom, × is named 取消回覆對象, 交給 shows who gets it and cannot be chosen, the button is still 交辦; the samples are text", () => {
  const offices = [{ id: "main", name: "Main" }, { id: "shop", name: "店" }];
  const plain = drawn(FrontBox, { offices, on: {} });
  assert.ok(!plain.includes("fbox-reply") && !plain.includes("正在回") && !plain.includes("disabled"));
  for (const line of [firstLine(LINES), firstLine(SQUARE), firstLine(ANGLE), firstLine(LONG)]) {
    const box = drawn(FrontBox, { offices, on: {}, reply: { task: "f2", line, name: "Kai" } });
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    assert.ok(box.includes(`<div class="fbox-reply"><span role="status">正在回：${esc(line)}・給 Kai</span><button type="button" class="btn" aria-label="取消回覆對象" title="取消回覆對象">×</button></div>`), box);
    assert.ok(box.includes('<select disabled=""><option value="reply" selected="">Kai</option></select>'), box);
    assert.ok(!box.includes("前台（自動分派）"));
    assert.ok(box.includes('<button type="button" class="btn primary">交辦</button>'));
    assert.ok(!/<(b|img)[ >]/.test(box), "nothing written becomes an element");
  }
});

test("the store: what is replied to is kept with the draft and is there again; sent as replyTo and to no office by name; × sends none; not taken because the message is gone says so, and taken back it replies to it still", async () => {
  const win = askWindow((n) => (n === 2 ? { status: 400, body: { error: "no message gone-1 to reply to" } } : { status: 200, body: { id: `t${n}` } }));
  const store = new FrontStore(win as any);
  assert.equal(store.draftReply(), null);
  store.keepDraft("寫到一半", "店");
  store.keepReply({ task: "f2", line: firstLine(SQUARE), name: "Kai" });
  assert.deepEqual(JSON.parse(win.kept.get(DRAFT_AT)!), { text: "寫到一半", office: "店", reply: { task: "f2", line: `${SQUARE.slice(0, 40)}…`, name: "Kai" } });
  // Another page of the same tab (loaded again) has it.
  const again = new FrontStore(win as any);
  assert.deepEqual(again.draftReply(), { task: "f2", line: `${SQUARE.slice(0, 40)}…`, name: "Kai" });
  assert.deepEqual(again.draft(), { text: "寫到一半", office: "店" });
  // Writing on keeps it; only keepReply(null) ends it.
  store.keepDraft("寫到一半了", "店");
  assert.equal(store.draftReply()?.task, "f2");
  // Sent: replyTo with the id alone, and no office.
  const sent = store.send(`${LINES}\n${ANGLE}`, { office: "店", reply: store.draftReply() });
  store.keepReply(null);
  await (sent as any).done;
  assert.deepEqual(win.calls[0].body, { text: `${LINES}\n${ANGLE}`, replyTo: { task: "f2" } });
  assert.deepEqual([store.now.rows[0].state, store.now.rows[0].office, store.now.rows[0].reply], ["taken", "", { task: "f2", line: `${SQUARE.slice(0, 40)}…`, name: "Kai" }]);
  assert.equal(win.kept.get(DRAFT_AT), undefined, "taken: the draft and what it replied to are gone");
  // The message is not there any more: not sent, and why, with the way on.
  store.keepReply({ task: "gone-1", line: "不在了的那一則", name: "Dana" });
  const lost = store.send("再回一次", { reply: store.draftReply() });
  store.keepReply(null);
  await (lost as any).done;
  assert.deepEqual([store.now.rows[1].state, store.now.rows[1].why], ["failed", "那一則已經不在了，沒有送出。按 × 改成新的一件事再送。"]);
  assert.equal(REPLY_GONE, "那一則已經不在了，沒有送出。按 × 改成新的一件事再送。");
  assert.equal(whyNot2(400, "no question 12345678 to reply to"), REPLY_GONE);
  assert.notEqual(whyNot2(400, "no office gone"), REPLY_GONE);
  // Taken back: the words and what they replied to, in the box again (where × ends it).
  const back = store.takeBack(store.now.rows[1].key)!;
  assert.deepEqual(back, { text: "再回一次", office: "", reply: { task: "gone-1", line: "不在了的那一則", name: "Dana" } });
  assert.equal(store.draftReply()?.task, "gone-1");
  // ×, then sent: nothing of a reply goes.
  store.keepReply(null);
  await (store.send("再回一次", { office: "店", reply: store.draftReply() }) as any).done;
  assert.deepEqual(win.calls[2].body, { text: "再回一次", office: "店" });
  // A question is replied to by its own id; what is no reply is none; the same words to another message are another thing sent.
  assert.deepEqual(replyOf({ question: "q9", line: "問", name: "Kai" }), { question: "q9", line: "問", name: "Kai" });
  for (const none of [null, undefined, {}, { task: "" }, { task: 7 }, "f2"]) assert.equal(replyOf(none as any), null);
  const a = store.send("同一句", { reply: { task: "a1", line: "", name: "" } }), b = store.send("同一句", { reply: { task: "b1", line: "", name: "" } }), c = store.send("同一句", { reply: { task: "a1", line: "", name: "" } });
  assert.notEqual((a as any).key, (b as any).key);
  assert.equal((a as any).key, (c as any).key, "pressed twice while on its way: sent once");
  await Promise.all([(a as any).done, (b as any).done]);
  assert.deepEqual(win.calls.slice(3).map((x) => x.body.replyTo), [{ task: "a1" }, { task: "b1" }]);
});

test("what was just said in reply, while it is on its way: to whom the reply goes, and the line it replies to over the words", () => {
  const row = { key: "asked-1", text: "好，就這樣", office: "", state: "sending", reply: { task: "f2", line: ANGLE, name: "Kai" } };
  const got = drawn(SaidRows, { rows: [row], on: {}, now: 0 });
  assert.ok(got.includes('<div class="who">你 → Kai · '), got);
  assert.ok(got.includes(`<div class="quoted">${ANGLE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div><div class="tx">好，就這樣</div>`), got);
  assert.ok(!drawn(SaidRows, { rows: [{ ...row, reply: undefined }], on: {}, now: 0 }).includes("quoted"));
});

// ---- one matter (things.js): which matter a row is of, its name, the marks over the rows and the row that shows one alone ----
const { thingsOf, thingName, thingTabs, inThing, thingText, underWay, THING_NAME, THINGS_SHOWN, THING_COLOURS, waitsText } = await import("../src/hub/web/things.js");
const { tagsOf: marksOf, thingOfRow, FrontThings } = await import("../src/hub/web/front.js");
const { ThingTag } = await import("../src/hub/web/front-item.js");

/** Two matters taken up in turn: 甲, 乙, a reply to 甲's answer, a reply to 乙's (being done), and a reply to that reply of 甲's (waiting). */
function twoMatters() {
  return state([
    task("a", { body: `${OWN}甲：修登入`, createdAt: 10, updatedAt: 20, summary: "甲收到了" }),
    task("b", { body: `${OWN}乙：另一件`, createdAt: 30, updatedAt: 40, summary: "乙收到了" }),
    task("a2", { body: `${OWN}甲的後續`, createdAt: 50, updatedAt: 60, summary: "甲後續好了", replyTo: { kind: "answer", id: "a", excerpt: "甲收到了" } }),
    task("b2", { body: `${OWN}乙的後續`, createdAt: 70, updatedAt: 70, status: "running", summary: undefined, replyTo: { kind: "answer", id: "b", excerpt: "乙收到了" } }),
    task("a3", { body: `${OWN}甲再一句`, createdAt: 80, updatedAt: 80, status: "queued", summary: undefined, replyTo: { kind: "answer", id: "a2", excerpt: "甲後續好了" } }),
  ]);
}

test("thingsOf: what is said in reply to a row of a matter, and the answer to it, are of that matter; what replies to nothing begins one; two things said one right after the other are two", () => {
  const s = twoMatters(), talk = talkOf(s), sorted = thingsOf(talk.pieces, s);
  assert.deepEqual(sorted.things.map((x: any) => [x.id, x.no, x.name, x.colour, x.going]), [["a", 1, "甲：修登入", 0, true], ["b", 2, "乙：另一件", 1, true]]);
  const of = (key: string) => sorted.by.get(key);
  assert.deepEqual(["asked:a", "answer:a", "asked:a2", "answer:a2", "asked:a3", "going:a3"].map(of), ["a", "a", "a", "a", "a", "a"], "the reply, its answer, and a reply to that reply");
  assert.deepEqual(["asked:b", "answer:b", "asked:b2", "going:b2"].map(of), ["b", "b", "b", "b"]);
  assert.equal(sorted.by.size, talk.pieces.length, "every row is of a matter");
  assert.deepEqual([sorted.group("a2"), sorted.group("b2"), sorted.group("nope")], ["a", "b", null]);
  // What a reply to the matter replies to: its newest answer and who gave it; with no answer yet, what it began with.
  assert.deepEqual(sorted.things[0].last, { task: "a2", name: "Dana" });
  const fresh = state([task("n", { body: `${OWN}新的`, status: "running", summary: undefined })]);
  assert.deepEqual(thingsOf(talkOf(fresh).pieces, fresh).things[0].last, { task: "n", name: "Dana" });
  // Without what they reply to, each is a matter of its own: two said one right after the other with nothing between are two.
  const two = state([task("x", { body: `${OWN}緊鄰的第一句`, createdAt: 1, updatedAt: 1, status: "running", summary: undefined }), task("y", { body: `${OWN}緊鄰的第二句`, createdAt: 2, updatedAt: 2, status: "queued", summary: undefined })]);
  assert.deepEqual(thingsOf(talkOf(two).pieces, two).things.map((x: any) => [x.id, x.name]), [["x", "緊鄰的第一句"], ["y", "緊鄰的第二句"]]);
  // A reply to something that is not among the rows (older than what is shown) begins a matter here; a reply to a question does too.
  const lost = state([task("r", { body: `${OWN}回一則看不到的`, replyTo: { kind: "answer", id: "gone" } }), task("q", { body: `${OWN}答提問`, replyTo: { kind: "question", id: "a" } }), task("a", { body: `${OWN}甲` })]);
  assert.equal(thingsOf(talkOf(lost).pieces, lost).things.length, 3);
  // What the desk passed to a lead, and the lead's answer the desk passed on, are of the request they follow from.
  const b = busy(), passed = thingsOf(talkOf(b, { open: new Set(["q1"]) }).pieces, b);
  for (const key of ["asked:q1", "passed:lead", "answer:f1", "answer:f2"]) assert.equal(passed.by.get(key), "q1", key);
  assert.equal(passed.by.get("question:ask1"), undefined, "a question whose asker is at work on none of these is of no matter");
  assert.deepEqual(thingsOf([], {}).things, []);
  assert.deepEqual(thingsOf(null as any, null as any).things, []);
});

test("a matter's name: its plan's title when it has a plan, else the first line of what it began with; 20 characters at most, as written; the samples make no element", () => {
  assert.equal(THING_NAME, 20);
  assert.equal(thingName(LINES), "第一行");
  assert.equal(thingName("[x](y) 和 [[雙層]]"), "[x](y) 和 [[雙層]]");
  assert.equal(thingName(SQUARE), `${SQUARE.slice(0, 20)}…`);
  assert.equal(thingName(ANGLE), `${ANGLE.slice(0, 20)}…`);
  assert.equal(thingName(LONG), `${"長".repeat(20)}…`);
  assert.equal(thingName("字".repeat(20)), "字".repeat(20));
  // Named by its plan (the page is given which request a plan follows from: plan.forTask), by the newest when there are two.
  const s = { ...busy(), plans: [{ id: "p1", title: "登入改版", forTask: "lead", createdAt: 5 }, { id: "p2", title: ANGLE, forTask: "q1", createdAt: 9 }, { id: "p3", title: "別人的", forTask: "nope", createdAt: 10 }] };
  const sorted = thingsOf(talkOf(s).pieces, s, [{ id: "plan:p2", kind: "plan" }, { id: "land:p2", kind: "land" }, { id: "question:zz", kind: "question" }]);
  const q1 = sorted.things.find((x: any) => x.id === "q1");
  assert.deepEqual([q1.name, q1.planned, q1.waits, q1.going], [`${ANGLE.slice(0, 20)}…`, true, 2, true]);
  assert.equal(sorted.things.find((x: any) => x.id === "q2").name, "另一件");
  assert.equal(thingText(q1), `1・${ANGLE.slice(0, 20)}…`);
  const tag = drawn(ThingTag, { x: q1 });
  const asText = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  assert.equal(ANGLE.slice(0, 20), "<b>粗體</b> 和 <img src");
  assert.equal(tag, `<div class="thing-tag c0" data-thing="q1"><span class="no">1</span>${asText(ANGLE.slice(0, 20))}…</div>`);
  assert.ok(!/<(b|img)[ >]/.test(tag), "nothing written becomes an element");
  assert.ok(drawn(ThingTag, { x: q1, mine: true }).startsWith('<div class="thing-tag c0 mine"'));
  // Six grounds in turn: the seventh matter has the first's, and its number says which it is.
  const many = state(Array.from({ length: 8 }, (_, i) => task(`m${i}`, { body: `${OWN}第 ${i + 1} 件`, createdAt: i + 1, updatedAt: i + 1 })));
  assert.equal(THING_COLOURS, 6);
  assert.deepEqual(thingsOf(talkOf(many).pieces, many).things.map((x: any) => [x.no, x.colour]), [[1, 0], [2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 0], [8, 1]]);
});

test("the marks over the rows: where a matter is taken up again after another, and over one named by its plan; not over the words a matter began with, which say it themselves; none with one matter", () => {
  const s = twoMatters(), talk = talkOf(s), sorted = thingsOf(talk.pieces, s), tags = marksOf(talk.rows, sorted);
  assert.deepEqual(talk.rows.map((p: any) => p.key), ["asked:a", "answer:a", "asked:b", "answer:b", "asked:a2", "answer:a2", "asked:b2", "going:b2", "asked:a3", "going:a3"]);
  assert.deepEqual([...tags].map(([key, x]: any) => [key, thingText(x)]), [["asked:a2", "1・甲：修登入"], ["asked:b2", "2・乙：另一件"], ["asked:a3", "1・甲：修登入"]]);
  // Drawn: each mark is right before its row, and the rows themselves are to the letter what they are without marks.
  const plain = view(talk.rows), marked = view(talk.rows, { tags });
  assert.equal(marked.split('<div class="thing-tag').length - 1, 3);
  assert.equal(marked.replace(/<div class="thing-tag[^>]*>.*?<\/div>/g, ""), plain);
  assert.ok(marked.includes('<div class="thing-tag c0 mine" data-thing="a"><span class="no">1</span>甲：修登入</div><article class="fi me" aria-label="你說的" data-asked="a2">'));
  // One matter alone shown: its rows stand together, so only where it is named by other words than its own.
  const alone = talk.rows.filter((p: any) => inThing(thingOfRow(p, sorted), "a", sorted.things));
  assert.deepEqual(alone.map((p: any) => p.key), ["asked:a", "answer:a", "asked:a2", "answer:a2", "asked:a3", "going:a3"]);
  assert.equal(marksOf(alone, sorted).size, 0);
  // Named by a plan: the mark is over the words it began with too.
  const planned = { ...s, plans: [{ id: "p", title: "登入改版", forTask: "a", createdAt: 1 }] }, ps = thingsOf(talkOf(planned).pieces, planned);
  assert.deepEqual([...marksOf(talkOf(planned).rows, ps)].map(([key, x]: any) => [key, x.name]), [["asked:a", "登入改版"], ["asked:a2", "登入改版"], ["asked:b2", "乙：另一件"], ["asked:a3", "登入改版"]]);
  // One matter in all: nothing to tell apart.
  const one = state([task("a", { body: `${OWN}甲` }), task("a2", { body: `${OWN}甲的後續`, createdAt: 5, replyTo: { kind: "answer", id: "a" } })]);
  assert.equal(marksOf(talkOf(one).rows, thingsOf(talkOf(one).pieces, one)).size, 0);
  // A row that folds is of the request it stands under.
  const b = busy(), bt = talkOf(b), bs = thingsOf(bt.pieces, b);
  assert.equal(thingOfRow(bt.rows.find((p: any) => p.kind === "earlier"), bs), "q1");
});

test("the row that shows one matter alone: a tablist of 全部, 等你 N while any waits, and the matters under way (eight at most, then 更多); the one chosen is marked; nothing while fewer than two are under way", () => {
  const s = twoMatters(), sorted = thingsOf(talkOf(s).pieces, s);
  const row = drawn(FrontThings, { things: sorted.things, on: {} });
  assert.equal(row, '<div class="front-things" role="tablist" aria-label="只看一件事"><button type="button" role="tab" class="thing-tab on" aria-selected="true">全部</button><button type="button" role="tab" class="thing-tab c0" aria-selected="false">1・甲：修登入</button><button type="button" role="tab" class="thing-tab c1" aria-selected="false">2・乙：另一件</button></div>');
  const chosen = drawn(FrontThings, { things: sorted.things, chosen: "b", on: {} });
  assert.ok(chosen.includes('class="thing-tab on" aria-selected="false"') === false && chosen.includes('<button type="button" role="tab" class="thing-tab c1 on" aria-selected="true">2・乙：另一件</button>'));
  assert.ok(chosen.includes('<button type="button" role="tab" class="thing-tab" aria-selected="false">全部</button>'));
  // 等你 N: how many matters wait on the user.
  const waiting = sorted.things.map((x: any, i: number) => ({ ...x, waits: i === 0 ? 2 : 0 }));
  assert.ok(drawn(FrontThings, { things: waiting, on: {} }).includes('<button type="button" role="tab" class="thing-tab waits" aria-selected="false">等你 1</button>'));
  assert.equal(waitsText(3), "等你 3");
  assert.equal(inThing("a", "waits", waiting), true);
  assert.equal(inThing("b", "waits", waiting), false);
  assert.equal(inThing(null, "waits", waiting), false);
  assert.deepEqual([inThing("a", null, waiting), inThing(null, null, waiting), inThing("a", "b", waiting), inThing(null, "b", waiting)], [true, true, false, false]);
  // Fewer than two under way and none chosen: no row. One that ended and is chosen still stands there.
  const done = sorted.things.map((x: any) => ({ ...x, going: x.id === "a" }));
  assert.equal(drawn(FrontThings, { things: done, on: {} }), "");
  assert.ok(drawn(FrontThings, { things: done, chosen: "b", on: {} }).includes("2・乙：另一件"));
  assert.deepEqual(underWay(done, "b").map((x: any) => x.id), ["a", "b"]);
  // Eleven under way: the newest eight and 更多 3; the one chosen among the older ones takes a place; 更多 pressed, all.
  const many = Array.from({ length: 11 }, (_, i) => ({ id: `m${i}`, no: i + 1, name: `第 ${i + 1} 件`, colour: i % 6, going: true, waits: 0 }));
  assert.equal(THINGS_SHOWN, 8);
  assert.deepEqual([thingTabs(many).shown.map((x) => x.no), thingTabs(many).more], [[4, 5, 6, 7, 8, 9, 10, 11], 3]);
  assert.deepEqual([thingTabs(many, { chosen: "m0" }).shown.map((x) => x.no), thingTabs(many, { chosen: "m0" }).more], [[1, 5, 6, 7, 8, 9, 10, 11], 3]);
  assert.deepEqual([thingTabs(many, { all: true }).shown.length, thingTabs(many, { all: true }).more], [11, 0]);
  assert.ok(drawn(FrontThings, { things: many, on: {} }).endsWith('<button type="button" class="thing-tab more">更多 3</button></div>'));
});

// ---- with nothing chosen to reply to: what waits on the user, which of it can be replied to, and what the box says and asks ----
const { waitingOf, unchosenOf, WAITING_SHOWN } = await import("../src/hub/web/things.js");
const { NEW_THING, unchosenText, WHICH, NONE_OF, restText } = await import("../src/hub/web/front-box.js");

test("what waits and can be replied to: a question by its own id; a card of a plan, and a report, by the newest row of their matter; what cannot be traced is counted and not offered; two for one row are one", () => {
  const s = { ...twoMatters(), plans: [{ id: "p1", title: "登入改版", forTask: "a", createdAt: 1 }, { id: "p2", title: "沒有來源的計畫", createdAt: 2 }], questions: [{ id: "q7", employeeId: "kai", text: `${SQUARE}\n第二行`, createdAt: 9 }] };
  const sorted = thingsOf(talkOf(s).pieces, s);
  const needs = [{ id: "question:q7", kind: "question", title: "Kai 問你" }, { id: "plan:p1", kind: "plan", title: "核准計畫：登入改版" }, { id: "land:p1", kind: "land", title: "合併" }, { id: "plan:p2", kind: "plan", title: "核准" }, { id: "waiting:kai:5", kind: "waiting", title: "Kai 在終端機裡等你" }, { id: "question:gone", kind: "question", title: "?" }];
  const reports = [{ id: "r1", owed: true, taskId: "b2", needs: "請回覆乙的日期" }, { id: "r2", owed: true, needs: "追不到的回報" }, { id: "r3", owed: false, taskId: "a" }];
  const w = waitingOf({ needs, reports, sorted, state: s });
  assert.equal(w.all, 8, "every card given and every report owed");
  assert.deepEqual(w.items, [
    { key: "question:q7", title: "Kai 問你", line: SQUARE, reply: { question: "q7", line: `Kai 問你：${SQUARE}`, name: "Kai" } },
    { key: "task:a2", title: "登入改版", line: "核准計畫：登入改版", reply: { task: "a2", line: "登入改版", name: "Dana" } },
    { key: "task:b", title: "乙：另一件", line: "請回覆乙的日期", reply: { task: "b", line: "乙：另一件", name: "Dana" } },
  ]);
  assert.equal(w.rest, 4, "the plan from no request, the terminal, the question that is gone, the report of no row (the second card of the same plan is the first's)");
  assert.equal(WAITING_SHOWN, 5);
  // What the box makes of it.
  assert.deepEqual(unchosenOf({ all: 0, items: [], rest: 0 }), { is: "new" });
  assert.deepEqual(unchosenOf(null as any), { is: "new" });
  assert.deepEqual(unchosenOf({ all: 1, items: [w.items[0]], rest: 0 }), { is: "one", item: w.items[0] });
  assert.deepEqual(unchosenOf({ all: 1, items: [], rest: 1 }), { is: "none", n: 1 });
  assert.deepEqual(unchosenOf({ all: 2, items: [w.items[0]], rest: 1 }), { is: "none", n: 2 }, "one that can be chosen beside one that cannot: nothing to choose among, and not taken for granted");
  assert.deepEqual(unchosenOf(w), { is: "pick", n: 8 });
  assert.deepEqual(waitingOf({}), { all: 0, items: [], rest: 0 });
});

test("the box with nothing chosen: 新的一件事 when nothing waits; none chosen and how many wait, with 新的一件事 to press only when there is something to choose among; one alone says it is the only one", () => {
  const offices = [{ id: "main", name: "Main" }];
  assert.ok(!drawn(FrontBox, { offices, on: {} }).includes("fbox-new"), "without the part, nothing");
  assert.ok(drawn(FrontBox, { offices, on: {}, unchosen: { is: "new" } }).includes('<div class="fbox-new" role="status">新的一件事</div><div class="fbox-row">'));
  assert.ok(drawn(FrontBox, { offices, on: {}, unchosen: { is: "none", n: 2 } }).includes('<div class="fbox-new" role="status">還沒選對象・2 件在等你</div><div class="fbox-row">'));
  assert.ok(drawn(FrontBox, { offices, on: {}, unchosen: { is: "pick", n: 3 } }).includes('<div class="fbox-new unchosen"><span role="status">還沒選對象・3 件在等你</span><button type="button" class="btn">新的一件事</button></div><div class="fbox-row">'));
  assert.deepEqual([NEW_THING, unchosenText(4), WHICH, NONE_OF, restText(1)], ["新的一件事", "還沒選對象・4 件在等你", "這句話是回哪一件？", "都不是，是新的一件事", "另有 1 件在待辦，這裡回不到，請到待辦處理"]);
  const only = drawn(FrontBox, { offices, on: {}, reply: { question: "q7", line: "Kai 問你：要不要區分大小寫？", name: "Kai", only: true } });
  assert.ok(only.includes('<span role="status">正在回：Kai 問你：要不要區分大小寫？（只有這一件在等你）</span><button type="button" class="btn" aria-label="取消回覆對象"'), only);
  assert.ok(!only.includes("fbox-new"));
});

test("asked which: a dialog named 這句話是回哪一件？ over the box, an answer a line with the matter's name and the first line as written, five at most then 更多, 都不是 last, and under them what cannot be replied to from here", () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ key: `k${i}`, title: i === 0 ? thingName(ANGLE) : `第 ${i + 1} 件`, line: i === 0 ? SQUARE : `第 ${i + 1} 行` }));
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const box = drawn(FrontBox, { offices: [], on: {}, unchosen: { is: "pick", n: 8 }, ask: { items, shown: 5, rest: 1 } });
  const which = box.slice(box.indexOf('<div class="fbox-which"'), box.indexOf('<div class="fbox-row">'));
  assert.ok(which.startsWith('<div class="fbox-which" role="dialog" aria-label="這句話是回哪一件？"><div class="fbox-which-h">這句話是回哪一件？</div>'));
  assert.equal(which.split('class="btn which"').length - 1, 5);
  assert.ok(which.includes(`<button type="button" class="btn which"><b>${esc(thingName(ANGLE))}</b><span>${esc(SQUARE)}</span></button>`), which);
  assert.ok(which.endsWith('<button type="button" class="btn which more">更多 2</button><button type="button" class="btn which new">都不是，是新的一件事</button><a class="fbox-which-rest" href="#needs">另有 1 件在待辦，這裡回不到，請到待辦處理</a></div>'), which.slice(-300));
  assert.ok(!/<img[ >]/.test(which) && which.split("<b>").length - 1 === 5, "the only elements are the dialog's own");
  const all = drawn(FrontBox, { offices: [], on: {}, ask: { items, shown: 7, rest: 0 } });
  assert.equal(all.split('class="btn which"').length - 1, 7);
  assert.ok(!all.includes("更多") && !all.includes("fbox-which-rest"));
});

test("the store: marked as a new matter it is sent with fresh: true, never beside what it replies to; unmarked, no fresh at all", async () => {
  const win = askWindow((n) => ({ status: 200, body: { id: `t${n}` } })), store = new FrontStore(win as any);
  await (store.send("新的一件", { fresh: true }) as any).done;
  await (store.send("新的一件給店", { office: "店", fresh: true }) as any).done;
  await (store.send("回一則", { fresh: true, reply: { task: "a", line: "", name: "" } }) as any).done;
  await (store.send("沒有標", {}) as any).done;
  await (store.send("不是 true", { fresh: "yes" as any }) as any).done;
  assert.deepEqual(win.calls.map((c) => c.body), [{ text: "新的一件", fresh: true }, { text: "新的一件給店", office: "店", fresh: true }, { text: "回一則", replyTo: { task: "a" } }, { text: "沒有標" }, { text: "不是 true" }]);
  // The same words marked and unmarked are two things sent.
  const a = store.send("同一句", { fresh: true }), b = store.send("同一句", {});
  assert.notEqual((a as any).key, (b as any).key);
  await Promise.all([(a as any).done, (b as any).done]);
});

// ---- an answer written before what the user said next of the same matter (things.js's late, front-item.js's note) ----
const { beforeSaid } = await import("../src/hub/web/things.js");
const { lateText } = await import("../src/hub/web/front-item.js");

test("late: an answer begun before what the user said next of the same matter, and come after it, is marked with when that was said; begun after it, come before it, of another matter, or with nothing more said: not; of two things said, the later", () => {
  const reply = (id: string) => ({ kind: "answer", id, excerpt: "" });
  const lateOf = (tasks: object[]) => { const s = state(tasks), sorted = thingsOf(talkOf(s).pieces, s); return [...sorted.late]; };
  // Begun at 10, the user said more of it at 50, it came at 60.
  const early = task("a", { body: `${OWN}甲`, createdAt: 10, updatedAt: 60, summary: "甲的回答" });
  const more = task("a2", { body: `${OWN}甲補充`, createdAt: 50, updatedAt: 50, status: "queued", summary: undefined, replyTo: reply("a") });
  assert.deepEqual(lateOf([early, more]), [["a", 50]]);
  // It came before the user said more: not marked. Nor is the answer to those later words (begun when they were said).
  assert.deepEqual(lateOf([{ ...early, updatedAt: 40 }, { ...more, status: "done", updatedAt: 70, summary: "補充的回答" }]), []);
  assert.deepEqual([...thingsOf(talkOf(twoMatters()).pieces, twoMatters()).late], [], "two matters taken up in turn, every answer come before the next words of its own matter");
  // Nothing more said: not marked.
  assert.deepEqual(lateOf([early]), []);
  // What was said in between is of another matter (it replies to nothing): not marked.
  assert.deepEqual(lateOf([early, task("b", { body: `${OWN}乙`, createdAt: 50, updatedAt: 50, status: "queued", summary: undefined })]), []);
  // Two things said of the same matter while it was written: the later one's time.
  const again = task("a3", { body: `${OWN}甲再補充`, createdAt: 55, updatedAt: 55, status: "queued", summary: undefined, replyTo: reply("a") });
  assert.deepEqual(lateOf([early, more, again]), [["a", 55]]);
  // An answer of the same matter begun after the last thing said (the answer to it, come later): not marked, beside one that is.
  assert.deepEqual(lateOf([early, more, { ...again, status: "done", updatedAt: 90, summary: "再補充的回答" }]), [["a", 55]]);
  // Said after it came: the mark is not taken back, and not moved, by words that came later still.
  assert.deepEqual(lateOf([early, more, { ...again, createdAt: 80, updatedAt: 80 }]), [["a", 50]]);
});

test("a late answer is drawn whole, with a note that says so in words (role note) over its text; the others have none; its report does not wait on the user", () => {
  const said = at(2026, 12, 23, 9, 5);
  const s = state([
    task("a", { body: `${OWN}甲`, createdAt: said - 60000, updatedAt: said + 60000, summary: "甲的回答" }),
    task("a2", { body: `${OWN}甲補充`, createdAt: said, updatedAt: said + 120000, summary: "補充的回答", replyTo: { kind: "answer", id: "a", excerpt: "" } }),
  ]);
  const talk = talkOf(s), sorted = thingsOf(talk.pieces, s);
  assert.equal(beforeSaid(s.tasks[0]), said);
  assert.equal(beforeSaid(s.tasks[1]), null);
  assert.equal(beforeSaid(null), null);
  assert.equal(lateText(said), "寫於你 09:05 那句話之前");
  const rows = drawnRows(drawn(FrontView, { rows: talk.rows }));
  const late = rows.filter((r) => r.includes("late"));
  assert.equal(late.length, 1);
  assert.ok(late[0].startsWith('<article class="fi late" aria-label="Dana 的回答"'), late[0]);
  assert.ok(late[0].includes('<div class="late-note" role="note">寫於你 09:05 那句話之前</div>'), late[0]);
  assert.ok(late[0].includes("甲的回答"), "its words are all there");
  assert.equal(rows.filter((r) => r.includes("的回答\"")).length, 2, "neither answer is folded away or left out");
  assert.equal(keys(talk.rows).filter((k) => k.startsWith("answer:")).length, 2);
  // A report of the late answer that asks something does not wait; one of the other answer does.
  const w = waitingOf({ reports: [{ id: "r1", owed: true, taskId: "a", needs: "舊的" }, { id: "r2", owed: true, taskId: "a2", needs: "新的" }], sorted, state: s });
  assert.equal(w.all, 1);
  assert.deepEqual(w.items.map((x: any) => x.line), ["新的"]);
  // The same conversation read again with the answer no longer late (the task as the office gives it anew): no note.
  const s2 = state([task("a", { body: `${OWN}甲`, createdAt: said - 60000, updatedAt: said - 1000, summary: "甲的回答" }), s.tasks[1]]);
  const talk2 = talkOf(s2);
  thingsOf(talk2.pieces, s2);
  assert.ok(!drawn(FrontView, { rows: talk2.rows }).includes("late"));
});

// ---- taking back what waits its turn ("queue" in MOVED): the switch, what the office is asked and what its answers come to, what is kept, and the words given back ----
const { withdraw, NOT_BACK, takenBack, keepTakenBack, listenBack, giveBack } = await import("../src/hub/web/front-store.js");
const { TAKE_BACK, EDIT, NOT_NOW, TAKEN_BACK, EDIT_NOTE, takeBackAsk, filesAgain, backTo } = await import("../src/hub/web/front-item.js");

test("queue: a switch of its own, on a line of its own after the others, with its name in the page's own words", async () => {
  const { PARTS } = await import("../src/hub/web/place.js");
  assert.equal(MOVED[MOVED.indexOf("reply") + 1], "queue");
  assert.equal((PARTS as any).queue, "收回排隊的話");
  const src = readFileSync(new URL("../src/hub/web/place.js", import.meta.url), "utf8");
  assert.equal(src.split("\n").filter((l) => l === 'MOVED.push("queue");').length, 1, "one line, alone");
  assert.ok(!/export const MOVED = \[[^\]]*queue/.test(src), "not in the line the earlier tests change to the letter");
});

test("withdraw: POST /api/instruct/withdraw { task }; taken back, the words as they were said, what they replied to and how many files; refused, why by what the office answered (404: it was not started again)", async () => {
  const win = (status: number, body: unknown) => { const calls: any[] = []; return { calls, fetch: async (path: string, init: any) => { calls.push([path, init.method, JSON.parse(init.body)]); return { ok: status < 300, status, json: async () => { if (body === undefined) throw new Error("not JSON"); return body; } }; } }; };
  const ok = win(200, { ok: true, text: `${SQUARE}\n${ANGLE}`, replyTo: { kind: "answer", id: "a", excerpt: "甲收到了\n第二行" }, attachments: 2 });
  assert.deepEqual(await withdraw("t9", ok as any), { ok: true, text: `${SQUARE}\n${ANGLE}`, replyTo: { kind: "answer", id: "a", excerpt: "甲收到了\n第二行" }, attachments: 2 });
  assert.deepEqual(ok.calls, [["/api/instruct/withdraw", "POST", { task: "t9" }]]);
  assert.deepEqual(await withdraw("t9", win(200, { ok: true, text: "", attachments: 0 }) as any), { ok: true, text: "", replyTo: null, attachments: 0 });
  const why = async (status: number, body?: unknown) => (await withdraw("t9", win(status, body) as any) as any).why;
  assert.equal(await why(409, { ok: false, why: "started", error: "Dana is reading it already" }), "started");
  assert.equal(await why(409, { ok: false, why: "ended" }), "ended");
  assert.equal(await why(409, { ok: false, why: "none" }), "ended");
  assert.equal(await why(404, { error: "not found" }), "old");
  assert.equal(await why(404), "old", "an answer that is no JSON");
  // An office from before the request was added takes it for words said with nothing in them: 400, in these words.
  assert.equal(await why(400, { error: "say what you want or attach a file" }), "old");
  assert.equal(await why(401, { error: "sign in" }), "signIn");
  assert.equal(await why(500, {}), "failed");
  assert.equal(await why(200, { id: "t1" }), "failed", "an answer of some other shape took nothing back");
  assert.deepEqual(await withdraw("t9", { fetch: async () => { throw new Error("offline"); } } as any), { ok: false, why: "failed" });
  assert.equal(NOT_BACK.started("Dana"), "Dana 已經開始讀了，收不回。要補充就回覆這一則。");
  assert.equal(NOT_BACK.old(), "Atrium 更新後還沒有重開，現在還不能收回。");
  for (const say of Object.values(NOT_BACK)) assert.ok(/[\u4e00-\u9fff]/.test((say as any)("Dana")));
});

test("what was taken back is kept for the tab by its task; storage off or broken, nothing is and nothing throws. Words given back go to the box that listens, and to none once it stopped", () => {
  const kept = new Map<string, string>(), win = { sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } };
  assert.deepEqual(takenBack(win as any), {});
  keepTakenBack("t1", { edit: true, files: 2 }, win as any);
  keepTakenBack("t2", { edit: false }, win as any);
  assert.deepEqual(takenBack(win as any), { t1: { edit: true, files: 2 }, t2: { edit: false, files: 0 } });
  kept.set("atrium.front.withdrawn", "[not json");
  assert.deepEqual(takenBack(win as any), {});
  const off = { sessionStorage: { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); } } };
  assert.deepEqual(takenBack(off as any), {});
  keepTakenBack("t1", { edit: true }, off as any);
  const got: any[] = [], stop = listenBack((w: any) => got.push(w));
  assert.equal(giveBack({ text: LINES, officeId: "shop" }), true);
  stop();
  assert.equal(giveBack({ text: "沒有人聽" }), false);
  assert.deepEqual(got, [{ text: LINES, officeId: "shop" }]);
});

test("the row of what waits its turn: 收回 and 改 under it; taken back (known in this tab) it stays and says 已收回，沒有送出, with what to do when it was to be written again; cancelled otherwise, as before; what it replied to comes back as the box takes it", () => {
  const kept = new Map<string, string>(), had = (globalThis as any).sessionStorage;
  (globalThis as any).sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  try {
    const s = state([
      task("busy", { body: `${OWN}第一句`, status: "running", summary: undefined, createdAt: 1 }),
      task("w", { body: `${OWN}還在排隊`, status: "queued", summary: undefined, createdAt: 2 }),
      task("back", { body: `${OWN}收回的`, status: "cancelled", summary: undefined, createdAt: 3 }),
      task("edit", { body: `${OWN}要改的`, status: "cancelled", summary: undefined, createdAt: 4 }),
      task("gone", { body: `${OWN}別處取消的`, status: "cancelled", summary: undefined, createdAt: 5 }),
    ]);
    keepTakenBack("back", { edit: false });
    keepTakenBack("edit", { edit: true, files: 3 });
    const rows = drawnRows(drawn(FrontView, { rows: talkOf(s).rows })), of = (id: string) => rows.find((r) => r.includes(`data-asked="${id}"`))!;
    assert.ok(of("w").endsWith('<div class="queued"><div class="queued-acts"><button type="button" class="btn sm">收回</button><button type="button" class="btn sm">改</button></div></div></div></article>'), of("w"));
    assert.ok(!of("busy").includes("queued"), "being read: neither button");
    assert.ok(of("back").includes('<div class="state off" role="status">已收回，沒有送出</div>') && !of("back").includes("queued"), of("back"));
    assert.ok(of("edit").includes('<div class="state off" role="status">已收回，沒有送出</div><div class="queued"><div class="queued-note" role="status">改好再送出會排到最後；原本附的 3 個檔要重新附</div></div>'), of("edit"));
    assert.ok(of("gone").includes('<div class="state off" role="status">已取消，沒有做</div>') && !of("gone").includes("queued"), of("gone"));
    assert.equal(rows.filter((r) => r.includes("data-asked=")).length, 5, "every one is still a row, where it was said");
  } finally { (globalThis as any).sessionStorage = had; }
  assert.deepEqual([TAKE_BACK, EDIT, NOT_NOW, TAKEN_BACK, EDIT_NOTE, takeBackAsk("Dana"), filesAgain(2)], ["收回", "改", "先不要", "已收回，沒有送出", "改好再送出會排到最後", "收回這一則？Dana 還沒讀到。", "原本附的 2 個檔要重新附"]);
  assert.deepEqual(backTo({ kind: "answer", id: "a", excerpt: `${SQUARE}\n第二行` }, "Dana"), { task: "a", line: firstLine(SQUARE), name: "Dana" });
  assert.equal(backTo({ kind: "question", id: "q1", excerpt: "問過的" }, "Dana"), null, "a question it answered is no longer asked");
  assert.equal(backTo(null, "Dana"), null);
});

// ---- a picture that is up and whose file the page has no more (kept over a page loaded again, or put back): shown small from the office's copy ----
const { shownOf } = await import("../src/hub/web/front-files.js");

test("shownOf: a picture by its name is shown from GET /api/uploads/<id>, the id made safe for an address; any other file, and one with no id, has none", () => {
  assert.equal(shownOf({ id: "u2", name: "shot.png" }), "/api/uploads/u2");
  assert.deepEqual(["a.PNG", "b.jpg", "c.jpeg", "d.gif", "e.webp"].map((name) => shownOf({ id: "u", name })), Array(5).fill("/api/uploads/u"));
  assert.equal(shownOf({ id: "a b/c", name: "x.png" }), "/api/uploads/a%20b%2Fc");
  assert.deepEqual([shownOf({ id: "u1", name: "notes.txt" }), shownOf({ id: "u1", name: "png" }), shownOf({ id: "u1", name: "x.png.txt" }), shownOf({ id: "u1" }), shownOf({ name: "x.png" }), shownOf(null)], [null, null, null, null, null, null]);
});

test("one office alone and one matter alone, and the office has no row of it: a line says so in the conversation's place, the names as written; with rows, or without the line, the conversation is as it was", async () => {
  const { FrontView: View, noneText } = await import("../src/hub/web/front.js");
  const safe = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const show = (props: object) => renderToStaticMarkup(createElement(View, { on: {}, people: new Map(), faces: {}, ...props } as any));
  assert.equal(noneText("Shop", "甲：前台的事"), "Shop 沒有「甲：前台的事」的對話");
  // Names that are hard to keep: brackets of both kinds, a line end, 2,000 characters with no space. They are words and no element.
  for (const [office, thing] of [["Shop", "甲"], ["<b>粗體</b> & <img src=x>", "[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]"], ["第一行\n第二行", "a < b > c \"引號\""], ["長".repeat(2000), "事".repeat(2000)]]) {
    const said = noneText(office, thing), markup = show({ rows: [], none: said });
    assert.equal(markup, `<div class="front" role="group" aria-label="和前台的對話"><div class="front-none" role="status">${safe(said)}</div></div>`, said.slice(0, 40));
  }
  // What is being sent still stands after it; the line is said even then (the rows of the conversation are what it speaks of).
  assert.equal(show({ rows: [], none: "甲", waits: true, tail: createElement("i", null, "尾") }), '<div class="front" role="group" aria-label="和前台的對話"><div class="front-none" role="status">甲</div><i>尾</i></div>');
  // Without it: 還沒有對話, as before.
  assert.ok(show({ rows: [] }).includes('<div class="front-empty">') && !show({ rows: [] }).includes("front-none"));
  // The rule: long names break, a line end in a name is kept.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8"), rule = css.slice(css.indexOf("\n.front-none {"), css.indexOf("\n", css.indexOf("\n.front-none {") + 1));
  assert.match(rule, /overflow-wrap: anywhere/); assert.match(rule, /white-space: pre-wrap/);
});

test("the row of matters: marked while one is chosen, and by that alone it stays at the top of the conversation; not marked with none chosen; on a phone with the keyboard open it goes up with the conversation", async () => {
  const { FrontThings: Row } = await import("../src/hub/web/front.js");
  const things = [{ id: "a", no: 1, name: "甲", colour: 0, going: true, waits: 0 }, { id: "b", no: 2, name: "乙", colour: 1, going: true, waits: 0 }];
  const cls = (props: object) => /^<div class="([^"]*)" role="tablist"/.exec(renderToStaticMarkup(createElement(Row, { things, on: {}, ...props } as any)))![1];
  assert.deepEqual([cls({}), cls({ under: true }), cls({ chosen: "b" }), cls({ chosen: "waits" }), cls({ chosen: "b", under: true })], ["front-things", "front-things under-news", "front-things chosen", "front-things chosen", "front-things chosen under-news"]);
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8"), line = (start: string) => { const at = css.indexOf(`\n${start}`); assert.ok(at >= 0, start); return css.slice(at + 1, css.indexOf("\n", at + 1)); };
  assert.match(line(".front-things.chosen {"), /position: sticky; top: 0;.* background: var\(--ground\)/);
  assert.doesNotMatch(line(".front-things {"), /sticky/, "with none chosen it goes up with the conversation");
  assert.match(css, /@media \(max-width: 760px\) \{[^\n]*\.kb-open \.front-things\.chosen \{ position: static; \}/);
  // Before the reports' part of the rules, which is theirs alone.
  assert.ok(css.indexOf("\n.front-things.chosen {") < css.indexOf("/* 回報 (reports.js)"));
});

test("a new matter, as it is kept: × holds while what it turned down still waits and nothing else came to wait, 新的一件事 until it is sent; kept with what is half written and there on a page loaded again; a reply chosen ends it", async () => {
  const { FrontStore: Store, freshOf, freshHolds, FRONT_DRAFT: AT } = await import("../src/hub/web/front-store.js");
  const waits = (...keys: string[]) => ({ all: keys.length, items: keys.map((key) => ({ key })), rest: 0 });
  // What is kept is one of the two, and nothing else.
  assert.deepEqual(freshOf({ said: true }), { said: true });
  assert.deepEqual(freshOf({ no: ["question:a", 3, "", "task:b"] }), { no: ["question:a", "task:b"] });
  for (const not of [null, undefined, true, "said", {}, { said: 1 }, { no: "question:a" }]) assert.equal(freshOf(not), null, JSON.stringify(not));
  // Not said: never. 新的一件事: whatever waits.
  for (const w of [null, waits(), waits("question:a"), waits("question:a", "question:b")]) { assert.equal(freshHolds(null, w), false); assert.equal(freshHolds({ said: true }, w), true); }
  // × over the one question that waits (a): it holds while a waits, with what waits not known yet, and once nothing waits.
  const no = freshOf({ no: ["question:a"] });
  assert.equal(freshHolds(no, waits("question:a")), true, "the same one still waits: not taken up again");
  assert.equal(freshHolds(no, null), true); assert.equal(freshHolds(no, waits()), true);
  // a answered and another asked: it holds no more, so the other is taken for the one meant. Another beside a: no more either (the user is asked which).
  assert.equal(freshHolds(no, waits("question:b")), false, "another came: taken up");
  assert.equal(freshHolds(no, waits("question:a", "question:b")), false);
  // × with nothing waiting: the first thing that comes to wait is taken up.
  assert.equal(freshHolds(freshOf({ no: [] }), waits()), true); assert.equal(freshHolds(freshOf({ no: [] }), waits("task:t1")), false);

  const kept = new Map<string, string>(), win = { sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } };
  const store = new Store(win as any);
  assert.equal(store.draftFresh(), null);
  // Said with nothing written: it holds here, and the tab keeps none of it.
  store.keepFresh({ said: true });
  assert.deepEqual(store.draftFresh(), { said: true }); assert.equal(kept.has(AT), false);
  // Half a sentence: kept with it, and there for a page loaded again (another store on the same tab).
  store.keepDraft("寫到一半", "");
  assert.deepEqual(JSON.parse(kept.get(AT)!), { text: "寫到一半", office: "", fresh: { said: true } });
  assert.deepEqual(new Store(win as any).draftFresh(), { said: true });
  assert.deepEqual(new Store(win as any).draft(), { text: "寫到一半", office: "" });
  // × keeps what waited then.
  store.keepFresh({ no: ["question:a"] });
  assert.deepEqual(JSON.parse(kept.get(AT)!).fresh, { no: ["question:a"] });
  assert.deepEqual(new Store(win as any).draftFresh(), { no: ["question:a"] });
  // A reply chosen: no new matter any more, here and in the tab.
  store.keepReply({ task: "t1", line: "甲", name: "Dana" });
  assert.equal(store.draftFresh(), null); assert.equal("fresh" in JSON.parse(kept.get(AT)!), false);
  store.keepReply(null);
  // Said again, then not (it was sent): gone from the tab while the words are still there, and with the words gone nothing is kept.
  store.keepFresh({ said: true }); store.keepFresh(null);
  assert.deepEqual(JSON.parse(kept.get(AT)!), { text: "寫到一半", office: "" });
  store.keepFresh({ said: true }); store.keepDraft("", "");
  assert.equal(kept.has(AT), false);
  // What the tab kept that is not this: nothing.
  kept.set(AT, JSON.stringify({ text: "字", office: "", fresh: "yes" }));
  assert.equal(new Store(win as any).draftFresh(), null);
  // A browser that keeps nothing: said for as long as the page is open.
  const off = new Store({ sessionStorage: { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); }, removeItem: () => { throw new Error("off"); } } } as any);
  off.keepFresh({ said: true });
  assert.deepEqual(off.draftFresh(), { said: true });
});
