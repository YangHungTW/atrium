// A long conversation: which requests are drawn, which answers are not read, and what each piece is
// drawn from. The rules are the page's own, taken out of it as it is served; and the hub's side of
// what was read: its notes are kept up to a number, and what is older than they reach stays read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Hub, READ_KEPT } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions, Task } from "../src/core/types.ts";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
/** A function of the page, as it is written there: on one line, or down to its closing brace. */
const fn = (name: string) => (page.match(new RegExp(`^function ${name}\\(.*\\}$`, "m")) ?? page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m")))?.[0] ?? assert.fail(`${name} is in the page`);
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);

type T = { id: string; createdAt: number; updatedAt: number; status: string; createdBy: string; forTask?: string; assigneeRole?: string; assigneeName?: string; assigneeId?: string; title: string; body: string; summary?: string; attachments?: { id: string }[] };
type Piece = { key: string; v: string; at: number; fresh: string | null; ended?: boolean; make(): unknown };
const made: string[] = [];
const rules = new Function("I18N", "from", "clock", "h", "workingPiece", "answerPiece", "askedPiece",
  `${line("const OWN = ")}\n${line("const going = ")}\n${line("const CHAT_STEP = ")}\n${["drawn", "kinOf", "answersIn", "isRead", "unreadOf", "firstFresh", "pieces", "newsSince", "lineAt", "keeps", "shownFor", "jumps", "foldsAtFirst"].map(fn).join("\n")}; return { CHAT_STEP, drawn, kinOf, answersIn, isRead, unreadOf, firstFresh, pieces, newsSince, lineAt, keeps, shownFor, jumps, foldsAtFirst };`)(
  { lang: "en" }, (t: T) => t.assigneeName ?? "someone", (ms: number) => "at" + ms, () => "passed", (t: T) => { made.push("working:" + t.id); return "w"; }, (t: T) => { made.push("answer:" + t.id); return "a"; }, (t: T) => { made.push("asked:" + t.id); return "q"; },
) as {
  CHAT_STEP: number; drawn(asked: T[], shown: number): T[]; kinOf(tasks: T[]): Map<string, T[]>; answersIn(t: T, kin: Map<string, T[]>): T[];
  isRead(t: T, read: Set<string>, before: number): boolean; unreadOf(asked: T[], kin: Map<string, T[]>, read: Set<string>, before: number): T[];
  firstFresh(items: Piece[]): string | null; pieces(list: T[], kin: Map<string, T[]>, fresh: Set<string>): Piece[];
  newsSince(items: Piece[], at: number): number; lineAt(items: Piece[], was: string | null): string | null; keeps(asked: T[], shown: number, first: string | null): number;
  shownFor(asked: T[], kin: Map<string, T[]>, id: string): number; foldsAtFirst(height: number, view: number, read: boolean, last: boolean): boolean;
  jumps(unread: number, drawn: number, first: Box | null, view: Box, atEnd: boolean): { up: boolean; down: boolean };
};
type Box = { top: number; bottom: number };
const ask = (n: number, over: Partial<T> = {}): T => ({ id: "t" + n, createdAt: n * 1000, updatedAt: n * 1000 + 500, status: "done", createdBy: "user", assigneeRole: "desk", assigneeName: "Desk", title: "ask " + n, body: "# Request from the user\nplease " + n, summary: "answer " + n, ...over });

test("only the newest requests are drawn at first, the oldest of them at the top; going up draws the ones before", () => {
  const asked = Array.from({ length: 40 }, (_, i) => ask(40 - i)); // newest first, as the page has them
  assert.equal(rules.CHAT_STEP, 15);
  assert.deepEqual(rules.drawn(asked, 15).map((t) => t.id), Array.from({ length: 15 }, (_, i) => "t" + (26 + i)));
  assert.deepEqual(rules.drawn(asked, 30).map((t) => t.id).slice(0, 2), ["t11", "t12"]);
  assert.equal(rules.drawn(asked, 45).length, 40);
  assert.equal(rules.drawn(asked, 45)[0].id, "t1");
  assert.deepEqual(rules.drawn([], 15), []);
  assert.equal(asked[0].id, "t40", "what it was given is as it was");
});

