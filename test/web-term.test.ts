// A person's terminal and the head of their panel on /app2, worked out and not drawn (src/hub/web/term-model.js):
// the keys under the live terminal and their bytes (the nine the old page has, to the byte, read from app.html itself),
// what a locked Ctrl or Alt does to what is typed next, how bytes are packed for the office, what is said of the
// connection, which view a panel opens in, what the head says of ten people, and the screen made to be read with the
// awkward words kept to the letter. Nothing is drawn there and no browser is used.
// And the head of the panel as it is drawn (src/hub/web/person-head.js), in node from the very file the page is served:
// one of each state, the awkward words as text, what is not drawn again, and someone who is no longer on the floor.
// And the terminal that is only read: how its screen is asked for (src/hub/web/screen-store.js, with a window and timers
// of the test's own) and how it is drawn, made to be read and as it is (src/hub/web/term-read.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
import { onTheFloor } from "../src/hub/web/place.js";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
// @ts-ignore a page module, plain JavaScript
import { ScreenStore, NO_SCREEN, EVERY, NOT_READ, NO_TERMINAL, NOT_SIGNED, GONE as SCREEN_GONE, noneWhy } from "../src/hub/web/screen-store.js";
// @ts-ignore a page module, plain JavaScript
import { TermRead, READING, plain, groupsOf, toldOf, dayTime, sameRead, wayText, ABOVE } from "../src/hub/web/term-read.js";
// @ts-ignore a page module, plain JavaScript
import { PersonHead, GONE, SAY, CLOSE, shownOf, sameHead } from "../src/hub/web/person-head.js";
// @ts-ignore a page module, plain JavaScript
import { KEYS, MORE_KEYS, NO_TASK, TERM_STATES, withLocks, packed, termState, firstView, headOf, piecesOf, nowOf } from "../src/hub/web/term-model.js";

const APP = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
const SOURCE = readFileSync(new URL("../src/hub/web/term-model.js", import.meta.url), "utf8");

test("the nine keys the old page has: the same labels and the same bytes, in its order (read from app.html)", () => {
  const line = /^const TERM_KEYS = (\[.*\]);$/m.exec(APP);
  assert.ok(line, "app.html has its TERM_KEYS on one line");
  const old: [string, number[]][] = JSON.parse(line![1]);
  assert.equal(old.length, 9);
  assert.deepEqual(KEYS.map((k: any) => [k.label, k.bytes]), old);
  assert.deepEqual(KEYS.map((k: any) => k.label), ["1", "2", "3", "↑", "↓", "⏎", "Esc", "Tab", "Ctrl+C"]);
});

test("the three new keys: Shift+Tab sends 27, 91, 90; Ctrl and Alt send nothing and are locks", () => {
  assert.deepEqual(MORE_KEYS, [{ label: "Shift+Tab", bytes: [27, 91, 90] }, { label: "Ctrl", lock: "ctrl" }, { label: "Alt", lock: "alt" }]);
  const labels = [...KEYS, ...MORE_KEYS].map((k: any) => k.label);
  assert.equal(new Set(labels).size, 12, "twelve keys, each its own name");
});

test("a locked Ctrl makes the next letter its control character, a locked Alt puts Escape before it; used once, let go; not locked, as typed", () => {
  const c = "c".charCodeAt(0), b = "b".charCodeAt(0);
  assert.deepEqual(withLocks([c], { ctrl: true, alt: false }), { bytes: [3], ctrl: false, alt: false });
  assert.deepEqual(withLocks([b], { ctrl: false, alt: true }), { bytes: [27, 98], ctrl: false, alt: false });
  // Every letter, either case: a to z are 1 to 26.
  for (let i = 0; i < 26; i++) {
    assert.deepEqual(withLocks([97 + i], { ctrl: true }).bytes, [i + 1]);
    assert.deepEqual(withLocks([65 + i], { ctrl: true }).bytes, [i + 1]);
  }
  // Both locked: Escape, then the control character; both let go.
  assert.deepEqual(withLocks([c], { ctrl: true, alt: true }), { bytes: [27, 3], ctrl: false, alt: false });
  // Not locked: as it was, whatever it is, and nothing becomes locked.
  for (const bytes of [[c], [b], [13], [27, 91, 65], [228, 184, 173], []]) assert.deepEqual(withLocks(bytes, { ctrl: false, alt: false }), { bytes, ctrl: false, alt: false });
  assert.deepEqual(withLocks([c]), { bytes: [c], ctrl: false, alt: false });
  // Used once: what was given back says the locks are off, so the next letter goes as typed.
  const after = withLocks([c], { ctrl: true });
  assert.deepEqual(withLocks([c], after).bytes, [c]);
  // What is no letter goes as it is under Ctrl, and the lock is let go all the same; only the first of a paste is turned.
  assert.deepEqual(withLocks([49], { ctrl: true }), { bytes: [49], ctrl: false, alt: false });
  assert.deepEqual(withLocks([c, c], { ctrl: true }).bytes, [3, c]);
  // Nothing sent: nothing let go.
  assert.deepEqual(withLocks([], { ctrl: true, alt: true }), { bytes: [], ctrl: true, alt: true });
  // What was given is not changed.
  const given = [c];
  withLocks(given, { ctrl: true, alt: true });
  assert.deepEqual(given, [c]);
});

test("packed: every byte from 0 to 255, alone and all together, is Buffer's base64; the old page's b64 gives the same", () => {
  for (let i = 0; i < 256; i++) assert.equal(packed([i]), Buffer.from([i]).toString("base64"), `byte ${i}`);
  const all = Array.from({ length: 256 }, (_, i) => i);
  assert.equal(packed(all), Buffer.from(all).toString("base64"));
  assert.equal(packed(new Uint8Array(all)), Buffer.from(all).toString("base64"));
  assert.equal(packed([]), "");
  // The old page's own function, taken from app.html and run: the same for the same bytes.
  const src = /^const b64 = (.*);$/m.exec(APP);
  assert.ok(src, "app.html has its b64 on one line");
  const b64 = new Function(`return ${src![1]}`)() as (bytes: number[]) => string;
  for (const bytes of [all, [27, 91, 90], [3], [], ...KEYS.map((k: any) => k.bytes)]) assert.equal(packed(bytes), b64(bytes));
});

test("what is said of the connection: three, in the glossary's word for a terminal; and the view a panel opens in", () => {
  assert.deepEqual([termState("on"), termState("ended"), termState("connecting"), termState(undefined), termState("x")], ["即時，可以直接打字", "終端機關了", "連線中…", "連線中…", "連線中…"]);
  assert.deepEqual(Object.values(TERM_STATES).sort(), ["即時，可以直接打字", "終端機關了", "連線中…"].sort());
  assert.equal(firstView({ phone: true, canLive: true }), "talk");
  assert.equal(firstView({ phone: true, canLive: false }), "talk");
  assert.equal(firstView({ phone: false, canLive: true }), "live");
  assert.equal(firstView({ phone: false, canLive: false }), "read");
  assert.equal(firstView(), "read");
});

