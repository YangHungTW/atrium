// A person's conversation on /app2, drawn in node from the very files the page is served: each kind of
// item, what the office sent in told from what the user typed, the parts that are a button until
// pressed, the four ways there is nothing to read, and how the list is kept (what did not change is the
// same object). And what the page says while it loads and while it is signed out. No browser here: the
// nodes that stay, the scrolling and the presses are test/e2e-talk.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { TalkItem, OFFICE, TOOL_STATE, HEADINGS } from "../src/hub/web/talk-item.js";
import { Talk, TalkView, whyNone } from "../src/hub/web/talk.js";
import { TalkStore, NO_TALK, EVERY, partKey } from "../src/hub/web/talk-store.js";
import { Shell } from "../src/hub/web/shell.js";
import { TwoBar } from "../src/hub/web/two-bar.js";
import { Office, NOTHING } from "../src/hub/web/office.js";
import { VIEWS } from "../src/hub/web/views.js";
import { MOVED, PARTS } from "../src/hub/web/place.js";

const HUB = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "hub");
const AT = new Date(2027, 0, 15, 9, 5).getTime(), ISO = new Date(AT).toISOString();
const TIME = `<time dateTime="${ISO}">09:05</time>`;
const sora = { id: "sora", name: "Sora", platform: "claude" };
const markup = (what: unknown) => renderToStaticMarkup(what as any);
const item = (it: object, parts?: object) => markup(html`<${TalkItem} item=${{ at: AT, ...it }} name="Sora" parts=${parts} />`);
const view = (talk: object, person: object = sora) => markup(html`<${TalkView} person=${person} talk=${{ ...NO_TALK, ...talk }} />`);
// Under the conversation: the box that speaks to them (test/web-say.test.ts has the whole of it, and the line that stood here before it).
const BOX = '<div class="say" role="group" aria-label="對 Sora 說話"><div class="say-row"><textarea rows="1" placeholder="對 Sora 說…" aria-label="對 Sora 說…"></textarea><button type="button" class="btn sm">說</button></div></div>';
const LOG = '<div class="talk-box"><div class="talk" role="log" aria-label="Sora 的對話">';

test("each of the six kinds of item, as it is drawn", () => {
  assert.equal(item({ id: "a.0", kind: "you", text: "只要數大箱子" }),
    `<article class="ti you" aria-label="你說的"><div class="who"><b>你</b>${TIME}</div><div class="tx">只要數大箱子</div></article>`);
  assert.equal(item({ id: "b.0", kind: "office", what: "task", title: "盤點庫存", text: "把箱子數一遍。", noteChars: 1234 }),
    `<article class="ti office" aria-label="辦公室送來的交辦"><div class="who"><span class="chip">交辦</span><span class="ttl">盤點庫存</span>${TIME}</div><div class="tx">把箱子數一遍。</div><div class="fold"><button type="button" class="btn sm" aria-expanded="false">看辦公室說明（1,234 字）</button></div></article>`);
  assert.equal(item({ id: "c.0", kind: "said", text: "有三箱。" }),
    `<article class="ti said" aria-label="Sora 說的"><div class="who"><b>Sora</b>${TIME}</div><div class="tx">有三箱。</div></article>`);
  assert.equal(item({ id: "d.0", kind: "tool", name: "Bash", line: "ls -la /work/shop", state: "ok", resultChars: 17 }),
    '<div class="ti tool s-ok" role="group" aria-label="工具 Bash"><div class="tool-line"><span class="tn">Bash</span><code>ls -la /work/shop</code><span class="ts">完成</span></div><div class="fold"><button type="button" class="btn sm" aria-expanded="false">看結果（17 字）</button></div></div>');
  assert.equal(item({ id: "e.0", kind: "compact" }), '<div class="ti compact" role="separator" aria-label="這之前的對話被壓縮過"><span>這之前的對話被壓縮過</span></div>');
  assert.equal(item({ id: "f.0", kind: "error", text: "API Error: 529 overloaded" }), '<div class="ti error" role="group" aria-label="模型出錯"><b>模型出錯</b><span>API Error: 529 overloaded</span></div>');
  // A tool still running has no result to ask for; one that failed says so.
  assert.equal(item({ id: "d.1", kind: "tool", name: "Read", line: "/a/b.md", state: "running", resultChars: 0 }),
    '<div class="ti tool s-running" role="group" aria-label="工具 Read"><div class="tool-line"><span class="tn">Read</span><code>/a/b.md</code><span class="ts">執行中</span></div></div>');
  assert.match(item({ id: "d.2", kind: "tool", name: "Read", line: "/a/b.md", state: "error", resultChars: 20 }), /class="ti tool s-error".*<span class="ts">失敗<\/span>.*看結果（20 字）/);
  assert.deepEqual(TOOL_STATE, { running: "執行中", ok: "完成", error: "失敗" });
  // What a person wrote is text on the page, never markup.
  assert.match(item({ id: "g.0", kind: "you", text: '<img src=x onerror="1"> & <b>' }), /<div class="tx">&lt;img src=x onerror=&quot;1&quot;&gt; &amp; &lt;b&gt;<\/div>/);
});

test("what the office sent in is not drawn as the user's: its kind in Chinese, and the name when there is one", () => {
  const kinds = Object.keys(OFFICE);
  assert.deepEqual(kinds.sort(), ["answer", "continue", "meeting", "message", "other", "question", "reply", "report", "request", "results", "task"], "every kind the hub has");
  for (const what of kinds) {
    const drawn = item({ id: "o.0", kind: "office", what, text: "內容", noteChars: 0 });
    assert.match(OFFICE[what as keyof typeof OFFICE], /^[\u4e00-\u9fff]+$/, what);
    assert.ok(drawn.startsWith(`<article class="ti office" aria-label="辦公室送來的${OFFICE[what as keyof typeof OFFICE]}"><div class="who"><span class="chip">${OFFICE[what as keyof typeof OFFICE]}</span>`), what);
    assert.doesNotMatch(drawn, /class="ti you"|<b>你<\/b>|aria-label="你說的"/, `${what} is not the user's`);
    assert.doesNotMatch(drawn, /class="fold"/, "no note, no button for it");
  }
  assert.equal(new Set(Object.values(OFFICE)).size, kinds.length, "each kind has its own word");
  // A name in the heading (a report from Kai, a message from Mio, the manager's answer) is shown; a title too.
  assert.match(item({ id: "o.1", kind: "office", what: "report", fromName: "Kai", text: "三箱。", noteChars: 10 }), /<span class="chip">回報<\/span><b>Kai<\/b><time/);
  assert.match(item({ id: "o.2", kind: "office", what: "message", fromName: "Mio", text: "清單好了", noteChars: 10 }), /<span class="chip">同事訊息<\/span><b>Mio<\/b>/);
  assert.match(item({ id: "o.3", kind: "office", what: "other", title: "Something new", fromName: "Kai", text: "x", noteChars: 0 }), /<span class="chip">辦公室訊息<\/span><b>Kai<\/b><span class="ttl">Something new<\/span>/);
  assert.match(item({ id: "o.9", kind: "office", what: "other", title: "Gate passed", text: "x", noteChars: 0 }), /<span class="chip">關卡通過<\/span><time/, "a heading of the hub as it was");
  assert.match(item({ id: "o.10", kind: "office", what: "other", title: "Gate failed: npm test", text: "x", noteChars: 0 }), /^<article class="ti office" aria-label="辦公室送來的關卡沒過"><div class="who"><span class="chip">關卡沒過<\/span><span class="ttl">npm test<\/span>/);
  assert.match(item({ id: "o.11", kind: "office", what: "other", title: "Review before it is landed: 結帳頁改版", text: "x", noteChars: 0 }), /^<article class="ti office" aria-label="辦公室送來的合併前審查"><div class="who"><span class="chip">合併前審查<\/span><span class="ttl">結帳頁改版<\/span>/);
  assert.match(item({ id: "o.4", kind: "office", what: "a-kind-of-later", text: "x", noteChars: 0 }), /<span class="chip">辦公室訊息<\/span>/, "a kind it does not know is still the office's");
  // What the hub has no kind for comes with its heading as the title: the headings the hub writes are said in Chinese, and taken off the title.
  assert.match(item({ id: "o.6", kind: "office", what: "other", title: "Routine: 每天早上看信", text: "x", noteChars: 0 }), /^<article class="ti office" aria-label="辦公室送來的例行工作"><div class="who"><span class="chip">例行工作<\/span><span class="ttl">每天早上看信<\/span>/);
  assert.match(item({ id: "o.7", kind: "office", what: "other", title: "Handover", text: "x", noteChars: 0 }), /<span class="chip">交接<\/span><time/);
  assert.match(item({ id: "o.8", kind: "office", what: "other", title: "Routines of mine", text: "x", noteChars: 0 }), /<span class="chip">辦公室訊息<\/span><span class="ttl">Routines of mine<\/span>/, "only the heading itself, not what begins like it");
  const hub = readFileSync(join(HUB, "hub.ts"), "utf8");
  for (const [en, zh] of HEADINGS) { assert.ok(hub.includes(`# ${en}`), `${en} is a heading the hub writes`); assert.match(zh, /^[\u4e00-\u9fff]+$/); }
  // Only its notes, no words of its own: no empty text.
  assert.doesNotMatch(item({ id: "o.5", kind: "office", what: "other", text: "", noteChars: 300 }), /class="tx"/);
});

