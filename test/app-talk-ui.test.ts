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
  // What the user said and was cancelled (whoever had it left) is still there, as said: see the test of it below.
  assert.deepEqual(conversation(s, { office: "shop" }).pieces.map((p) => [p.key, p.name]), [["asked:a", "Kai"], ["asked:gone", "Kai"], ["answer:a", "Kai"]]);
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
  assert.match(APP, /\.col\.focus \{ top: calc\(var\(--vv-top, 0px\) \+ 56px\); height: calc\(var\(--vvh, 100dvh\) - 56px\); width: 100%;/, "from 56px down to the end of what can be seen, the keyboard's edge when it is open");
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
  assert.match(APP, /if \(!S\.focus && wide\.matches\) S\.focus = \{ kind: "chat", office: null, shown: S\.chat\.shown, rest: true \};/);
  assert.match(APP, /const closeBtn = \(\) => \(S\.focus\?\.rest \? null :/, "the resting conversation is not closed");
  assert.match(APP, /focus: S\.focus && !S\.focus\.rest \?/, "nor is it a step of the history");
  assert.match(APP, /\.col\.focus \.x \{ display: inline-flex; \}/, "what else opens there closes, back to it");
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
  assert.match(APP, /const tab = \(k, label\) => h\("button", \{ class: S\.tab === k \? "on" : "", "data-tab": k, "aria-current": S\.tab === k \? "page" : null, onclick: \(\) => go\(k\) \}/);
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
  // Where it is put is placeChat's: at its end or where it was as before, but for what the user said last (in a browser: test/e2e-app.test.ts).
  assert.match(APP, /same = floor\.dataset\.key === key, said = saidIn\(was, floor\.restTop\);/);
  assert.match(APP, /if \(now\) floor\.restTop = placeChat\(now, same, atEnd, wasTop, said\);/);
  assert.match(APP, /const rests = !same \|\| said\.fresh \|\| \(said\.saw && \(atEnd \|\| said\.rested\)\);\n  list\.scrollTop = rests \? restOf\(list\) : atEnd \? list\.scrollHeight : top;/);
  assert.match(APP, /else if \(now\?\.classList\.contains\("chat"\)\) fb\.restTop = placeChat\(now, same, atEnd, top, said\);\n    else if \(now\) now\.scrollTop = same \? top : 0;/, "the wide middle's conversation alike");
  assert.match(APP, /chat: \{ office: null, shown: shownKept\(\) \}/, "which office's talk, and how much of it, stay across tabs");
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
  assert.match(APP, /  \.col\.focus \{ position: fixed; top: var\(--vv-top, 0px\); height: var\(--vvh, 100dvh\);/, "the sheet beside the floor too");
  // The front desk's tab: the filter stays, the conversation is the one thing that scrolls, the box stays at the bottom.
  assert.match(APP, /\.col-body\.talk \{ padding: 0; gap: 0; overflow: hidden; \} \.col-body\.talk > \.chathead \{[^}]*flex: none; \} \.col-body\.talk > \.chat \{ flex: 1; min-height: 0; \} #floordock \{ flex: none; \}/);
  assert.match(APP, /\.chat \{[^}]*overflow-y: auto; flex: 1; min-height: 0; -webkit-overflow-scrolling: touch; overscroll-behavior-y: contain; \}/);
  // A small box, and nothing of the old screen of its own.
  assert.match(APP, /  \.composer textarea \{ min-height: 40px; max-height: min\(24dvh, 110px\); overflow-y: auto; \}/);
  assert.doesNotMatch(APP, /38vh|min-height: 132px/);
  // The keyboard open: no tab bar and nothing under the box; closed, the tab bar keeps the safe area.
  assert.match(APP, /\.kb-open \.tabbar \{ display: none; \}/);
  assert.match(APP, /\.kb-open #floordock, \.kb-open \.col\.focus \{ padding-bottom: 0; \}/);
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
  // (o9: between 現況 and the conversation there is now the row that says only one office's conversation is drawn; see its own test.)
  assert.match(APP, /nowStrip\(f\),\n    \/\/ o9\.[^\n]*\n    officeName \? h\("div", \{ class: "onlyone", role: "status" \}[^\n]* : null,\n    h\("div", \{ class: "chat", id: "chatlist", role: "group", "aria-label": "和前台的對話" \}, msgs,\n      h\("div", \{ class: "tolatest", hidden: true \}, h\("button", /);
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
  assert.deepEqual(kindOf({ kind: "branch", options: [], title: "解衝突中：Mika 的工作" }), ["Resolving conflicts", "c-plan"]);
  assert.deepEqual(kindOf({ kind: "land", options: ["resolve"] }), ["Conflicts", "c-wait"]);
  assert.deepEqual(kindOf({ kind: "land", options: [], title: "解衝突中：計畫乙" }), ["Resolving conflicts", "c-plan"]);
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

test("a request's news stands under it, the requests in the order the user said them: the newest answer shown, what came before it one row", () => {
  const c = conversation(busyDesk());
  assert.deepEqual(c.pieces.filter((p: any) => p.of === "q1").map((p: any) => p.key), ["asked:q1", "passed:lead", "answer:q1", "passed:w", "answer:f1", "relayed:lead", "answer:f2"],
    "what the desk passed on, and whom its lead passed it to, belong to the request the desk was on");
  assert.deepEqual(keys(fold(c.pieces)), ["asked:q1", "earlier:q1", "answer:f2", "asked:q2", "answer:q2"], "q1's later news is under q1: what was said last stays last");
  const row: any = fold(c.pieces).find((p: any) => p.kind === "earlier");
  assert.deepEqual([row.n, row.open], [5, false]);
  // Opened (the page keeps it in S.unfolded): all of it in its place, the row there to close it again.
  assert.deepEqual(keys(fold(c.pieces, { open: new Set(["q1"]) })), ["asked:q1", "earlier:q1", "passed:lead", "answer:q1", "passed:w", "answer:f1", "relayed:lead", "answer:f2", "asked:q2", "answer:q2"]);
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
  assert.deepEqual(keys(rows), ["asked:q1", "earlier:q1", "answer:f0", "answer:f2", "asked:q2", "answer:q2"]);
  assert.equal((rows.find((p: any) => p.kind === "earlier") as any).n, 5);
  assert.ok(keys(fold(c.pieces, { keep: (p: any) => p.t.id === "f1" })).includes("answer:f1"), "the reply box under an earlier answer stays");
  const working = conversation(busyDesk([task("w2", { createdBy: "kai", forTask: "lead", assigneeId: "bo", assigneeName: "Bo", assigneeRole: "worker", status: "running", createdAt: 10, updatedAt: 10 })]));
  assert.deepEqual(keys(fold(working.pieces)), ["asked:q1", "earlier:q1", "answer:f2", "going:w2", "asked:q2", "answer:q2"], "who is still at work stands last under its request, which stays where it was said");
  // Two requests with someone at work on each, and a question nobody asked for: each where it was said or asked.
  const two = conversation(state([
    task("a", { body: `${OWN}a`, status: "running", createdAt: 1 }), task("b", { body: `${OWN}b`, createdAt: 3, updatedAt: 4 }),
    task("c", { body: `${OWN}c`, status: "running", createdAt: 5 }), task("late", { createdBy: "hub", forTask: "b", createdAt: 8, updatedAt: 9 }),
  ]));
  assert.deepEqual(keys(fold(two.pieces)), ["asked:a", "going:a", "asked:b", "answer:b", "answer:late", "asked:c", "going:c"]);
});

test("o8: an answer that says something is never folded, whatever comes after it under the same request; whom it was passed to and a line of progress are", () => {
  const desk = { assigneeId: "d", assigneeName: "Dana", assigneeRole: "desk", officeId: "main" };
  const list = Array.from({ length: 45 }, (_, i) => `班級 ${i + 1}`).join("\n");
  const shape = (first: string, also: object[] = []) => conversation(state([
    task("y", { ...desk, body: `${OWN}請 LINE 崗位整理清單`, createdAt: 1, updatedAt: 4, summary: "已轉給 LINE 崗位。" }),
    task("p1", { body: undefined, assigneeName: "Vera", createdAt: 2, updatedAt: 10, summary: "原文一", report: { relayed: true } }),
    task("p2", { body: undefined, assigneeName: "Vera", createdAt: 3, updatedAt: 20, summary: "原文二", report: { relayed: true } }),
    task("b1", { ...desk, createdBy: "hub", forTask: "y", createdAt: 11, updatedAt: 12, summary: first, report: { relayOf: "p1" } }),
    task("b2", { ...desk, createdBy: "hub", forTask: "y", createdAt: 21, updatedAt: 22, summary: "補充：還有一班下週才開。", report: { relayOf: "p2" } }),
    ...also,
  ]));
  // The long list came first, a short word after it: both drawn, the list above, and only what is a line is in the row.
  const rows = fold(shape(list).pieces);
  assert.deepEqual(keys(rows), ["asked:y", "earlier:y", "answer:b1", "answer:b2"]);
  assert.equal((rows.find((p: any) => p.kind === "earlier") as any).n, 5, "the two it was passed to, the line of progress, the two reports in the desk's words");
  assert.deepEqual(keys(fold(shape(list).pieces, { open: new Set(["y"]) })), ["asked:y", "earlier:y", "passed:p1", "passed:p2", "answer:y", "relayed:p1", "answer:b1", "relayed:p2", "answer:b2"], "opened: all of it, in the order it came");
  // One line, but a long one: it says something.
  assert.ok(keys(fold(shape("好".repeat(61)).pieces)).includes("answer:b1"));
  // A line of progress in its place: folded as it was.
  assert.deepEqual(keys(fold(shape("還在整理").pieces)), ["asked:y", "earlier:y", "answer:b2"]);
  assert.equal((fold(shape("好".repeat(60)).pieces).find((p: any) => p.kind === "earlier") as any).n, 6, "60 characters on one line is still a line");
  // The report the desk put in its own words is marked once the desk has answered, so it may stand after the desk's answer:
  // the desk's answer is still the newest, and drawn; the report is in the row with the rest.
  const late = fold(conversation(state([
    task("y", { ...desk, body: `${OWN}請 LINE 崗位整理清單`, createdAt: 1, updatedAt: 4, summary: "已轉給 LINE 崗位。" }),
    task("p1", { body: undefined, assigneeName: "Vera", createdAt: 2, updatedAt: 13, summary: "原文一", report: { relayed: true } }),
    task("b1", { ...desk, createdBy: "hub", forTask: "y", createdAt: 11, updatedAt: 12, summary: "補充：還有一班下週才開。", report: { relayOf: "p1" } }),
  ])).pieces);
  assert.deepEqual(keys(late), ["asked:y", "earlier:y", "answer:b1"]);
  assert.equal((late.find((p: any) => p.kind === "earlier") as any).n, 3);
  // Three that say something: all three, in the order they came.
  const three = fold(shape(list, [task("b3", { ...desk, createdBy: "hub", forTask: "y", createdAt: 31, updatedAt: 32, summary: `${list}\n完` })]).pieces);
  assert.deepEqual(keys(three), ["asked:y", "earlier:y", "answer:b1", "answer:b3"], "two lists, both there; the short word between them is a line: folded");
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

test("live terminal: no bare .focus rule clashes with xterm's own .focus; tapping focuses it; 1/2/3 keys fit a phone", () => {
  const css = APP.slice(APP.indexOf("<style>"), APP.indexOf("</style>")).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /(?<!\.col)\.focus\b/, "xterm puts .focus on .terminal.xterm: every rule for the side panel must qualify .col.focus");
  assert.match(css, /\.termhost \{[^}]*min-height: 220px;/, "enough room for an interactive choice menu");
  assert.match(APP, /h\("div", \{ class: "termhost", role: "group", "aria-label": "即時 terminal", onclick: \(\) => term\.focus\(\) \}\)/, "tapping the terminal focuses xterm");
  assert.match(APP, /\.composer, \.termhost"\)/, "tapping the terminal on a phone does not blur it first");
  for (const [k, code] of [["1", 49], ["2", 50], ["3", 51]] as const) assert.ok(APP.includes(`["${k}", [${code}]]`), `key ${k} in TERM_KEYS`);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.termkeys \.btn\.sm \{ min-height: 44px;/, "phone key buttons stay 44px high");
});

test("wide, the front desk has the most room, 待辦 the next, 工作中 the least; other tabs get the floor back", () => {
  const cols = "72px clamp(280px, 20%, 340px) minmax(0, 1fr) clamp(360px, 28%, 520px)";
  assert.ok(APP.includes(`.app { display: grid; grid-template-columns: ${cols}; position: fixed;`), "工作中 | 前臺 | 待辦, in that order");
  // What the columns come to at the usual widths (clamp's % is of the whole page, the front desk takes what is left).
  const clamp = (min: number, pct: number, max: number, w: number) => Math.min(max, Math.max(min, (w * pct) / 100));
  for (const w of [1280, 1440, 1920]) {
    const board = clamp(280, 20, 340, w), needs = clamp(360, 28, 520, w), desk = w - 72 - board - needs;
    assert.ok(desk > needs && needs > board, `${w}px: 前臺 ${desk} > 待辦 ${needs} > 工作中 ${board}`);
  }
  // render() names the tab; at 1280 and up a tab other than 工作中 (or the front desk's) has the wide floor, reading its own.
  assert.match(APP, /\$\("app"\)\.dataset\.tab = S\.tab;/);
  const wide = APP.slice(APP.indexOf("@media (min-width: 1280px) {"), APP.indexOf("@media (max-width: 1279px) {"));
  assert.match(wide, /  \.app:not\(\.reading\):not\(\[data-tab="board"\]\):not\(\[data-tab="chat"\]\) \{ grid-template-columns: 72px minmax\(0, 1fr\) minmax\(420px, 520px\) 340px; \}/);
  assert.match(APP, /\.app\.reading \{ grid-template-columns: 72px 0 minmax\(0, 1fr\) 0; \}/);
  // A narrow floor: its head wraps, the cards fit, a long name ends in "…"; the conversation keeps its own padding.
  assert.match(wide, /  \.floor > \.col-head \{ flex-wrap: wrap; padding: 10px 14px; gap: 6px 10px; \}/);
  assert.match(wide, /  \.floor > \.col-body:not\(\.talk\) \{ padding: 12px 14px; \}/);
  assert.doesNotMatch(APP, /\.floor \.composer/);
  assert.match(APP, /\.msg \{ display: flex; gap: 10px; align-items: flex-start; max-width: min\(92%, 760px\); \}/);
  assert.match(file("ui/kit.js"), /grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,240px\),1fr\)\)/);
  assert.match(file("ui/theme.css"), /\.node \{[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(file("ui/theme.css"), /\.hud-name \{[^}]*min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  // A person's card: a long name ends in "…" and its chip keeps its size, inside the name's box, so the time beside it stays clear.
  assert.match(file("ui/theme.css"), /\.node \.nm \{[^}]*min-width: 0; overflow: hidden; \}/);
  assert.match(file("ui/theme.css"), /\.node \.nm > span:first-child \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  assert.match(file("ui/theme.css"), /\.node \.nm \.chip \{ flex: none; \}/);
  // Narrower and on a phone, nothing changed.
  assert.match(APP, /@media \(max-width: 1279px\) \{\n  \.app \{ grid-template-columns: 72px minmax\(0, 1fr\) 320px; \}/);
  assert.match(APP, /@media \(max-width: 760px\) \{\n  \.app \{ grid-template-columns: minmax\(0, 1fr\); grid-template-rows: auto minmax\(0, 1fr\) auto; \}/);
  assert.match(APP, / \.chat \{ padding: 14px; \} \.msg \{ max-width: 100%; \}/, "a phone's conversation is the screen's width");
});

test("the Google card: a button to upload the client JSON or a box to paste it, checked here first, answered in the card in Chinese; the redirect URI to add is shown", () => {
  const at = APP.indexOf('if (src === "builtin:google") {'), card = APP.slice(at, APP.indexOf("const x = D.catalog?.find", at));
  assert.ok(at > 0);
  // A hidden file field behind a button (the browser's own says "Choose File"), taking .json however a Mac or a phone names it.
  assert.match(card, /h\("input", \{ type: "file", accept: "\.json,application\/json,text\/plain", hidden: true/);
  assert.match(card, /file\.value = "";/, "the same file can be chosen again");
  assert.match(card, /onclick: \(\) => file\.click\(\) \}, "上傳 client JSON"\)/);
  assert.match(card, /const paste = h\("textarea", \{ rows: 4, [^\n]*"aria-label": "貼上 JSON"/);
  assert.match(card, /onclick: \(\) => giveGoogle\(f, paste\.value\) \}, "儲存 JSON"\)/);
  // What came back is said in the card, not only at the top of the page.
  assert.match(card, /said \? h\("div", \{ class: `note gsaid\$\{said\.bad \? " bad" : " ok"\}`/);
  assert.doesNotMatch(card, /connAct\("\/api\/connections\/google-client", \{ json/, "not through f.note, the banner at the top");
  const give = APP.slice(APP.indexOf("async function giveGoogle(f, text) {"), APP.indexOf("/** Adding a connection: the directory by category"));
  assert.match(give, /try \{ JSON\.parse\(text\); \} catch \{ return say\(true, /, "not JSON: said here, the hub not asked");
  assert.match(give, /tr\(why \?\? "沒有存下來"\)/, "the hub's words, in Chinese");
  assert.match(give, /here \? `\$\{tr\(why\)\}：/, "refused off the Mac: why, and where to do it");
  assert.match(give, /scrollIntoView\(\{ block: "nearest" \}\)/);
  // The redirect URIs, and the 需要你準備東西 mark gone once a client is kept.
  assert.match(card, /const uris = kept\?\.redirects\?\.length \? kept\.redirects : D\.localUrl \? \[`\$\{D\.localUrl\}\/oauth\/callback`\] : \[\];/);
  assert.match(card, /Web 類型的 client 要在 Google Cloud 加入上面的重新導向 URI；桌面（Desktop）類型免設。/);
  assert.match(card, /meta\(kept \? \{ \.\.\.e, setup: null \} : e\)/);
  assert.match(card, /disabled: busy \|\| !kept, onclick: \(\) => made\(\{ source: src \}/, "連線 once a client is kept");
  // A finger high on a phone, long addresses and errors wrapped.
  const phoneCss = APP.slice(APP.indexOf("@media (max-width: 760px)"));
  assert.match(phoneCss, /\.gclient \.btn, \.gclient \.btn\.sm \{ min-height: 44px; \}/);
  assert.match(APP, /\.gclient \.gsaid \{[^}]*overflow-wrap: anywhere;/);
});

test("i18n: every refusal of the Google client JSON (google.ts parseClient) and the only-here 403 is in Chinese; the old \"desktop is refused\" is gone", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  const g = file("google.ts"), body = g.slice(g.indexOf("export function parseClient("), g.indexOf("/** A Google client already on this Mac"));
  const said = [...body.matchAll(/throw new Error\(("(?:[^"\\]|\\.)*"|`[^`]*`)\)/g)].map((m) => m[1].startsWith('"') ? JSON.parse(m[1]) : m[1].slice(1, -1).replace(/\$\{[^}]*\}/g, "http://127.0.0.1:4800/oauth/callback"));
  assert.equal(said.length, 9, said.join("\n"));
  for (const en of [...new Set(said), "only on the computer the office runs on", "Google is not set up in this hub", "That is not a Google client found on this Mac."]) {
    const zh = I18N.tr(en);
    assert.notEqual(zh, en, en);
    assert.match(zh, /[一-鿿]/, en);
  }
  assert.match(I18N.tr("None of its redirect URIs is the office's callback. Add http://127.0.0.1:4800/oauth/callback in Google Cloud, then download the JSON again."), /加入 http:\/\/127\.0\.0\.1:4800\/oauth\/callback，/);
  assert.doesNotMatch(file("i18n.js"), /That is a desktop \(\\"installed\\"\) client/);
});

test("the boxes one writes to someone in: Enter sends, Shift+Enter is a new line; notes of several lines keep Enter; settings are not touched", () => {
  const ui = (name: string) => file(`ui/${name}`);
  assert.match(APP, /import \{ h, typingIn, enterToSend \} from "\/ui\/dom\.js";/);
  assert.match(APP, /const touchy = \(\) => phone\.matches \|\| matchMedia\("\(pointer: coarse\)"\)\.matches;/, "a phone or a finger: one test, the page's own");
  // 交辦 and 回覆 (messageBox), the person's #say, 用自己的話 on a card, the free answer to a question in the conversation.
  assert.match(APP, /  enterToSend\(area, send, \{ touch: touchy \}\);\n  el\.append\(area/, "messageBox");
  assert.match(APP, /enterToSend\(say, talk, \{ touch: touchy \}\);/, "#say");
  assert.match(APP, /enterToSend\(area, \(\) => area\.value\.trim\(\) && send\(area\.value\.trim\(\)\), \{ touch: touchy \}\);/, "a card's own words");
  assert.match(APP, /enterToSend\(say, \(\) => send\(say\.value\), \{ touch: touchy \}\);/, "a question's answer");
  assert.match(APP, /docsUi\(\{[^}]*touch: touchy \}\)/);
  assert.match(ui("docs.js"), /enterToSend\(box, \(\) => void say\(f\), \{ touch \}\);/, "a document's comment");
  assert.doesNotMatch(APP + ui("docs.js"), /e\.key === "Enter" && \(e\.metaKey \|\| e\.ctrlKey\)/, "no box of its own Cmd+Enter left");
  // Notes of several lines: Enter is a new line, Cmd/Ctrl+Enter sends.
  assert.match(APP, /if \(note\) enterToSend\(note, sendBack, \{ multiline: true \}\);/, "#backnote");
  assert.match(ui("diff.js"), /enterToSend\(note, send, \{ multiline: true \}\);/, "the whole change's send-back note");
  assert.equal((ui("diff.js").match(/enterToSend\(/g) ?? []).length, 1, "a line's comment (diff.js) stays as it was");
  for (const name of ["offices.js", "duties.js", "library.js"]) assert.doesNotMatch(ui(name), /enterToSend/, `${name}: a form, left as it was`);
  // The hint beside 交辦, hidden on a phone.
  assert.match(APP, /h\("span", \{ class: "ro send" \}, h\("span", \{ class: "kbd" \}, "↵"\), " 送出 · ", h\("span", \{ class: "kbd" \}, "⇧↵"\), " 換行"\)/);
  assert.doesNotMatch(APP, /"⌘↵"/);
  assert.match(APP, /  \.composer \.ro\.send \{ display: none; \}/);
});

test("待辦 keeps text selectable across heartbeats and unrelated updates: persistent sections, data fingerprints, and selection-deferred redraw flush", () => {
  assert.match(APP, /import \{ selectingIn \} from "\/ui\/dom\.js";/, "separate import preserves existing dom.js import line");
  assert.match(APP, /const reportState = \(r\) => \{\n  const m = everyone\(\)\.find\(\(x\) => x\.id === r\.employeeId\);\n  return \[m \? \[m\.state, m\.tag \?\? "", m\.seed \?\? m\.id, m\.platform \?\? ""\] : null, roleOf\(r\)\];\n\};/, "report fingerprint tracks live faceOf/roleOf state");
  assert.match(APP, /const needsKey = \(\) => JSON\.stringify\(\[S\.needs, \[\.\.\.S\.open\], \[\.\.\.S\.saying\], S\.away \?\? null, S\.sureDel \?\? null, S\.busy, S\.busyWith \?\? null\]\);/);
  assert.match(APP, /const reportsKey = \(\) => \{\n  const list = allReports\(\);\n  return JSON\.stringify\(\[list, list\.map\(reportState\), S\.unread, S\.more, S\.focus\?\.kind === "report" \? S\.focus\.id : null, S\.busy === "report"\]\);\n\};/);
  assert.match(APP, /if \(f\?\.kind === "report"\) \{ const r = allReports\(\)\.find\(\(x\) => x\.id === f\.id\); return JSON\.stringify\(\[r, r \? reportState\(r\) : null, !!S\.busy\]\); \}/, "report detail also tracks faceOf/roleOf and busy");
  assert.match(APP, /if \(f\?\.kind === "plan"\) return JSON\.stringify\(\[f\.id, f\.back \?\? null, f\.sure \?\? null, \[\.\.\.\(f\.openItems \?\? \[\]\)\], S\.busy, f\.review\]\);/, "plan detail also fingerprinted in drawnFrom");
  assert.match(APP, /h\("span", \{ class: "ro ago", "data-at": r\.at \}, since\(r\.at\)\)/, "report row & detail mark relative time for in-place tick");
  assert.match(APP, /for \(const el of document\.querySelectorAll\("\.ago\[data-at\]"\)\) \{\n    const next = since\(Number\(el\.dataset\.at\)\);\n    if \(el\.textContent !== next\) el\.textContent = next;\n  \}/, "relative times tick in-place without rebuilding DOM");
  assert.match(APP, /let rn = \$\("right-needs"\), rr = \$\("right-reports"\);/, "#right splits 待辦 and 回報 into persistent containers");
  assert.match(APP, /if \(\(!typingIn\(rn\) \|\| S\.busy\) && !\(dataOnly && nKey === rn\.drawnFrom\)\)/, "待辦 section skips redraw when unchanged");
  assert.match(APP, /if \(\(!typingIn\(rr\) \|\| S\.busy\) && !\(dataOnly && rKey === rr\.drawnFrom\)\)/, "回報 section fingerprinted independently so new reports never wipe 待辦");
  assert.match(APP, /const floorFrom = S\.tab === "needs" \? `needs:/, "phone/narrow 待辦 tab fingerprinted");
  assert.match(APP, /const holdingSelection = \(el\) => !!el && \(selectingIn\(el\) \|\| \(!!draggingIn && el\.contains\(draggingIn\)\)\);/);
  assert.match(APP, /if \(dataOnly && !S\.busy && holdingSelection\(rn\)\) deferred = true;/);
  assert.match(APP, /document\.addEventListener\("selectionchange", flushRedraw\);/);
  assert.match(APP, /for \(const ev of \["pointerup", "pointercancel"\]\)/);
  assert.match(APP, /pendingRedraw = deferred;/);
});

test("a connection restarted by force: 重連 beside 測試 (重連中… while it goes), 恢復連線 for a disconnected one, why it cannot be pressed beside it, what it came to in the card and on its row", () => {
  const view = APP.slice(APP.indexOf("const restarted = new Map();"), APP.indexOf("/** A service signed in on this Mac's browser"));
  // Pressed once: busy under its own key, the button says so; refused when off or disconnected, and why is said beside it.
  assert.match(view, /busyDo\(`restart:\$\{c\.id\}`, \(\) => api\("\/api\/connections\/restart", \{ id: c\.id \}\)/);
  assert.match(view, /disabled: !!S\.busy \|\| !!noRestart\(c\)[^\n]*S\.busy === `restart:\$\{c\.id\}` \? "重連中…" : "重連"\)/);
  assert.match(view, /const noRestart = \(c\) => c\.disconnected \? "已中斷：先按「恢復連線」才能重連" : !c\.enabled \? "關著：先打開才能重連" : null;/);
  assert.match(view, /noRestart\(c\) \? h\("div", \{ class: "note whynot" \}, noRestart\(c\)\) : null,\n        restartNote\(c\),/, "why, under the buttons, then what it came to");
  // Beside 測試, which is refused the same way; the old 重新連線 is 恢復連線 now.
  assert.match(view, /"測試"\),\n          restartBtn\(c\),\n          gone \? h\("button", \{ class: "btn sm primary", disabled: busy, onclick: \(\) => connAct\("\/api\/connections\/reconnect", \{ id: c\.id \}, "恢復連線了"\) \}, "恢復連線"\)/);
  assert.match(view, /h\("button", \{ class: "btn sm", disabled: busy \|\| !!noRestart\(c\), onclick: \(\) => connAct\("\/api\/connections\/test"/);
  assert.doesNotMatch(APP.slice(APP.indexOf("function viewConn(f) {"), APP.indexOf("/** A service signed in on this Mac's browser")), /重新連線/);
  // What it came to: the tools open, or why not in Chinese (a remote service's words marked), or to sign in again.
  assert.match(view, /return \{ bad: false, text: `重連好了：開了 \$\{\(c\.tools \?\? \[\]\)\.length\}\/\$\{\(c\.known \?\? \[\]\)\.length\} 個工具` \};/);
  assert.match(view, /text: `\$\{tr\(c\.error\)\}\$\{c\.remote \? "（服務自己說的）" : ""\}`/);
  assert.match(view, /c\.remote\?\.oauth \? "請按上方的「重新授權」重新登入"/);
  assert.match(view, /fail: \(m\) => restarted\.set\(c\.id, \{ bad: true, text: tr\(m\) \}\)/);
  assert.match(view, /h\("div", \{ class: `connsaid \$\{said\.bad \? "bad" : "ok"\}`, role: "status", "data-said": c\.id \}, said\.text\)/);
  assert.match(view, /scrollIntoView\(\{ block: "nearest" \}\)/);
  // The settings' row: one press when it is signed out or does not start.
  assert.match(APP, /const stuck = \(c\.error \|\| c\.authError\) && !noRestart\(c\);\n[^\n]*\[connTag\(c\), stuck \? restartBtn\(c\) : null, h\("button", \{ class: "btn sm"[^\n]*"管理"\)\]\);\n      const said = restartNote\(c\); if \(said\) r\.append\(said\);/);
  // A finger high on a phone; the buttons wrap.
  const phoneCss = APP.slice(APP.indexOf("@media (max-width: 760px) {\n  .app {"));
  assert.match(phoneCss, /\n  \.conn \.btn\.sm, \.setrow \.ctl \.btn\.sm \{ min-height: 44px; \}\n/);
  assert.match(APP, /\.conn \.line \{ display: flex; gap: 8px; align-items: center; flex-wrap: wrap; \}/);
  assert.match(APP, /\.setrow \.ctl \{[^}]*flex-wrap: wrap;/);
});

test("i18n: why a connection is refused a restart or did not start or answer (connect.ts) is said in Chinese", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  const c = file("connect.ts");
  // Every message connect.ts makes of a time it waited for (#within's `what`), and what restart and test refuse with.
  const waited = [...c.matchAll(/this\.#within\([\s\S]*?, "([^"]+)"(?:, \d[\d_]*)?\)/g)].map((m) => `${m[1]} within 60 s`);
  assert.ok(waited.length >= 4, waited.join("\n"));
  for (const en of [...new Set(waited), "line did not answer within 120 s", "line is turned off: turn it on first", "line is disconnected: reconnect it first",
    "its connector could not be installed: npm exited 1", "initialize: process exited", "there is no connection \"nope\"", "there is nothing to start for line"]) {
    const zh = I18N.tr(en);
    assert.notEqual(zh, en, en);
    assert.match(zh, /[一-鿿]/, en);
  }
  assert.match(c, /throw new Error\(`\$\{c\.name\} is turned off: turn it on first`\)/);
  assert.match(c, /throw new Error\(`\$\{c\.name\} is disconnected: reconnect it first`\)/);
  assert.match(c, /`\$\{c\.name\} did not answer`/);
  assert.match(c, /`its connector could not be installed: \$\{/);
  assert.equal(I18N.tr("line is disconnected: reconnect it first"), "line 已中斷：請先按「恢復連線」。");
  assert.equal(I18N.tr("it did not start within 60 s"), "60 秒內沒有啟動");
  assert.equal(I18N.tr("line did not answer within 5 s"), "line 在 5 秒內沒有回應");
});

test("i18n: why a remote server is not reached (safe-net.ts, connect.ts's `{url} is not reached: {why}`) is said in Chinese, the reason inside too", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  const net = file("safe-net.ts"), c = file("connect.ts");
  const URL_ = "https://a.example.com/mcp", HOST = "a.example.com", WHY = "only https:// addresses are reached";
  // What each gap is filled with: a number, an address, a reason, an error code.
  const fill = (expr: string) => /Math\.round|\bmax\b|MAX_/.test(expr) ? "5" : /redactUrl/.test(expr) ? URL_ : /\b(why|problem)\b/.test(expr) ? WHY : /\berr\b/.test(expr) ? "ECONNRESET" : /remote \|\|/.test(expr) ? "10.0.0.9" : HOST;
  const said = (tpl: string) => tpl.replace(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, e) => fill(e));
  // Every reason safe-net.ts gives: each sentence blockedAddress and staticUrlProblem return, and each SafeNetError.
  const checks = net.slice(net.indexOf("export function blockedAddress("), net.indexOf("/** The host of a URL"));
  const reasons = [
    ...[...checks.matchAll(/(?:return |\? )(?:"([^"\n]+)"|`([^`\n]+)`)/g)].map((m) => m[1] ?? said(m[2])),
    ...[...net.matchAll(/new SafeNetError\((?:"([^"]+)"|`([^`]+)`)/g)].map((m) => m[1] ?? said(m[2])),
  ];
  assert.equal(reasons.length, 26, reasons.join("\n"));
  // connect.ts's own: the address as written, refused before anything is sent.
  assert.match(c, /throw new Error\(`\$\{redactUrl\(remote\.url\)\} is not reached: \$\{why\}`\)/);
  assert.match(c, /why: `Its address is not reached: \$\{why\}\.`/);
  const all = [...reasons, `http://127.0.0.1:4811/mcp is not reached: ${WHY}`, `${URL_} is not reached: 10.0.0.9 is a private, local or reserved address`, `Its address is not reached: ${WHY}.`,
    "Only https addresses of public services are connected. Give it one in data/mcp.json, or take it out."];
  // Only the address, numbers and an error code stay as they are (a passed-on code, as in "{url}: ECONNRESET", has no words to say).
  const bare = (t: string) => t.replaceAll(URL_, "").replaceAll(HOST, "").replace(/https?:\/\/[^\s：]+/g, "").replace(/ECONNRESET|https(:\/\/)?|data\/mcp\.json|IP|office/g, "");
  for (const en of all) {
    const zh = I18N.tr(en);
    assert.notEqual(zh, en, en);
    if (/[A-Za-z]{3,}/.test(bare(en))) assert.match(zh, /[一-鿿]/, en);
    assert.doesNotMatch(bare(zh), /[A-Za-z]{3,}/, `no English sentence left: ${en} → ${zh}`);
  }
  assert.equal(I18N.tr(`http://127.0.0.1:4811/mcp is not reached: ${WHY}`), "連不到 http://127.0.0.1:4811/mcp：只連 https:// 開頭的網址");
  assert.equal(I18N.tr("a.example.com resolves to 10.0.0.9 is a private, local or reserved address"), "a.example.com 的位址不能連：10.0.0.9 是私人、本機或保留位址");
  // What fills a gap is said only when it is a whole sentence of its own: a name stays a name.
  assert.equal(I18N.tr("Saving… is not reached: that is not a URL"), "連不到 儲存中…：這不是網址");
  assert.equal(I18N.tr("mail is not reached: that is not a URL"), "連不到 mail：這不是網址");
});

// ---- how much of the conversation is shown: so many of the user's own requests, kept by the tab ----
test("what the front desk passed on takes none of the requests shown: 30 things said, each passed on, are all there with what was passed on under them", () => {
  const desk = { assigneeId: "d", assigneeName: "Dana", assigneeRole: "desk", officeId: "main" };
  const said = (n: number) => state(Array.from({ length: n }, (_, i) => [
    task(`q${i}`, { ...desk, body: `${OWN}第 ${i} 句`, createdAt: i * 10 + 1, updatedAt: i * 10 + 3 }),
    task(`lead${i}`, { body: undefined, createdAt: i * 10 + 2, updatedAt: i * 10 + 5, summary: "好" }),
  ]).flat());
  const c = conversation(said(30));
  assert.deepEqual(c.pieces.filter((p: any) => p.kind === "asked").map((p: any) => p.t.id), Array.from({ length: 30 }, (_, i) => `q${i}`), "all 30, without 更早的對話");
  assert.ok(!c.more, "exactly 30: nothing earlier");
  for (let i = 0; i < 30; i++) assert.equal(c.pieces.find((p: any) => p.key === `passed:lead${i}`)!.of, `q${i}`, "passed on under its own request");
  const more = conversation(said(31));
  assert.ok(more.more, "31: there is an earlier one");
  assert.deepEqual(more.pieces.filter((p: any) => p.kind === "asked").map((p: any) => p.t.id), Array.from({ length: 30 }, (_, i) => `q${i + 1}`));
  assert.ok(!more.pieces.some((p: any) => p.t.id === "lead0"), "what was passed on of the request not shown is not shown either");
  assert.equal(conversation(said(31), { shown: 60 }).pieces.filter((p: any) => p.kind === "asked").length, 31);
  // Nothing in the user's own words (an office that only got what the desk passed on): the latest of what there is, as before.
  const passed = state(Array.from({ length: 40 }, (_, i) => task(`p${i}`, { body: undefined, createdAt: i + 1, updatedAt: i + 2 })));
  assert.deepEqual([conversation(passed).more, conversation(passed).pieces.filter((p: any) => p.kind === "passed").length], [true, 30]);
});

test("the number of requests shown is kept by the tab: read once, 30 unless it is a whole number from 30 to 3000; 更早的對話 writes it for the tab and the wide middle alike", () => {
  const src = /const SHOWN = "atrium\.chat\.shown", SHOWN_FIRST = 30, SHOWN_MOST = 3000;\nfunction shownKept\(\) \{\n(.*)\n\}/.exec(APP)![1];
  const kept = (value: string | null | Error) => new Function("sessionStorage", "SHOWN", "SHOWN_FIRST", "SHOWN_MOST", src)({ getItem: () => { if (value instanceof Error) throw value; return value; } }, "atrium.chat.shown", 30, 3000);
  assert.deepEqual(["30", "40", "3000", null, "", "abc", "-5", "29", "3001", "1e9", "40.5", "Infinity", new Error("no storage")].map(kept), [30, 40, 3000, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]);
  assert.match(APP, /function showEarlier\(f\) \{\n  f\.shown = S\.chat\.shown = Math\.min\(SHOWN_MOST, f\.shown \+ SHOWN_FIRST\);\n  try \{ sessionStorage\.setItem\(SHOWN, String\(f\.shown\)\); \} catch \{\}\n  render\(\);\n\}/);
  assert.match(APP, /if \(talk\.more\) msgs\.unshift\(h\("button", \{ class: "btn sm", style: "align-self:center", onclick: \(\) => showEarlier\(f\) \}, "更早的對話"\)\);/);
});

// ---- what the user said to someone who left before doing it ----
test("a request in the user's own words that was cancelled stays where it was said, as cancelled: no answer, nobody at work; other cancelled work is not drawn", () => {
  const desk = { assigneeId: "gone", assigneeName: "Dana", assigneeRole: "desk", officeId: "main" };
  const c = conversation(state([
    task("q1", { ...desk, body: `${OWN}第一句`, createdAt: 1, updatedAt: 2 }),
    // Said while the desk was at work on it; the desk was let go: the hub cancels what it had (hub.ts fire()).
    task("q2", { ...desk, body: `${OWN}還在做的那一句`, status: "cancelled", summary: undefined, createdAt: 3, updatedAt: 6 }),
    // What the desk had passed on of it, cancelled with its lead; a plan's item cancelled with the plan; a follow-up nobody did.
    task("lead", { body: undefined, status: "cancelled", createdAt: 4, updatedAt: 6 }),
    task("item", { createdBy: "kai", planId: "p1", assigneeRole: "worker", status: "cancelled", createdAt: 4, updatedAt: 6 }),
    task("f", { ...desk, createdBy: "hub", forTask: "q2", status: "cancelled", createdAt: 5, updatedAt: 6 }),
    task("q3", { ...desk, assigneeId: "new", assigneeName: "Elif", body: `${OWN}換了前台之後說的`, createdAt: 7, updatedAt: 8 }),
  ]));
  assert.deepEqual(keys(fold(c.pieces)), ["asked:q1", "answer:q1", "asked:q2", "asked:q3", "answer:q3"], "in its place, with nothing under it; what was said after it is last");
  const q2: any = c.pieces.find((p: any) => p.key === "asked:q2");
  assert.deepEqual([q2.cancelled, q2.text, q2.name], [true, "還在做的那一句", "Dana"]);
  assert.ok(c.pieces.every((p: any) => p.key === "asked:q2" || !("cancelled" in p)), "nothing else says cancelled");
  // It is one of the requests shown: 30 said after it, and it is the earlier one.
  const many = (n: number) => conversation(state([task("x", { ...desk, body: `${OWN}取消的`, status: "cancelled", createdAt: 1 }), ...Array.from({ length: n }, (_, i) => task(`s${i}`, { ...desk, body: `${OWN}s${i}`, createdAt: 10 + i, updatedAt: 11 + i }))]));
  assert.deepEqual([many(29).more, many(29).pieces.filter((p: any) => p.kind === "asked").length, many(29).pieces[0].key], [false, 30, "asked:x"]);
  assert.deepEqual([many(30).more, many(30).pieces.filter((p: any) => p.kind === "asked").length, many(30).pieces[0].key], [true, 30, "asked:s0"]);
  assert.match(APP, /sentFiles\(p\.t\.attachments, toast\),\n      p\.cancelled \? h\("div", \{ class: "ro" \}, "已取消，沒有做"\) : null\)\),/);
});

// ---- who is at work under a request: a line a person ----
test("someone with three things of one request (one being done, two waiting) is one line with how many more wait; two people are a line each; of another request, a line of its own", () => {
  const worker = (id: string, who: string, x: object) => task(id, { createdBy: "kai", forTask: "lead", assigneeId: who, assigneeName: who, assigneeRole: "worker", summary: undefined, ...x });
  const c = conversation(state([
    task("q1", { body: `${OWN}做這三件`, assigneeId: "d", assigneeName: "Dana", assigneeRole: "desk", officeId: "main", createdAt: 1, updatedAt: 3 }),
    task("lead", { body: undefined, createdAt: 2, updatedAt: 2, status: "running", summary: undefined }),
    worker("w1", "iris", { status: "queued", createdAt: 4 }), worker("w2", "iris", { status: "running", createdAt: 5 }), worker("w3", "iris", { status: "queued", createdAt: 6 }),
    worker("w4", "theo", { status: "running", createdAt: 7 }),
    task("q2", { body: `${OWN}另一件`, status: "running", summary: undefined, createdAt: 8 }),
  ]));
  const going = c.pieces.filter((p: any) => p.kind === "going").map((p: any) => [p.key, p.of, p.also ?? 0]);
  assert.deepEqual(going, [["going:lead", "q1", 0], ["going:w2", "q1", 2], ["going:w4", "q1", 0], ["going:q2", "q2", 0]], "the one being done stands for the three");
  assert.deepEqual(c.pieces.filter((p: any) => p.kind === "passed").map((p: any) => p.key), ["passed:lead", "passed:w1", "passed:w2", "passed:w3", "passed:w4"], "what was passed on is all there, a line each");
  assert.match(APP, /\$\{p\.t\.status === "running" \? "處理中…" : "排隊中"\}\$\{p\.also \? `　另有 \$\{p\.also\} 件排隊` : ""\}/);
  assert.match(APP, /\[p\.key, p\.t\.status, p\.t\.updatedAt, p\.also, /, "drawn again when fewer wait");
  assert.match(APP, /\.chat > \.tolatest \.btn \{ position: absolute; right: 0; bottom: 8px; min-height: 44px;/);
});

// ---- an answer that came to an earlier request ----
test("/app: a row over the conversation's top says an earlier request has a new answer; new is what came since the page was loaded (o10: what has not been in sight is kept for the tab)", () => {
  // What was there when the page first had the office's state is not new, however much of it is shown.
  assert.match(APP, /if \(k === "state"\) \{ S\.state = j; knownNews\(j\);/);
  assert.match(APP, /NEWS\.known \?\?= new Set\(conversation\(state, \{ office: null, shown: Infinity \}\)\.pieces\.map\(\(p\) => p\.key\)\);/);
  assert.match(APP, /const NEWS = \{ known: null, seen: new Set\(\) \};\nconst NEWS_KINDS = \["answer", "question"\];/, "an answer. (A question is of no request, conversation() gives it no `of`: it stands at the end and the row never counts it.)");
  // The last request's own is never this row's; what shows by 24px (or whole) has been seen.
  assert.match(APP, /if \(el\.dataset\.of === last \|\| shows >= Math\.min\(24, r\.height\)\) NEWS\.seen\.add\(key\);\n    else out\.push\(el\);/);
  assert.match(APP, /row\.firstChild\.textContent = n > 1 \? `較早的要求有 \$\{n\} 則新回答` : "較早的要求有新回答";/);
  // Looked at again when the conversation is drawn and when it is scrolled; where the conversation rests is not its business.
  assert.match(APP, /  showLatest\(list\);\n  showNews\(list\);\n  return rests \? list\.scrollTop : NaN;/);
  assert.match(APP, /if \(e\.target\?\.classList\?\.contains\("chat"\)\) \{ showLatest\(e\.target\); showNews\(e\.target\); \}/);
  // (It stood at the lower left, over 回覆 under the newest answer on a phone: it is over the conversation's top now, where the answer it tells of is.)
  assert.match(APP, /\.chat > \.tonews \{ position: sticky; top: 0; order: -1; z-index: 1; height: 0; align-self: flex-start; flex: none; margin-bottom: -12px; \}\n\.chat > \.tonews \.btn \{ position: absolute; left: 0; top: 8px; min-height: 44px;/, "a finger high, over the top, taking no height");
  // What the user said last rests under it; pressed, the answer comes under it too.
  // (It made room for the row whenever the row was there, also with the page at its end and the words clear of the row: 回覆 under the newest
  // answer went out of sight. Now only where the row would stand over those words, and by what shows them whole.)
  assert.match(APP, /  if \(rests && unseenNews\(list\)\.length\) \{ showNews\(list\); list\.scrollTop -= underNews\(list\); \}\n  showLatest\(list\);/);
  assert.match(APP, /return s\.top < r\.bottom && s\.bottom > r\.top && s\.left < r\.right && s\.right > r\.left \? Math\.ceil\(r\.bottom \+ 8 - s\.top\) : 0;/);
  assert.match(APP, /function newsRoom\(list, shown = false\) \{\n  const row = list\.querySelector\("\.tonews"\), was = row\?\.hidden;\n  if \(!row \|\| \(was && !shown\)\) return 0;\n  row\.hidden = false;[^\n]*\n  const room = Math\.max\(0, Math\.round\(row\.firstChild\.getBoundingClientRect\(\)\.bottom - list\.getBoundingClientRect\(\)\.top\)\);\n  row\.hidden = was;\n  return room;\n\}/);
  assert.match(APP, /getBoundingClientRect\(\)\.top - list\.getBoundingClientRect\(\)\.top - 8 - newsRoom\(list\);/);
  // What the user sends from a box of the conversation: once it is drawn, the conversation rests at it wherever it was.
  assert.match(APP, /post: async \(text, attachmentIds\) => \{ justSent\(\); await api\("\/api\/instruct", \{ text, office:/);
  assert.match(APP, /post: async \(text, attachmentIds\) => \{ justSent\(\); const t = await api\("\/api\/instruct", \{ text, replyTo:/);
  assert.match(APP, /function sentNow\(\) \{\n  if \(!SENT\.on \|\| lastAsked\(\) === SENT\.was\) return false;\n  queueMicrotask\(\(\) => \{ SENT\.on = false; \}\);\n  return true;\n\}/);
  assert.match(APP, /const said = list && saidLast\(list\), sent = !!list && sentNow\(\);\n  if \(!said\) return \{ fresh: !list \|\| sent, saw: false, rested: false \};/);
  assert.match(APP, /return \{ fresh: sent, saw: /);
  // (The two together, o10 and the row at the top: loaded again, the room made for the row shows the end of the answer above it; under the row is not in sight.)
  // (Measured with the row as if shown, also while it is not: the look that first shows the row counted what would be under it as seen.)
  assert.match(APP, /const top = box\.top \+ newsRoom\(list, true\);/);
  assert.match(APP, /shows = Math\.min\(r\.bottom, box\.bottom\) - Math\.max\(r\.top, top\);/);
});

// ---- o9: one office's conversation only ----
test("/app: while one office's conversation is all that is drawn, a row over the conversation says so with 看全部 a finger high; 現況's lines stand off the conversation", () => {
  assert.match(APP, /officeName \? h\("div", \{ class: "onlyone", role: "status" \}, h\("span", \{\}, `只看 \$\{officeName\} 的對話，其他的沒有顯示`\), h\("button", \{ class: "btn sm", type: "button", onclick: \(\) => \{ f\.office = null; render\(\); \} \}, "看全部"\)\) : null,\n    h\("div", \{ class: "chat", id: "chatlist"/, "between 現況 and the conversation");
  assert.match(APP, /\.onlyone button\.btn\.sm \{ flex: none; min-height: 44px; height: auto; \}/);
  assert.match(APP, /\n\.nowstrip \{ margin-bottom: 12px; \}\n/);
  // 現況's lines are still buttons: what they did is kept.
  assert.match(APP, /const pick = \(id\) => \{ f\.office = f\.office === id \? null : id; render\(\); \};/);
});

// ---- o10: the row is still there after a reload ----
test("/app: what came to an earlier request and has not been in sight is kept for the tab, 500 at most; read once when the page first has the office's state; a value that cannot be read is none", () => {
  const src = /const NEWS_KEPT = "atrium\.chat\.news", NEWS_MOST = 500;\nfunction keptNews\(\) \{\n(.*)\n\}/.exec(APP)![1];
  const kept = (value: string | null | Error) => new Function("sessionStorage", "NEWS_KEPT", "NEWS_MOST", src)({ getItem: () => { if (value instanceof Error) throw value; return value; } }, "atrium.chat.news", 500);
  assert.deepEqual(kept('["answer:a","question:b"]'), ["answer:a", "question:b"]);
  for (const bad of [null, "", "abc", "{", "{}", "5", "null", '"answer:a"', new Error("no storage")]) assert.deepEqual(kept(bad), [], String(bad));
  assert.deepEqual(kept(JSON.stringify(["answer:a", 5, null, { key: "x" }, ["answer:b"], "x".repeat(201), "answer:c"])), ["answer:a", "answer:c"], "only words, none too long");
  const many = Array.from({ length: 600 }, (_, i) => `answer:${i}`);
  assert.deepEqual(kept(JSON.stringify(many)), many.slice(-500), "the newest 500");
  // Known is what was there at the first state but for what was kept; written at each state and when something has been seen.
  assert.match(APP, /function knownNews\(state\) \{\n  const first = !NEWS\.known;\n  NEWS\.known \?\?= [^\n]*\n  if \(first\) for \(const key of keptNews\(\)\) NEWS\.known\.delete\(key\);\n  keepNews\(state\);\n\}/);
  assert.match(APP, /const fresh = conversation\(state, \{ office: null, shown: Infinity \}\)\.pieces\.filter\(\(p\) => NEWS_KINDS\.includes\(p\.kind\) && !NEWS\.known\.has\(p\.key\) && !NEWS\.seen\.has\(p\.key\)\)\.map\(\(p\) => p\.key\)\.slice\(-NEWS_MOST\);/);
  assert.match(APP, /try \{ if \(fresh\.length\) sessionStorage\.setItem\(NEWS_KEPT, JSON\.stringify\(fresh\)\); else sessionStorage\.removeItem\(NEWS_KEPT\); \} catch \{\}/);
  assert.match(APP, /const n = unseenNews\(list\)\.length;\n  if \(NEWS\.seen\.size !== NEWS\.saved\) keepNews\(S\.state\);/);
});
