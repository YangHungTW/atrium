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
type Piece = { key: string; v: string; at: number; fresh: string | null; make(): unknown };
const made: string[] = [];
const rules = new Function("I18N", "from", "clock", "h", "workingPiece", "answerPiece", "askedPiece",
  `${line("const OWN = ")}\n${line("const going = ")}\n${line("const CHAT_STEP = ")}\n${["drawn", "kinOf", "answersIn", "isRead", "unreadOf", "firstFresh", "pieces"].map(fn).join("\n")}; return { CHAT_STEP, drawn, kinOf, answersIn, isRead, unreadOf, firstFresh, pieces };`)(
  { lang: "en" }, (t: T) => t.assigneeName ?? "someone", (ms: number) => "at" + ms, () => "passed", (t: T) => { made.push("working:" + t.id); return "w"; }, (t: T) => { made.push("answer:" + t.id); return "a"; }, (t: T) => { made.push("asked:" + t.id); return "q"; },
) as {
  CHAT_STEP: number; drawn(asked: T[], shown: number): T[]; kinOf(tasks: T[]): Map<string, T[]>; answersIn(t: T, kin: Map<string, T[]>): T[];
  isRead(t: T, read: Set<string>, before: number): boolean; unreadOf(asked: T[], kin: Map<string, T[]>, read: Set<string>, before: number): T[];
  firstFresh(items: Piece[]): string | null; pieces(list: T[], kin: Map<string, T[]>, fresh: Set<string>): Piece[];
};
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
