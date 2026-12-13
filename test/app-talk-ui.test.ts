// /app's conversation, Markdown, files along with a message, and its steps in the browser's history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conversation } from "../src/hub/ui/talk.js";
import { unfit, nameOf, extOf } from "../src/hub/ui/files.js";
import { stateView } from "../src/hub/server.ts";
import { persona } from "../src/hub/persona.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const APP = file("app.html");

// Elements enough for md.js: their tag, attributes and what is in them.
class Node {
  tag: string; attrs: Record<string, unknown> = {}; kids: unknown[] = [];
  constructor(tag: string) { this.tag = tag; }
  set className(v: string) { this.attrs.class = v; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = v; }
  append(...k: unknown[]) { this.kids.push(...k); }
}
Object.assign(globalThis, { Node, document: { createElement: (t: string) => new Node(t) } });
const { md, answer } = await import("../src/hub/ui/md.js");
const html = (x: any): string => (typeof x === "string" ? x : `<${x.tag}${x.attrs.class ? `.${x.attrs.class}` : ""}${x.attrs.href ? ` ${x.attrs.href}` : ""}>${x.kids.map(html).join("")}</${x.tag}>`);

const SAMPLES = [
  "**重點**：看 `a.ts` 和 [PR](https://github.com/a/b/pull/1)\n第二行", "# 標題\n\n- 一\n- 二\n  - 細節\n    接著\n1. 甲\n2) 乙", "| 項目 | 數 |\n|---|---|\n| **a** | 1 |\n後面", "```js\nconst a = \"**x**\";\n```\n完",
  "<img src=x onerror=alert(1)> [壞](javascript:alert(1))", "",
];
test("Markdown: nothing in it becomes markup", () => {
  assert.match(html(md(SAMPLES[0])), /<strong>重點<\/strong>/);
  assert.doesNotMatch(html(md(SAMPLES[4])), /<a|<img\./);
  assert.match(html(answer("(no report; last words)\n⏺ **x**")), /<pre>⏺ \*\*x\*\*<\/pre>/);
});

const OWN = "# Instruction from the user\n";
const task = (id: string, x: object) => ({ id, title: id, createdBy: "user", status: "done", assigneeId: "kai", assigneeName: "Kai", assigneeRole: "manager", officeId: "shop", createdAt: 1, updatedAt: 2, summary: "好", ...x });
const state = (tasks: object[], employees: object[] = []) => ({ tasks, employees, offices: [{ id: "main", name: "Main" }, { id: "shop", name: "店" }, { id: "line", name: "LINE" }, { id: "post", name: "值班", within: "line" }] });

