// A long conversation: which requests are drawn, which answers are not read, and what each piece is
// drawn from. The rules are the page's own, taken out of it as it is served; and the hub's side of
// what was read: its notes are kept up to a number, and what is older than they reach stays read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Hub, READ_KEPT } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, ReplyTo, StartOptions, Task } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
/** A function of the page, as it is written there: on one line, or down to its closing brace. */
const fn = (name: string) => (page.match(new RegExp(`^function ${name}\\(.*\\}$`, "m")) ?? page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m")))?.[0] ?? assert.fail(`${name} is in the page`);
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);

type T = { id: string; createdAt: number; updatedAt: number; status: string; createdBy: string; forTask?: string; assigneeRole?: string; assigneeName?: string; assigneeId?: string; title: string; body: string; summary?: string; attachments?: { id: string }[] };
type Piece = { key: string; v: string; at: number; fresh: string | null; ended?: boolean; make(): unknown };
const made: string[] = [];
const rules = new Function("I18N", "from", "clock", "h", "workingPiece", "answerPiece", "askedPiece",
  `${line("const OWN = ")}\n${line("const going = ")}\n${line("const CHAT_STEP = ")}\n${["drawn", "kinOf", "answersIn", "isRead", "unreadOf", "firstFresh", "pieces", "newsSince", "lineAt", "keeps", "shownFor", "jumps", "foldsAtFirst", "heldBy", "drift", "byHand"].map(fn).join("\n")}; return { CHAT_STEP, drawn, kinOf, answersIn, isRead, unreadOf, firstFresh, pieces, newsSince, lineAt, keeps, shownFor, jumps, foldsAtFirst, heldBy, drift, byHand };`)(
  { lang: "en" }, (t: T) => t.assigneeName ?? "someone", (ms: number) => "at" + ms, () => "passed", (t: T) => { made.push("working:" + t.id); return "w"; }, (t: T) => { made.push("answer:" + t.id); return "a"; }, (t: T) => { made.push("asked:" + t.id); return "q"; },
) as {
  CHAT_STEP: number; drawn(asked: T[], shown: number): T[]; kinOf(tasks: T[]): Map<string, T[]>; answersIn(t: T, kin: Map<string, T[]>): T[];
  isRead(t: T, read: Set<string>, before: number): boolean; unreadOf(asked: T[], kin: Map<string, T[]>, read: Set<string>, before: number): T[];
  firstFresh(items: Piece[]): string | null; pieces(list: T[], kin: Map<string, T[]>, fresh: Set<string>): Piece[];
  newsSince(items: Piece[], at: number): number; lineAt(items: Piece[], was: string | null): string | null; keeps(asked: T[], shown: number, first: string | null): number;
  shownFor(asked: T[], kin: Map<string, T[]>, id: string): number; foldsAtFirst(height: number, view: number, read: boolean, last: boolean): boolean;
  jumps(unread: number, drawn: number, first: Box | null, view: Box, atEnd: boolean): { up: boolean; down: boolean };
  heldBy(list: { key: string; top: number; bottom: number }[], top: number): { key: string; y: number } | null; drift(y: number, now: number): number; byHand(at: number, hand: number): boolean;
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
  assert.match(page, /querySelectorAll\("\.composer, \.tray, \.quote, \.jump button"\)/);
  const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Not read from here"), "以下是未讀");
  assert.equal(I18N.tr("12 not read: to the first of them"), "12 則未讀：跳到最早的一則");
  assert.equal(I18N.tr("To the end"), "回到最新");
  assert.equal(I18N.tr("To the end: 3 new"), "回到最新：有 3 則新回覆");
  assert.equal(I18N.tr("Show all of it"), "展開");
  assert.equal(I18N.tr("Show less"), "收合");
});