test("the office's notes, a tool's result and a long text are a button until pressed: their content is not on the page before", async () => {
  const NOTE = "You are Sora, an engineer in the Atrium office.", RESULT = "box-a\nbox-b", LONG = "長".repeat(4100);
  const items = [
    { id: "u.0", at: AT, kind: "office", what: "task", title: "數箱子", text: "把箱子數一遍。", noteChars: NOTE.length },
    { id: "a.1", at: AT, kind: "said", text: LONG.slice(0, 4000), textMore: 100 },
    { id: "a.2", at: AT, kind: "tool", name: "Bash", line: "ls", state: "ok", resultChars: RESULT.length },
  ];
  const asked: string[] = [];
  const answers: Record<string, object> = { note: { text: NOTE }, result: { text: RESULT, cut: 7 }, text: { text: LONG } };
  const win = { fetch: async (path: string) => { asked.push(path); const what = /what=(\w+)/.exec(path)?.[1]; return what ? { status: 200, ok: true, json: async () => answers[what] } : { status: 200, ok: true, json: async () => ({ source: "claude", cursor: "s:1", reset: false, more: false, skipped: 0, items }) }; } };
  const store = new TalkStore(win, "sora");
  await store.load();
  const page = () => view(store.now);
  const before = page();
  assert.deepEqual([...before.matchAll(/<button[^>]*aria-expanded="(\w+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]), [["false", `看辦公室說明（${NOTE.length} 字）`], ["false", "看全文（還有 100 字）"], ["false", `看結果（${RESULT.length} 字）`]]);
  assert.ok(!before.includes(NOTE) && !before.includes("box-a") && !before.includes(LONG) && !before.includes('class="part"'), "nothing of them is in the page");
  assert.deepEqual(asked, ["/api/person/sora/talk"], "and the hub was not asked for them");
  // Pressed: the hub is asked for that part of that item, and it is shown where the button is.
  await store.part("a.2", "result");
  assert.deepEqual(asked.slice(1), ["/api/person/sora/talk/part?item=a.2&what=result"]);
  assert.ok(page().includes('<button type="button" class="btn sm" aria-expanded="true">收起結果</button><pre class="part">box-a\nbox-b</pre><span class="fold-cut">後面還有 7 字沒有顯示。</span>'));
  assert.ok(!page().includes(NOTE), "the others stay put away");
  await store.part("u.0", "note");
  assert.ok(page().includes(`<button type="button" class="btn sm" aria-expanded="true">收起辦公室說明</button><pre class="part">${NOTE}</pre>`));
  await store.part("a.1", "text");
  assert.ok(page().includes(`<div class="tx">${LONG}</div><div class="fold"><button type="button" class="btn sm" aria-expanded="true">收起全文</button></div>`));
  // Pressed again: put away, its text off the page, and shown again without asking the hub a second time.
  await store.part("a.2", "result");
  assert.ok(!page().includes("box-a") && page().includes(`看結果（${RESULT.length} 字）`));
  await store.part("a.2", "result");
  assert.ok(page().includes("box-a"));
  assert.equal(asked.length, 4);
  // A part the hub no longer has, and a hub that does not answer: said beside the button.
  win.fetch = async () => ({ status: 404, ok: false, json: async () => ({}) }) as any;
  await store.part("gone.0", "result");
  assert.deepEqual(store.now.parts[partKey("gone.0", "result")], { open: true, error: "這一段已經不在對話紀錄裡了" });
  assert.match(item({ id: "gone.0", kind: "tool", name: "Bash", line: "ls", state: "ok", resultChars: 3 }, { result: store.now.parts[partKey("gone.0", "result")] }), /<span class="fold-err" role="alert">這一段已經不在對話紀錄裡了<\/span>/);
  assert.match(item({ id: "w.0", kind: "tool", name: "Bash", line: "ls", state: "ok", resultChars: 3 }, { result: { open: true, loading: true } }), /<button type="button" class="btn sm" aria-expanded="true" disabled="">讀取中…<\/button><\/div>/);
});

test("nothing to read, four ways: each says why in Chinese, shows what the hub kept, and leads to the old page", () => {
  const OLD = '<a class="btn" href="/app1#board">開舊畫面的這一頁</a>';
  const said = new Set<string>();
  for (const [why, person, words] of [
    ["platform", { id: "k", name: "Kai", platform: "codex" }, /^Kai 用的是 Codex，完整對話目前只讀得到 Claude Code 的。$/],
    ["no-session", sora, /^辦公室還不知道 Sora 這場對話的編號/],
    ["no-file", sora, /^找不到 Sora 這場對話的紀錄檔/],
    ["unreadable", sora, /^Sora 這場對話的紀錄檔讀不出來。$/],
  ] as const) {
    const text = whyNone(why, person);
    assert.match(text, words, why);
    assert.match(text, /[\u4e00-\u9fff]/);
    said.add(text.replace(/Kai|Sora/g, ""));
    const summary = { turns: [{ kind: "asked", from: "user", at: AT, text: "數箱子" }, { kind: "you", at: AT, text: "只數大的" }, { kind: "answer", at: AT, text: "三箱" }, { kind: "said", at: AT, text: "好" }], more: false };
    const page = markup(html`<${TalkView} person=${person} talk=${{ ...NO_TALK, source: "none", why, summary }} />`);
    assert.ok(page.includes(`<div class="talk-none" role="group" aria-label="讀不到完整對話"><b>讀不到完整對話</b><span>${text}</span><span>下面是辦公室自己記下的摘要。</span>${OLD}</div>`), why);
    // The summary the hub kept: work given (not the user's own words unless they are), what was said, the answer.
    assert.ok(page.includes(`<article class="ti office" aria-label="交辦"><div class="who"><span class="chip">你交辦的</span>${TIME}</div><div class="tx">數箱子</div></article>`), why);
    assert.ok(page.includes(`<article class="ti you" aria-label="你說的"><div class="who"><b>你</b>${TIME}</div><div class="tx">只數大的</div></article>`), why);
    assert.ok(page.includes(`<b>${person.name}</b><span class="chip">回報</span>${TIME}</div><div class="tx">三箱</div>`), why);
    assert.equal(page.match(/開舊畫面的這一頁/g)?.length, 1, "in the reason; one answers in the box under it");
    assert.ok(page.endsWith(BOX.replaceAll("Sora", person.name)), `${why}: they are spoken to all the same`);
  }
  assert.equal(said.size, 4, "four reasons, each its own");
  assert.match(view({ source: "none", why: "no-file", summary: null }), /<div class="talk-note" role="status">讀取摘要中…<\/div>/);
  assert.match(view({ source: "none", why: "no-file", summary: { turns: [], more: false } }), /辦公室這邊也還沒有和 Sora 的對話。/);
  // Read, with lines that were not understood, and with more before what is shown.
  const read = view({ source: "claude", items: [{ id: "a.0", at: AT, kind: "you", text: "嗨" }], skipped: 3, more: true });
  assert.ok(read.startsWith(`${LOG}<div class="talk-note">更早的對話沒有顯示，只有最近的 1 則。</div><div class="talk-note">有 3 行看不懂，已經略過。</div><article class="ti you"`));
  assert.doesNotMatch(view({ source: "claude", items: [{ id: "a.0", at: AT, kind: "you", text: "嗨" }] }), /看不懂|更早的/);
  // Under each: the one box that speaks to them, and nothing else to type in (signed out, it is there and cannot be used: test/web-say.test.ts).
  for (const talk of [{}, { source: "claude" }, { source: "none", why: "platform" }]) {
    const page = view(talk);
    assert.ok(page.endsWith(BOX));
    assert.equal(page.match(/<textarea/g)?.length, 1);
    assert.doesNotMatch(page, /<input|<form|還不能回話/);
  }
});

test("while it is read nothing says failed; signed out and a hub that does not answer are said, with what to do", () => {
  assert.equal(view({}), `${LOG}<div class="talk-note" role="status">讀取對話中…</div></div></div>${BOX}`);
  assert.doesNotMatch(view({}), /失敗/);
  assert.match(view({ signIn: true }), /<div class="banner" role="alert">這個瀏覽器還沒有登入，讀不到對話。<a href="\/login\?next=%2Fapp2">去登入<\/a>，登入後回到這一頁按<button type="button" class="btn sm">再試一次<\/button><\/div>/);
  const offline = view({ source: "claude", items: [{ id: "a.0", at: AT, kind: "you", text: "嗨" }], error: "連不到 Atrium" });
  assert.match(offline, /<div class="banner" role="status">連不到 Atrium：連上後會自己更新。<\/div>.*<div class="tx">嗨<\/div>/, "what was read stays");
  assert.match(view({ source: "claude", items: [] }), /這場對話還沒有內容。/);
  // The hub answers that there is nobody to read (they left; or a hub from before this part, not started again): said, not left reading for ever.
  const gone = view({ gone: true });
  assert.ok(gone.includes('<div class="talk-none" role="group" aria-label="讀不到對話"><b>讀不到對話</b><span>Atrium 回答讀不到 Sora 的對話：Sora 已經不在辦公室，或 Atrium 更新後還沒有重開。</span><a class="btn" href="/app1#board">開舊畫面的這一頁</a></div>'));
  assert.doesNotMatch(gone, /讀取對話中/);
});

/** A window for a store: what was asked, timers a test fires itself, a line of changes that can be looked at. */
function fakeWin(answer: (path: string) => { status: number; body?: object }) {
  const asked: string[] = [], timers: (() => void)[] = [], lines: { url: string; closed: boolean }[] = [], heard: Record<string, (() => void)[]> = {};
  const win = {
    asked, lines, heard,
    fetch: async (path: string) => { asked.push(path); const a = answer(path); return { status: a.status, ok: a.status === 200, json: async () => a.body ?? {} }; },
    setInterval: (fn: () => void) => timers.push(fn), clearInterval: () => {}, setTimeout: (fn: () => void) => { fn(); return 1; },
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    addEventListener: (name: string, fn: () => void) => { (heard[name] ??= []).push(fn); }, removeEventListener() {},
    EventSource: class { url: string; closed = false; onerror: unknown; constructor(url: string) { this.url = url; lines.push(this); } addEventListener() {} close() { this.closed = true; } },
    tick: async (times = 1) => { for (let i = 0; i < times; i++) { for (const fn of timers) fn(); await new Promise((r) => setTimeout(r, 0)); } },
  };
  return win;
}

test("kept up to date every 2 s with the cursor: only what is new is asked for, and what did not change is the very same object", async () => {
  assert.equal(EVERY, 2000);
  const a = { id: "a.0", at: AT, kind: "you", text: "數箱子" }, tool = { id: "b.1", at: AT, kind: "tool", name: "Bash", line: "ls", state: "running", resultChars: 0 };
  let next: object = { source: "claude", cursor: "s:10", reset: false, more: false, skipped: 0, items: [a, tool] };
  const win = fakeWin(() => ({ status: 200, body: next }));
  const store = new TalkStore(win, "so ra");
  let heard = 0;
  store.subscribe(() => heard++);
  assert.equal(store.snapshot(), NO_TALK);
  const stop = store.start();
  await win.tick(0); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(win.asked, ["/api/person/so%20ra/talk"]);
  assert.deepEqual([store.now.source, store.now.items], ["claude", [a, tool]]);
  // Nothing new: the same list, the very same array (nothing is drawn again).
  next = { source: "claude", cursor: "s:10", reset: false, more: false, skipped: 0, items: [] };
  const first = store.now.items;
  await win.tick();
  assert.deepEqual(win.asked[1], "/api/person/so%20ra/talk?after=s%3A10");
  assert.equal(store.now.items, first);
  // The tool's result came, and one more thing was said: the tool's item is another in its own place, the new one last, the first untouched.
  const done = { ...tool, state: "ok", resultChars: 5 }, c = { id: "c.0", at: AT, kind: "said", text: "有三箱" };
  next = { source: "claude", cursor: "s:20", reset: false, more: false, skipped: 0, items: [done, c] };
  await win.tick();
  assert.deepEqual(store.now.items, [a, done, c]);
  assert.equal(store.now.items[0], first[0], "what did not change is the same object");
  assert.equal(win.asked.at(-1), "/api/person/so%20ra/talk?after=s%3A10");
  // The hub says to start over (another conversation, a record cut short): what is held stays, and what is read now is joined to it
  // (c was held: it is there once, and nothing is missing between). `more` is of what is before the first thing held, as it was.
  next = { source: "claude", cursor: "t:5", reset: true, more: true, skipped: 2, items: [c] };
  await win.tick();
  assert.deepEqual([store.now.items, store.now.more, store.now.skipped, store.now.gaps], [[a, done, c], false, 2, []]);
  // A page that is not looked at asks nothing.
  win.document.hidden = true;
  const n = win.asked.length;
  await win.tick(3);
  assert.equal(win.asked.length, n);
  win.document.hidden = false;
  // No record: the summary the hub kept is fetched in its place.
  next = { source: "none", why: "no-file", cursor: "", reset: true, more: false, skipped: 0, items: [] };
  win.fetch = (async (path: string) => { win.asked.push(path); return { status: 200, ok: true, json: async () => (path.includes("/talk") ? next : { turns: [{ kind: "you", at: AT, text: "嗨" }], more: false }) }; }) as any;
  await win.tick();
  assert.deepEqual([store.now.source, store.now.why, store.now.items, store.now.summary], ["none", "no-file", [], { turns: [{ kind: "you", at: AT, text: "嗨" }], more: false }]);
  assert.equal(win.asked.at(-1), "/api/person/so%20ra");
  // Signed out: said, and not asked again by itself; 再試一次 asks once.
  win.fetch = (async (path: string) => { win.asked.push(path); return { status: 401, ok: false, json: async () => ({}) }; }) as any;
  await win.tick();
  assert.equal(store.now.signIn, true);
  const m = win.asked.length;
  await win.tick(5);
  assert.equal(win.asked.length, m, "no asking every 2 s while signed out");
  await store.retry();
  assert.equal(win.asked.length, m + 1);
  // The memo of an item: drawn again only when the item or its own parts are others.
  const same = (TalkItem as any).compare;
  assert.equal(same({ item: a, name: "Sora", parts: {} }, { item: a, name: "Sora", parts: {} }), true);
  assert.equal(same({ item: tool, name: "Sora", parts: {} }, { item: done, name: "Sora", parts: {} }), false);
  assert.equal(same({ item: a, name: "Sora", parts: {} }, { item: a, name: "Sora", parts: { text: { open: true } } }), false);
  stop();
});

test("before the page's program runs: reading, then a way to the old page that does not say failed; failed only when it did, or after 30 s", () => {
  const page = readFileSync(join(HUB, "app2.html"), "utf8");
  const boot = /<main class="boot2">([\s\S]*?)<\/main>/.exec(page)![1];
  assert.match(boot, /<div role="status">讀取中…<\/div>\s*<div class="late">\s*<span class="still">還在載入…<\/span>\s*<a href="\/app1">開舊畫面<\/a>\s*<span class="failed">載入失敗：新畫面的程式沒有跑起來。舊畫面的功能都還在。<\/span>\s*<\/div>/);
  // The word is in one place only, which is not the link, and which a style keeps out of sight for 30 s.
  assert.equal(page.match(/失敗/g)?.length, 1);
  assert.doesNotMatch(/<a [^>]*>[^<]*<\/a>/.exec(boot)![0], /失敗/);
  assert.match(page, /\.boot2 \.late \{[^}]*visibility: hidden;[^}]*animation: boot2-late \.3s 5s forwards; \}/, "the link to the old page after 5 s");
  assert.match(page, /\.boot2 \.failed \{ visibility: hidden; opacity: 0; animation: boot2-late \.3s 30s forwards; \}/, "that it failed, only after 30 s");
  // When the program really did not load or broke, the script in the head says so at once.
  assert.match(page, /addEventListener\("error", \(e\) => \{ if \(\(e\.target === window \|\| e\.target\?\.tagName === "SCRIPT"\) && document\.querySelector\("\.boot2"\)\) document\.documentElement\.classList\.add\("boot-failed"\); \}, true\);/);
  assert.match(page, /\.boot-failed \.boot2 \.late, \.boot-failed \.boot2 \.failed \{ animation-delay: 0s; \}/);
  // With no script at all the link is there at once.
  assert.match(boot, /<noscript><style>\.boot2 \.late, \.boot2 \.failed \{ animation-delay: 0s; \}/);
});

test("signed out: the row above says why it cannot say which page /app is, and the office is asked nothing again until asked to", async () => {
  const on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {}, retry() {} };
  const bar = (two: object) => markup(html`<${TwoBar} two=${{ page: null, why: null, asking: false, busy: null, cannot: null, ...two }} on=${on} at="board" />`);
  const out = bar({ why: "signin" });
  assert.match(out, /<span class="is">還沒登入，所以讀不到 \/app 開的是哪個畫面。<a href="\/login\?next=%2Fapp2">去登入<\/a>，登入後回到這一頁。<\/span>/);
  assert.doesNotMatch(out, /現在開的是|舊畫面<\/b>/, "it does not say /app is the old page: it does not know");
  assert.match(out, /<button type="button" class="btn sm" disabled="">把 \/app 換成新畫面<\/button>/);
  assert.match(bar({ why: "error" }), /Atrium 沒有回答，所以讀不到 \/app 開的是哪個畫面。/);
  assert.match(bar({ page: "old" }), /\/app 現在開的是：<b>舊畫面<\/b>/);
  // In the page: why the office cannot be read, and 再試一次.
  const shell = markup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${{ ...NOTHING, signIn: true }} now=${AT} two=${{ page: null, why: "signin", asking: false, busy: null, cannot: null }} on=${on} views=${VIEWS} />`);
  assert.match(shell, /這個瀏覽器還沒有登入，讀不到辦公室。<a href="\/login\?next=%2Fapp2">去登入<\/a>，登入後回到這一頁會自己恢復，或按<button type="button" class="btn sm">再試一次<\/button>/);
  // The office: a 401 ends the line of changes and the asking every few seconds.
  let status = 401;
  const win = fakeWin((path) => ({ status, body: path === "/api/state" ? { employees: [] } : {} }));
  const office = new Office(win);
  const stop = office.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([office.now.signIn, office.now.live], [true, false]);
  assert.deepEqual(win.lines.map((l) => [l.url, l.closed]), [["/api/live", true]], "the line is closed, not left to try again");
  const asked = win.asked.length;
  assert.equal(asked, 3);
  const realNow = Date.now;
  try {
    // An hour of the clock's ticks: nothing is asked.
    let now = realNow();
    Date.now = () => now;
    for (let i = 0; i < 60; i++) { now += 60_000; await win.tick(); }
    assert.equal(win.asked.length, asked, "no round every 3 s while signed out");
    // Come back to the page still signed out: asked once, and no more.
    for (const fn of win.heard.focus ?? []) fn();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(win.asked.length, asked + 3);
    assert.equal(win.lines.length, 1);
    // Signed in meanwhile: 再試一次 (or coming back) reads the office, and the line of changes is taken up again.
    status = 200;
    await office.retry();
    assert.deepEqual([office.now.signIn, office.now.state], [false, { employees: [] }]);
    assert.deepEqual(win.lines.map((l) => l.closed), [true, false]);
    const then = win.asked.length;
    now += 60_000; await win.tick();
    assert.equal(win.asked.length, then + 3, "and it asks by itself again");
  } finally { Date.now = realNow; stop(); }
});

test("in the frame: the conversation is its own part, in a boundary of its own; the new files are under the pages' rules", () => {
  assert.ok(MOVED.includes("talk") && MOVED.includes("person"), "the conversation is moved, and the panel with their terminal after it");
  // "person" is a line of its own in place.js: taken out, the page gives the frame no `panel`, and a person's panel is as it is drawn
  // below, which is what it was before that line (app.js gives `panel` only with "person" in MOVED).
  assert.equal(readFileSync(join(HUB, "web", "place.js"), "utf8").split("\n").filter((l) => l === 'MOVED.push("person");').length, 1, "one line, alone");
  assert.match(readFileSync(join(HUB, "web", "app.js"), "utf8"), /panel=\$\{MOVED\.includes\("person"\) \? panel : null\}/);
  assert.equal(PARTS.talk, "個人對話");
  assert.equal(VIEWS.talk, Talk);
  const shell = readFileSync(join(HUB, "web", "shell.js"), "utf8");
  assert.match(shell, /function Panel\(\{ person, views, jump, mark, office, now, toNeed \}\) \{[\s\S]*?<\$\{Boundary\} key=\$\{person\.id\} what=\$\{what\} at="board">\$\{View \? html`<\$\{View\} person=\$\{person\} at="board" jump=\$\{jump\} mark=\$\{mark\} office=\$\{office\} now=\$\{now\} toNeed=\$\{toNeed\} \/>`/);
  // Broken, that part alone says so (the words are boundary.js's, as for every part).
  const on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {}, retry() {}, person() {}, closePerson() {} };
  const frame = markup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${{ ...NOTHING, state: {}, lastOk: AT }} person=${sora} now=${AT} two=${{ page: "old", asking: false, busy: null, cannot: null }} on=${on} views=${VIEWS} />`);
  assert.match(frame, /<section class="col focus" aria-label="詳情"><div class="who-head plain"><div class="nm"><span>Sora<\/span><\/div><button type="button" class="btn sm">關閉<\/button><\/div>\s*<div class="talk-box"><div class="talk" role="log" aria-label="Sora 的對話">/);
  // The two rules every page's files are held to (test/connect-page.test.ts, test/i18n.test.ts) read the whole folder: the new files are in it, and keep them.
  const web = readdirSync(join(HUB, "web")).filter((f) => f.endsWith(".js"));
  for (const f of ["talk.js", "talk-item.js", "talk-store.js"]) {
    assert.ok(web.includes(f), f);
    const code = readFileSync(join(HUB, "web", f), "utf8");
    assert.doesNotMatch(code, /\.innerHTML\s*=|innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML/, f);
    assert.doesNotMatch(code, /\b(confirm|alert|prompt)\(/, f);
    assert.deepEqual([...code.matchAll(/from "([^"]*vendor\/react[^"]*)"/g)], [], `${f}: React comes through lib.js`);
    assert.match(code, /from "\.\/lib\.js"/, f);
  }
  for (const rule of ["connect-page.test.ts", "i18n.test.ts"]) assert.match(readFileSync(join(HUB, "..", "..", "test", rule), "utf8"), /readdirSync\((fileURLToPath\()?new URL\("\.\.\/src\/hub\/web\/", import\.meta\.url\)\)?\)\.filter\(\(f\) => f\.endsWith\("\.js"\)\)/, rule);
});