// The ten of test/web-states.test.ts: the hub's six states, Vera whose work the office verifies, Hugo whose work has not started, a lead and a checker.
const NOW = 1_800_000_000_000, MIN = 60_000;
const emp = (name: string, status: string, more: object = {}) => ({ id: name.toLowerCase(), name, role: "worker", officeId: "o1", platform: "claude", status, seed: name, updatedAt: NOW - 3 * MIN, ...more });
const STATE_OF = {
  offices: [{ id: "o1", name: "shop", projects: ["/p/shop"], team: true }],
  employees: [
    emp("Lena", "idle", { role: "manager", model: "claude-opus-4-7" }),
    emp("Stella", "starting"),
    emp("Ida", "idle", { updatedAt: NOW - 3 * MIN }),
    emp("Wim", "working", { currentTaskId: "tw", branch: "atrium/item-p1-i1" }),
    emp("Mika", "waiting", { currentTaskId: "tm", platform: "agy" }),
    emp("Erin", "error"),
    emp("Otto", "offline", { platform: "pi", model: "openrouter/qwen-3" }),
    emp("Vera", "idle", { currentTaskId: "tv", branch: "分支 <b>粗體</b>" }),
    emp("Hugo", "idle", { updatedAt: NOW - 25 * MIN, platform: "codex" }),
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
const board = onTheFloor(buildBoard({ state: STATE_OF, needs: [], now: NOW }));
const members = new Map<string, any>([...board.offices, ...board.quiet].flatMap((c: any) => c.members).map((m: any) => [m.name, m]));
const head = (name: string) => headOf(members.get(name), STATE_OF, board);

test("the head of a panel, ten people: name, role in the glossary's words, what they run on, office, what they are given or 目前沒有工作, branch", () => {
  assert.equal(members.size, 10);
  assert.equal(NO_TASK, "目前沒有工作");
  const said = Object.fromEntries([...members.keys()].map((name) => { const { name: n, role, runs, office, task, working, branch } = head(name); return [n, { role, runs, office, task, working, branch }]; }));
  const plain = { office: "shop", branch: "" }, none = { task: "目前沒有工作", working: false };
  assert.deepEqual(said, {
    Lena: { ...plain, ...none, role: "負責人", runs: "Claude Code · claude-opus-4-7" },
    Stella: { ...plain, ...none, role: "", runs: "Claude Code" },
    Ida: { ...plain, ...none, role: "", runs: "Claude Code" },
    Wim: { ...plain, role: "開發 · 臨時", runs: "Claude Code", task: "Kai 的回報：輸入框", working: true, branch: "atrium/item-p1-i1" },
    Mika: { ...plain, role: "開發 · 臨時", runs: "Antigravity", task: "要不要刪 <b>舊資料</b>", working: true },
    Erin: { ...plain, ...none, role: "", runs: "Claude Code" },
    Otto: { ...plain, ...none, role: "", runs: "Pi · openrouter/qwen-3" },
    Vera: { ...plain, role: "開發 · 臨時", runs: "Claude Code", task: "寫盤點腳本", working: true, branch: "分支 <b>粗體</b>" },
    Hugo: { ...plain, ...none, role: "", runs: "Codex" },
    Kai: { ...plain, role: "驗收 #2", runs: "Claude Code", task: "檢查輸入框", working: true },
  });
  // The board's own words for the lead and a check item are not shown: 負責人 and 驗收.
  assert.equal(members.get("Lena").tag, "lead");
  assert.equal(members.get("Kai").tag, "檢查 #2");
  for (const name of members.keys()) {
    const h = head(name), shown = [h.name, h.role, h.runs, h.office, h.task, h.branch].join("\n");
    assert.doesNotMatch(shown, /lead|Report from|檢查 #/, `${name}: ${shown}`);
    assert.equal(h.state, members.get(name).state);
  }
  // The clock beside the name: only while they work or wait, from when that began.
  for (const name of members.keys()) {
    const m = members.get(name), h = head(name);
    assert.equal(h.since, m.state === "working" || m.state === "waiting" ? m.since : null, name);
  }
  assert.equal(head("Wim").since, NOW - 5 * MIN);
  assert.equal(head("Mika").since, NOW - 4 * MIN);
});

test("the head, of what is missing: nobody, no state, no board, a platform it does not know; nothing thrown and nothing made up", () => {
  const none = { name: "", role: "", runs: "", office: "", task: "目前沒有工作", working: false, branch: "", state: "", since: null };
  assert.deepEqual(headOf(undefined, undefined, undefined), none);
  assert.deepEqual(headOf(null, null, null), none);
  assert.deepEqual(headOf({ id: "x", name: "X", tag: "lead", platform: "other", model: "m1", state: "working", since: 5, task: { title: "" } }, {}, {}),
    { ...none, name: "X", role: "負責人", runs: "other · m1", state: "working", since: 5 });
  assert.equal(headOf({ id: "x", model: "m1" }, {}, {}).runs, "m1");
  // The front desk is in no office: none is named.
  const desk = { id: "d", name: "Elif", tag: "前台", platform: "claude", state: "idle" };
  assert.deepEqual(headOf(desk, { employees: [{ id: "d" }] }, { desk: [desk], offices: [], quiet: [] }), { ...none, name: "Elif", role: "前台", runs: "Claude Code", state: "idle" });
});

/** The awkward words: eight lines with an empty one, three of square brackets, three of angle brackets, 2,000 characters without a space, and ANSI colour codes. */
const EIGHT = ["第一行", "第二行", "", "第四行：有空行在前面", "  第五行前面有兩個空白", "第六行", "第七行", "第八行沒有換行"].join("\n");
const SQUARE = ["[Atrium message 1a2b3c4d from Yuna]", "[x](y)", "[[雙層]]"];
const ANGLE = ["<b>粗體</b>", "<img src=x>", "a < b > c"];
const LONG = "長".repeat(2000);
const ANSI = `${String.fromCharCode(27)}[31m紅色的字${String.fromCharCode(27)}[0m 之後`;
const SAMPLES = [EIGHT, ...SQUARE, ...ANGLE, LONG, ANSI];
/** Every character that is not white space, in order: lines an agent's program broke for its own width are put together again, so breaks may go. */
const inked = (s: string) => s.replace(/\s/g, "");

test("the screen made to be read: every character of the awkward words is there, in order, as text and nothing else", () => {
  for (const s of SAMPLES) {
    const pieces = piecesOf(s);
    assert.ok(pieces.length >= 1);
    for (const p of pieces) assert.deepEqual(Object.keys(p).sort(), ["kind", "text"], "a piece is a kind and its text: strings, no element");
    for (const p of pieces) assert.equal(typeof p.text, "string");
    assert.equal(inked(pieces.map((p: any) => p.text).join("\n")), inked(s), s.slice(0, 20));
  }
  // The same inside what an agent says, what was said to it, and what a tool gave back: told apart, and each word as it was.
  const screen = ["⏺ 我先看 <b>粗體</b>", "", "❯ 做 [x](y)", "", "⏺ Bash(ls)", "  ⎿ a < b > c", ""].join("\n");
  assert.deepEqual(piecesOf(screen), [{ kind: "said", text: "我先看 <b>粗體</b>" }, { kind: "you", text: "做 [x](y)" }, { kind: "tool", text: "Bash(ls)\na < b > c" }]);
  assert.deepEqual(nowOf(["❯ 做", "", "⏺ Bash(ls)", "  ⎿ <img src=x>", ""].join("\n")), ["Bash(ls)", "<img src=x>"]);
  assert.deepEqual(nowOf(screen, "", 1), ["a < b > c"]);
  // What is no text is an empty screen, not an error.
  for (const none of [undefined, null, 7, {}]) { assert.deepEqual(piecesOf(none as any), piecesOf("")); assert.deepEqual(nowOf(none as any), []); }
});

test("the screen is read by the old page's own functions, only read here; the file draws nothing and says 終端機, never terminal", () => {
  assert.match(SOURCE, /^import \{ readable, doingNow \} from "\.\.\/ui\/screen\.js";$/m);
  const shown = SOURCE.split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l) && !/^import /.test(l)).join("\n");
  assert.doesNotMatch(shown, /document\.|window\.|innerHTML|html`|createElement/);
  const strings = [...shown.matchAll(/"([^"\n]*)"|`([^`\n]*)`/g)].map((m) => m[1] ?? m[2]).filter((s) => /[一-鿿]/.test(s));
  assert.ok(strings.includes("終端機關了"));
  for (const s of strings) assert.doesNotMatch(s, /terminal|hub|office|lead/i, s);
});

// ---- the head of the panel, drawn (person-head.js) ----
const CSS = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8"), THEME = readFileSync(new URL("../src/hub/ui/theme.css", import.meta.url), "utf8");
const markup = (what: unknown) => renderToStaticMarkup(what as any).replace(/<link rel="preload" as="image" href="[^"]*"\/>/g, "").replace(/src="blob:[^"]*"/g, 'src=""');
const drawn = (m: any, more: object = {}) => markup(html`<${PersonHead} m=${m} state=${STATE_OF} board=${board} now=${NOW} ...${more} />`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const SAY_ICON = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"></path><path d="M8 9.5h8M8 12.5h5"></path></svg>';
/** The head's markup, written out: every element of it, so that one more or one less is seen. */
/** 停止, as the head of someone at work has it ("stop" in MOVED). */
const STOP_BTN = '<button type="button" class="btn sm person-head-stop" aria-label="停止"><span class="person-head-stop-i" aria-hidden="true">■</span><span>停止</span></button>';
const head_ = (x: { id: string; name: string; key: string; word: string; sign: string; clock?: string; chip?: [string, string]; pf: [string, string, string]; runs: string; task?: string; branch?: string }) =>
  `<div class="who-head person-head" data-id="${x.id}"><div class="av s-${x.key}${x.chip?.[1].startsWith("驗收") ? " check" : ""}" role="img" aria-label="${x.word}"><img src="" alt="" draggable="false"/><span class="pf pf-${x.pf[0]}" title="${x.pf[2]}">${x.pf[1]}</span></div>`
  + `<div class="nm"><span>${x.name}</span>${x.chip ? `<span class="chip ${x.chip[0]}">${x.chip[1]}</span>` : ""}<span class="st st-${x.key}"><span class="st-sign" aria-hidden="true">${x.sign}</span><span class="st-word">${x.word}</span><b class="tick">${x.clock ?? ""}</b></span></div>`
  + `<div class="btns"><button type="button" class="btn sm" aria-label="說話">${SAY_ICON}<span>說話</span></button>${x.key === "working" ? STOP_BTN : ""}<button type="button" class="btn sm">關閉</button></div>`
  + `<div class="meta person-head-runs">${x.runs}</div>`
  + `<div class="meta person-head-task">${x.task ? `<span class="task">› ${x.task}</span>` : '<span class="task none">目前沒有工作</span>'}${x.branch ? `<span class="branch">${x.branch}</span>` : ""}</div></div>`;
const CLAUDE: [string, string, string] = ["claude", "C", "Claude Code"];

test("the head, one of each state: 工作中, 等你, 待命, 出問題, 離線, 有新結果; the face is named by the state's word; the clock only where one runs", () => {
  assert.deepEqual([GONE, SAY, CLOSE], ["這個人已經不在辦公室了", "說話", "關閉"]);
  assert.equal(drawn(members.get("Wim")), head_({ id: "wim", name: "Wim", key: "working", word: "工作中", sign: "◠", clock: "5:00", chip: ["c-work", "開發 · 臨時"], pf: CLAUDE, runs: "Claude Code · shop", task: "Kai 的回報：輸入框", branch: "atrium/item-p1-i1" }));
  assert.equal(drawn(members.get("Mika")), head_({ id: "mika", name: "Mika", key: "waiting", word: "等你", sign: "?", clock: "4:00", chip: ["c-wait", "開發 · 臨時"], pf: ["agy", "G", "Antigravity"], runs: "Antigravity · shop", task: "要不要刪 &lt;b&gt;舊資料&lt;/b&gt;" }));
  assert.equal(drawn(members.get("Ida")), head_({ id: "ida", name: "Ida", key: "idle", word: "待命", sign: "–", pf: CLAUDE, runs: "Claude Code · shop" }));
  assert.equal(drawn(members.get("Erin")), head_({ id: "erin", name: "Erin", key: "error", word: "出問題", sign: "!", pf: CLAUDE, runs: "Claude Code · shop" }));
  assert.equal(drawn(members.get("Otto")), head_({ id: "otto", name: "Otto", key: "offline", word: "離線", sign: "×", pf: ["pi", "π", "Pi · provider openrouter · model qwen-3"], runs: "Pi · openrouter/qwen-3 · shop" }));
  assert.equal(drawn(members.get("Ida"), { fresh: 2 }), head_({ id: "ida", name: "Ida", key: "fresh", word: "有新結果", sign: "●", pf: CLAUDE, runs: "Claude Code · shop" }));
  // The lead and the checker: the board's words are not shown.
  assert.match(drawn(members.get("Lena")), /<span class="chip c-dim">負責人<\/span>/);
  assert.match(drawn(members.get("Kai")), /<span class="chip c-check">驗收 #2<\/span>/);
  for (const m of members.values()) assert.doesNotMatch(drawn(m).replace(/<[^>]*>/g, " "), /lead|Report from|檢查 #|terminal/);
  // Vera, free in her terminal while the office verifies what she handed in: at work, as on the floor.
  assert.match(drawn(members.get("Vera")), /aria-label="工作中".*<span class="st st-working">/);
});

test("the head, the awkward words as a title and as a branch: to the letter, and not one element more", () => {
  const plain = drawn({ ...members.get("Wim"), task: { title: "字" } }, { state: { employees: [{ id: "wim", branch: "枝" }] } });
  const tags = (page: string) => (page.match(/<[a-z]+/g) ?? []).join(" ");
  for (const s of SAMPLES) {
    const page = drawn({ ...members.get("Wim"), task: { title: s } }, { state: { employees: [{ id: "wim", branch: s }] } });
    // A title is one line (sayOf keeps the first 200 characters of it, state.js); a branch is whole.
    const title = shownOf({ m: { ...members.get("Wim"), task: { title: s } }, state: {}, board, now: NOW }).task;
    // (Its control characters apart: a title is said in one line, and the Escape of a colour code is no letter of it.)
    const letters = (x: string) => inked(x).split(String.fromCharCode(27)).join("");
    assert.ok(title.length > 0 && letters(s).startsWith(letters(title).replace(/…$/, "")), `the title's words are the sample's own: ${title.slice(0, 30)}`);
    assert.ok(page.includes(`<span class="task">› ${esc(title)}</span><span class="branch">${esc(s)}</span>`), s.slice(0, 20));
    assert.equal(tags(page), tags(plain), "the same elements as with a plain word");
    assert.doesNotMatch(page, /<b>|<img src=x|<a /);
  }
});

test("the head's buttons on a phone are 44px high at least (read from the styles)", () => {
  assert.match(THEME, /--tap: 44px;/);
  const phone = [...CSS.matchAll(/@media \(max-width: 760px\) \{\n((?:  .*\n)+)\}/g)].map((m) => m[1]).find((b) => b.includes(".person-head"));
  assert.ok(phone, "person-head has its rules for a phone");
  assert.match(phone!, /\.person-head \.btn \{[^}]*min-height: var\(--tap\);[^}]*min-width: var\(--tap\);/);
  // The word of 說話 goes on a phone and the button keeps its name.
  assert.match(phone!, /\.person-head \.btns \.btn \.i \+ span \{ display: none; \}/);
  assert.match(drawn(members.get("Ida")), /<button type="button" class="btn sm" aria-label="說話">/);
  // Only rules that begin with person-head were added for it.
  const from = CSS.indexOf("/* The head of a person's panel (person-head.js)"), mine = CSS.slice(from, CSS.indexOf("\n/* ", from + 1));
  assert.ok(from > 0 && mine.length > 200);
  for (const rule of mine.split("\n").filter((l) => /\{/.test(l) && !/^@media|^\/\*/.test(l))) for (const sel of rule.split(/\}\s*/).filter(Boolean)) assert.match(sel.trim(), /^\.person-head/, sel);
});

test("the head is not drawn again while it shows the same; a clock that moved is the same elements with other digits", () => {
  const on = { say() {}, close() {} };
  const of = (name: string, more: object = {}) => ({ m: members.get(name), state: STATE_OF, board, needs: [], questions: [], fresh: 0, now: NOW, on, stop: null, ...more });
  for (const name of members.keys()) assert.equal(sameHead(of(name), of(name)), true, name);
  // The same data read again from the office: other objects, the same words.
  const again = JSON.parse(JSON.stringify(STATE_OF)), board2 = onTheFloor(buildBoard({ state: again, needs: [], now: NOW }));
  const m2 = (name: string) => [...board2.offices, ...board2.quiet].flatMap((c: any) => c.members).find((m: any) => m.name === name);
  for (const name of members.keys()) {
    assert.equal(sameHead(of(name), of(name, { m: m2(name), state: again, board: board2 })), true, name);
    assert.equal(drawn(members.get(name)), markup(html`<${PersonHead} m=${m2(name)} state=${again} board=${board2} now=${NOW} />`), name);
  }
  // Someone free: later is the same head. Someone at work: the clock reads otherwise, and that is all that differs.
  assert.equal(sameHead(of("Ida"), of("Ida", { now: NOW + 5 * MIN })), true);
  assert.equal(sameHead(of("Wim"), of("Wim", { now: NOW + 400 })), true, "within the same second of the clock");
  assert.equal(sameHead(of("Wim"), of("Wim", { now: NOW + MIN })), false);
  const before = drawn(members.get("Wim")), after = drawn(members.get("Wim"), { now: NOW + MIN });
  assert.notEqual(before, after);
  const noClock = (page: string) => page.replace(/<b class="tick">[^<]*<\/b>/, '<b class="tick"></b>');
  assert.equal(noClock(before), noClock(after));
  assert.match(after, /<b class="tick">6:00<\/b>/);
  // The clock's element is there whether or not one runs: none is put in or taken out when it starts.
  for (const m of members.values()) assert.equal((drawn(m).match(/<b class="tick">/g) ?? []).length, 1);
  // What does change it: another person, another state, another title, another button.
  assert.equal(sameHead(of("Ida"), of("Hugo")), false);
  assert.equal(sameHead(of("Ida"), of("Ida", { fresh: 1 })), false);
  assert.equal(sameHead(of("Wim"), of("Wim", { m: { ...members.get("Wim"), task: { title: "別的" } } })), false);
  assert.equal(sameHead(of("Ida"), of("Ida", { on: { ...on, close() {} } })), false);
  assert.equal(sameHead(of("Ida", { m: null }), of("Ida", { m: null })), true);
  assert.equal(sameHead(of("Ida"), of("Ida", { m: null })), false);
});

test("someone who is no longer on the floor: 這個人已經不在辦公室了 and 關閉, nothing else", () => {
  const gone = '<div class="who-head plain person-head gone"><div class="meta">這個人已經不在辦公室了</div><button type="button" class="btn sm">關閉</button></div>';
  assert.equal(markup(html`<${PersonHead} m=${null} state=${STATE_OF} board=${board} now=${NOW} />`), gone);
  assert.equal(markup(html`<${PersonHead} />`), gone);
  assert.equal(markup(html`<${PersonHead} m=${undefined} fresh=${3} on=${{ close() {}, say() {} }} />`), gone);
});

// ---- the terminal that is only read: its screen asked for (screen-store.js) ----
/** A window of the test's own: what was asked, the timers set (run by tick()), and a document that can be out of sight. */
function fakeWin(answer: (path: string) => { status: number; body?: object } | Error) {
  const asked: string[] = [], timers: { fn: () => void; ms: number; on: boolean }[] = [];
  const win = {
    asked, timers,
    fetch: async (path: string) => { asked.push(path); const a = answer(path); if (a instanceof Error) throw a; return { status: a.status, ok: a.status === 200, json: async () => a.body ?? {} }; },
    setInterval: (fn: () => void, ms: number) => timers.push({ fn, ms, on: true }), clearInterval: (n: number) => { if (timers[n - 1]) timers[n - 1].on = false; },
    document: { hidden: false },
    tick: async (times = 1) => { for (let i = 0; i < times; i++) { for (const t of timers) if (t.on) t.fn(); await new Promise((r) => setTimeout(r, 0)); } },
  };
  return win;
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("the screen is asked for every 2.5 s while it is open: not while the page is out of sight, not once it is closed, not after a 401 until 再試一次", async () => {
  assert.equal(EVERY, 2500);
  let next: { status: number; body?: object } = { status: 200, body: { text: "一", at: 1 } };
  const win = fakeWin(() => next), store = new ScreenStore(win, "so ra");
  assert.equal(store.now, NO_SCREEN);
  assert.deepEqual(NO_SCREEN, { read: false, text: null, none: null, error: null, signIn: false });
  const close = store.start();
  await settle();
  assert.deepEqual(win.asked, ["/api/screen/so%20ra"], "asked at once, the id made safe for an address");
  assert.deepEqual(win.timers.map((t) => t.ms), [2500]);
  assert.deepEqual(store.now, { read: true, text: "一", none: null, error: null, signIn: false });
  await win.tick(3);
  assert.equal(win.asked.length, 4, "once each 2.5 s");
  // Out of sight: not asked. In sight again: asked.
  win.document.hidden = true;
  await win.tick(4);
  assert.equal(win.asked.length, 4);
  win.document.hidden = false;
  await win.tick();
  assert.equal(win.asked.length, 5);
  // Not signed in: said, what was read stays, and it is not asked again.
  next = { status: 401, body: { error: "sign in" } };
  await win.tick();
  assert.equal(win.asked.length, 6);
  assert.deepEqual(store.now, { read: true, text: "一", none: null, error: null, signIn: true });
  await win.tick(5);
  assert.equal(win.asked.length, 6, "nothing asked after a 401");
  // 再試一次, still not signed in: asked once, and no more.
  await store.retry();
  assert.equal(win.asked.length, 7);
  assert.equal(store.now.signIn, true);
  await win.tick(3);
  assert.equal(win.asked.length, 7);
  // Signed in: asked once by the press, and it goes on.
  next = { status: 200, body: { text: "二", at: 2 } };
  await store.retry();
  assert.equal(win.asked.length, 8);
  assert.deepEqual(store.now, { read: true, text: "二", none: null, error: null, signIn: false });
  await win.tick(2);
  assert.equal(win.asked.length, 10);
  // Closed: its timer is cleared, and nothing is asked whatever ticks.
  close();
  assert.deepEqual(win.timers.map((t) => t.on), [false]);
  await win.tick(5);
  for (const t of win.timers) t.fn();
  await settle();
  assert.equal(win.asked.length, 10, "nothing asked once closed, even by a timer that was not cleared");
});

test("an answer that comes after the screen was closed is dropped; two askings at once are one", async () => {
  let let_go: (v: unknown) => void = () => {};
  const asked: string[] = [];
  const win = { fetch: (path: string) => { asked.push(path); return new Promise((r) => { let_go = r; }); }, setInterval: () => 1, clearInterval() {}, document: { hidden: false } };
  const store = new ScreenStore(win, "sora");
  let told = 0;
  store.subscribe(() => told++);
  const close = store.start();
  void store.load(); void store.load();
  assert.equal(asked.length, 1, "one reading at a time");
  close();
  let_go({ status: 200, ok: true, json: async () => ({ text: "晚到的" }) });
  await settle(); await settle();
  assert.equal(store.now, NO_SCREEN);
  assert.equal(told, 0);
});

test("the same screen read again changes nothing: what is held is the very same object, and nobody is told", async () => {
  let body: object = { text: "同一份\n文字", at: 1 };
  const win = fakeWin(() => ({ status: 200, body })), store = new ScreenStore(win, "sora");
  let told = 0;
  store.subscribe(() => told++);
  store.start();
  await settle();
  const held = store.snapshot();
  assert.equal(told, 1);
  body = { text: "同一份\n文字", at: 2, terminal: "sora" };
  await win.tick(3);
  assert.equal(win.asked.length, 4);
  assert.equal(store.snapshot(), held, "the very same object");
  assert.equal(told, 1);
  body = { text: "同一份\n文字，多一行", at: 3 };
  await win.tick();
  assert.notEqual(store.snapshot(), held);
  assert.equal(told, 2);
  assert.ok(Object.isFrozen(store.snapshot()));
});

test("why a screen is not there, in Chinese: no terminal, gone, the office's answer, the office out of reach; what was read before stays", async () => {
  assert.deepEqual([NOT_READ, NO_TERMINAL, SCREEN_GONE, NOT_SIGNED], ["讀不到終端機", "這個人沒有終端機可以看", "這個人已經不在辦公室了", "這個瀏覽器還沒有登入，讀不到終端機。"]);
  assert.equal(noneWhy("this agent has no terminal to show"), "這個人沒有終端機可以看");
  assert.equal(noneWhy("別的原因"), "讀不到終端機：別的原因");
  for (const none of [undefined, null, "", "  ", 7]) assert.equal(noneWhy(none), "讀不到終端機");
  let next: { status: number; body?: object } | Error = { status: 200, body: { none: "this agent has no terminal to show" } };
  const win = fakeWin(() => next), store = new ScreenStore(win, "sora");
  store.start();
  await settle();
  assert.deepEqual(store.now, { read: true, text: null, none: "這個人沒有終端機可以看", error: null, signIn: false });
  next = { status: 200, body: { text: "有了", at: 1 } };
  await win.tick();
  assert.deepEqual(store.now, { read: true, text: "有了", none: null, error: null, signIn: false });
  // The office answers with an error, or is not reached: said, and the screen read before is kept.
  next = { status: 500, body: { error: "boom" } };
  await win.tick();
  assert.deepEqual(store.now, { read: true, text: "有了", none: null, error: "讀不到終端機：Atrium 回了 500", signIn: false });
  next = new TypeError("Failed to fetch");
  await win.tick();
  assert.deepEqual(store.now, { read: true, text: "有了", none: null, error: "讀不到終端機：連不到辦公室", signIn: false });
  // It goes on asking, and what went wrong is gone once it is read again.
  next = { status: 200, body: { text: "有了", at: 2 } };
  await win.tick();
  assert.deepEqual(store.now, { read: true, text: "有了", none: null, error: null, signIn: false });
  // Nobody of that id any more.
  next = { status: 404, body: { error: "no employee" } };
  await win.tick();
  assert.deepEqual(store.now, { read: true, text: null, none: "這個人已經不在辦公室了", error: null, signIn: false });
  // An answer that is neither a screen nor a reason.
  next = { status: 200, body: {} };
  await win.tick();
  assert.equal(store.now.none, "讀不到終端機");
});

// ---- the terminal that is only read, drawn (term-read.js) ----
const SCREEN = ["❯ 數一下箱子", "", "⏺ 我先看 <b>粗體</b>", "", "⏺ Bash(ls)", "  ⎿ a < b > c", "     第二行", "", "⏺ Read(x.md)", "  ⎿ [x](y)", "", "⏺ 好了，共 3 箱", "", "⏺ Bash(wc)", "  ⎿ 3", ""].join("\n");
const read = (p: object) => renderToStaticMarkup(html`<${TermRead} name="Sora" ...${p} />` as any);
const BOX = (kind: string, inside: string, before = "") => `<div class="term-read ${kind}" role="group" aria-label="Sora 的終端機">${before}<div class="term-read-body" tabindex="0">${inside}</div></div>`;
const TOOLS = '<div class="sc tool">Bash(ls)\na &lt; b &gt; c\n   第二行\nRead(x.md)\n[x](y)</div>';

test("made to be read: what was said to them, what they say, what they did folded into 過程：N 行; at work the last of it is 正在做 and open; as it is: the screen to the letter", () => {
  assert.equal(wayText(5), "過程：5 行");
  const tidy = `<div class="sc you">數一下箱子</div><div class="sc said">我先看 &lt;b&gt;粗體&lt;/b&gt;</div><details class="sc way"><summary>過程：5 行</summary>${TOOLS}</details><div class="sc said">好了，共 3 箱</div>`;
  assert.equal(read({ snap: { read: true, text: SCREEN } }), BOX("tidy", `${tidy}<details class="sc way"><summary>過程：2 行</summary><div class="sc tool">Bash(wc)\n3</div></details>`));
  assert.equal(read({ snap: { read: true, text: SCREEN }, working: true }), BOX("tidy", `${tidy}<details class="sc way" open=""><summary>正在做</summary><div class="sc tool">Bash(wc)\n3</div></details>`));
  assert.equal(read({ snap: { read: true, text: SCREEN }, raw: true }), BOX("raw", `<pre class="term-read-raw">${esc(SCREEN)}</pre>`));
  // The groups, as they are worked out, by kind and by words (written after the old page's screenNodes(), ui/screen.js, which needs a document and is not run here).
  assert.deepEqual(groupsOf(SCREEN, { working: true }).map((g: any) => [g.kind, g.kind === "way" ? [g.lines, g.now] : g.text]), [["you", "數一下箱子"], ["said", "我先看 <b>粗體</b>"], ["way", [5, false]], ["said", "好了，共 3 箱"], ["way", [2, true]]]);
  // At work, but they have said something since what they last did: nothing is 正在做.
  assert.deepEqual(groupsOf(`${SCREEN}\n⏺ 說完了\n`, { working: true }).filter((g: any) => g.kind === "way").map((g: any) => g.now), [false, false]);
});

test("what they last reported to the user stands last when they have nothing in hand: its time, and its words as they wrote them", () => {
  const state = { employees: [{ id: "sora" }, { id: "kai", currentTaskId: "t9" }], tasks: [
    { id: "t1", assigneeId: "sora", status: "done", summary: "舊的", updatedAt: NOW - 9 * MIN }, { id: "t2", assigneeId: "sora", status: "done", summary: "做完了\n\n- 一\n- <b>二</b>", updatedAt: NOW - MIN },
    { id: "t3", assigneeId: "sora", status: "done", summary: "(no report; last words) x", updatedAt: NOW }, { id: "t4", assigneeId: "sora", status: "running", summary: "還在做", updatedAt: NOW },
    { id: "t5", assigneeId: "kai", status: "done", summary: "Kai 的", updatedAt: NOW }] };
  assert.deepEqual(toldOf(state, "sora"), { id: "t2", updatedAt: NOW - MIN, summary: "做完了\n\n- 一\n- <b>二</b>" });
  assert.equal(toldOf(state, "kai"), null, "at work: nothing reported stands there");
  for (const [s, id] of [[state, "nobody"], [undefined, "sora"], [{}, "sora"], [{ employees: [{ id: "sora" }] }, "sora"]] as const) assert.equal(toldOf(s, id), null);
  const told = toldOf(state, "sora"), page = read({ snap: { read: true, text: "❯ 做\n\n⏺ 好\n" }, told });
  assert.equal(page, BOX("tidy", `<div class="sc you">做</div><div class="sc said">好</div><div class="sc told"><div class="ro">回報給你的 · ${dayTime(NOW - MIN)}</div><div class="md"><p>做完了</p><ul><li>一</li><li>&lt;b&gt;二&lt;/b&gt;</li></ul></div></div>`));
  assert.match(dayTime(NOW - MIN), /^\d{1,2}\/\d{1,2} \d{2}:\d{2}$/);
  // As it is: the screen and nothing else.
  assert.doesNotMatch(read({ snap: { read: true, text: "❯ 做\n" }, told: null, raw: true }), /回報給你的/);
});

test("the awkward words on a screen, made to be read and as it is: to the letter or taken out, and no b, img, script or a element", () => {
  const E = String.fromCharCode(27), SCRIPT = "<script>window.x = 1</script>", LINK = '<a href="https://example.test/">連結</a>';
  assert.equal(plain(ANSI), "紅色的字 之後");
  assert.equal(plain(`${E}[1;32m綠${E}[0m ${E}[2K${E}[?25l字 ${E}]0;標題${String.fromCharCode(7)}後 ${E}(B尾 ${E}`), "綠 字 後 尾 ");
  for (const none of [undefined, null, 7]) assert.equal(plain(none as any), "");
  const elements = (page: string) => [...page.matchAll(/<([a-z0-9]+)[\s>]/g)].map((m) => m[1]);
  for (const s of [...SAMPLES, SCRIPT, LINK]) {
    const said = ["❯ 做這個", s, "", `⏺ ${s.replace(/\n/g, "\n  ")}`, "", "⏺ Bash(echo)", `  ⎿ ${s.replace(/\n/g, "\n     ")}`, ""].join("\n");
    for (const raw of [false, true]) {
      const page = read({ snap: { read: true, text: said }, raw });
      for (const el of elements(page)) assert.ok(raw ? ["div", "pre"].includes(el) : ["div", "details", "summary"].includes(el), `${el} in ${page.slice(0, 80)}`);
      assert.doesNotMatch(page, /<(b|img|script|a)[\s>]/);
      assert.ok(!page.includes(E), "no control character is drawn");
      // Every letter of it is there (line breaks apart, when made to be read), three times: said to them, said by them, given back by a tool.
      const words = inked(plain(s)), drawnWords = inked(page.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&"));
      // (Made to be read, what a tool gave back is cut to its last lines when it is long, as on the old page: "… 還有 N 行"; all of it is one press away, as it is.)
      const whole = raw || !s.includes("\n");
      assert.equal(drawnWords.split(words).length - 1, whole ? 3 : 2, `${raw ? "原樣" : "整理過"}: ${s.slice(0, 20)}`);
      if (!whole) assert.match(page, /<div class="sc tool">… 還有 2 行\n/);
    }
    // As it is: the screen whole, to the letter, its colour codes apart.
    assert.equal(read({ snap: { read: true, text: s }, raw: true }), BOX("raw", `<pre class="term-read-raw">${esc(plain(s))}</pre>`));
  }
  // What they reported is Markdown as md.js draws it: its own links are links, and nothing written as an element becomes one.
  const page = read({ snap: { read: true, text: "❯ 做\n" }, told: { id: "t", updatedAt: NOW, summary: [SCRIPT, "<img src=x>", "<b>粗體</b>"].join("\n\n") } });
  assert.doesNotMatch(page, /<(b|img|script)[\s>]/);
});

test("the same text twice: not drawn again, and drawn it is the same to the letter; what does change it", () => {
  const on = { retry() {} }, snap = Object.freeze({ read: true, text: SCREEN, none: null, error: null, signIn: false });
  const of = (more: object = {}) => ({ snap, name: "Sora", raw: false, platform: "claude", working: true, told: null, on, ...more });
  assert.equal(sameRead(of(), of()), true);
  // Read again from the office: another object with the same words (the store keeps its own; a page that did not would still not draw again).
  assert.equal(sameRead(of(), of({ snap: { ...snap } })), true);
  assert.equal(sameRead(of(), of({ snap: JSON.parse(JSON.stringify(snap)) })), true);
  assert.equal(read(of()), read(of({ snap: { ...snap } })));
  const told = { id: "t2", updatedAt: NOW, summary: "好" };
  assert.equal(sameRead(of({ told }), of({ told: { ...told } })), true);
  for (const other of [{ snap: { ...snap, text: `${SCREEN}\n⏺ 多一句\n` } }, { raw: true }, { working: false }, { platform: "agy" }, { name: "Kai" }, { told }, { snap: { ...snap, error: "讀不到終端機：連不到辦公室" } }, { snap: { ...snap, signIn: true } }, { on: { retry() {} } }])
    assert.equal(sameRead(of(), of(other)), false, JSON.stringify(other).slice(0, 60));
  assert.equal(sameRead(of({ told }), of({ told: { ...told, updatedAt: NOW + 1 } })), false);
  // Each piece is one element with nothing in it but its words: a piece that did not change has nothing to be put in another's place.
  assert.equal(ABOVE, 12);
});

test("no screen yet, none at all, not read, not signed in: each said in Chinese where the screen would be; a screen read before stays under what went wrong", () => {
  assert.equal(READING, "讀取中…");
  assert.equal(read({ snap: NO_SCREEN }), BOX("tidy", '<div class="term-read-none">讀取中…</div>'));
  assert.equal(read({}), BOX("tidy", '<div class="term-read-none">讀取中…</div>'));
  assert.equal(read({ snap: { read: true, text: null, none: "這個人沒有終端機可以看" } }), BOX("tidy", '<div class="term-read-none">這個人沒有終端機可以看</div>'));
  assert.equal(read({ snap: { read: true, text: null, none: "這個人已經不在辦公室了" }, raw: true }), BOX("raw", '<div class="term-read-none">這個人已經不在辦公室了</div>'));
  const why = '<div class="term-read-why" role="alert">讀不到終端機：連不到辦公室</div>';
  assert.equal(read({ snap: { read: false, text: null, error: "讀不到終端機：連不到辦公室" } }), BOX("tidy", '<div class="term-read-none"></div>', why));
  assert.equal(read({ snap: { read: true, text: "舊的", error: "讀不到終端機：連不到辦公室" }, raw: true }), BOX("raw", '<pre class="term-read-raw">舊的</pre>', why));
  const signIn = '<div class="banner" role="alert">這個瀏覽器還沒有登入，讀不到終端機。<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁按<button type="button" class="btn sm">再試一次</button></div>';
  assert.equal(read({ snap: { ...NO_SCREEN, signIn: true } }), BOX("tidy", '<div class="term-read-none"></div>', signIn));
  assert.equal(read({ snap: { read: true, text: "❯ 舊的\n", signIn: true } }), BOX("tidy", '<div class="sc you">舊的</div>', signIn));
  // The rules it adds all begin with .term-read, stand before the reports' (whose test takes all that follows for its own), and the line to open is 44px.
  const from = CSS.indexOf("/* A terminal that is only read (term-read.js)"), mine = CSS.slice(from, CSS.indexOf("\n/* ", from + 1));
  assert.ok(from > 0 && from < CSS.indexOf("/* 回報 (reports.js)"));
  for (const rule of mine.split("\n").slice(1).filter(Boolean)) for (const sel of rule.split(/\}\s*/).filter(Boolean)) assert.match(sel.trim(), /^\.term-read/, sel);
  assert.match(mine, /\.term-read \.sc\.way > summary \{[^}]*min-height: var\(--tap\);/);
});

// ---- the panel in the page's frame (shell.js), tried by the address until all of it is written again ----
// @ts-ignore a page module, plain JavaScript
import { Shell, TALK, TERMINAL, VIEWS as VIEWS_ROW, TALK_NOW, READ_NOW, LIVE_VIEW, READ_VIEW, AGAIN, notLive } from "../src/hub/web/shell.js";
// @ts-ignore a page module, plain JavaScript
import { LIVE, KEYS_ROW, NO_PROGRAM, GATHER, canLive, loadXterm } from "../src/hub/web/term.js";
// @ts-ignore a page module, plain JavaScript
import { VIEWS } from "../src/hub/web/views.js";
// @ts-ignore a page module, plain JavaScript
import { NOTHING } from "../src/hub/web/office.js";
// @ts-ignore a page module, plain JavaScript
import { MOVED, PARTS } from "../src/hub/web/place.js";
const PLACE = readFileSync(new URL("../src/hub/web/place.js", import.meta.url), "utf8");

test("in the frame: without `panel` a person's panel is as it was; with it, the head, a row that says the view and changes it, and the terminal where the conversation is, which stays on the page out of sight", () => {
  assert.equal(MOVED[MOVED.indexOf("queue") + 1], "person", "the switch, after the others");
  assert.equal(PARTS.person, "終端機");
  assert.equal(PLACE.split("\n").filter((l: string) => l === 'MOVED.push("person");').length, 1, "one line, alone");
  assert.ok(!/export const MOVED = \[[^\]]*person/.test(PLACE), "not in the line the earlier tests change to the letter");
  const on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {}, retry() {}, person() {}, closePerson() {} };
  const who = { id: "sora", name: "Sora", platform: "claude" }, at = new Date(2027, 0, 15, 9, 5).getTime();
  const frame = (panel: object | null, phone = false) => renderToStaticMarkup(html`<${Shell} tab="board" at="" wide=${!phone} phone=${phone} office=${{ ...NOTHING, state: {}, lastOk: at }} person=${who} now=${at} two=${{ page: "old", asking: false, busy: null, cannot: null }} on=${on} views=${VIEWS} panel=${panel} />` as any);
  const focus = (m: string) => /<section class="col focus[^"]*" aria-label="詳情">([\s\S]*?)<\/section>/.exec(m)![1];
  const was = focus(frame(null));
  assert.match(was, /^<div class="who-head plain"><div class="nm"><span>Sora<\/span><\/div><button type="button" class="btn sm">關閉<\/button><\/div>\s*<div class="talk-box"><div class="talk" role="log" aria-label="Sora 的對話">/);
  assert.doesNotMatch(was, /person-head|person-tools|term-read|hidden/);
  assert.equal(focus(frame(undefined as any)), was, "nothing given is the same as null");

  const pick = (label: string, is: boolean) => `<button type="button" class="btn sm" aria-pressed="${is}">${label}</button>`;
  const panel = { view: "talk", raw: false, why: null, canLive: true, setView() {}, setRaw() {}, term() {}, failed() {}, say() {} };
  const talk = focus(frame(panel));
  assert.match(talk, /^<div class="who-head person-head" data-id="sora">/);
  assert.ok(talk.includes(`<div class="person-tools" role="group" aria-label="${VIEWS_ROW}"><span class="person-tools-now">${TALK_NOW}</span><span class="person-tools-set">${pick(TALK, true)}${pick(TERMINAL, false)}</span></div>`), talk);
  assert.equal(TALK_NOW, "", "at the conversation the row says nothing");
  assert.ok(talk.includes('<span class="person-tools-now"></span>') && !talk.includes("你們的往來"));
  assert.match(talk, /<div class="talk-box"><div class="talk" role="log" aria-label="Sora 的對話">/);
  assert.doesNotMatch(talk, /term-read|即時/);
  assert.equal((talk.match(/<textarea /g) ?? []).length, 1, "the box that speaks to them");

  const read = focus(frame({ ...panel, view: "read" }));
  assert.ok(read.includes(`<span class="person-tools-now">${READ_NOW}</span><span class="person-tools-set" role="group" aria-label="${READ_NOW}">${pick("整理過", true)}${pick("原樣", false)}</span><span class="person-tools-set" role="group" aria-label="${TERMINAL}">${pick(LIVE_VIEW, false)}${pick(READ_VIEW, true)}</span><span class="person-tools-set">${pick(TALK, false)}${pick(TERMINAL, true)}</span>`), read);
  assert.match(read, /<div class="term-read tidy" role="group" aria-label="Sora 的終端機"><div class="term-read-body" tabindex="0"><div class="term-read-none">讀取中…<\/div><\/div><\/div>\s*<div class="talk-box" hidden=""><div class="talk" role="log" aria-label="Sora 的對話">/);
  assert.equal((read.match(/<textarea /g) ?? []).length, 1, "the box that speaks to them is there under the terminal too");
  // Where no live terminal can be (no EventSource): 即時 is not offered. The program did not load: why, under the row.
  assert.doesNotMatch(focus(frame({ ...panel, view: "read", canLive: false })), /即時/);
  assert.equal(notLive(NO_PROGRAM), "終端機的程式沒有載到，所以先用唯讀的。按「即時」再試一次。");
  assert.ok(focus(frame({ ...panel, view: "read", why: NO_PROGRAM })).includes(`</div><div class="person-tools-why" role="status">${notLive(NO_PROGRAM)}</div>`));
  assert.doesNotMatch(read, /person-tools-why/);
  // Live: the row says the line's state (連線中… until the office answers; 重新連線 only once it is over, which a drawing in node never is),
  // the box xterm draws in, by its name, empty, and the nine keys under it; the conversation out of sight and the box that speaks to them.
  const live = focus(frame({ ...panel, view: "live" }));
  assert.ok(live.includes(`<span class="person-tools-now" role="status">連線中…</span><span class="person-tools-set" role="group" aria-label="${TERMINAL}">${pick(LIVE_VIEW, true)}${pick(READ_VIEW, false)}</span><span class="person-tools-set">${pick(TALK, false)}${pick(TERMINAL, true)}</span></div>`), live);
  assert.ok(live.includes(`<div class="term-live" role="group" aria-label="${LIVE}"></div><div class="term-keys" role="group" aria-label="${KEYS_ROW}">${KEYS.map((k: any) => `<button type="button" class="btn sm">${k.label}</button>`).join("")}<button type="button" class="btn sm">Shift+Tab</button><button type="button" class="btn sm" aria-pressed="false">Ctrl</button><button type="button" class="btn sm" aria-pressed="false">Alt</button></div>`), live);
  assert.match(live, /<\/div>\s*<div class="talk-box" hidden=""><div class="talk" role="log" aria-label="Sora 的對話">/);
  assert.equal((live.match(/<textarea /g) ?? []).length, 1);
  assert.doesNotMatch(live, new RegExp(`term-read|${AGAIN}`));
  assert.equal([LIVE, KEYS_ROW, AGAIN, GATHER].join(" "), "即時終端機 終端機按鍵 重新連線 8");
  assert.match(focus(frame({ ...panel, view: "read", raw: true })), new RegExp(`${pick("整理過", false)}${pick("原樣", true)}</span>[\\s\\S]*<div class="term-read raw"`));
  // A phone: the same panel, in the column that comes over the page.
  assert.match(frame(panel, true), /<section class="col focus open" aria-label="詳情"><div class="who-head person-head" data-id="sora">/);
  // The row's rules: its own, before the reports', and a finger's height on a phone.
  const from = CSS.indexOf("/* The row under the head of a person's panel"), mine = CSS.slice(from, CSS.indexOf("\n/* ", from + 1));
  assert.ok(from > 0 && from < CSS.indexOf("/* 回報 (reports.js)"));
  for (const sel of mine.match(/^\s*\.[^{]+\{/gm) ?? []) assert.match(sel.trim(), /^\.person-tools/, sel);
  assert.match(mine, /@media \(max-width: 760px\) \{\n  [^\n]*\.person-tools \.btn \{ min-height: var\(--tap\); min-width: var\(--tap\); \}/);
});

test("the emulator is put on the page when a live terminal is first opened, once: its style, then its two scripts in their order; one that does not load is said, taken off the page, and asked for again at the next try", async () => {
  assert.equal(canLive({ EventSource: function () {} }), true);
  assert.equal(canLive({}), false);
  // A page of the test's own: what was put in its head, and each script answered by hand.
  const page = (fails: string[] = []) => {
    const head: any[] = [], win: any = { document: { head: { append: (el: any) => { head.push(el); if (el.tag === "script") queueMicrotask(() => { if (fails.includes(el.src)) return el.onerror(); if (el.src.endsWith("/xterm.js")) win.Terminal = function () {}; else win.FitAddon = { FitAddon: function () {} }; el.onload(); }); } }, createElement: (tag: string) => ({ tag, remove() { head.splice(head.indexOf(this), 1); } }), querySelector: (q: string) => head.find((el) => el.tag === "link" && q.includes(el.href)) ?? null } };
    return { win, head, names: () => head.map((el) => el.src ?? el.href) };
  };
  const lost = page(["/vendor/xterm/addon-fit.js"]);
  await assert.rejects(loadXterm(lost.win));
  assert.deepEqual(lost.names(), ["/vendor/xterm/xterm.css", "/vendor/xterm/xterm.js"], "the script that failed is not left on the page");
  const ok = page();
  const [a, b] = await Promise.all([loadXterm(ok.win), loadXterm(ok.win)]);
  assert.deepEqual(ok.names(), ["/vendor/xterm/xterm.css", "/vendor/xterm/xterm.js", "/vendor/xterm/addon-fit.js"], "asked twice at once, loaded once");
  assert.equal(a, b);
  assert.equal(a.Terminal, ok.win.Terminal);
  assert.equal(a.FitAddon, ok.win.FitAddon.FitAddon);
  await loadXterm(ok.win);
  assert.equal(ok.head.length, 3, "there already: nothing more is put on the page");
  // The page itself does not load it (it stays thin), and term.js holds to the pages' rules.
  assert.doesNotMatch(readFileSync(new URL("../src/hub/app2.html", import.meta.url), "utf8"), /xterm/);
  const code = readFileSync(new URL("../src/hub/web/term.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML|\b(alert|confirm|prompt)\(/);
  // The rules of the live terminal: its own, before the reports'.
  const from = CSS.indexOf("/* A terminal that is live (term.js)"), mine = CSS.slice(from, CSS.indexOf("\n/* ", from + 1));
  assert.ok(from > 0 && from < CSS.indexOf("/* 回報 (reports.js)"));
  for (const sel of mine.match(/^\s*\.[^{]+\{/gm) ?? []) assert.match(sel.trim(), /^\.term-(live|keys)/, sel);
});

// ---- the keys under the live terminal (term-keys.js) ----
// @ts-ignore a page module, plain JavaScript
import { TermKeys, ROW, LOCKED, KEYS_ROW as ROW_NAME } from "../src/hub/web/term-keys.js";

test("the row of keys: the nine, then Shift+Tab, Ctrl and Alt; a lock says it is locked by aria-pressed and a mark, not by colour alone; each press is told to whoever holds the terminal", () => {
  assert.equal(ROW_NAME, "終端機按鍵");
  assert.deepEqual(ROW.map((k: any) => k.label), ["1", "2", "3", "↑", "↓", "⏎", "Esc", "Tab", "Ctrl+C", "Shift+Tab", "Ctrl", "Alt"]);
  assert.deepEqual(ROW.filter((k: any) => k.bytes).length, 10, "ten send bytes, two are locks");
  const row = (locks?: object) => renderToStaticMarkup(html`<${TermKeys} locks=${locks} />` as any);
  const plain = (label: string) => `<button type="button" class="btn sm">${label}</button>`, lock = (label: string, on: boolean) => `<button type="button" class="btn sm" aria-pressed="${on}">${label}${on ? `<span class="term-keys-on" aria-hidden="true">${LOCKED}</span>` : ""}</button>`;
  const head = `<div class="term-keys" role="group" aria-label="終端機按鍵">${[...KEYS, MORE_KEYS[0]].map((k: any) => plain(k.label)).join("")}`;
  assert.equal(row(), `${head}${lock("Ctrl", false)}${lock("Alt", false)}</div>`);
  assert.equal(row({ ctrl: true }), `${head}${lock("Ctrl", true)}${lock("Alt", false)}</div>`);
  assert.equal(row({ ctrl: true, alt: true }), `${head}${lock("Ctrl", true)}${lock("Alt", true)}</div>`);
  assert.equal(LOCKED, "●");
  // What a press does is the holder's (term.js): bytes through withLocks, a lock turned, the focus back in the terminal.
  const term = readFileSync(new URL("../src/hub/web/term.js", import.meta.url), "utf8"), keys = readFileSync(new URL("../src/hub/web/term-keys.js", import.meta.url), "utf8");
  assert.match(term, /const sent = withLocks\(bytes, held\.current\);/);
  assert.match(term, /send: \(bytes\) => \{ live\.current\?\.keys\(bytes\); live\.current\?\.term\?\.focus\(\); \}/);
  assert.match(term, /lock: \(name\) => \{ hold\(\{ \.\.\.held\.current, \[name\]: !held\.current\[name\] \}\); live\.current\?\.term\?\.focus\(\); \}/);
  assert.equal((keys.match(/onMouseDown=\$\{keep\}/g) ?? []).length, 2, "no key takes the focus when pressed");
  assert.doesNotMatch(keys, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML|\b(alert|confirm|prompt)\(/);
  // A phone: one line that is slid sideways, each key a finger's size.
  assert.match(CSS, /\.term-keys \{ flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; \} \.term-keys \.btn\.sm \{ min-height: var\(--tap\); min-width: var\(--tap\); flex: none; \}/);
  assert.match(CSS, /\.term-keys button\[aria-pressed="true"\] \{[^}]*box-shadow:/);
});

// ---- 停止 (stop.js), in the head of a person's panel ----
// @ts-ignore a page module, plain JavaScript
import { STOP, STOP_WAIT, STOP_SHOWN, stopped, whyNotStopped, askStop } from "../src/hub/web/stop.js";

test("停止: a switch of its own after the others; in the head of someone at work and of nobody else; without the switch no head has it and the rest is as it was", () => {
  assert.equal(MOVED[MOVED.indexOf("person") + 1], "stop");
  assert.equal(PARTS.stop, "停止");
  assert.equal(PLACE.split("\n").filter((l: string) => l === 'MOVED.push("stop");').length, 1, "one line, alone");
  assert.ok(!/export const MOVED = \[[^\]]*stop/.test(PLACE), "not in the line the earlier tests change to the letter");
  assert.equal(STOP, "停止");
  const has = (name: string, more: object = {}) => drawn(members.get(name), more).includes(STOP_BTN);
  assert.deepEqual(["Wim", "Vera", "Mika", "Ida", "Erin", "Otto"].map((n) => [n, has(n)]), [["Wim", true], ["Vera", true], ["Mika", false], ["Ida", false], ["Erin", false], ["Otto", false]], "at work: yes; waiting for the user, free, gone wrong, offline: no");
  assert.equal(has("Ida", { fresh: 2 }), false, "有新結果 is someone free");
  assert.equal((drawn(members.get("Wim")).match(/<button /g) ?? []).length, 3, "說話, 停止, 關閉");
  assert.ok(drawn(members.get("Wim")).indexOf("說話") < drawn(members.get("Wim")).indexOf("停止") && drawn(members.get("Wim")).indexOf("停止") < drawn(members.get("Wim")).indexOf("關閉"), "between the two");
  // What is given in its place stands there instead.
  assert.ok(!drawn(members.get("Wim"), { stop: html`<i>x</i>` }).includes("person-head-stop"));
  // Without the switch: nobody has it, and the head of someone at work is to the letter the head with the button taken out.
  const with_ = drawn(members.get("Wim")), at = MOVED.indexOf("stop");
  MOVED.splice(at, 1);
  try {
    for (const m of members.values()) assert.doesNotMatch(drawn(m), /停止|person-head-stop/);
    assert.equal(drawn(members.get("Wim")), with_.replace(STOP_BTN, ""));
  } finally { MOVED.splice(at, 0, "stop"); }
  // A phone: its word goes and the button keeps its name and a finger's size (the head's buttons all have it).
  assert.match(CSS, /@media \(max-width: 760px\) \{\n(?:  .*\n)*  \.person-head \.btns \.btn \.person-head-stop-i \+ span \{ display: none; \}\n/);
});

test("停止 asks the office once, POST /api/interrupt { employeeId }; done, 請 X 停下來了; not done, why in the user's words by what the office answered, and nothing is sent again", async () => {
  assert.equal(stopped("Sora"), "請 Sora 停下來了");
  assert.deepEqual([STOP_WAIT, STOP_SHOWN], [20_000, 6_000]);
  assert.equal(whyNotStopped(0), "連不到 Atrium，沒有請他停下來。連上後再按一次。");
  assert.equal(whyNotStopped(-1), "Atrium 20 秒沒有回應，沒有請他停下來。可以再按一次。");
  assert.equal(whyNotStopped(401), "這個瀏覽器還沒有登入，沒有請他停下來。到舊畫面登入後再按一次。");
  assert.equal(whyNotStopped(404, "unknown employee x"), "辦公室沒有收下（unknown employee x），沒有請他停下來。可以再按一次。");
  assert.equal(whyNotStopped(500), "辦公室沒有收下（回了 500），沒有請他停下來。可以再按一次。");
  for (const s of SAMPLES) assert.ok(whyNotStopped(400, s).includes(s.slice(0, 300)), "what the office said is text, as it said it");
  const win = (answer: () => unknown) => { const calls: any[] = []; return { calls, fetch: async (path: string, init: any) => { calls.push([path, init.method, init.headers["content-type"], JSON.parse(init.body)]); return answer(); } }; };
  const ok = win(() => ({ ok: true, status: 200, json: async () => ({}) }));
  assert.deepEqual(await askStop("so ra", ok as any), { ok: true });
  assert.deepEqual(ok.calls, [["/api/interrupt", "POST", "application/json", { employeeId: "so ra" }]]);
  const lost = win(() => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(await askStop("sora", lost as any), { ok: false, why: whyNotStopped(0) });
  assert.equal(lost.calls.length, 1, "not sent again by itself");
  const slow = win(() => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); });
  assert.deepEqual(await askStop("sora", slow as any), { ok: false, why: whyNotStopped(-1) });
  const out = win(() => ({ ok: false, status: 401, json: async () => ({ error: "sign in" }) }));
  assert.deepEqual(await askStop("sora", out as any), { ok: false, why: whyNotStopped(401) });
  const no = win(() => ({ ok: false, status: 404, json: async () => ({ error: "unknown employee sora" }) }));
  assert.deepEqual(await askStop("sora", no as any), { ok: false, why: whyNotStopped(404, "unknown employee sora") });
  const odd = win(() => ({ ok: false, status: 502, json: async () => { throw new Error("not JSON"); } }));
  assert.deepEqual(await askStop("sora", odd as any), { ok: false, why: whyNotStopped(502) });
  // It does not ask first (the old page does not either), and holds to the pages' rules.
  const code = readFileSync(new URL("../src/hub/web/stop.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML|\b(alert|confirm|prompt)\(/);
  assert.match(code, /if \(asking\.current \|\| !id\) return;/, "pressed twice, asked once");
});

// ---- What they are at now, the last thing of their conversation (talk.js Doing) ----
// @ts-ignore a page module, plain JavaScript
import { Doing, DOING, WAITS, ANSWER, DOING_LINES, doingOf, sameDoing } from "../src/hub/web/talk.js";

test("正在做: the last three lines of their terminal since they were last spoken to, as text; 等你 with 到終端機回答; nothing for someone with nothing done", () => {
  assert.deepEqual([DOING, WAITS, ANSWER, DOING_LINES], ["正在做", "等你", "到終端機回答", 3]);
  const sora = { id: "sora", name: "Sora", platform: "claude", state: "working" };
  const screen = (lines: string[]) => ["❯ 數一下箱子", "", ...lines.flatMap((l) => [`⏺ ${l}`, ""])].join("\n");
  // Three at most, the last ones; what was said to them is not among them.
  assert.deepEqual(doingOf(sora, screen(["一", "二", "三", "四"])), { waiting: false, lines: ["二", "三", "四"] });
  assert.deepEqual(doingOf(sora, screen(["一"])), { waiting: false, lines: ["一"] });
  assert.deepEqual(doingOf(sora, screen(["一", "二", "三", "四"])!.replace("⏺ 三", "❯ 再數一次")), { waiting: false, lines: ["四"] });
  assert.deepEqual(doingOf(sora, screen(["一"]))!.lines, nowOf(screen(["一"]), "claude", 3), "the old page's own lines");
  // A colour's code is no word: the line is without it, as in the terminal that is read.
  assert.deepEqual(doingOf(sora, screen([ANSI]))!.lines, nowOf(plain(screen([ANSI])), "claude", 3));
  assert.ok(!doingOf(sora, screen([ANSI]))!.lines.join("").includes(String.fromCharCode(27)));
  // Nothing read yet, or nothing done: nothing is said of someone at work; someone who waits has the button all the same.
  assert.equal(doingOf(sora, null), null);
  assert.equal(doingOf(sora, "❯ 數一下箱子\n"), null);
  assert.deepEqual(doingOf({ ...sora, state: "waiting" }, null), { waiting: true, lines: [] });
  assert.deepEqual(doingOf({ ...sora, state: "waiting" }, screen(["要刪嗎？"])), { waiting: true, lines: ["要刪嗎？"] });
  const block = (doing: object, go: unknown = () => {}) => renderToStaticMarkup(html`<${Doing} name="Sora" doing=${doing} go=${go} />` as any);
  assert.equal(block({ waiting: false, lines: ["二", "三", "四"] }), '<div class="talk-doing" role="status" aria-label="Sora 正在做"><b>正在做</b><div class="talk-doing-line">二</div><div class="talk-doing-line">三</div><div class="talk-doing-line">四</div></div>');
  assert.equal(block({ waiting: true, lines: ["要刪嗎？"] }), '<div class="talk-doing" role="status" aria-label="Sora 等你"><b>等你</b><div class="talk-doing-line">要刪嗎？</div><button type="button" class="btn sm">到終端機回答</button></div>');
  assert.doesNotMatch(block({ waiting: true, lines: [] }, null), /<button/, "no way to the terminal given: no button");
  // The awkward words as the last three lines: to the letter, each one element and no more. (One line of a terminal: a sample of
  // many lines is its lines; the colour's code is not a letter.)
  for (const s of SAMPLES) {
    const lines = doingOf(sora, screen(["前面", ...s.split("\n")]))!.lines, page = block({ waiting: false, lines });
    assert.ok(lines.length >= 1 && lines.length <= 3);
    for (const l of lines) assert.ok(inked(plain(s)).includes(inked(l)) || l === "前面", `a line of the sample itself: ${l.slice(0, 30)}`);
    assert.equal(page, `<div class="talk-doing" role="status" aria-label="Sora 正在做"><b>正在做</b>${lines.map((l: string) => `<div class="talk-doing-line">${esc(l)}</div>`).join("")}</div>`);
    assert.doesNotMatch(page, /<b>粗|<img|<script|<a /);
  }
  // Drawn again only when its words changed.
  const p = { name: "Sora", doing: { waiting: false, lines: ["一", "二"] }, go() {} };
  assert.equal(sameDoing(p, { ...p, doing: { waiting: false, lines: ["一", "二"] }, go() {} }), true);
  assert.equal(sameDoing(p, { ...p, doing: { waiting: false, lines: ["一", "三"] } }), false);
  assert.equal(sameDoing(p, { ...p, doing: { waiting: true, lines: ["一", "二"] } }), false);
  // Read only while it is shown: talk.js asks for the screen of someone who is neither free nor offline, with "person" in MOVED.
  const code = readFileSync(new URL("../src/hub/web/talk.js", import.meta.url), "utf8");
  assert.match(code, /const terms = MOVED\.includes\("person"\) && !!toTerminal, watched = terms && !screen && person\.state !== "idle" && person\.state !== "offline";/);
  assert.match(code, /useScreen\(person\.id, watched\)/);
  assert.doesNotMatch(code, /innerHTML|dangerouslySetInnerHTML/);
  // Only rules that begin with talk-doing were added for it, before 回報.
  const from = CSS.indexOf("/* What they are at now, the last thing of their conversation (talk.js Doing)"), mine = CSS.slice(from, CSS.indexOf("\n/* ", from + 1));
  assert.ok(from > 0 && from < CSS.indexOf("/* 回報 (reports.js)") && mine.length > 100);
  for (const rule of mine.split("\n").filter((l: string) => /\{/.test(l) && !/^@media|^\/\*/.test(l))) for (const sel of rule.split(/\}\s*/).filter(Boolean)) assert.match(sel.trim(), /^\.talk-doing/, sel);
});

test("why a live line ended before it was live: the reading of their screen asked once and its answer said in the words of the terminal only read; nothing known where the screen can be read; in the panel it is a line under the row, with the way to sign in when that is why", async () => {
  const { whyEnded, NO_OFFICE } = await import("../src/hub/web/term.js");
  const ask = async (answer: { status: number; body?: object } | Error) => { const win = fakeWin(() => answer), said = await whyEnded(win, "so ra"); assert.deepEqual(win.asked, ["/api/screen/so%20ra"], "asked once, by the person's id"); assert.equal(win.timers.length, 0, "and never again by itself"); return said; };
  assert.deepEqual(await ask({ status: 200, body: { none: "this agent has no terminal to show" } }), { why: "這個人沒有終端機可以看", signIn: false });
  assert.deepEqual(await ask({ status: 401 }), { why: "這個瀏覽器還沒有登入，讀不到終端機。", signIn: true });
  assert.deepEqual(await ask({ status: 404 }), { why: "這個人已經不在辦公室了", signIn: false });
  assert.deepEqual(await ask(new Error("fetch failed")), { why: "連不到辦公室", signIn: false });
  assert.equal(NO_OFFICE, "連不到辦公室");
  assert.deepEqual(await ask({ status: 500 }), { why: "Atrium 回了 500", signIn: false });
  assert.deepEqual(await ask({ status: 200, body: { none: "<b>壞掉</b>" } }), { why: "讀不到終端機：<b>壞掉</b>", signIn: false }, "another reason, as it is");
  assert.deepEqual(await ask({ status: 200, body: {} }), { why: "讀不到終端機", signIn: false });
  assert.equal(await ask({ status: 200, body: { text: "$ ls" } }), null, "the screen can be read: nothing is known of why");
});
