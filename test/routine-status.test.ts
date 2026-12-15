// How a routine's last run went, as /api/routines says it: what each run read of its connections,
// a connection that failed, a routine the clock could not give to anyone, and the kind of its last
// run, so that a quiet run that looked is told from one that read nothing or did not run at all.
// A quiet end stays quiet: kept, not unread, not announced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { announced, createHubHttpServer } from "../src/hub/server.ts";
import { needs } from "../src/hub/needs.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, RoutineLast, StartOptions, Task } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));

/** A stand-in LINE service: one tool that reads, and one that reads and always fails. */
function service(): string {
  const file = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "get_unread_digest", description: "What was not read.", inputSchema: { type: "object", properties: {} } },
    { name: "get_broken", description: "Always fails.", inputSchema: { type: "object", properties: {} } },
  ] } });
  if (m.method === "tools/call" && m.params.name === "get_broken") return out({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: "not logged in" }] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "nothing unread" }] } });
});
`);
  return file;
}

async function office() {
  const data = tmp("atrium-status-"), script = service(), root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const adapters: Fake[] = [];
  const kinds: Kind[] = [{ id: "line", label: "line", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const hub = new Hub({ store, uploads, reach: (id) => connections.for(id).map((c) => c.name), projectsRoot: root, postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const post = async (path: string, body: object) => await (await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as any;
  const routines = async () => ((await (await fetch(`${base}/api/routines`)).json()) as any).routines as { id: string; last: RoutineLast; lastIssue?: unknown }[];
  const close = () => new Promise<void>((r) => { connections.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  return { hub, adapters, connections, post, routines, close };
}

/** The LINE post in the group 助理, its routine, and the connection opened to the post or not. */
async function linePost(w: Awaited<ReturnType<typeof office>>, open = true) {
  const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  w.hub.createPost(desk.id, "LINE", "Watch the chat for me.", "助理");
  const post = w.hub.offices.find((o) => o.name === "LINE")!;
  await w.connections.add({ source: "kind:line", name: "line", offices: open ? [post.id] : ["elsewhere"] });
  const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
  const runs = () => w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id).sort((a, b) => a.createdAt - b.createdAt);
  const holder = () => w.hub.managerOf(post.id)!;
  const use = (tool: string) => w.post("/api/office/use_connection", { agentId: holder().id, args: { connection: "line", tool } });
  const last = async () => (await w.routines()).find((r) => r.id === routine.id)!;
  /** One run by the clock at h:m: `work` does what the holder does, then it ends its turn. */
  const run = async (h: number, m: number, work: () => Promise<unknown>) => {
    w.hub.runRoutines(new Date(2026, 11, 2, h, m));
    await tick();
    await work();
    w.adapters.at(-1)!.finish();
    await tick();
    return runs().at(-1)!;
  };
  const quietly = () => { w.hub.answerUser(holder().id, "LINE 沒有新的需要你處理的事。", true, { summary: "沒有新的事" }); };
  return { post, routine, runs, holder, use, last, run, quietly };
}

test("each successful read of a connection is counted on the run; its last run is quiet, with what it read", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    const t = await l.run(9, 0, async () => { await l.use("get_unread_digest"); await l.use("get_unread_digest"); l.quietly(); });
    assert.deepEqual(t.report!.read, { line: 2 });
    assert.equal(t.report!.counted, true);
    assert.equal(t.quiet, true, "quiet stays quiet");
    const { last } = await l.last();
    assert.equal(last.kind, "quiet");
    assert.deepEqual(last.read, { line: 2 });
    assert.equal(last.taskId, t.id);
    assert.equal(last.at, t.updatedAt);
    assert.equal(last.summary, "沒有新的事");
    assert.equal(last.todayQuiet, 1);
    assert.equal(last.todayUndone, 0);
    assert.equal(last.officeLabel, "助理 · LINE", "a post in a group: the group's name before its own");
  } finally { await w.close(); }
});

test("a connection's tool fails: undone and connError on the run, nothing counted as read; its last run is conn_error", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    const t = await l.run(9, 0, async () => { await l.use("get_broken"); l.quietly(); });
    assert.match(t.report!.undone!, /^line: not logged in/);
    assert.equal(t.report!.connError, "line");
    assert.equal(t.report!.read, undefined);
    const { last } = await l.last();
    assert.equal(last.kind, "conn_error");
    assert.equal(last.connError, "line");
    assert.match(last.undone!, /not logged in/);
    assert.equal(last.todayUndone, 1);
    assert.equal(last.todayQuiet, 0, "not done is not nothing new");
  } finally { await w.close(); }
});

test("answered quietly without reading anything open to it: no read on the run, and quiet_unread", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    const t = await l.run(9, 0, async () => { await w.post("/api/office/connections", { agentId: l.holder().id, args: {} }); l.quietly(); });
    assert.equal(t.report!.read, undefined, "listing what is open is not reading");
    assert.equal(t.quiet, true);
    assert.equal((await l.last()).last.kind, "quiet_unread");
  } finally { await w.close(); }
});

test("a reported run, and a run still going", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    await l.run(9, 0, async () => {
      await l.use("get_unread_digest");
      assert.equal((await l.last()).last.kind, "running", "while it runs");
      assert.equal((await l.last()).last.at, l.runs().at(-1)!.createdAt);
      w.hub.answerUser(l.holder().id, "## 要你回\n媽媽問週六的事。", false, { summary: "媽媽問週六聚餐", tags: ["家人"], needs: "今天回媽媽" });
    });
    const { last } = await l.last();
    assert.equal(last.kind, "reported");
    assert.equal(last.summary, "媽媽問週六聚餐");
    assert.equal(last.todayQuiet, 0);
  } finally { await w.close(); }
});

test("the connection is shut to the post: refused", async () => {
  const w = await office();
  try {
    const l = await linePost(w, false);
    const t = await l.run(9, 0, async () => { await l.use("get_unread_digest"); l.quietly(); });
    assert.equal(t.report!.read, undefined);
    const { last } = await l.last();
    assert.equal(last.kind, "refused");
    assert.deepEqual(last.refused, { connection: "line" });
    assert.equal(last.todayUndone, 1);
  } finally { await w.close(); }
});

test("a task that is not a routine's run counts no reads", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    await l.run(9, 0, async () => { await l.use("get_unread_digest"); l.quietly(); });
    const asked = w.hub.assign({ assigneeId: l.holder().id, title: "What did Mom say?", createdBy: "user" });
    await tick();
    assert.equal(w.hub.snapshot().tasks.find((t) => t.id === asked.id)!.status, "running");
    await l.use("get_unread_digest");
    await l.use("get_broken");
    const t = w.hub.snapshot().tasks.find((x) => x.id === asked.id)!;
    assert.equal(t.report?.read, undefined);
    assert.equal(t.report?.connError, undefined);
  } finally { await w.close(); }
});

test("by the clock, a holder offline: lastIssue on the routine, no run, no card; gone once it is given again", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    await l.run(9, 0, async () => { await l.use("get_unread_digest"); l.quietly(); });
    const before = l.runs().length, holder = l.holder();
    w.adapters.at(-1)!.events.emit({ type: "status", status: "offline" });
    await tick();
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 30));
    assert.equal(l.runs().length, before, "no run, so no card among the reports and nothing to announce");
    const r = (await w.routines()).find((x) => x.id === l.routine.id)!;
    assert.deepEqual({ ...(r.lastIssue as object), at: 0 }, { kind: "away", office: "LINE", who: holder.name, status: "offline", at: 0 });
    assert.equal(r.last.kind, "not_given");
    assert.deepEqual(r.last.notGiven, { kind: "away", office: "LINE", who: holder.name, status: "offline" });
    assert.equal(r.last.todayQuiet, 1, "today's quiet run is still counted");
    // Back again: the next time it is given, and what was in the way is gone.
    w.adapters.at(-1)!.events.emit({ type: "status", status: "idle" });
    await tick();
    const t = await l.run(10, 0, async () => { await l.use("get_unread_digest"); l.quietly(); });
    assert.equal(l.runs().length, before + 1);
    const after = (await w.routines()).find((x) => x.id === l.routine.id)!;
    assert.equal(after.lastIssue, undefined);
    assert.equal(after.last.kind, "quiet");
    assert.equal(after.last.taskId, t.id);
  } finally { await w.close(); }
});

test("by the clock, an office with no manager: lastIssue no-manager, and still no run", async () => {
  const w = await office();
  try {
    w.hub.saveOffice({ name: "Assistant", projects: ["shop"] });
    const routine = w.hub.saveRoutine({ at: "09:00", text: "Read the mail.", office: "Assistant", name: "Mail" }, new Date(2026, 11, 2, 8, 0));
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    assert.equal(w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id).length, 0);
    const r = (await w.routines()).find((x) => x.id === routine.id)!;
    assert.equal(r.last.kind, "not_given");
    assert.deepEqual(r.last.notGiven, { kind: "no-manager", office: "Assistant" });
    assert.equal(r.last.officeLabel, "Assistant", "an office in no group: its own name");
    // Said again by the next sweep: kept as it was, since when it first was so.
    const at = r.last.at;
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 1));
    assert.equal((await w.routines()).find((x) => x.id === routine.id)!.last.at, at);
  } finally { await w.close(); }
});

test("nobody could be hired for a post: each platform skipped is named, with why", async () => {
  const w = await office();
  try {
    w.hub.updateSettings({ platforms: { claude: { manager: false }, codex: { enabled: false }, agy: { manager: false }, pi: { manager: false } } });
    w.hub.saveOffice({ name: "Night", standing: true, goal: "Keep watch at night." });
    const routine = w.hub.saveRoutine({ at: "09:00", text: "Look around.", office: "Night", name: "Watch" }, new Date(2026, 11, 2, 8, 0));
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    await tick();
    const r = (await w.routines()).find((x) => x.id === routine.id)! as any;
    assert.equal(r.lastIssue.kind, "nobody");
    assert.match(r.lastIssue.detail, /Claude[^;]*not to be used as a manager/);
    assert.match(r.lastIssue.detail, /switched off/, "codex: off altogether");
    assert.doesNotMatch(r.lastIssue.detail, /no platform may manage/, "the generic sentence only when there is nothing to say");
  } finally { await w.close(); }
});

test("run by hand and not given: not_given from the run, as before", async () => {
  const w = await office();
  try {
    w.hub.saveOffice({ name: "Assistant", projects: ["shop"] });
    const routine = w.hub.saveRoutine({ at: "09:00", text: "Read the mail.", office: "Assistant", name: "Mail" }, new Date(2026, 11, 2, 8, 0));
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 5), routine.id);
    const r = (await w.routines()).find((x) => x.id === routine.id)!;
    assert.equal(r.last.kind, "not_given");
    assert.deepEqual(r.last.notGiven, { kind: "no-manager", office: "Assistant" });
    assert.equal(r.lastIssue, undefined, "by hand it is a run, not an issue on the routine");
    assert.equal(r.last.todayUndone, 1);
  } finally { await w.close(); }
});

// ---- runs as they were kept: older ones without counts, failed and spent ones, and none at all.
function kept(tasks: Partial<Task>[], routines: object[]) {
  const data = tmp("atrium-kept-"), store = new Store(join(data, "atrium.sqlite"));
  const now = Date.now();
  tasks.forEach((t, i) => store.saveTask({ id: `t${i}`, title: "Routine: x", body: "", assigneeId: "", status: "done", createdBy: "routine", cwd: "", createdAt: now - 60_000 + i, updatedAt: now - 30_000 + i, ...t } as Task));
  store.set("routines", routines);
  const hub = new Hub({ store, uploads: new Uploads({ dir: join(data, "uploads"), store }), projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  const last = (id: string) => hub.routines.find((r) => r.id === id)!.last;
  return { last, close: () => store.close() };
}
const R = (id: string, more: object = {}) => ({ id, text: "x", at: "09:00", enabled: true, ...more });

test("older quiet runs, counted before reads were: quiet, not quiet_unread", () => {
  const k = kept([{ quiet: true, report: { routineId: "a", summary: "沒有新的事" } }], [R("a")]);
  try { assert.equal(k.last("a").kind, "quiet"); } finally { k.close(); }
});

test("failed without saying why, and spent", () => {
  const k = kept([
    { status: "failed", summary: "(no report; last words) …", report: { routineId: "f", counted: true } },
    { status: "failed", report: { routineId: "s", counted: true, spent: { platform: "claude", until: 1 } } },
  ], [R("f"), R("s")]);
  try {
    assert.equal(k.last("f").kind, "failed");
    assert.equal(k.last("s").kind, "spent");
    assert.deepEqual(k.last("s").spent, { platform: "claude", until: 1 });
  } finally { k.close(); }
});

test("an answer that says it could not be done, with nothing noted by the hub: conn_error with its words", () => {
  const k = kept([{ quiet: true, report: { routineId: "u", counted: true, undone: "LINE 沒登入" } }], [R("u")]);
  try {
    assert.equal(k.last("u").kind, "conn_error");
    assert.equal(k.last("u").undone, "LINE 沒登入");
    assert.equal(k.last("u").todayQuiet, 0);
  } finally { k.close(); }
});

test("counted by routine, not by name: two routines of the same name keep their own runs", () => {
  const k = kept([{ quiet: true, report: { routineId: "a", from: "LINE" } }, { quiet: true, report: { routineId: "a", from: "LINE" } }, { quiet: true, report: { routineId: "b", from: "LINE" } }], [R("a", { name: "LINE" }), R("b", { name: "LINE" })]);
  try {
    assert.equal(k.last("a").todayQuiet, 2);
    assert.equal(k.last("b").todayQuiet, 1);
  } finally { k.close(); }
});

test("no run on record: none, with when it last ran by the clock if that is known", () => {
  const k = kept([], [R("n"), R("d", { lastRun: "2026-12-04 10:30" }), R("e", { every: 30, at: "", lastAt: 1796351404268, lastRun: "2026-12-04 10:30" })]);
  try {
    assert.deepEqual(k.last("n"), { kind: "none", todayQuiet: 0, todayUndone: 0, officeLabel: "Main" });
    assert.equal(k.last("d").kind, "none");
    assert.equal(k.last("d").at, new Date(2026, 11, 4, 10, 30).getTime());
    assert.equal(k.last("e").at, 1796351404268);
  } finally { k.close(); }
});

// ---- a quiet end is kept, never announced nor unread.
test("a quiet routine run is not announced on this Mac, nor waits on the user; a reported one is announced", async () => {
  const w = await office();
  try {
    const l = await linePost(w);
    const quiet = await l.run(9, 0, async () => { await l.use("get_unread_digest"); l.quietly(); });
    assert.equal(quiet.quiet, true);
    assert.equal(announced(quiet), false);
    assert.equal(needs(w.hub).some((n) => n.id.includes(quiet.id)), false);
    const told = await l.run(9, 30, async () => { w.hub.answerUser(l.holder().id, "媽媽問週六的事。", false, { summary: "媽媽問週六聚餐" }); });
    assert.equal(announced(told), true);
  } finally { await w.close(); }
});