// ---- more new than is given at once: what was on the page stays ----
const said = (i: number, text = `第 ${i} 則`) => ({ id: `u${i}.0`, at: AT + i, kind: i % 5 === 1 ? "you" : "said", text });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => said(from + k));
// (Read by a hub that gave no place for it, as these readings are: the line says how to see what is missing. With a place it has the button: further down.)
const GAP = '<div class="talk-note" role="note">這中間有一段對話沒有顯示。重新整理這一頁就看得到。</div>';

test("50 things on the page, then 225 new at once (the hub gives its last 200): the 50 are all there, a line says where some are missing, nothing is twice, in the record's order", async () => {
  const { joined } = await import("../src/hub/web/talk-store.js");
  let next: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) };
  const win = fakeWin(() => ({ status: 200, body: next }));
  const store = new TalkStore(win, "sora");
  const stop = store.start();
  await win.tick(0); await new Promise((r) => setTimeout(r, 0));
  const first = store.now.items;
  assert.equal(first.length, 50);
  // The page in the background asks nothing; 225 more are said meanwhile. Back: the hub says to begin again, with the last 200 (76 to 275).
  win.document.hidden = true;
  await win.tick(3);
  win.document.hidden = false;
  next = { source: "claude", cursor: "s:275", reset: true, more: true, skipped: 0, items: range(76, 275) };
  await win.tick();
  const now = store.now.items as any[];
  assert.equal(now.length, 250);
  assert.deepEqual(now.slice(0, 50).map((x, i) => x === first[i]), Array(50).fill(true), "the 50 that were there, the very same objects (their nodes stay)");
  assert.deepEqual(now.map((x) => x.id), [...range(1, 50), ...range(76, 275)].map((x) => x.id), "in the record's order");
  assert.equal(new Set(now.map((x) => x.id)).size, now.length, "nothing twice");
  assert.deepEqual([store.now.gaps, store.now.more], [["u76.0"], false], "some are missing before 76; nothing is missing before the first");
  assert.equal(win.asked.at(-1), "/api/person/sora/talk?after=s%3A50");
  // Drawn: every one of them, and the line once, between the last that was there and the first that came.
  const drawn = view({ source: "claude", items: now, gaps: store.now.gaps });
  assert.equal(drawn.split(GAP).length, 2);
  assert.match(drawn, new RegExp(`第 50 則</div></article>${GAP}<article class="ti you" aria-label="你說的">.{0,200}第 76 則`));
  for (const i of [1, 50, 76, 275]) assert.equal(drawn.split(`>第 ${i} 則<`).length, 2, `第 ${i} 則 once`);
  assert.doesNotMatch(drawn, />第 5[1-9] 則<|>第 6\d 則<|>第 7[0-5] 則</);
  assert.doesNotMatch(view({ source: "claude", items: first }), /這中間有一段對話沒有顯示/, "no line where nothing is missing");
  // Read on from there as always: one more goes last, the line stays where it was.
  next = { source: "claude", cursor: "s:276", reset: false, more: false, skipped: 0, items: [said(276)] };
  await win.tick();
  assert.deepEqual([store.now.items.length, store.now.items.at(-1), store.now.gaps], [251, said(276), ["u76.0"]]);
  assert.equal(win.asked.at(-1), "/api/person/sora/talk?after=s%3A275");
  // A second time: a second line, the first still there.
  next = { source: "claude", cursor: "s:900", reset: true, more: true, skipped: 0, items: range(701, 900) };
  await win.tick();
  assert.deepEqual([store.now.items.length, store.now.gaps, new Set((store.now.items as any[]).map((x) => x.id)).size], [451, ["u76.0", "u701.0"], 451]);
  // What is read again reaches into what is held: nothing is missing, so no line; one that changed is the one read now, in the record's place.
  const changed = { ...said(899), text: "改過的第 899 則" };
  next = { source: "claude", cursor: "s:950", reset: true, more: true, skipped: 0, items: [changed, said(900), ...range(901, 950)] };
  await win.tick();
  const ids = (store.now.items as any[]).map((x) => x.id);
  assert.deepEqual([ids.length, new Set(ids).size, store.now.gaps.length], [501, 501, 2]);
  assert.deepEqual(ids.slice(-53), [said(898), ...range(899, 950)].map((x) => x.id));
  assert.equal((store.now.items as any[]).find((x) => x.id === "u899.0").text, "改過的第 899 則");
  stop();
  // A page loaded again has nothing held: it has what the hub gives, the line that says earlier ones are not shown, and no line in the middle.
  const again = new TalkStore(fakeWin(() => ({ status: 200, body: { source: "claude", cursor: "s:950", reset: false, more: true, skipped: 0, items: range(751, 950) } })), "sora");
  await again.load();
  assert.deepEqual([again.now.items.length, again.now.more, again.now.gaps], [200, true, []]);
  assert.match(view(again.now), /更早的對話沒有顯示，只有最近的 200 則。/);
  // Told to begin again with nothing held (no record before, or signed out meanwhile): what is read is all there is.
  assert.deepEqual(joined([], range(1, 3)), { items: range(1, 3), gap: null });
  assert.deepEqual(joined(range(1, 3), []), { items: range(1, 3), gap: null });
  // The same id twice in one reading: once, its last.
  assert.deepEqual(joined(range(1, 2), [said(5), said(6), said(5, "後來的")]), { items: [...range(1, 2), said(5, "後來的"), said(6)], gap: "u5.0" });
});