// ---- where the conversation is looked at stays where it is ------------------------------------
test("the place is held by the first request or answer in sight, never by the way further up or the line of what is not read", () => {
  const top = 100, at = (key: string, y: number, h: number) => ({ key, top: y, bottom: y + h });
  // As it was found: at the top of what is drawn, a request, the line, then its answer that is not read.
  const found = [at("more", 60, 30), at("q:t55", 108, 58), at("unread", 166, 0), at("a:t55", 174, 1100), at("q:t56", 1282, 58)];
  assert.deepEqual(rules.heldBy(found, top), { key: "q:t55", y: 108 });
  assert.deepEqual(rules.heldBy([at("more", 101, 30), at("unread", 139, 0), at("a:t3", 139, 400)], top), { key: "a:t3", y: 139 }, "neither of the two holds it, though both are in sight above");
  assert.deepEqual(rules.heldBy([at("q:t1", -500, 58), at("a:t1", -434, 534), at("a:t2", 108, 300)], top), { key: "a:t2", y: 108 }, "one that ends at the upper edge is out of sight");
  assert.deepEqual(rules.heldBy([at("q:t1", -500, 58), at("a:t1", -434, 540)], top), { key: "a:t1", y: -434 }, "the one that reaches down into sight, by its top above");
  assert.equal(rules.heldBy([at("more", 110, 30), at("none", 150, 20)], top), null);
  assert.equal(rules.heldBy([], top), null);
  // What it takes to put it back: as far as it went, and nothing for less than a pixel (writing the place stops a finger that is moving it).
  assert.equal(rules.drift(108, 108), 0);
  assert.equal(rules.drift(108, 108.4), 0);
  assert.equal(rules.drift(108, 82), -26);
  assert.equal(rules.drift(108, 1408), 1300);
  assert.match(fn("settleChat"), /const by = drift\(place\.y, piece\.getBoundingClientRect\(\)\.top\);\n  if \(by\) el\.scrollTop \+= by;/);
  assert.match(fn("chatPlace"), /return heldBy\(/);
});

test("the line where what is not read begins takes no room: when it comes, goes up or goes, nothing moves by it", () => {
  const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>:+*]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(selector);
  const line = rule(".unreadline"), gap = /gap: (\d+)px/.exec(rule(".thread"))?.[1];
  assert.match(line, /height: 0;/);
  assert.equal(gap, "8");
  assert.match(line, new RegExp(`margin-top: -${gap}px;`), "it takes back the gap a piece of no height would add");
  assert.match(line, /flex: none;/);
  assert.match(line, /position: relative;/);
  // The rule and the words are drawn over the gap and beside the author's name, out of the flow.
  assert.match(rule(".unreadline::before"), /position: absolute;/);
  assert.match(rule(".unreadline > span"), /position: absolute; right: 0;/);
  assert.match(page, /h\("div", \{ class: "unreadline" \}, h\("span", \{\}, "Not read from here"\)\)/);
});