test("what followed from a request is found by the request, oldest first; its answers are its own and the managers' later ones", () => {
  const tasks = [ask(1), ask(2),
    ask(5, { id: "w1", forTask: "t1", createdBy: "hub", assigneeRole: "worker" }), ask(3, { id: "m1", forTask: "t1", createdBy: "hub", assigneeRole: "manager" }),
    ask(4, { id: "x1", forTask: "t1", createdBy: "hub", assigneeRole: "manager", status: "cancelled" }), ask(6, { id: "m2", forTask: "t2", createdBy: "hub", assigneeRole: "manager", status: "running" })];
  const kin = rules.kinOf(tasks);
  assert.deepEqual(kin.get("t1")!.map((t) => t.id), ["m1", "w1"], "by the time they came; what was cancelled is not there");
  assert.deepEqual(kin.get("t2")!.map((t) => t.id), ["m2"]);
  assert.equal(kin.get("t3"), undefined);
  assert.deepEqual(rules.answersIn(tasks[0], kin).map((t) => t.id), ["t1", "m1"], "a worker's report is not an answer to the user");
  assert.deepEqual(rules.answersIn(ask(9), kin).map((t) => t.id), ["t9"]);
});

test("not read: an answer that has ended, was not seen, and is from after what the hub holds for read", () => {
  const asked = [ask(3), ask(2, { status: "failed" }), ask(1), ask(4, { status: "running" })];
  const kin = rules.kinOf([...asked, ask(5, { id: "m1", forTask: "t1", createdBy: "hub", assigneeRole: "manager" })]);
  const ids = (read: string[], before = 0) => rules.unreadOf(asked, kin, new Set(read), before).map((t) => t.id);
  assert.deepEqual(ids([]), ["t3", "t2", "t1", "m1"], "what is still at work is not an answer yet");
  assert.deepEqual(ids(["t3", "m1"]), ["t2", "t1"]);
  // The hub dropped its oldest notes: everything that had ended by then is read, noted or not.
  assert.deepEqual(ids([], 2500), ["t3", "m1"]);
  assert.deepEqual(ids([], 3500), ["m1"], "up to and with that time");
  assert.deepEqual(ids(["m1"], 3500), []);
  assert.equal(rules.isRead(ask(7), new Set(), 0), false);
  assert.equal(rules.isRead(ask(7), new Set(["t7"]), 0), true);
  assert.equal(rules.isRead(ask(7), new Set(), 7500), true);
  assert.equal(rules.isRead(ask(7), new Set(), 7499), false);
});