test("5,000 at once, and one of a megabyte with no space in it: joined well within a second, by the store too", async () => {
  const { joined } = await import("../src/hub/web/talk-store.js");
  const held = range(1, 5000), big = said(20_000, "字".repeat(1 << 20)), got = [...range(4000, 9999), big];
  let t = performance.now();
  const j = joined(held, got);
  const took = performance.now() - t;
  assert.deepEqual([j.items.length, new Set(j.items.map((x: any) => x.id)).size, j.gap, j.items.at(-1) === big], [10_000, 10_000, null, true]);
  assert.ok(took < 1000, `joined in ${took} ms`);
  let next: object = { source: "claude", cursor: "s:1", reset: false, more: false, skipped: 0, items: held };
  const store = new TalkStore(fakeWin(() => ({ status: 200, body: next })), "sora");
  await store.load();
  next = { source: "claude", cursor: "s:2", reset: true, more: true, skipped: 0, items: [...range(6001, 11_000), big] };
  t = performance.now();
  await store.load();
  const all = performance.now() - t;
  assert.deepEqual([store.now.items.length, store.now.gaps], [10_001, ["u6001.0"]]);
  assert.ok(all < 1000, `the store in ${all} ms`);
});

// ---- the pages before what is held (TalkStore.older, GET …/talk?before=) ----
test("看更早的對話: the page before is put before what is held, each item once, back to the first; while it is read and when it cannot be, the row says so and can be pressed again", async () => {
  const OLDER = /<button type="button" class="btn sm">看更早的對話<\/button>/, NOTE = /更早的對話沒有顯示，只有最近的 (\d+) 則。/;
  // An office that gives no place (one not yet restarted): the line as it was, and no button; asked, nothing is fetched.
  const old = fakeWin(() => ({ status: 200, body: { source: "claude", cursor: "s:950", reset: false, more: true, skipped: 0, items: range(751, 950) } })), was = new TalkStore(old, "sora");
  await was.load();
  assert.deepEqual([was.now.before, was.now.older, was.now.whole], [null, null, false]);
  assert.match(view(was.now), NOTE);
  assert.doesNotMatch(view(was.now), /看更早的對話|已經是最早/);
  await was.older();
  assert.deepEqual(old.asked, ["/api/person/sora/talk"]);

  let page: { status: number; body?: object } = { status: 200, body: { older: true, more: true, before: "s:300:1", items: range(551, 750) } }, wait: Promise<void> | null = null;
  const win = fakeWin((path) => (path.includes("before=") ? page : { status: 200, body: { source: "claude", cursor: "s:950", reset: false, more: true, before: "s:700:0", skipped: 0, items: range(751, 950) } }));
  const fetch = win.fetch;
  win.fetch = async (path: string) => { if (wait && path.includes("before=")) await wait; return fetch(path); };
  const store = new TalkStore(win, "so ra");
  await store.load();
  const held = store.now.items;
  assert.deepEqual([store.now.before, NOTE.exec(view(store.now))?.[1]], ["s:700:0", "200"]);
  assert.match(view(store.now), OLDER);
  // While it is read: said so, the button cannot be pressed, and a second press asks nothing more.
  let let_go = () => {};
  wait = new Promise((r) => { let_go = r; });
  const asking = store.older();
  assert.deepEqual(store.now.older, { loading: true });
  assert.match(view(store.now), /<button type="button" class="btn sm" disabled="" aria-busy="true">讀取更早的對話中…<\/button>/);
  await store.older();
  let_go(); wait = null;
  await asking;
  assert.deepEqual(win.asked.filter((p) => p.includes("before=")), ["/api/person/so%20ra/talk?before=s%3A700%3A0"]);
  assert.deepEqual([store.now.items.length, store.now.items[0].id, store.now.more, store.now.before, store.now.older, store.now.whole], [400, "u551.0", true, "s:300:1", null, false]);
  held.forEach((x: object, i: number) => assert.equal(store.now.items[200 + i], x, "what was held is the very same, after the page"));
  assert.equal(NOTE.exec(view(store.now))?.[1], "400");
  // What is new meanwhile goes last as ever, and the place to ask from stays.
  const fresh = said(951);
  win.fetch = async (path: string) => (path.includes("after=") ? { status: 200, ok: true, json: async () => ({ source: "claude", cursor: "s:951", reset: false, more: false, skipped: 0, items: [fresh] }) } : fetch(path));
  await store.load();
  assert.deepEqual([store.now.items.length, store.now.items.at(-1), store.now.more, store.now.before], [401, fresh, true, "s:300:1"]);
  // It cannot be read: why and what to do, beside the button, which can be pressed again; nothing held changes.
  const why: [number, object | undefined, RegExp][] = [
    [500, undefined, /讀不到更早的對話：連不到 Atrium。再按一次。/], [401, undefined, /這個瀏覽器還沒有登入，讀不到更早的對話。登入後再按一次。/], [404, undefined, /讀不到更早的對話：對方已經不在辦公室了。/],
    [409, undefined, /讀不到更早的對話：對話已經換了一場，或紀錄檔被清掉了。重新整理這一頁再看。/], [200, { source: "claude", cursor: "s:951", reset: false, more: true, skipped: 0, items: range(752, 951) }, /Atrium 還沒有重開，還不能看更早的對話。重開之後再按一次。/],
  ];
  for (const [status, body, says] of why) {
    page = { status, body };
    await store.older();
    assert.match(store.now.older.error, says);
    const drawn = view({ ...store.now, signIn: false });
    assert.match(drawn, OLDER);
    assert.match(drawn, new RegExp(`<span role="alert">${says.source}</span>`));
    assert.deepEqual([store.now.items.length, store.now.before, store.now.whole], [401, "s:300:1", false], String(status));
    assert.ok(!/hub/i.test(store.now.older.error), "said in the page's own words");
  }
  // Told 401, the page knows it is signed out, as when the conversation itself is: the next reading that is answered says otherwise.
  assert.equal(store.now.signIn, true);
  await store.load();
  assert.deepEqual([store.now.signIn, store.now.items.length], [false, 401]);
  // A page that overlaps what is held (the place moved meanwhile): each item once. And the last page: no button, a line says it is the first.
  page = { status: 200, body: { older: true, more: false, items: range(1, 560) } };
  await store.older();
  assert.deepEqual([store.now.items.length, new Set(store.now.items.map((x: any) => x.id)).size, store.now.items[0].id, store.now.more, store.now.before, store.now.older, store.now.whole], [951, 951, "u1.0", false, null, null, true]);
  const whole = view(store.now);
  assert.match(whole, /<div class="talk-note">已經是最早的對話了。<\/div>/);
  assert.doesNotMatch(whole, /看更早的對話|更早的對話沒有顯示/);
  assert.ok(whole.indexOf("已經是最早的對話了。") < whole.indexOf("第 1 則"), "above the first thing");
  const before = win.asked.length;
  await store.older();
  assert.equal(win.asked.length, before, "nothing more to ask for");
  // The office says to begin again while earlier pages are held (k1): they stay, and so does where to ask from.
  page = { status: 200, body: { older: true, more: true, before: "s:300:1", items: range(551, 750) } };
  const other = new TalkStore(win, "sora");
  win.fetch = fetch;
  await other.load();
  await other.older();
  win.fetch = async () => ({ status: 200, ok: true, json: async () => ({ source: "claude", cursor: "s:2000", reset: true, more: true, before: "s:1800:0", skipped: 0, items: range(1500, 1699) }) });
  await other.load();
  assert.deepEqual([other.now.items.length, other.now.items[0].id, other.now.before, other.now.gaps], [600, "u551.0", "s:300:1", ["u1500.0"]]);
});

