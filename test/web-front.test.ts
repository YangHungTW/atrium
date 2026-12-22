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