test("the words of that line lie on no letter: the corner they stand in is kept free in every answer", () => {
  const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>:+*()]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(selector);
  // The words are out of the flow, at the right (so that they take no room); what could run under them must stop short of them.
  const words = rule(".unreadline > span");
  assert.match(words, /position: absolute; right: 0;/);
  assert.match(words, /white-space: nowrap/);
  // The line of who answered is never wider than the conversation less the words, in every answer, and breaks there even without a space.
  const who = rule(".msg .who");
  assert.match(who, /max-width: calc\(100cqw - var\(--unread-w\) - 12px\);/);
  assert.match(who, /overflow-wrap: anywhere;/);
  assert.match(page, /^\.thread \{ container-type: inline-size; \}$/m, "the width that is meant is the conversation's");
  assert.doesNotMatch(page, /\.unreadline \+ [^{]*\.who|\.msg\.fresh \.who \{|\.msg\[data-fresh\] \.who/, "not only the answer under the line: then it would be laid out anew when the line comes, and what is under it would move");
  // The room kept is that of the words in the language they are in, and more for the longer English ones.
  const zh = Number(/--unread-w: (\d+)px/.exec(rule(":root:lang(zh-TW)"))?.[1]), en = Number(/^:root \{ --unread-w: (\d+)px; \}$/m.exec(page)?.[1]);
  const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  // Twelve pixels a letter of Chinese at this size, and the eight the words are set off by.
  assert.ok(zh >= I18N.tr("Not read from here").length * 12 + 8, `${zh}px for ${I18N.tr("Not read from here")}`);
  assert.ok(en >= "Not read from here".length * 6.5 + 8, `${en}px for the English words`);
  assert.match(page, /document\.documentElement\.lang = I18N\.lang;/, "the page says which language it is in");
});

test("the page is drawn at once after the user did something; only a hand on the conversation holds a drawing up", () => {
  // What the user sent is answered by the drawing: it does not wait.
  assert.match(page, /finally \{ busy = false; painted = ""; await load\(true\); \}/);
  assert.match(page, /function unhurried\(now\) \{\n  if \(!now && Date\.now\(\) - moved < 150 && waited < 8\)/);
  // The page scrolls the conversation by itself too (to its end, when the files beside the box are sent): that is no hand.
  assert.match(fn("scrolled"), /if \(byHand\(Date\.now\(\), handled\)\) moved = Date\.now\(\);/);
  assert.equal(rules.byHand(10_000, 9_990), true);
  assert.equal(rules.byHand(10_000, 7_500), true, "a flick goes on by itself for a while");
  assert.equal(rules.byHand(10_000, 6_000), false);
  assert.equal(rules.byHand(10_000, 0), false, "never touched: every scroll is the page's own");
  assert.match(page, /for \(const type of \["wheel", "touchstart", "touchmove", "pointerdown", "keydown"\]\) document\.addEventListener\(type, \(e\) => \{ if \(e\.target\.closest\?\.\("#thread"\)\) handled = Date\.now\(\); \}, \{ passive: true \}\);/);
  // The two ways do not take the focus from the box when pressed; with Tab they are buttons like any other.
  assert.equal(page.match(/onclick: to(Unread|End), onmousedown: \(e\) => e\.preventDefault\(\) \}/g)?.length, 2);
  assert.doesNotMatch(fn("showJumps"), /tabindex/);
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

// ---- the conversation as a screen of its own ---------------------------------------------------
const styles = (page.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? assert.fail("the page has its styles")).replace(/\/\*[\s\S]*?\*\//g, "");
/** The rules of the block for a phone: what stands in that media query, nested blocks too. */
const phone = (() => {
  const at = styles.indexOf("@media (pointer: coarse) and (max-height: 500px), (max-width: 700px) {");
  assert.ok(at >= 0, "the phone's block holds for a phone lying on its side too");
  let depth = 0, i = styles.indexOf("{", at);
  const from = i + 1;
  for (; i < styles.length; i++) { if (styles[i] === "{") depth++; else if (styles[i] === "}" && --depth === 0) break; }
  return styles.slice(from, i);
})();
const phoneSet = (selector: string) => [...phone.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(/,(?![^(]*\))/).map((s) => s.trim()).includes(selector)).map((m) => m[2].trim()).join(" ");

test("on a phone, held either way, the conversation takes the screen and only it scrolls", () => {
  // The same screens as a terminal that takes the screen: turned on its side the conversation stays.
  assert.ok(page.includes('const PHONE_TERM = "(max-width: 700px), (pointer: coarse) and (max-height: 500px)"'));
  assert.match(page, /narrow = \(\) => matchMedia\(PHONE_TERM\)\.matches;/);
  assert.equal(phoneSet("body.chatview"), "overflow: hidden;", "the page under it does not scroll");
  assert.match(phoneSet("body.chatview #chat"), /height: calc\(var\(--vvh, 100dvh\) - var\(--top, 53px\)\);/, "as high as what is seen, so the box stands on the keyboard");
  assert.match(phoneSet("body.chatview .thread"), /flex: 1 1 0; max-height: none; min-height: 0;/);
  assert.match(phoneSet("body.chatview .composer"), /flex: none;/);
  // From edge to edge, a line above and under it; what is said in a column no wider than 760px, and off a notch.
  assert.match(phoneSet("body.chatview .thread"), /padding: 10px max\(var\(--sr\), calc\(50% - 380px\)\) 10px max\(var\(--sl\), calc\(50% - 380px\)\);/);
  assert.match(phoneSet("body.chatview #chat"), /--sl: max\(12px, env\(safe-area-inset-left\)\);/);
  // Lying on its side with the keyboard up, the line at the top gives its room, and the conversation is as high as what is seen.
  assert.match(phone, /body\.chatview\.keys #top \{ display: none; \}/);
  assert.match(phone, /body\.chatview\.keys #chat \{ height: var\(--vvh, 100dvh\);/);
  // Every button in it on one line, in English too.
  assert.equal(phoneSet("#chat button"), "white-space: nowrap;");
});

test("the box and its buttons are one rounded field; Enter while a word is being composed sends nothing", () => {
  assert.match(styles, /#chat \.composer \{ border: 1px solid var\(--line\); border-radius: 24px;/);
  assert.match(styles, /#chat \.composer:focus-within \{ border-color: var\(--accent\);/, "where one is writing is still seen");
  assert.match(page, /e\.key === "Enter" && !touch && !e\.shiftKey && !e\.isComposing && e\.keyCode !== 229\) \{ e\.preventDefault\(\); send\(\); \}/);
});

test("turned on its side or back, what was read in the middle of the conversation is put back in its middle", () => {
  const midHeld = new Function(`${fn("midHeld")}; return midHeld;`)() as (list: { key: string; top: number; bottom: number }[], mid: number) => { key: string; at: number } | null;
  const at = (key: string, y: number, h: number) => ({ key, top: y, bottom: y + h });
  const list = [at("more", 0, 30), at("q:t1", 40, 60), at("unread", 100, 0), at("a:t1", 108, 400), at("q:t2", 520, 60)];
  assert.deepEqual(midHeld(list, 208), { key: "a:t1", at: 0.25 }, "the piece across the middle, and how far down in it");
  assert.deepEqual(midHeld(list, 70), { key: "q:t1", at: 0.5 });
  assert.equal(midHeld(list, 104)?.key, "q:t1", "in a gap: the nearest piece, never the line of what is not read");
  assert.deepEqual(midHeld(list, 900), { key: "q:t2", at: 1 }, "below everything: the last, at its bottom");
  assert.equal(midHeld([at("more", 0, 30)], 10), null);
  assert.equal(midHeld([], 10), null);
  // It is noted whenever the conversation is moved or mended, and put back when the conversation's size changes; at its end it stays at its end.
  assert.match(fn("scrolled"), /holdChat\(el\);/);
  assert.match(fn("settleChat"), /holdChat\(el\);\n\}$/);
  const observer = page.match(/^const resized = new ResizeObserver\([\s\S]*?^\}\);$/m)?.[0] ?? assert.fail("the conversation is watched for a change of size");
  assert.match(observer, /if \(chatAt\.bottom\) \{ if \(el\.scrollHeight - el\.clientHeight - el\.scrollTop > 1\) el\.scrollTop = el\.scrollHeight; return; \}/);
  assert.match(observer, /drift\(\(view\.top \+ view\.bottom\) \/ 2, r\.top \+ chatHeld\.at \* r\.height\)/);
});

test("the line at the top is measured only while it is shown, and again when the keyboard goes", () => {
  // Hidden (a phone on its side with the keyboard up), its height is nothing: --top keeps what it was.
  const measureTop = fn("measureTop");
  assert.match(measureTop, /if \(!top \|\| !top\.getClientRects\(\)\.length\) return;/);
  const set: [string, string][] = [];
  const doc = (shown: boolean, height: number) => ({ getElementById: () => ({ getClientRects: () => (shown ? [{}] : []), offsetHeight: height }), documentElement: { style: { setProperty: (k: string, v: string) => set.push([k, v]) } } });
  const run = (d: unknown) => new Function("document", `${measureTop}; measureTop();`)(d);
  run(doc(true, 55.5));
  run(doc(false, 0));
  assert.deepEqual(set, [["--top", "55.5px"]], "not written as 0 while it is hidden");
  run(doc(true, 55.5));
  assert.deepEqual(set.at(-1), ["--top", "55.5px"]);
  // Every place that measured it goes through this; the keyboard going (keys) and every change of size (fit) measure it again, as a repaint does.
  assert.equal(page.match(/setProperty\("--top"/g)?.length, 1);
  assert.match(line("const keys = () =>"), /classList\.toggle\("keys", [^;]*\); measureTop\(\); \};$/);
  assert.match(line("const fit = () =>"), /setProperty\("--vvh", [^;]*\); measureTop\(\);/);
  // The toast stands under the header wherever the conversation takes the screen, a phone on its side too.
  assert.match(styles, /@media \(pointer: coarse\) and \(max-height: 500px\), \(max-width: 700px\) \{ #toast \{ bottom: auto; top: calc\(var\(--top, 56px\) \+ 8px\); \} \}/);
});

test("a reply keeps what it quotes: saved and read back the same, and a database from before replies opens without it", () => {
  const replyTo: ReplyTo = { kind: "answer", id: "t-quoted", part: 2, officeId: "o-blog", from: "Rina", at: 1_700_000_000_000, excerpt: "1. 用哪個字體？ 2. 首頁要不要輪播？", text: "1. 用哪個字體？\n2. 首頁要不要輪播？", about: "改版部落格" };
  const task = (id: string, more: Partial<Task> = {}): Task => ({ id, title: "2 A", body: "# Instruction from the user\n2 A", assigneeId: "m", status: "queued", createdBy: "user", cwd: "/p", createdAt: 1, updatedAt: 1, ...more });
  const path = join(tmp(), "atrium.sqlite");
  const store = new Store(path);
  store.saveTask(task("reply", { replyTo }));
  store.saveTask(task("plain"));
  store.close();
  const again = new Store(path);
  const read = again.listTasks();
  assert.deepEqual(read.find((t) => t.id === "reply")?.replyTo, replyTo, "read back as it was saved");
  assert.ok(!("replyTo" in read.find((t) => t.id === "plain")!), "a task that replies to nothing has no replyTo at all");
  again.close();

  // A database made before replies: its tasks table has no such column, and its tasks are not changed.
  const old = join(tmp(), "atrium.sqlite"), db = new DatabaseSync(old);
  db.exec(`CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, body TEXT, assigneeId TEXT, status TEXT, createdBy TEXT, cwd TEXT, summary TEXT, createdAt INTEGER, updatedAt INTEGER, planId TEXT, itemId TEXT, assigneeName TEXT, assigneeRole TEXT, officeId TEXT, quiet INTEGER, forTask TEXT, report TEXT, attachments TEXT)`);
  db.prepare("INSERT INTO tasks (id, title, body, assigneeId, status, createdBy, cwd, createdAt, updatedAt) VALUES ('before', 'old', 'old', 'm', 'done', 'user', '/p', 1, 1)").run();
  db.close();
  const opened = new Store(old);
  const before = opened.listTasks();
  assert.equal(before.length, 1);
  assert.ok(!("replyTo" in before[0]), "an old task reads without replyTo");
  opened.saveTask(task("after", { replyTo }));
  assert.deepEqual(opened.listTasks().find((t) => t.id === "after")?.replyTo, replyTo, "the column was added, and a reply is kept in it");
  opened.close();
  const cols = (new DatabaseSync(old).prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes("replyTo"));
});