// ---- a gap is filled: what is missing is read a page at a time, from the place the office gave ----
/** A hub with things 1 to `last`: what is new as `next()` says, and the page before a place "s:<n>:0" (the 200 things before the n-th). */
function gapWin(next: () => object) {
  const win = fakeWin((path) => {
    const at = /before=s%3A(\d+)%3A0$/.exec(path);
    if (!at) return { status: 200, body: next() };
    const n = Number(at[1]), from = Math.max(1, n - 200);
    return { status: 200, body: { older: true, more: from > 1, ...(from > 1 ? { before: `s:${from}:0` } : {}), items: range(from, n - 1) } };
  });
  return win;
}
const idsOf = (store: TalkStore) => (store.now.items as any[]).map((x) => x.id);
const BUTTON = '<button type="button" class="btn sm">補上這一段</button>';

test("100 things said, the page open, 80 more at once (320 things, the office gives its last 200): 補上這一段 puts the 30 between back, all 180 there once and in order, the line gone, nothing held changed", async () => {
  // Each thing the user says is four things in the record: 1 to 400 held, 401 to 720 come at once, 401 to 520 are not given.
  let next: object = { source: "claude", cursor: "s:400", reset: false, more: true, before: "s:201:0", skipped: 0, items: range(201, 400) };
  const win = gapWin(() => next), store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:720", reset: true, more: true, before: "s:521:0", skipped: 0, items: range(521, 720) };
  await store.load();
  const held = store.now.items as any[];
  assert.deepEqual([held.length, store.now.gaps, store.now.fills], [400, ["u521.0"], { "u521.0": { key: "u521.0", place: "s:521:0", got: 0, loading: false, error: null } }]);
  // The line has the button, between the last held and the first that came.
  const drawn = view(store.now);
  assert.match(drawn, new RegExp(`第 400 則</div></article><div class="talk-gap" role="note"><span>這中間有一段對話沒有顯示。</span>${BUTTON}</div><article class="ti you" aria-label="你說的">.{0,200}第 521 則`));
  assert.doesNotMatch(drawn, /重新整理這一頁就看得到|>第 40[1-9] 則<|>第 520 則</);
  // Pressed: the page before the 521st reaches what is held, so the gap is closed with what was between.
  await store.fill("u521.0");
  assert.deepEqual(win.asked.at(-1), "/api/person/sora/talk?before=s%3A521%3A0");
  assert.deepEqual(idsOf(store), range(201, 720).map((x) => x.id), "every one, once, in the record's order");
  assert.deepEqual([store.now.gaps, store.now.fills, store.now.filled], [[], {}, 1]);
  held.forEach((x, i) => assert.equal(store.now.items[i < 200 ? i : i + 120], x, "what was held is the very same object"));
  // The user's own (one in five here): none missing.
  assert.equal((store.now.items as any[]).filter((x) => x.kind === "you").length, range(201, 720).filter((x) => x.kind === "you").length);
  const whole = view(store.now);
  assert.doesNotMatch(whole, /這中間|補上/);
  for (const i of [400, 401, 460, 520, 521]) assert.equal(whole.split(`>第 ${i} 則<`).length, 2, `第 ${i} 則 once`);
  // What is above the first thing is as it was: the earlier pages are still asked for there.
  assert.deepEqual([store.now.more, store.now.before], [true, "s:201:0"]);
  const asked = win.asked.length;
  await store.fill("u521.0");
  assert.equal(win.asked.length, asked, "no gap, nothing asked");
});

