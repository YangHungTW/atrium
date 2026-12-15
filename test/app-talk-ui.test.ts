// /app's conversation, Markdown, files along with a message, and its steps in the browser's history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conversation, fold } from "../src/hub/ui/talk.js";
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
  // The hand-off box is the same under the front desk's tab as in the wide middle: no screen of its own any more.
  assert.doesNotMatch(APP, /\.floor \.composer/);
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
  assert.doesNotMatch(page, /addEventListener\("error"[^\n]*boot/, "somebody else's script that fails is no reason to say the page did not load");
  assert.match(page, /addEventListener\("load", \(\) => \{ if \(!boot\.dataset\.runs\)/);
  assert.ok(page.indexOf('dataset.runs = "1"') > page.indexOf("visibilitychange"), "set at the program's very end");
  // And when the program does not run all the same, the cover says so and offers a way on.
  assert.ok(page.indexOf("頁面沒有完整載入") < page.indexOf('type="module"'));
});

test("a sheet on a phone ends where the screen does, and its title has the width", () => {
  assert.match(APP, /\.focus \{ top: calc\(var\(--vv-top, 0px\) \+ 56px\); height: calc\(var\(--vvh, 100dvh\) - 56px\); width: 100%;/, "from 56px down to the end of what can be seen, the keyboard's edge when it is open");
  assert.doesNotMatch(APP, /class: "who-head" \}, h\("div", \{\}\)/, "an empty first column left the title the narrow one");
  assert.match(APP, /\.msg \.bub > \.ro \{ white-space: normal; overflow-wrap: anywhere; \}/, "a long title above an answer wraps");
});

test("the phone's tabs: the front desk is a conversation with the box to hand work over under it; the reports a tab of their own", () => {
  assert.match(APP, /const TABS = \[\["board", "工作中"\], \["needs", "待辦"\], \["chat", "前台"\], \["reports", "回報"\], \["plan", "計畫"\], \["docs", "文件"\]\];/);
  assert.match(APP, /S\.tab === "reports" \? reportsList\(\)/);
  assert.match(APP, /const home = wide\.matches \? \$\("dock"\) : S\.tab === "chat" \? \$\("floordock"\) : null;/);
  assert.match(APP, /k === "reports" \? allReports\(\)\.filter\(\(r\) => r\.owed\)\.length \|\| S\.unread/, "those waiting for a reply counted on their tab, else the unread");
  assert.match(APP, /if \(S\.tab === "ask"\) S\.tab = "chat";\nif \(history\.state/, "an old #ask opens the front desk's tab");
  assert.match(APP, /if \(t === "ask"\) return openChat\(\);/, "also when the address changes to it");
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

/** A function of /app's own, run against what it needs: `name` is found by its first line. */
function fn(head: string, args: string[], ...values: unknown[]) {
  const from = APP.indexOf(head), to = APP.indexOf("\n}\n", from) + 2;
  assert.ok(from > 0, head);
  return new Function(...args, `${APP.slice(from, to)}\nreturn ${/function (\w+)/.exec(head)![1]};`)(...values);
}

test("narrower than wide, the front desk is a tab of the floor: no sheet, no scrim, no close; its tab is lit", () => {
  // The tab goes where every tab goes, and is lit as every tab is.
  assert.match(APP, /const tab = \(k, label\) => h\("button", \{ class: S\.tab === k \? "on" : "", "data-tab": k, onclick: \(\) => go\(k\) \}/);
  assert.doesNotMatch(APP, /onclick: openChat \}/, "nothing opens it as a sheet");
  assert.doesNotMatch(APP, /"aria-label": "對話", onclick: openChat/, "and the top row has no second way to it");
  // On the floor, with the hand-off box right under it.
  assert.match(APP, /const v = talking \? viewChat\(S\.chat, true\) :/);
  assert.match(APP, /<div class="col-body" id="floor"><\/div><div id="floordock"><\/div><\/section>/);
  assert.match(APP, /onFloor \? null\n/, "no title and no close button there: the tab says it");
  assert.match(APP, /\.col-body\.talk \{ padding: 0; gap: 0; overflow: hidden; \}/, "the conversation scrolls on its own");
  // openChat (⌘K, an old #ask, an old step of the history) closes what is over the page and shows the tab; wide, the middle.
  const calls: string[] = [], S: any = { focus: { kind: "person", id: "p1" } }, wide = { matches: false };
  const openChat = fn("function openChat()", ["S", "wide", "render", "go"], S, wide, () => calls.push("render"), (t: string) => calls.push(`go:${t}`));
  openChat();
  assert.deepEqual([S.focus, calls], [null, ["go:chat"]]);
  wide.matches = true; S.focus = { kind: "plan", id: "x" }; calls.length = 0;
  openChat();
  assert.deepEqual([S.focus, calls], [null, ["render"]], "wide: the middle rests on the conversation once nothing else is there");
});

test("the hand-off box is one node, moved: wide under the middle, narrower under the front desk's tab, elsewhere out of the page", () => {
  const node = (name: string) => ({ name, kids: [] as any[], append(el: any) { el.parentElement?.kids.splice(el.parentElement.kids.indexOf(el), 1); this.kids.push(el); el.parentElement = this; } });
  const dock = node("dock"), floordock = node("floordock");
  const el: any = { draft: "half a sentence", files: ["a.png"], parentElement: null, get isConnected() { return !!this.parentElement; }, remove() { this.parentElement.kids.splice(this.parentElement.kids.indexOf(this), 1); this.parentElement = null; } };
  const S: any = { tab: "chat" }, wide = { matches: false };
  const place = fn("function placeComposer()", ["S", "wide", "$", "composer"], S, wide, (id: string) => ({ dock, floordock })[id], { el });
  place(); assert.equal(el.parentElement, floordock);
  S.tab = "board"; place(); assert.equal(el.parentElement, null, "on another tab it is not on the page");
  S.tab = "chat"; place(); assert.equal(el.parentElement, floordock);
  assert.deepEqual([el.draft, el.files], ["half a sentence", ["a.png"]], "what was typed and the files are the node's own: never made again");
  wide.matches = true; place(); assert.equal(el.parentElement, dock);
  assert.deepEqual([dock.kids.length, floordock.kids.length], [1, 0]);
});

test("wide, the front desk stays the middle; a tab of it turns back to the floor, so it is never there twice", () => {
  assert.match(APP, /if \(wide\.matches && \(S\.tab === "needs" \|\| S\.tab === "reports" \|\| S\.tab === "chat"\)\) S\.tab = "board";/);
  assert.match(APP, /for \(const q of \[wide, phone\]\) q\.addEventListener\("change", render\);/, "checked again whenever the window crosses the width");
  assert.match(APP, /\.\.\.\(wide\.matches \? \[tab\("board", "工作中"\), tab\("plan", "計畫"\), tab\("docs", "文件"\)\] :/, "and its tab is not in the wide bar");
});

test("the front desk's tab drawn again keeps the caret and where the conversation was; at its end, the new answer is shown", () => {
  assert.match(APP, /if \(\(!typingIn\(floor\) \|\| S\.busy\) && !\(dataOnly && S\.tab === "set"\) && !\(dataOnly && talking && talkFrom && talkFrom === floor\.drawnFrom\)\)/,
    "never under a box being typed in, and not at all when nothing it shows changed");
  assert.match(APP, /const talkFrom = talking \? drawnFrom\(\{ kind: "chat", \.\.\.S\.chat \}\) : null;/);
  assert.match(APP, /atEnd = !was \|\| was\.scrollTop \+ was\.clientHeight >= was\.scrollHeight - 8;\n    const key = talking/);
  assert.match(APP, /if \(now\) now\.scrollTop = atEnd \|\| !same \? now\.scrollHeight : wasTop;/);
  assert.match(APP, /chat: \{ office: null, shown: 30 \}/, "which office's talk, and how much of it, stay across tabs");
});

test("from the front desk's tab, a person or a report opens over it and closes back to it; back and forth goes through it", () => {
  const b = browser("chat");
  b.open("person", "p1");
  assert.deepEqual(b.shown(), ["chat", "person", "p1"]);
  b.close();
  assert.deepEqual(b.shown(), ["chat", null, null], "closed: the front desk's tab again");
  b.go("plan"); b.history.back();
  assert.deepEqual(b.shown(), ["chat", null, null]);
  assert.equal(b.steps[b.at()].place.tab, "chat");
  // A step of the history from before (the conversation as a view) opens the tab.
  assert.match(APP, /if \(focus\?\.kind === "chat"\) return openChat\(\);/);
});

test("the page is held to what can be seen: zoom stays, the shell follows the visual viewport, the conversation scrolls alone", () => {
  assert.match(APP, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">/);
  assert.doesNotMatch(APP, /user-scalable=no|maximum-scale/);
  assert.match(APP, /html, body \{ height: 100%; height: 100dvh; overflow: hidden; overscroll-behavior: none; \}/);
  assert.match(APP, /\.app \{[^}]*position: fixed; left: 0; right: 0; top: var\(--vv-top, 0px\); height: var\(--vvh, 100dvh\); \}/);
  assert.match(APP, /  \.focus \{ position: fixed; top: var\(--vv-top, 0px\); height: var\(--vvh, 100dvh\);/, "the sheet beside the floor too");
  // The front desk's tab: the filter stays, the conversation is the one thing that scrolls, the box stays at the bottom.
  assert.match(APP, /\.col-body\.talk \{ padding: 0; gap: 0; overflow: hidden; \} \.col-body\.talk > \.chathead \{[^}]*flex: none; \} \.col-body\.talk > \.chat \{ flex: 1; min-height: 0; \} #floordock \{ flex: none; \}/);
  assert.match(APP, /\.chat \{[^}]*overflow-y: auto; flex: 1; min-height: 0; -webkit-overflow-scrolling: touch; overscroll-behavior-y: contain; \}/);
  // A small box, and nothing of the old screen of its own.
  assert.match(APP, /  \.composer textarea \{ min-height: 40px; max-height: min\(24dvh, 110px\); overflow-y: auto; \}/);
  assert.doesNotMatch(APP, /38vh|min-height: 132px/);
  // The keyboard open: no tab bar and nothing under the box; closed, the tab bar keeps the safe area.
  assert.match(APP, /\.kb-open \.tabbar \{ display: none; \}/);
  assert.match(APP, /\.kb-open #floordock, \.kb-open \.focus \{ padding-bottom: 0; \}/);
  assert.match(APP, /\.tabbar \{[^}]*padding: 6px 0 max\(8px, env\(safe-area-inset-bottom\)\);/);
  assert.match(APP, /trackViewport\(window, document, \(\) => phone\.matches \|\| matchMedia\("\(pointer: coarse\)"\)\.matches\);/);
});

/** A phone as trackViewport sees it: a window, its visual viewport, the page with a box and the conversation. */
function phoneScreen() {
  const on = (map: Record<string, Function[]>) => (e: string, f: Function) => { (map[e] ??= []).push(f); };
  const fire = (map: Record<string, Function[]>, e: string, arg: object = {}) => { for (const f of map[e] ?? []) f(arg); };
  const vvL: Record<string, Function[]> = {}, winL: Record<string, Function[]> = {}, docL: Record<string, Function[]> = {};
  const vv = { height: 844, offsetTop: 0, addEventListener: on(vvL) };
  const win: any = { innerHeight: 844, scrollY: 0, visualViewport: vv, addEventListener: on(winL), scrollTo(_x: number, y: number) { this.scrollY = y; }, setTimeout: (f: Function) => f() };
  const vars: Record<string, string> = {}, classes = new Set<string>();
  // The conversation: 2000px of it, in what is left above the box (the view less 200px of the rest).
  let top = 0;
  const list: any = { id: "chatlist", scrollHeight: 2000, get clientHeight() { return vv.height - 200; },
    get scrollTop() { return top; }, set scrollTop(v: number) { top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); } }; // as a browser holds it
  list.scrollTop = list.scrollHeight;
  const box = { tagName: "TEXTAREA" }, body = { tagName: "BODY" };
  const doc: any = {
    activeElement: body, addEventListener: on(docL), getElementById: (id: string) => (id === "chatlist" ? list : null),
    documentElement: { style: { setProperty: (k: string, v: string) => { vars[k] = v; } }, classList: { toggle: (c: string, yes: boolean) => (yes ? classes.add(c) : classes.delete(c)) } },
  };
  const small = { matches: true };
  const t = fn("function trackViewport(", [])(win, doc, () => small.matches);
  return {
    vv, win, doc, vars, classes, list, small, track: t,
    focus() { doc.activeElement = box; fire(docL, "focusin"); }, blur() { doc.activeElement = body; fire(docL, "focusout"); },
    keyboard(h: number, top = 0, androidToo = false) { vv.height = h; vv.offsetTop = top; if (androidToo) win.innerHeight = h; fire(vvL, "resize"); fire(winL, "resize"); },
    scrollList(to: number) { list.scrollTop = to; fire(docL, "scroll", { target: list }); },
  };
}

test("an open keyboard (iOS: 844 to 480, the view moved down) makes the page that high, there; closed, it comes back", () => {
  const p = phoneScreen();
  assert.equal(typeof p.track.sync, "function", "it runs where there is a visual viewport");
  assert.deepEqual([p.vars["--vvh"], p.vars["--vv-top"], p.classes.has("kb-open")], ["844px", "0px", false]);
  p.focus(); p.win.scrollY = 120; p.keyboard(480, 64);
  assert.deepEqual([p.vars["--vvh"], p.vars["--vv-top"]], ["480px", "64px"]);
  assert.equal(p.classes.has("kb-open"), true, "a box typed in and the view 364px shorter: the keyboard");
  assert.equal(p.win.scrollY, 0, "the window iOS scrolled is taken back");
  assert.equal(p.list.scrollTop, p.list.scrollHeight - p.list.clientHeight, "at its end before, at its end now: the newest answer is above the box");
  p.blur(); p.keyboard(844, 0);
  assert.deepEqual([p.vars["--vvh"], p.vars["--vv-top"], p.classes.has("kb-open")], ["844px", "0px", false], "closed: the tab bar and its safe area again");
});

test("the keyboard is told apart: Android shortens the window too; a box not typed in, a small change or a wide screen is no keyboard", () => {
  const a = phoneScreen();
  a.focus(); a.keyboard(500, 0, true);
  assert.equal(a.classes.has("kb-open"), true, "measured against the height without the keyboard, not the shortened window");
  a.blur();
  assert.equal(a.classes.has("kb-open"), false, "focus gone: closed at once, whatever the view says yet");
  const b = phoneScreen();
  b.keyboard(480);
  assert.equal(b.classes.has("kb-open"), false, "nothing typed in: a shorter view is a bar of the browser, not a keyboard");
  b.keyboard(844); b.focus(); b.keyboard(760);
  assert.equal(b.classes.has("kb-open"), false, "84px is the browser's bars coming and going");
  const c = phoneScreen();
  c.small.matches = false; c.focus(); c.keyboard(480);
  assert.equal(c.classes.has("kb-open"), false, "no tab bar to hide on a wide screen");
});

test("the conversation read further up stays where it is when the keyboard opens", () => {
  const p = phoneScreen();
  p.scrollList(300);
  p.focus(); p.keyboard(480, 40);
  assert.equal(p.list.scrollTop, 300);
  p.scrollList(p.list.scrollHeight - p.list.clientHeight); p.blur(); p.keyboard(844);
  assert.equal(p.list.scrollTop, p.list.scrollHeight - p.list.clientHeight, "back at its end: it stays there when the keyboard closes");
});

test("the conversation starts with where every project stands, from the office's own state; a question's answers stand one to a row on its card", () => {
  assert.match(APP, /nowStrip\(f\),\n    h\("div", \{ class: "chat", id: "chatlist" \}, msgs\)/);
  assert.match(APP, /const PLAN_NOW = \{ proposed: "計畫等你核准", gating: "跑關卡（測試）中", blocked: "計畫卡住了" \};/);
  assert.match(APP, /stacked = n\.kind === "question" \|\| n\.kind === "waiting"/);
  assert.match(APP, /\.composer:focus-within textarea \{ max-height: 84px;/, "typing keeps the box small, the conversation in sight");
});

test("on a phone the keyboard goes away with a tap outside the box, and stays while the conversation is scrolled", () => {
  assert.match(APP, /doc\.addEventListener\("click", \(e\) => \{ const el = typing\(\); if \(el && small\(\) && !takes\(e\.target\)\) el\.blur\(\); \}, true\);/);
  assert.doesNotMatch(APP, /addEventListener\("touchmove"/);
  assert.match(APP, /letGoOfBox\(document, /);
});

test("the shade behind an open sheet is inside the fixed .app, under the sheet, not over it", () => {
  assert.match(APP, /<div class="app" id="app">\n  <!--[^\n]*-->\n  <div class="scrim" id="scrim"><\/div>/);
});

test("typing on a phone, the keyboard up: no header, no 現況, the box its words and one row, so the conversation gets the rest", () => {
  assert.match(APP, /\.kb-open \.phead, \.kb-open \.nowstrip, \.kb-open \.chathead \{ display: none; \}/);
  assert.match(APP, /\.kb-open \.composer \.filetray \{ display: none; \}/);
  assert.match(APP, /\.kb-open \.composer textarea \{ min-height: 22px; max-height: 66px; \}/);
});

test("replying to what the desk passed on names the lead it goes to, and the toast says who got it", () => {
  assert.match(APP, /lead \? `回覆 \$\{lead\}` : "回覆"/);
  assert.match(APP, /p\.t\.report\?\.relayOf \? \(st\.tasks \?\? \[\]\)\.find\(\(x\) => x\.id === p\.t\.report\.relayOf\)\?\.assigneeName : undefined/);
  assert.match(APP, /toast\(`回給 \$\{t\?\.assigneeName \?\? replier\.name\} 了`\)/);
});

test("a report marked replied stays so, though a list asked for before the mark comes back after it", () => {
  assert.match(APP, /S\.more = !!j\.more; keepDealt\(\); \}/);
  assert.match(APP, /S\.dealt\.set\(r\.id, \{ owed: false, at: Date\.now\(\) \}\)/);
  assert.match(APP, /S\.dealt\.set\(r\.id, \{ owed: true, at: Date\.now\(\) \}\)/);
});

test("a worker's branch: 可以合併 when it can land, 有衝突 when it offers none", async () => {
  const { kindOf } = await import("../src/hub/ui/needs.js");
  assert.equal(kindOf({ kind: "branch", options: ["land"] })[1], "c-check");
  assert.deepEqual(kindOf({ kind: "branch", options: ["resolve"] }), ["Conflicts", "c-wait"]);
  assert.deepEqual(kindOf({ kind: "branch", options: [] }), ["Conflicts", "c-wait"]);
});

test("deleting a worker's branch from its card is asked once more, in place", async () => {
  assert.match(APP, /if \(answer === "delete branch" && S\.sureDel !== n\.id\) \{ S\.sureDel = n\.id; render\(\); return; \}/);
  assert.match(APP, /o === "delete branch" && S\.sureDel === n\.id \? tr\("Delete it for good\?"\)/);
  const { DANGER, ANSWER } = await import("../src/hub/ui/needs.js");
  assert.ok(DANGER.has("delete branch"));
  assert.equal(ANSWER.judge, "Ask the team");
});

test("a card's answer on its way: its buttons are disabled and keep their words (no …)", () => {
  assert.doesNotMatch(APP, /S\.busy === n\.id[^\n]*\? "…"/);
  assert.match(APP, /class: "btn sm choice", disabled: S\.busy === n\.id, onclick: \(\) => send\(o\) \}, o\)/);
});

test("the conversation has no row of offices: a project's line in 現況 shows only its conversation, pressed again all of it", () => {
  assert.doesNotMatch(APP, /class: "chatfilter"/);
  assert.match(APP, /const pick = \(id\) => \{ f\.office = f\.office === id \? null : id; render\(\); \};/);
  assert.match(APP, /只看 \$\{only\} 的對話/);
});

test("a press never holds every button: the hub waits 20 s at most, a press while another is sent says so, a page error lets go of it and is told to the hub", () => {
  assert.match(APP, /signal: AbortSignal\.timeout\(API_MS\)/);
  assert.match(APP, /hub 沒有回應（20 秒）/);
  assert.doesNotMatch(APP, /if \(S\.busy\) return;|S\.busy\) return null;/, "never silently nothing");
  assert.match(APP, /if \(S\.busy\) return stillSending\(\);/);
  assert.match(APP, /finally \{ S\.busy = null; S\.busyWith = null; \}/, "a card's press lets go however it ended");
  assert.match(APP, /function pageError\(where, e\) \{\n  if \(S\.busy\) \{ S\.busy = null;/);
  assert.match(APP, /fetch\("\/api\/page-error"/);
  assert.match(APP, /ev\.filename\.startsWith\(location\.origin\)/, "only the page's own scripts");
});

test("what is signed in on the Mac alone opens there in one press; Google offers the client Gmail already uses", () => {
  assert.match(APP, /function onTheMac\(D\) \{\n  return D\?\.localUrl \? h\("a", \{ class: "btn sm primary", href: `\$\{D\.localUrl\}\/app#set`/);
  assert.match(APP, /!D\.local && c\.offsite !== "ok" \? onTheMac\(D\) : null/, "on a connection's sign-in");
  assert.match(APP, /const away = \(e\) => \(!D\.local && e\.offsite[^\n]*onTheMac\(D\)\)/, "on the directory's cards");
  assert.match(APP, /connAct\("\/api\/connections\/google-client", \{ from: g\.path \}/);
});

// ---- one request, its news under it: the newest answer shown, what came before it one row ----
/** A request of the user's to the front desk that went on for a while, with another request between its news. */
function busyDesk(more: object[] = []) {
  const desk = { assigneeId: "d", assigneeName: "Dana", assigneeRole: "desk", officeId: "main" };
  return state([
    task("q1", { ...desk, body: `${OWN}修購物車`, createdAt: 1, updatedAt: 3, summary: "交給店的團隊了" }),
    // The desk passed it on to the shop's lead: no words of the user's own; its answer came back through the desk.
    task("lead", { body: undefined, assigneeName: "Kai", createdAt: 2, updatedAt: 20, summary: "修好了，原因是…", report: { relayed: true } }),
    task("w", { createdBy: "kai", forTask: "lead", assigneeId: "iris", assigneeName: "Iris", assigneeRole: "worker", createdAt: 4, updatedAt: 9 }),
    task("q2", { ...desk, body: `${OWN}另一件`, createdAt: 5, updatedAt: 6, summary: "好" }),
    task("f1", { ...desk, createdBy: "hub", forTask: "q1", createdAt: 7, updatedAt: 8, summary: "還在查" }),
    task("f2", { ...desk, createdBy: "hub", forTask: "q1", createdAt: 21, updatedAt: 22, summary: "店的團隊修好了，到待辦合併。", report: { relayOf: "lead" } }),
    ...more,
  ]);
}
const keys = (rows: any[]) => rows.map((p) => p.key);

test("a request's news stands under it, the requests in the order of their latest news: the newest answer shown, what came before it one row", () => {
  const c = conversation(busyDesk());
  assert.deepEqual(c.pieces.filter((p: any) => p.of === "q1").map((p: any) => p.key), ["asked:q1", "passed:lead", "answer:q1", "passed:w", "answer:f1", "relayed:lead", "answer:f2"],
    "what the desk passed on, and whom its lead passed it to, belong to the request the desk was on");
  assert.deepEqual(keys(fold(c.pieces)), ["asked:q2", "answer:q2", "asked:q1", "earlier:q1", "answer:f2"], "the conversation still ends with the newest");
  const row: any = fold(c.pieces).find((p: any) => p.kind === "earlier");
  assert.deepEqual([row.n, row.open], [5, false]);
  // Opened (the page keeps it in S.unfolded): all of it in its place, the row there to close it again.
  assert.deepEqual(keys(fold(c.pieces, { open: new Set(["q1"]) })), ["asked:q2", "answer:q2", "asked:q1", "earlier:q1", "passed:lead", "answer:q1", "passed:w", "answer:f1", "relayed:lead", "answer:f2"]);
  // A single earlier line is not worth a row of its own.
  assert.deepEqual(keys(fold(conversation(state([task("a", { body: `${OWN}a` }), task("b", { createdBy: "hub", forTask: "a", createdAt: 3, updatedAt: 4 })])).pieces)), ["asked:a", "answer:a", "answer:b"]);
});

test("the desk's passing-on is tied to its request by the relay once the answer is back, before that by when the desk was on it", () => {
  // Before the answer: the lead's request was given while the desk was on q1.
  const early = conversation(state([
    task("q1", { body: `${OWN}x`, assigneeRole: "desk", assigneeName: "Dana", createdAt: 1, updatedAt: 3 }),
    task("lead", { body: undefined, createdAt: 2, updatedAt: 2, status: "running" }),
    task("q2", { body: `${OWN}y`, assigneeRole: "desk", assigneeName: "Dana", createdAt: 5, updatedAt: 6 }),
    task("other", { body: undefined, createdAt: 9, updatedAt: 9 }),
  ]));
  assert.deepEqual(early.pieces.map((p: any) => [p.key, p.of]).filter(([k]: any) => k.startsWith("passed") || k.startsWith("going")),
    [["passed:lead", "q1"], ["passed:other", "other"], ["going:lead", "q1"]], "given after the desk was done with every request: a request of its own");
  // The relay says otherwise than the time: the relay wins.
  const sure = conversation(state([
    task("q1", { body: `${OWN}x`, assigneeRole: "desk", createdAt: 1, updatedAt: 3 }),
    task("q2", { body: `${OWN}y`, assigneeRole: "desk", createdAt: 2, updatedAt: 9 }),
    task("lead", { body: undefined, createdAt: 2.5, updatedAt: 4 }),
    task("back", { createdBy: "hub", forTask: "q1", assigneeRole: "desk", createdAt: 5, updatedAt: 6, report: { relayOf: "lead" } }),
  ]));
  assert.equal(sure.pieces.find((p: any) => p.key === "passed:lead").of, "q1");
});

test("what wants an answer of the user is never folded; nor who is at work, nor the answer being replied to", () => {
  const c = conversation(busyDesk([task("f0", { assigneeId: "d", assigneeName: "Dana", assigneeRole: "desk", officeId: "main", createdBy: "hub", forTask: "q1", createdAt: 6.5, updatedAt: 7.5, summary: "要用哪個付款方式？", report: { needs: "選付款方式" } })]));
  const rows = fold(c.pieces);
  assert.ok(keys(rows).includes("answer:f0"), "asks the user: shown");
  assert.deepEqual(keys(rows).slice(-4), ["asked:q1", "earlier:q1", "answer:f0", "answer:f2"]);
  assert.equal((rows.find((p: any) => p.kind === "earlier") as any).n, 5);
  assert.ok(keys(fold(c.pieces, { keep: (p: any) => p.t.id === "f1" })).includes("answer:f1"), "the reply box under an earlier answer stays");
  const working = conversation(busyDesk([task("w2", { createdBy: "kai", forTask: "lead", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", status: "running", createdAt: 10, updatedAt: 10 })]));
  assert.deepEqual(keys(fold(working.pieces)).slice(-2), ["answer:f2", "going:w2"], "who is still at work stands last, and its request with it");
});

test("the earlier news opens in place, stays open across the redraws of the poll, and is a finger high on a phone", () => {
  assert.match(APP, /unfolded: new Set\(\), \/\/ the requests of the conversation whose earlier news is opened/);
  assert.match(APP, /const msgs = fold\(talk\.pieces, \{ open: S\.unfolded, keep: \(p\) => p\.t\.id === replier\.to \}\)\.map\(\(p\) => draw\[p\.kind\]\(p\)\);/);
  assert.match(APP, /earlier: \(p\) => h\("button", \{ class: "msg passed fold", type: "button", "data-earlier": p\.of, "aria-expanded": String\(p\.open\), onclick: \(\) => \{ S\.unfolded\[p\.open \? "delete" : "add"\]\(p\.of\); render\(\); \} \}/);
  assert.match(APP, /`收起更早的 \$\{p\.n\} 則進度` : `更早的 \$\{p\.n\} 則進度`/);
  // What it is drawn from has it: opened or closed it is drawn again; the poll alone draws nothing again.
  assert.match(APP, /if \(f\?\.kind === "chat" && S\.state\) return JSON\.stringify\(\[f\.shown, f\.office, S\.busy, \[\.\.\.S\.unfolded\], nowLines\(\)/);
  assert.match(APP, /\n  \.msg\.fold \{ min-height: 44px; \}\n/);
  assert.doesNotMatch(APP, /後續：\$\{p\.about\}/, "under its request an answer does not repeat which one it is");
});

// ---- the hub runs older code than is on disk: a line says so, and offers 設定's own restart ----
test("the hub's code changed on disk: a slim line above the floor says so, drawn again only when what it shows changes", () => {
  assert.match(APP, /<div class="col-head" id="floorhead"><\/div><div id="hubbar"><\/div><div class="col-body" id="floor">/, "above the floor: every tab, phone and wide");
  assert.match(APP, /  drawNav\(\);\n  drawHubBar\(\);/);
  assert.match(APP, /\.kb-open #hubbar \{ display: none; \}/, "not over a phone's keyboard");
  assert.match(APP, /row\("重啟 hub", r \? [^\n]*, ctl, why\)/, "設定 and the line restart the one way");
  const bar: any = { drawn: 0, kids: [] as any[], replaceChildren(...k: any[]) { this.drawn++; this.kids = k; } };
  const el = (tag: string, props: any, ...kids: any[]) => ({ tag, props: props ?? {}, kids: kids.flat(Infinity).filter((x) => x != null), get text(): string { return this.kids.map((k: any) => (typeof k === "string" ? k : k.text)).join(""); } });
  const S: any = { state: { hub: { stale: false, bootId: "b1" } }, tab: "board", signIn: false, busy: null }, C: any = { restart: null, restarting: false, sure: null, forceWhy: null };
  const loads: string[] = [], gone: string[] = [];
  const restartParts = () => ({ ctl: [el("button", { class: "btn sm danger" }, "重啟 hub")], why: C.sure === "force" ? `還有事在進行：${C.forceWhy.join("、")}。重啟會打斷它們。` : null });
  const draw = fn("function drawHubBar()", ["S", "C", "$", "h", "restartParts", "loadSettings", "go", "restartAsked"], S, C, () => bar, el, restartParts, (k: string) => loads.push(k), (t: string) => gone.push(t), null);
  draw();
  assert.deepEqual([bar.drawn, loads], [0, []], "nothing to say: nothing drawn, nothing read");
  S.state = { hub: { stale: true, bootId: "b1" } }; draw();
  assert.deepEqual(loads, ["restart"], "what the restart would do is read once");
  assert.match(bar.kids[0].text, /hub 的程式更新了，重啟後才會生效[^]*到設定[^]*讀不到/);
  const n = bar.drawn; draw(); draw();
  assert.deepEqual([bar.drawn, loads.length], [n, 1], "the poll with the same news draws nothing again, reads nothing again");
  C.restart = { can: true, bootId: "b1", impact: { running: [] } }; draw();
  assert.match(bar.kids[0].text, /重啟 hub/); assert.doesNotMatch(bar.kids[0].text, /到設定/);
  C.sure = "force"; C.forceWhy = ["修購物車"]; draw();
  assert.match(bar.kids[0].text, /還有事在進行：修購物車。重啟會打斷它們。/, "what it would stop, as 設定 says it");
  C.sure = null; C.restart = { can: false, why: "not-launchd", bootId: "b1" }; draw();
  assert.match(bar.kids[0].text, /到設定/); assert.doesNotMatch(bar.kids[0].text, /重啟 hub$/);
  S.signIn = true; draw();
  assert.match(bar.kids[0].text, /登入後可以在設定裡重啟/);
  // A new hub (restarted here or anywhere): the line goes by itself.
  S.signIn = false; S.state = { hub: { stale: false, bootId: "b2" } }; draw();
  assert.deepEqual(bar.kids, []);
  S.state = { hub: { stale: true, bootId: "b2" } }; draw();
  assert.deepEqual(loads, ["restart", "restart"], "a hub started since is read again");
});
