// A routine the user runs by hand ("Run now") is answered among the reports like one run by the
// clock, even when the answer is quiet or the run could not be done; runs by the clock keep
// their quiet rules as they were.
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
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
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

/** A stand-in LINE service: one tool that reads. */
function service(): string {
  const file = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "get_unread_digest", description: "What was not read.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "nothing unread" }] } });
});
`);
  return file;
}

async function office() {
  const data = tmp("atrium-manual-"), script = service(), root = tmp("atrium-projects-");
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
  const close = () => new Promise<void>((r) => { connections.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  return { hub, adapters, connections, post, close };
}

/** A post with a LINE routine, and the connection opened to it or not. */
async function linePost(w: Awaited<ReturnType<typeof office>>, open: boolean) {
  const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
  const post = w.hub.offices.find((o) => o.name === "LINE")!;
  await w.connections.add({ source: "kind:line", name: "line", offices: open ? [post.id] : ["elsewhere"] });
  const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
  const runs = () => w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id).sort((a, b) => a.createdAt - b.createdAt);
  /** One run: by the clock at h:m, or by hand (`byHand`); the holder reads LINE and answers quietly. */
  const run = async (h: number, m: number, byHand = false) => {
    w.hub.runRoutines(new Date(2026, 11, 2, h, m), byHand ? routine.id : undefined);
    await tick();
    const holder = w.hub.managerOf(post.id)!;
    await w.post("/api/office/use_connection", { agentId: holder.id, args: { connection: "line", tool: "get_unread_digest" } });
    w.hub.answerUser(holder.id, "LINE 沒有新的需要你處理的事。", true, { summary: "沒有新的事" });
    w.adapters.at(-1)!.finish();
    await tick();
    return runs().at(-1)!;
  };
  return { post, routine, runs, run };
}

test("run by hand and answered quietly: shown among the reports, said to be done, asking nothing", async () => {
  const w = await office();
  try {
    const l = await linePost(w, true);
    const t = await l.run(9, 7, true);
    assert.equal(t.status, "done");
    assert.equal(t.quiet, undefined, "not kept quiet: the user pressed the button");
    assert.equal(t.report!.manual, true);
    assert.equal(t.report!.quietly, true);
    assert.equal(t.report!.needs, undefined);
    assert.equal(t.report!.undone, undefined);
    assert.equal(t.summary, "LINE 沒有新的需要你處理的事。");
  } finally { await w.close(); }
});

test("run by the clock and answered quietly: kept quiet as before, also after a run by hand", async () => {
  const w = await office();
  try {
    const l = await linePost(w, true);
    const first = await l.run(9, 0);
    assert.equal(first.quiet, true);
    assert.equal(first.report!.manual, undefined);
    assert.equal(first.report!.quietly, undefined);
    await l.run(9, 10, true);
    const later = await l.run(9, 30);
    assert.equal(later.quiet, true, "the clock's quiet rule is unchanged");
    assert.equal(later.report!.manual, undefined);
  } finally { await w.close(); }
});

test("run by hand while LINE is shut to the post: shown with why, even when the runs before were not done either", async () => {
  const w = await office();
  try {
    const l = await linePost(w, false);
    const a = await l.run(9, 0), b = await l.run(9, 30);
    assert.match(a.report!.undone!, /No connection is open to LINE|not open to LINE/);
    assert.equal(a.quiet, undefined, "the first run not done is told");
    assert.equal(b.quiet, true, "by the clock, a run not done after one not done may stay quiet (unchanged)");
    const c = await l.run(9, 40, true);
    assert.equal(c.quiet, undefined, "run by hand: told, with why");
    assert.equal(c.report!.manual, true);
    assert.match(c.report!.undone!, /LINE/);
  } finally { await w.close(); }
});

test("run by hand when it cannot even be given: a failed run among the reports, with why", async () => {
  const w = await office();
  try {
    // An office that is no team and no post, with nobody to manage it: by the clock it waits; by hand it says so.
    const room = w.hub.saveOffice({ name: "Assistant", projects: ["shop"] });
    const routine = w.hub.saveRoutine({ at: "09:00", text: "Read the mail.", office: "Assistant", name: "Mail" }, new Date(2026, 11, 2, 8, 0));
    const runs = () => w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id);
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    assert.equal(runs().length, 0, "by the clock: nothing, as before");
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 5), routine.id);
    const [t] = runs();
    assert.equal(t.status, "failed");
    assert.equal(t.createdBy, "routine");
    assert.equal(t.officeId, room.id);
    assert.equal(t.assigneeRole, "manager", "listed with the office's reports");
    assert.equal(t.report!.manual, true);
    assert.match(t.report!.undone!, /Assistant has no manager/);
    assert.deepEqual(t.report!.notGiven, { kind: "no-manager", office: "Assistant" }, "why, for the page to say in its language");
    assert.equal(t.summary, undefined, "no second copy of the reason");
    // Its manager there but offline: the same, naming them.
    const boss = await w.hub.hire({ platform: "claude", role: "manager", office: room.id });
    w.adapters.at(-1)!.events.emit({ type: "status", status: "offline" });
    await tick();
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 10), routine.id);
    const last = runs().sort((a, b) => a.createdAt - b.createdAt).at(-1)!;
    assert.equal(last.status, "failed");
    assert.equal(last.assigneeId, boss.id);
    assert.match(last.report!.undone!, /is offline/);
    assert.deepEqual(last.report!.notGiven, { kind: "away", office: "Assistant", who: boss.name, status: "offline" });
  } finally { await w.close(); }
});