test("a gap of 1,750 things: a page at each press, how many are in so far beside the button, the line the same node's until the last press closes it", async () => {
  let next: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) };
  const win = gapWin(() => next), store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:2000", reset: true, more: true, before: "s:1801:0", skipped: 0, items: range(1801, 2000) };
  await store.load();
  const held = [...(store.now.items as any[])];
  let presses = 0;
  while (store.now.gaps.length) {
    const gap = store.now.gaps[0];
    await store.fill(gap);
    presses++;
    assert.ok(presses <= 9, "it comes to an end");
    if (!store.now.gaps.length) break;
    // Not closed yet: the gap is before what came now, 200 more are in, and the line says so; it is drawn with the key it had.
    const now = store.now.gaps[0], f = store.now.fills[now];
    assert.deepEqual([now, f, Object.keys(store.now.fills)], [`u${1801 - 200 * presses}.0`, { key: "u1801.0", place: `s:${1801 - 200 * presses}:0`, got: 200 * presses, loading: false, error: null }, [now]]);
    assert.match(view(store.now), new RegExp(`第 50 則</div></article><div class="talk-gap" role="note"><span>這中間還有一段對話沒有顯示。</span>${BUTTON}<span role="status">已經補上 ${(200 * presses).toLocaleString("en")} 則，還沒補完。再按一次接著補。</span></div><article[^>]*>.{0,200}第 ${1801 - 200 * presses} 則`));
    assert.equal(store.now.items.length, 250 + 200 * presses);
  }
  assert.deepEqual([presses, store.now.filled, store.now.fills], [9, 9, {}]);
  assert.deepEqual(idsOf(store), range(1, 2000).map((x) => x.id));
  held.forEach((x) => assert.ok((store.now.items as any[]).includes(x)));
  assert.doesNotMatch(view(store.now), /這中間|補上/);
});

