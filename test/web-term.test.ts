// A person's terminal and the head of their panel on /app2, worked out and not drawn (src/hub/web/term-model.js):
// the keys under the live terminal and their bytes (the nine the old page has, to the byte, read from app.html itself),
// what a locked Ctrl or Alt does to what is typed next, how bytes are packed for the office, what is said of the
// connection, which view a panel opens in, what the head says of ten people, and the screen made to be read with the
// awkward words kept to the letter. Nothing is drawn here and no browser is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
import { onTheFloor } from "../src/hub/web/place.js";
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
