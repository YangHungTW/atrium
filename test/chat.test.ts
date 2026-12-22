// A long conversation, the hub's side of what was read: its notes are kept up to a number, and what
// is older than they reach stays read; and a reply keeps what it quotes.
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
type T = { id: string; createdAt: number; updatedAt: number; status: string; createdBy: string; forTask?: string; assigneeRole?: string; assigneeName?: string; assigneeId?: string; title: string; body: string; summary?: string; attachments?: { id: string }[] };
/** What was read, as the hub tells it: what it holds a note of, and all that ended before readBefore. */
const isRead = (t: T, read: Set<string>, before: number) => read.has(t.id) || (t.updatedAt || 0) <= (before || 0);

// ---- to the first answer not read, to the end, and long answers folded -----------------------

// ---- where the conversation is looked at stays where it is ------------------------------------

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
  assert.deepEqual(tasks.filter((t) => !isRead(t, read, hub.readBefore)).map((t) => t.id), ["late"]);
  assert.deepEqual(tasks.filter((t) => !isRead(t, read, 0)).map((t) => t.id).sort(), ["late", "old-1", "old-2", "old-3"], "without it they would all be new again");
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
  assert.deepEqual(tasks.filter((t) => !isRead(t, read, hub.readBefore)), []);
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

test("what was dealt with can be taken back: did:<id> only, and nothing else read is unread", () => {
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => { throw new Error("none"); } });
  hub.markRead(["did:t1", "t1", "said:5"]);
  assert.deepEqual(hub.markUndone(["did:t1", "t1", "said:5"]), ["t1", "said:5"]);
});

// ---- what was said in words: the newest 5,000 of the whole office ------------------------------
test("5,001 things said: 5,000 are kept, in the hub and in its database, without the oldest; opened again they are the same, in order; a database of 300 from before keeps its 300", async () => {
  const path = join(tmp(), "atrium.sqlite");
  const store = new Store(path), hub = hubOn(store);
  const who = await hub.hire({ platform: "claude", role: "worker", name: "Vera", cwd: tmp() });
  for (let i = 0; i <= 5000; i++) await hub.say(who.id, `said ${i}`);
  const kept = hub.snapshot().said.map((s) => s.text);
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [5000, "said 1", "said 5000"], "in the hub: the first one said is gone");
  assert.deepEqual(store.listSaid().map((s) => s.text), kept, "in the database the same");
  await hub.shutdown();
  store.close();
  const again = new Store(path), opened = hubOn(again);
  assert.deepEqual(opened.snapshot().said.map((s) => s.text), kept, "opened again: 5,000, in the order they were said");
  assert.ok(opened.snapshot().said.every((s, i, all) => i === 0 || s.at >= all[i - 1].at), "oldest first");
  await opened.shutdown();
  again.close();

  // A database written while 300 were kept: all 300 are there when a hub of now opens it, and the next thing said drops none.
  const old = join(tmp(), "atrium.sqlite"), before = new Store(old);
  for (let i = 1; i <= 300; i++) before.saveSaid({ employeeId: "gone", text: `old ${i}`, at: i, toUser: true }, 300);
  before.close();
  const from = new Store(old), started = hubOn(from);
  assert.deepEqual(started.snapshot().said.map((s) => s.text), Array.from({ length: 300 }, (_, i) => `old ${i + 1}`));
  const vera = await started.hire({ platform: "claude", role: "worker", name: "Vera", cwd: tmp() });
  await started.say(vera.id, "one more");
  assert.deepEqual([from.listSaid().length, from.listSaid()[0].text, from.listSaid().at(-1)!.text], [301, "old 1", "one more"]);
  await started.shutdown();
  from.close();
});