test("while a gap is being filled: pressed twice it is asked once; what is said meanwhile goes last, a tool that ends meanwhile says so, a second gap is its own; the answer still closes the first", async () => {
  const tool = (state: string) => ({ id: "tool.0", at: AT, kind: "tool", name: "Bash", line: "ls", state, resultChars: state === "ok" ? 9 : 0 });
  let next: object = { source: "claude", cursor: "s:400", reset: false, more: false, skipped: 0, items: [...range(1, 399), tool("running")] };
  let wait: Promise<void> | null = null;
  const win = fakeWin((path) => (path.includes("before=s%3A521") ? { status: 200, body: { older: true, more: true, before: "s:321:0", items: [...range(321, 399), tool("ok"), ...range(401, 520)] } } : path.includes("before=") ? { status: 200, body: { older: true, more: true, before: "s:1301:0", items: range(1301, 1500) } } : { status: 200, body: next }));
  const fetch = win.fetch;
  win.fetch = async (path: string) => { const r = fetch(path); if (wait && path.includes("before=")) await wait; return r; };
  const store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:720", reset: true, more: true, before: "s:521:0", skipped: 0, items: range(521, 720) };
  await store.load();
  let let_go = () => {};
  wait = new Promise((r) => { let_go = r; });
  const filling = store.fill("u521.0");
  assert.equal(store.now.fills["u521.0"].loading, true);
  assert.match(view(store.now), /<div class="talk-gap" role="note"><span>這中間有一段對話沒有顯示。<\/span><button type="button" class="btn sm" disabled="" aria-busy="true">補上中…<\/button><\/div>/);
  await store.fill("u521.0");
  await store.fill("u521.0");
  assert.equal(win.asked.filter((p) => p.includes("before=")).length, 1, "asked once");
  // Meanwhile they go on answering: two more things, then the tool… and then far more than a page at once (a second gap).
  next = { source: "claude", cursor: "s:722", reset: false, more: false, skipped: 0, items: [said(721), said(722)] };
  await store.load();
  next = { source: "claude", cursor: "s:1700", reset: true, more: true, before: "s:1501:0", skipped: 0, items: range(1501, 1700) };
  await store.load();
  assert.deepEqual([store.now.gaps, store.now.fills["u521.0"].loading, store.now.fills["u1501.0"].loading], [["u521.0", "u1501.0"], true, false]);
  let_go(); wait = null;
  await filling;
  // The first is closed: 1 to 722 with nothing twice, the tool as the page knows it (in its own place); the second gap is as it was.
  const ids = idsOf(store);
  assert.deepEqual(ids, [...range(1, 399).map((x) => x.id), "tool.0", ...range(401, 722).map((x) => x.id), ...range(1501, 1700).map((x) => x.id)]);
  assert.deepEqual((store.now.items as any[])[399], tool("ok"));
  assert.deepEqual([store.now.gaps, store.now.fills], [["u1501.0"], { "u1501.0": { key: "u1501.0", place: "s:1501:0", got: 0, loading: false, error: null } }]);
  // And what is new after it still goes last.
  next = { source: "claude", cursor: "s:1701", reset: false, more: false, skipped: 0, items: [said(1701)] };
  await store.load();
  assert.equal(idsOf(store).at(-1), "u1701.0");
  // The second, pressed: its own page, put before its own item; pressed while the first press of it is read, once.
  const before = win.asked.filter((p) => p.includes("before=")).length;
  await Promise.all([store.fill("u1501.0"), store.fill("u1501.0")]);
  assert.equal(win.asked.filter((p) => p.includes("before=")).length, before + 1);
  assert.deepEqual([store.now.gaps, idsOf(store).slice(722, 724), idsOf(store).length], [["u1301.0"], ["u1301.0", "u1302.0"], 722 + 200 + 201]);
});