test("the pieces of the conversation stand by their own times, each under its key, and say what they are drawn from", () => {
  const t1 = ask(1), t2 = ask(2, { status: "running", summary: "" }), late = ask(9, { id: "m1", forTask: "t1", createdBy: "hub", assigneeRole: "manager", title: "back" });
  const worker = ask(3, { id: "w1", forTask: "t1", createdBy: "hub", assigneeRole: "worker", assigneeName: "Kai", status: "running" });
  const kin = rules.kinOf([t1, t2, late, worker]);
  const items = rules.pieces([t1, t2], kin, new Set(["t1", "m1"]));
  assert.deepEqual(items.map((i) => i.key), ["q:t1", "a:t1", "q:t2", "p:w1", "a:m1", "a:t2", "w:w1"], "the answer that came later stands after the later request; who is at work stands last");
  assert.equal(new Set(items.map((i) => i.key)).size, items.length, "no key twice");
  assert.deepEqual(items.map((i) => i.fresh), [null, "t1", null, null, "m1", null, null]);
  assert.equal(rules.firstFresh(items), "a:t1");
  assert.equal(rules.firstFresh(rules.pieces([t1, t2], kin, new Set())), null);
  assert.equal(made.length, 0, "nothing is drawn until a piece is asked for");
  for (const i of items) i.make();
  assert.deepEqual(made, ["asked:t1", "answer:t1", "asked:t2", "answer:m1", "working:t2", "working:w1"]);

  // Whether an answer is read is not part of what it is drawn from: reading it draws nothing again.
  const v = (list: Piece[]) => Object.fromEntries(list.map((i) => [i.key, i.v]));
  assert.deepEqual(v(rules.pieces([t1, t2], kin, new Set())), v(items));
  // What it is drawn from: its words, its time, its state, who it is from, the request it was passed on with.
  const changed = (over: Partial<T>, key: string) => v(rules.pieces([{ ...t1, ...over }, t2], kin, new Set()))[key] !== v(items)[key];
  assert.ok(changed({ summary: "another answer" }, "a:t1"));
  assert.ok(changed({ updatedAt: 1501 }, "a:t1"));
  assert.ok(changed({ status: "failed" }, "a:t1"));
  assert.ok(changed({ assigneeName: "Front" }, "a:t1"));
  assert.ok(changed({ attachments: [{ id: "f1" }] }, "q:t1"));
  assert.ok(!changed({ summary: "another answer" }, "q:t1"), "the request is not drawn again for its answer");
  assert.ok(!changed({ summary: "another answer" }, "a:t2"));
  // An answer that comes where someone was at work takes that piece's place: the same key.
  const done = rules.pieces([t1, { ...t2, status: "done", summary: "there" }], kin, new Set());
  assert.ok(done.some((i) => i.key === "a:t2") && v(done)["a:t2"] !== v(items)["a:t2"]);
});