test("the conversation has the answer given later, after handed-on work came back, where it came", () => {
  const c = conversation(state([
    task("q1", { body: `${OWN}修登入`, createdAt: 1, updatedAt: 2, summary: "交給 Bo 了" }),
    task("w", { createdBy: "kai", forTask: "q1", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", createdAt: 3, updatedAt: 8 }),
    task("q2", { body: `${OWN}另一件`, createdAt: 5, updatedAt: 6 }),
    task("back", { createdBy: "hub", forTask: "q1", createdAt: 8, updatedAt: 9, summary: "修好了" }),
  ]));
  assert.deepEqual(c.pieces.map((p) => p.key), ["asked:q1", "answer:q1", "passed:w", "asked:q2", "answer:q2", "answer:back"]);
  assert.equal(c.pieces[0].text, "修登入", "without the hub's heading");
  assert.equal(c.pieces[5].about, "q1");
});

test("who left keeps their name and office; a post's talk is with its group; who is at work stands last", () => {
  const s = state([
    task("a", { body: `${OWN}a` }),
    task("b", { body: `${OWN}b`, officeId: "post", assigneeName: "Mika", status: "running", createdAt: 0 }),
    task("c", { body: `${OWN}c`, officeId: undefined, assigneeName: "Ines", assigneeRole: "desk", createdAt: 4, updatedAt: 5 }),
    task("gone", { body: `${OWN}x`, status: "cancelled" }),
  ]);
  const all = conversation(s);
  assert.deepEqual(all.offices.map((o) => o.name).sort(), ["LINE", "Main", "店"]);
  assert.equal(all.pieces.at(-1)!.key, "going:b");
  assert.deepEqual(conversation(s, { office: "shop" }).pieces.map((p) => [p.key, p.name]), [["asked:a", "Kai"], ["answer:a", "Kai"]]);
  const short = conversation(s, { shown: 1 });
  assert.ok(short.more); assert.deepEqual(short.pieces.map((p) => p.t.id), ["c", "c"]);
  assert.ok(!conversation(s).more);
});

test("an answer to an agent's question is the user's words alone; what was passed on is said so", () => {
  const c = conversation(state([task("r", { body: `${OWN}用藍色`, summary: undefined, replyTo: { kind: "question" } }), task("p", { body: undefined, createdAt: 9, updatedAt: 10 })]));
  assert.deepEqual(c.pieces.map((p) => p.key), ["asked:r", "passed:p", "answer:p"]);
});

test("the state carries the face of a lead who left, as they had it", () => {
  const v = stateView({ employees: [{ id: "here" }], tasks: [task("a", { assigneeId: "gone", body: "" }), task("b", { assigneeId: "here", body: "" }), task("c", { assigneeId: "w", assigneeRole: "worker", body: "" })], questions: [], plans: [], offices: [] } as any) as any;
  assert.deepEqual(v.faces, { gone: persona("gone").seed });
});

test("a file the hub would not take is refused before it is sent up, with why", () => {
  const rules = { enabled: true, maxFileBytes: 1000, maxPerMessage: 2, extensions: ["png", "pdf", "jpg"] }, f = (name: string, size = 10, type = "") => ({ name, size, type }) as File;
  assert.equal(unfit(f("A.PNG"), 0, rules), null);
  assert.equal(nameOf(f("", 1, "image/jpeg")), "image.jpg");
  assert.equal(extOf(".env"), "");
  for (const [x, n] of [[f("a.exe"), 0], [f("a.pdf", 2000), 0], [f("a.pdf", 0), 0], [f("a.pdf"), 2]] as const) assert.match(unfit(x, n, rules)!, /[一-鿿]/);
  assert.ok(unfit(f("a.pdf"), 0, undefined));
});

/** /app's own steps in the history, against a browser's history that works as one does. */
function browser(hashTab = "board") {
  const from = APP.indexOf("const placeNow = "), to = APP.indexOf("});", APP.indexOf('addEventListener("popstate"', from)) + 3;
  const S: any = { tab: hashTab, focus: null };
  let pop: (e: object) => void = () => {}, at = 0; const steps: any[] = [null];
  const history = {
    get state() { return steps[at]; }, replaceState(s: object) { steps[at] = structuredClone(s); },
    pushState(s: object) { steps.splice(++at, 9999, structuredClone(s)); }, back() { if (at) { at--; pop({ state: steps[at] }); } }, forward() { at++; pop({ state: steps[at] }); },
  };
  const open = (kind: string) => (id?: string) => { S.focus = id ? { kind, id, review: {} } : { kind }; page.keepPlace(); };
  const page = new Function("S", "history", "loadSettings", "render", "openPerson", "openReport", "openPlan", "openChat", "addEventListener", `${APP.slice(from, to)}\nreturn { keepPlace };`)(
    S, history, () => {}, () => page.keepPlace(), open("person"), open("report"), open("plan"), open("chat"), (_: string, f: typeof pop) => { pop = f; });
  page.keepPlace();
  return { S, history, steps, at: () => at, shown: () => [S.tab, S.focus?.kind ?? null, S.focus?.id ?? null], go(tab: string) { S.tab = tab; page.keepPlace(); }, open: (kind: string, id?: string) => open(kind)(id), close() { S.focus = null; page.keepPlace(); }, draw: page.keepPlace };
}

test("back goes through the tabs and the views as they were opened; drawing again adds no step", () => {
  const b = browser();
  b.go("needs"); b.draw(); b.draw(); b.open("report", "r1"); b.open("person", "p1"); b.go("plan");
  assert.equal(b.at(), 4);
  b.history.back(); assert.deepEqual(b.shown(), ["needs", "person", "p1"]);
  b.history.back(); assert.deepEqual(b.shown(), ["needs", "report", "r1"]);
  b.history.back(); assert.deepEqual(b.shown(), ["needs", null, null]);
  b.history.back(); assert.deepEqual(b.shown(), ["board", null, null]);
  b.history.forward(); assert.deepEqual(b.shown(), ["needs", null, null]);
});

test("a view that was closed is not opened again by back", () => {
  const b = browser();
  b.go("needs"); b.open("report", "r1"); b.close();
  assert.equal(b.at(), 1);
  b.history.back(); assert.deepEqual(b.shown(), ["board", null, null]);
  b.go("plan"); b.open("plan", "p1"); const at = b.at();
  b.open("diff", "p1"); b.open("plan", "p1");
  assert.equal(b.at(), at, "a plan's change closes to its plan, where it was opened");
  assert.ok(!JSON.stringify(b.steps).includes("review"), "only what names a view is kept, never what it holds");
});

test("no box on a phone has text under 16px, which iOS would zoom in on; the hand-off box has its own layout there", () => {
  assert.match(APP, /@media \(pointer: coarse\), \(max-width: 760px\) \{\n  textarea, select, input[^{]*\{ font-size: 16px !important; \}/);
  assert.match(APP, /\.floor \.composer \.row \{ display: contents; \}/);
  assert.doesNotMatch(APP, /user-scalable=no|maximum-scale/, "zooming stays the user's to do");
});

test("/app can be loaded again from the page, with what was written kept", () => {
  assert.equal(APP.match(/location\.reload\(\)/g)!.length, 4, "menu, commands, phone, and the cover when it is stuck");
  assert.match(APP, /addEventListener\("pagehide"/);
  assert.doesNotMatch(file("ui/md.js") + file("ui/files.js") + file("ui/talk.js"), /innerHTML|insertAdjacentHTML|\bconfirm\(/);
});

test("/app wears the office's own mark, and draws it while something is read or the hub starts over", () => {
  assert.equal(APP.match(/src(: |=)"\/icon\.svg"/g)?.length, 2, "in the menu and at the top of a phone");
  assert.match(APP, /id="boot" role="status"><img src="\/icon-loading\.svg"/);
  assert.match(APP, /const gone = !C\.restarting && !!\(S\.state \|\| S\.error \|\| S\.signIn\)/, "never over what went wrong, or the way to sign in");
  assert.match(file("icon-loading.svg"), /prefers-reduced-motion: reduce/);
});

test("/app names each of its files with its version, so that a browser that kept an old one does not mix them", async () => {
  const { appPage } = await import("../src/hub/server.ts"), page = appPage();
  const { imports } = JSON.parse(/<script type="importmap" id="files">(.*?)<\/script>/.exec(page)![1]);
  for (const [, f] of APP.matchAll(/from "(\/ui\/[a-z0-9-]+\.js)"/g)) assert.match(imports[f] ?? "", new RegExp(`^${f.replace(".", "\\.")}\\?v=[0-9a-f]{10}$`), f);
  assert.ok(page.indexOf('type="importmap"') < page.indexOf('type="module"'), "read before the first module");
  assert.match(page, /\/ui\/theme\.css\?v=[0-9a-f]{10}"/);
  assert.match(page, /"\/i18n\.js\?v=[0-9a-f]{10}"/);
  assert.match(page, /\n\[hidden\] \{ display: none !important; \}/, "its button is out of sight until then: .btn has a display of its own");
  assert.doesNotMatch(page, /addEventListener\("error"/, "somebody else's script that fails is no reason to say the page did not load");
  assert.match(page, /addEventListener\("load", \(\) => \{ if \(!boot\.dataset\.runs\)/);
  assert.ok(page.indexOf('dataset.runs = "1"') > page.indexOf("visibilitychange"), "set at the program's very end");
  // And when the program does not run all the same, the cover says so and offers a way on.
  assert.ok(page.indexOf("頁面沒有完整載入") < page.indexOf('type="module"'));
});

test("a sheet on a phone ends where the screen does, and its title has the width", () => {
  assert.match(APP, /\.focus \{ top: 56px; height: auto; width: 100%;/, ".col is 100% high: from 56px down it would end under the screen");
  assert.doesNotMatch(APP, /class: "who-head" \}, h\("div", \{\}\)/, "an empty first column left the title the narrow one");
  assert.match(APP, /\.msg \.bub > \.ro \{ white-space: normal; overflow-wrap: anywhere; \}/, "a long title above an answer wraps");
});

test("the phone's tabs: the front desk is a conversation with the box to hand work over under it; the reports a tab of their own", () => {
  assert.match(APP, /const TABS = \[\["board", "工作中"\], \["needs", "待辦"\], \["chat", "前台"\], \["reports", "回報"\], \["plan", "計畫"\], \["docs", "文件"\]\];/);
  assert.match(APP, /S\.tab === "reports" \? reportsList\(\)/);
  assert.match(APP, /const home = wide\.matches \|\| S\.focus\?\.kind === "chat" \? \$\("dock"\) : null;/);
  assert.match(APP, /k === "reports" \? allReports\(\)\.filter\(\(r\) => r\.owed\)\.length \|\| S\.unread/, "those waiting for a reply counted on their tab, else the unread");
  assert.match(APP, /if \(S\.tab === "ask"\) \{ S\.tab = "board"; openChat\(\); \}/, "an old #ask opens the conversation");
  assert.doesNotMatch(APP, /viewAsked|"ask", "交辦"/);
});

test("an answer the front desk passed on is a line that opens to the original; the desk's words are the answer", () => {
  const c = conversation(state([
    task("q", { body: "# Request from the user\n購物車掉東西", assigneeRole: "desk", assigneeName: "Dana", officeId: "main", createdAt: 1, updatedAt: 2, summary: "交給店的團隊了" }),
    task("lead", { body: "# Request from the user (through the front desk)\n購物車掉東西", createdAt: 2, updatedAt: 7, summary: "修好了，原因是…", report: { relayed: true } }),
    task("back", { createdBy: "hub", forTask: "q", assigneeRole: "desk", assigneeName: "Dana", officeId: "main", createdAt: 7, updatedAt: 8, summary: "店的團隊修好了，到待辦合併。" }),
  ]));
  assert.deepEqual(c.pieces.map((p) => p.key), ["asked:q", "answer:q", "passed:lead", "relayed:lead", "answer:back"]);
  assert.match(APP, /relayed: \(p\) => h\("details", \{ class: "msg passed relayed" \}, h\("summary", \{\}, `\$\{p\.name\} 回報了，前台整理給你 · 看原文`\)/);
});

test("wide: the bar names only what is not on the screen; the middle rests on the conversation with the front desk", () => {
  assert.match(APP, /\.\.\.\(wide\.matches \? \[tab\("board", "工作中"\), tab\("plan", "計畫"\), tab\("docs", "文件"\)\] :/);
  assert.match(APP, /if \(!S\.focus && wide\.matches\) S\.focus = \{ kind: "chat", office: null, shown: 30, rest: true \};/);
  assert.match(APP, /const closeBtn = \(\) => \(S\.focus\?\.rest \? null :/, "the resting conversation is not closed");
  assert.match(APP, /focus: S\.focus && !S\.focus\.rest \?/, "nor is it a step of the history");
  assert.match(APP, /\.focus \.x \{ display: inline-flex; \}/, "what else opens there closes, back to it");
});

test("an open question to the user is in the conversation, its answers as buttons that answer it", () => {
  const st = { employees: [{ id: "d", name: "Dana", role: "desk", officeId: "main" }], offices: [{ id: "main", name: "Main" }], tasks: [],
    questions: [{ id: "q1", employeeId: "d", text: "Which?", options: ["A", "B"], createdAt: 5 }, { id: "q2", employeeId: "d", text: "lead only", forManager: true, createdAt: 6 }] };
  const c = conversation(st as any);
  assert.deepEqual(c.pieces.map((p: any) => [p.kind, p.q?.options]), [["question", ["A", "B"]]]);
  assert.match(APP, /api\("\/api\/needs\/answer", \{ id: p\.need \?\? `question:\$\{p\.q\.id\}`, text: text\.trim\(\) \}\)/);
});

test("a choice a terminal waits on is in the conversation too: its answers as buttons, no words of one's own", () => {
  assert.match(APP, /S\.needs\.filter\(\(n\) => n\.kind === "waiting" && n\.options\?\.length/);
  assert.match(APP, /p\.terminal \? null : h\("div", \{ class: "say" \}/);
});