test("two gaps, and a page that reaches over what is held between them: each gap gets its own, in the record's order, nothing twice", async () => {
  let next: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) };
  const win = gapWin(() => next), store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:320", reset: true, more: true, before: "s:301:0", skipped: 0, items: range(301, 320) };
  await store.load();
  next = { source: "claude", cursor: "s:800", reset: true, more: true, before: "s:601:0", skipped: 0, items: range(601, 800) };
  await store.load();
  assert.deepEqual(store.now.gaps, ["u301.0", "u601.0"]);
  await store.fill("u601.0");
  assert.deepEqual(store.now.gaps, ["u301.0", "u401.0"]);
  // The next page is 201 to 400: 301 to 320 are held, so only 321 to 400 are this gap's; 201 to 300 are the other's.
  await store.fill("u401.0");
  assert.deepEqual([store.now.gaps, idsOf(store)], [["u301.0"], [...range(1, 50), ...range(301, 800)].map((x) => x.id)]);
  await store.fill("u301.0");
  assert.deepEqual(store.now.gaps, ["u101.0"]);
  await store.fill("u101.0");
  assert.deepEqual([store.now.gaps, store.now.fills, idsOf(store)], [[], {}, range(1, 800).map((x) => x.id)]);
});

test("a gap that cannot be filled: why and what to do beside the button, which can be pressed again; nothing held changes; without a place to read from, the line says to load the page again", async () => {
  let next: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) }, page: { status: number; body?: object } | null = null;
  const inner = gapWin(() => next), fetch = inner.fetch;
  inner.fetch = async (path: string) => (page && path.includes("before=") ? (inner.asked.push(path), { status: page.status, ok: page.status === 200, json: async () => page!.body ?? {} }) : fetch(path));
  const store = new TalkStore(inner, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:500", reset: true, more: true, before: "s:301:0", skipped: 0, items: range(301, 500) };
  await store.load();
  const held = store.now.items;
  const why: [number, object | undefined, string][] = [
    [500, undefined, "補不上這一段：連不到 Atrium。再按一次。"], [401, undefined, "這個瀏覽器還沒有登入，補不上這一段。登入後再按一次。"], [404, undefined, "補不上這一段：對方已經不在辦公室了。"],
    [409, undefined, "補不上這一段：對話已經換了一場，或紀錄檔被清掉了。重新整理這一頁再看。"],
    [200, { source: "claude", cursor: "s:500", reset: false, more: true, skipped: 0, items: range(301, 500) }, "Atrium 還沒有重開，還不能補上這一段。重新整理這一頁就看得到。"],
    [200, { older: true, more: true, before: "s:1:0", items: [] }, "補不上這一段：這一次沒有讀到東西。重新整理這一頁就看得到。"],
  ];
  for (const [status, body, says] of why) {
    page = { status, body };
    await store.fill("u301.0");
    assert.deepEqual(store.now.fills["u301.0"], { key: "u301.0", place: "s:301:0", got: 0, loading: false, error: says });
    assert.ok(view({ ...store.now, signIn: false }).includes(`<div class="talk-gap" role="note"><span>這中間有一段對話沒有顯示。</span>${BUTTON}<span role="alert">${says}</span></div>`), says);
    assert.equal(store.now.items, held, `${status}: nothing held changed`);
    assert.ok(!/hub|辦公室還|連不到辦公室/i.test(says), "said in the page's own words");
  }
  // Told 401 the page knows it is signed out; the next reading that is answered says otherwise. Then the press is answered: the reason goes with the gap.
  assert.equal(store.now.signIn, true);
  next = { source: "claude", cursor: "s:500", reset: false, more: false, skipped: 0, items: [] };
  await store.load();
  assert.equal(store.now.signIn, false);
  page = null;
  await store.fill("u301.0");
  assert.deepEqual([store.now.gaps, store.now.fills["u101.0"].error, store.now.items.length], [["u101.0"], null, 450]);
  // A fall of the net while it is read: said too.
  inner.fetch = async (path: string) => { if (path.includes("before=")) throw new TypeError("fetch failed"); return fetch(path); };
  await store.fill("u101.0");
  assert.equal(store.now.fills["u101.0"].error, "補不上這一段：連不到 Atrium。再按一次。");
  assert.match(view(store.now), /已經補上 200 則，還沒補完。再按一次接著補。<\/span><span role="alert">補不上這一段：連不到 Atrium。再按一次。<\/span>/);
  // An office that gives no place for what it reads (not restarted): no button, the line says how; and a press that got here anyway asks nothing.
  let old: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) };
  const oldWin = fakeWin(() => ({ status: 200, body: old })), other = new TalkStore(oldWin, "sora");
  await other.load();
  old = { source: "claude", cursor: "s:500", reset: true, more: true, skipped: 0, items: range(301, 500) };
  await other.load();
  assert.deepEqual([other.now.gaps, other.now.fills["u301.0"].place], [["u301.0"], null]);
  assert.equal(view(other.now).split(GAP).length, 2);
  assert.doesNotMatch(view(other.now), /補上這一段/);
  const n = oldWin.asked.length;
  await other.fill("u301.0");
  await other.fill("nowhere");
  assert.equal(oldWin.asked.length, n);
  // A page loaded again holds no gap.
  old = { source: "claude", cursor: "s:500", reset: false, more: true, before: "s:301:0", skipped: 0, items: range(301, 500) };
  const again = new TalkStore(oldWin, "sora");
  await again.load();
  assert.deepEqual([again.now.gaps, again.now.fills], [[], {}]);
});

test("a gap whose item comes again further down a reading that begins again: the gap is before that reading's first now; the conversation begun again while a gap is read: the answer is put nowhere", async () => {
  let next: object = { source: "claude", cursor: "s:50", reset: false, more: false, skipped: 0, items: range(1, 50) };
  const win = gapWin(() => next), store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:500", reset: true, more: true, before: "s:301:0", skipped: 0, items: range(301, 500) };
  await store.load();
  // Read again from 290: what stood after the gap came again, eleven before it too. The gap is before the 290th.
  next = { source: "claude", cursor: "s:489", reset: true, more: true, before: "s:290:0", skipped: 0, items: range(290, 489) };
  await store.load();
  assert.deepEqual([store.now.gaps, store.now.fills, idsOf(store)], [["u290.0"], { "u290.0": { key: "u301.0", place: "s:290:0", got: 0, loading: false, error: null } }, [...range(1, 50), ...range(490, 500), ...range(290, 489)].map((x) => x.id)]);
  // Signed out and in again with nothing held would begin anew; here, while the page is read the gap's item goes: nothing is put in, nothing breaks.
  const fetch = win.fetch;
  let let_go = () => {};
  const wait = new Promise<void>((r) => { let_go = r; });
  win.fetch = async (path: string) => { const r = fetch(path); if (path.includes("before=")) await wait; return r; };
  const filling = store.fill("u290.0");
  next = { source: "claude", cursor: "s:489", reset: true, more: true, before: "s:280:0", skipped: 0, items: range(280, 479) };
  await store.load();
  assert.deepEqual(store.now.gaps, ["u280.0"]);
  const had = store.now.items;
  let_go();
  await filling;
  assert.deepEqual([store.now.items, store.now.gaps, Object.keys(store.now.fills)], [had, ["u280.0"], ["u280.0"]]);
});

test("a gap filled with 10,000 held and a megabyte with no space in the page: put in well within a second", async () => {
  const big = said(15_000, "字".repeat(1 << 20));
  let next: object = { source: "claude", cursor: "s:1", reset: false, more: false, skipped: 0, items: range(1, 10_000) };
  const win = fakeWin((path) => (path.includes("before=") ? { status: 200, body: { older: true, more: true, before: "s:14801:0", items: [...range(14_801, 14_999), big] } } : { status: 200, body: next }));
  const store = new TalkStore(win, "sora");
  await store.load();
  next = { source: "claude", cursor: "s:2", reset: true, more: true, before: "s:15001:0", skipped: 0, items: range(15_001, 20_000) };
  await store.load();
  const t = performance.now();
  await store.fill("u15001.0");
  const took = performance.now() - t;
  assert.deepEqual([store.now.items.length, store.now.gaps, store.now.items[10_199] === big, store.now.fills["u14801.0"].got], [15_200, ["u14801.0"], true, 200]);
  assert.ok(took < 1000, `filled in ${took} ms`);
});