// ---- to the first answer not read, to the end, and long answers folded -----------------------
test("the line stands above the first answer not read, stays there while the user reads on, and goes up for an earlier one", () => {
  const kin = rules.kinOf([]), list = [ask(1), ask(2), ask(3), ask(4)];
  const items = (fresh: string[]) => rules.pieces(list, kin, new Set(fresh));
  assert.equal(rules.lineAt(items([]), null), null, "all read: no line");
  assert.equal(rules.lineAt(items([]), "a:t2"), null, "and the one there was goes");
  assert.equal(rules.lineAt(items(["t2", "t3", "t4"]), null), "a:t2");
  // The user reads t2: the line does not wander down to t3.
  assert.equal(rules.lineAt(items(["t3", "t4"]), "a:t2"), "a:t2");
  assert.equal(rules.lineAt(items(["t4"]), "a:t2"), "a:t2");
  // An earlier one that is not read comes to be drawn above: the line goes up to it.
  assert.equal(rules.lineAt(items(["t1", "t3"]), "a:t2"), "a:t1");
  // The piece it stood above is not drawn any more: it stands above the first not read.
  assert.equal(rules.lineAt(rules.pieces([ask(3), ask(4)], kin, new Set(["t4"])), "a:t2"), "a:t4");
  assert.match(page, /unreadLine = lineAt\(items, unreadLine\);\n  if \(unreadLine\) items\.splice\(items\.findIndex\(\(i\) => i\.key === unreadLine\), 0, \{ key: "unread",/);
});

test("the way up is offered while the first answer not read is out of sight, the way down while the conversation is not at its end", () => {
  const view = { top: 100, bottom: 800 };
  assert.deepEqual(rules.jumps(0, 0, null, view, true), { up: false, down: false }, "all read, at the end: neither");
  assert.deepEqual(rules.jumps(0, 0, null, view, false), { up: false, down: true });
  // Not read, and the first of them above what is seen, below it, or not drawn yet.
  assert.deepEqual(rules.jumps(3, 3, { top: -900, bottom: -100 }, view, true), { up: true, down: false });
  assert.deepEqual(rules.jumps(3, 3, { top: 900, bottom: 1500 }, view, false), { up: true, down: true });
  assert.deepEqual(rules.jumps(30, 15, { top: 300, bottom: 500 }, view, true), { up: true, down: false }, "fifteen more are not drawn: the first is one of those");
  assert.deepEqual(rules.jumps(3, 0, null, view, true), { up: true, down: false });
  // In sight, also when only a part of it is: no way up is needed.
  assert.deepEqual(rules.jumps(3, 3, { top: 300, bottom: 500 }, view, true), { up: false, down: false });
  assert.deepEqual(rules.jumps(3, 3, { top: -50, bottom: 150 }, view, false), { up: false, down: true });
  assert.deepEqual(rules.jumps(3, 3, { top: 790, bottom: 1900 }, view, false), { up: false, down: true });
  assert.deepEqual(rules.jumps(3, 3, { top: 0, bottom: 100 }, view, true), { up: true, down: false }, "ending at the upper edge is out of sight");
});

test("the way up draws as many requests as it takes to reach the first answer not read; a new request does not push the oldest drawn off the page", () => {
  const asked = Array.from({ length: 40 }, (_, i) => ask(40 - i)); // newest first
  const kin = rules.kinOf([...asked, ask(50, { id: "m7", forTask: "t7", createdBy: "hub", assigneeRole: "manager" })]);
  assert.equal(rules.shownFor(asked, kin, "t40"), 1);
  assert.equal(rules.shownFor(asked, kin, "t10"), 31);
  assert.equal(rules.shownFor(asked, kin, "m7"), 34, "a manager's later answer is reached by its request");
  assert.equal(rules.shownFor(asked, kin, "nothing"), 0);
  // Fifteen are drawn, the oldest of them t26. Two more requests come: seventeen are drawn, t26 still the oldest.
  assert.equal(rules.keeps(asked, 15, "t26"), 15);
  const more = [ask(42), ask(41), ...asked];
  assert.equal(rules.keeps(more, 15, "t26"), 17);
  assert.equal(rules.drawn(more, rules.keeps(more, 15, "t26"))[0].id, "t26");
  assert.equal(rules.keeps(more, 15, null), 15, "nothing drawn before: as many as were asked for");
  assert.equal(rules.keeps(more, 15, "gone"), 15);
  assert.equal(rules.keeps(asked, 30, "t26"), 30, "never fewer than are drawn");
});

test("away from the end, the answers that came since are counted; an answer still at work is none", () => {
  const kin = rules.kinOf([]), items = rules.pieces([ask(1), ask(2), ask(3, { status: "running", summary: "" })], kin, new Set(["t2"]));
  assert.deepEqual(items.filter((i) => i.ended).map((i) => i.key), ["a:t1", "a:t2"]);
  assert.equal(rules.newsSince(items, 0), 2);
  assert.equal(rules.newsSince(items, 1500), 1, "what was there when the user was last at the end is not new");
  assert.equal(rules.newsSince(items, 2500), 0);
  assert.match(page, /if \(chatAt\.bottom \|\| !chatSeenTo\) chatSeenTo = Math\.max\(0, \.\.\.items\.filter\(\(i\) => i\.ended\)\.map\(\(i\) => i\.at\)\);/);
});

test("folded the first time it is drawn: a long answer that was read and is not the last; decided once", () => {
  const view = 686;
  assert.equal(rules.foldsAtFirst(2400, view, true, false), true);
  assert.equal(rules.foldsAtFirst(2400, view, false, false), false, "not read: all of it, so that it can be read");
  assert.equal(rules.foldsAtFirst(2400, view, true, true), false, "the last one is what the user came for");
  assert.equal(rules.foldsAtFirst(686, view, true, false), false, "as high as the conversation is: not folded");
  assert.equal(rules.foldsAtFirst(687, view, true, false), true);
  assert.equal(rules.foldsAtFirst(300, view, true, false), false);
  assert.equal(rules.foldsAtFirst(2400, 0, true, false), false, "not on the screen: not decided yet");
  // Decided once and kept by the piece's key: not folded under the eyes of who has just read it, and open still after a new drawing.
  assert.match(fn("foldLong"), /if \(!folds\.has\(item\.key\)\) \{/);
  assert.match(fn("foldLong"), /if \(!view\) return;/);
  assert.match(fn("refold"), /state\.folded = !state\.folded; state\.opened = true;/);
});

test("an answer that was in view before the user was taken elsewhere by a button is not read by that", () => {
  // The rule of before stands (in view, and a moment later it is read); a leap in between calls it off.
  const seeing = fn("seeing");
  assert.match(seeing, /const leap = leaps;/);
  assert.match(seeing, /if \(document\.hidden \|\| leap !== leaps\) return;/);
  assert.match(seeing, /\}, 2500\);/);
  assert.match(fn("toUnread"), /chatAt\.bottom = false; leaps\+\+;/);
  assert.match(fn("toEnd"), /chatAt\.bottom = true; leaps\+\+;/);
});

test("the two ways are buttons of their own place, kept up without drawing anything else, and said in the user's language", () => {
  // A place of no height under the conversation, inside the card: not fixed to the screen, so it goes up with the box and the files.
  assert.match(page, /h\("div", \{ class: "jump", id: "jump" \}\),/);
  assert.match(page, /^#chat > \.jump \{ position: relative; height: 0; margin: 0; pointer-events: none; \}/m);
  assert.match(page, /^\.jump > div \{ position: absolute; right: 8px; bottom: 8px;/m);
  assert.match(page, /^\.jump button \{[^}]*min-width: 44px; height: 44px; min-height: 44px;/m);
  assert.doesNotMatch(page.match(/^\.jump[^\n]*$/gm)!.join("\n"), /position: fixed/);
  // It stays over a drawing of the page, with the conversation.
  assert.match(page, /thread && next \? \[\[thread, next\], \.\.\.\(jump && nextJump \? \[\[jump, nextJump\]\] : \[\]\)\] : \[\]/);
  const show = fn("showJumps");
  assert.doesNotMatch(show, /paint\(|mend\(|replaceChildren|scrollTop/, "only the buttons are touched");
  assert.match(show, /if \(button\.hidden === shown\) button\.hidden = !shown;/);
  assert.match(show, /button\.setAttribute\("aria-label", label\)/);
  assert.match(show, /mark\(UP\)[\s\S]*mark\(DOWN\)/, "drawn in lines, as the mark to send is");
  // Going up does not read what is passed; the toast keeps off them too.
  assert.doesNotMatch(fn("toUnread"), /markRead/);
  assert.match(page, /querySelectorAll\("\.composer, \.tray, \.jump button"\)/);
  const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Not read from here"), "以下是未讀");
  assert.equal(I18N.tr("12 not read: to the first of them"), "12 則未讀：跳到最早的一則");
  assert.equal(I18N.tr("To the end"), "回到最新");
  assert.equal(I18N.tr("To the end: 3 new"), "回到最新：有 3 則新回覆");
  assert.equal(I18N.tr("Show all of it"), "展開");
  assert.equal(I18N.tr("Show less"), "收合");
});

class Fake implements AgentAdapter {
  platform: Platform; events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) {} async prompt(_t: string) {} async interrupt() {} answer(_i: string, _d: Decision) {} async stop() {}
}
const hubOn = (store: Store) => new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
const ended = (id: string, updatedAt: number): Task => ({ id, title: id, body: "", assigneeId: "nobody", status: "done", createdBy: "user", cwd: "/", createdAt: updatedAt - 10, updatedAt } as Task);

test("the hub keeps so many notes of what was read; what a dropped note was about, and all that ended before it, stays read", () => {
  const store = new Store(":memory:");
  for (const [id, at] of [["old-1", 1000], ["old-2", 2000], ["old-3", 3000]] as const) store.saveTask(ended(id, at));
  const hub = hubOn(store);
  assert.deepEqual(hub.read, ["old-1", "old-2", "old-3"], "the first time, all that has ended counts as read");
  assert.equal(hub.readBefore, 0, "every note is kept: nothing needs to be held for read without one");
  store.saveTask(ended("late", 9000));

  // The user reads on, until there are more notes than are kept.
  const more = Array.from({ length: READ_KEPT - 1 }, (_, i) => "n" + i);
  for (let i = 0; i < more.length; i += 1000) hub.markRead(more.slice(i, i + 1000));
  assert.equal(hub.read.length, READ_KEPT);
  assert.deepEqual(hub.read.slice(0, 2), ["old-3", "n0"], "the two oldest notes were dropped");
  assert.equal(hub.readBefore, 2000, "what they were about ended by then: all of that is read");
  hub.markRead(["x1", "x2"]);
  assert.equal(hub.read.length, READ_KEPT);
  assert.equal(hub.read.includes("old-3"), false);
  assert.equal(hub.readBefore, 3000);
  hub.markRead(["x1"]);
  assert.equal(hub.readBefore, 3000, "nothing new, nothing moves");

  // The page asks the same of each answer: none of the old ones is new again, the one that came later still is.
  const tasks = store.listTasks() as unknown as T[], read = new Set(hub.read);
  assert.deepEqual(tasks.filter((t) => !rules.isRead(t, read, hub.readBefore)).map((t) => t.id), ["late"]);
  assert.deepEqual(tasks.filter((t) => !rules.isRead(t, read, 0)).map((t) => t.id).sort(), ["late", "old-1", "old-2", "old-3"], "without it they would all be new again");
  // And it holds over a restart.
  const again = hubOn(store);
  assert.equal(again.readBefore, 3000);
  assert.equal(again.read.length, READ_KEPT);
});

test("a hub that starts with more ended tasks than it keeps notes of holds the older ones for read", () => {
  const store = new Store(":memory:");
  for (let i = 0; i < READ_KEPT + 2; i++) store.saveTask(ended("t" + String(i).padStart(5, "0"), 1000 + i));
  const hub = hubOn(store);
  assert.equal(hub.read.length, READ_KEPT);
  const tasks = store.listTasks() as unknown as T[], read = new Set(hub.read);
  assert.ok(hub.readBefore > 0);
  assert.deepEqual(tasks.filter((t) => !rules.isRead(t, read, hub.readBefore)), []);
});

test("the page is told both, and asks both of every answer", () => {
  const server = readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8");
  assert.match(server, /json\(res, 200, \{ read: hub\.read, before: hub\.readBefore \}\)/);
  assert.match(server, /json\(res, 200, \{ read: hub\.markRead\(body\.ids\), before: hub\.readBefore \}\)/);
  assert.match(page, /read: read\.read, readBefore: read\.before \|\| 0,/);
  assert.match(page, /unreadOf\(askedOf\("user"\), kin\(\), readIds, D\.readBefore\)/);
  assert.match(page, /!isRead\(t, readIds, D\.readBefore\)/);
  // The office's state, large and mostly the same, is only made into things and drawn from when its text is another.
  assert.match(page, /if \(r\.ok && text === stateText\) return stateWas;/);
  assert.match(page, /api\("\/api\/needs"\), stateNow\(\), api\("\/api\/settings"\)/);
  // What is worked out from what the hub sent is worked out once per sending: not for every piece again.
  assert.match(page, /function askedOf\(by\) \{ return once\("asked:" \+ by \+ ":" \+ inside, \(\) => askedNow\(by\)\); \}/);
  assert.match(page, /const kin = \(\) => once\("kin", \(\) => kinOf\(D\.state\.tasks\)\);/);
});
