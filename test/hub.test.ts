import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { persona } from "../src/hub/persona.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";

/** Scripted adapter: records prompts, lets the test drive events by hand. */
class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  answers: [string, Decision][] = [];
  interrupted = 0;
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(opts: StartOptions) { this.started = opts; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() { this.interrupted++; }
  answer(id: string, d: Decision) { this.answers.push([id, d]); }
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish(stopReason = "end_turn") { this.events.emit({ type: "done", stopReason }); this.events.emit({ type: "status", status: "idle" }); }
}

function makeHub() {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({
    store: new Store(":memory:"),
    hubUrl: "http://127.0.0.1:0",
    officeScript: "/dev/null",
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
    maxRelaysPerTask: 2,
  });
  hub.on((e) => events.push(e));
  return { hub, adapters, events };
}

test("persona is deterministic and avoids taken names", () => {
  const a = persona("employee-1");
  assert.deepEqual(persona("employee-1"), a);
  const b = persona("employee-1", new Set([a.name]));
  assert.notEqual(b.name, a.name);
  assert.equal(b.gender, a.gender);
});

test("hire rejects a project path that is not a directory", async () => {
  const { hub } = makeHub();
  await assert.rejects(hub.hire({ platform: "codex", cwd: "/definitely/not/here" }), /not a directory/);
});

test("hire starts an adapter with the office MCP config and persists the employee", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "codex", cwd: "/tmp" });
  assert.equal(adapters.length, 1);
  assert.equal(adapters[0].started?.office.agentId, e.id);
  assert.equal(e.status, "idle");
  assert.ok(e.name.length > 0);
});

test("assign composes a prompt, runs tasks one at a time and marks them done", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const t1 = hub.assign({ assigneeId: e.id, title: "Fix the typo" });
  const t2 = hub.assign({ assigneeId: e.id, title: "Add a test" });
  const a = adapters[0];
  assert.equal(a.prompts.length, 1, "second task waits in the queue");
  assert.match(a.prompts[0], /You are Mika/);
  assert.match(a.prompts[0], /# Task: Fix the typo/);
  assert.match(a.prompts[0], /report_done/);
  assert.equal(hub.snapshot().tasks.find((t) => t.id === t1.id)?.status, "running");
  assert.equal(hub.snapshot().tasks.find((t) => t.id === t2.id)?.status, "queued");

  assert.equal(hub.reportDone(e.id, "done it"), "Recorded. Finish your reply and stop.");
  a.finish();
  const tasks = hub.snapshot().tasks;
  assert.equal(tasks.find((t) => t.id === t1.id)?.status, "done");
  assert.equal(tasks.find((t) => t.id === t1.id)?.summary, "done it");
  assert.equal(tasks.find((t) => t.id === t2.id)?.status, "running");
  assert.equal(a.prompts.length, 2);
});

test("a turn that ends without report_done still closes the task; failures are recorded", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "agy", cwd: "/tmp" });
  const t = hub.assign({ assigneeId: e.id, title: "Do a thing" });
  adapters[0].finish("failed");
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)?.status, "failed");
});

test("permission requests are surfaced and answers reach the adapter", async () => {
  const { hub, adapters, events } = makeHub();
  const e = await hub.hire({ platform: "codex", cwd: "/tmp" });
  adapters[0].events.emit({ type: "permission", requestId: "p1", title: "Run: rm -rf build" });
  const p = hub.snapshot().permissions[0];
  assert.equal(p.employeeId, e.id);
  hub.answer("p1", "deny");
  assert.deepEqual(adapters[0].answers, [["p1", "deny"]]);
  assert.equal(hub.snapshot().permissions.length, 0);
  assert.ok(events.some((ev) => ev.type === "permission_resolved" && ev.id === "p1"));
  assert.throws(() => hub.answer("p1", "allow"));
});

test("send_message between colleagues becomes a task, with a relay limit per task", async () => {
  const { hub, adapters } = makeHub();
  const mika = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const otto = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Otto" });
  hub.assign({ assigneeId: mika.id, title: "Coordinate" });
  assert.deepEqual(hub.listColleagues(mika.id).map((c) => c.name), ["Otto"]);

  assert.equal(hub.sendMessage(mika.id, "otto", "please review PR 12"), "Delivered to Otto.");
  assert.equal(hub.sendMessage(mika.id, "Otto", "second"), "Delivered to Otto.");
  assert.match(hub.sendMessage(mika.id, "Otto", "third"), /Relay limit/);
  assert.equal(hub.snapshot().questions.length, 1, "over the limit the manager is asked");

  const ottoTasks = hub.snapshot().tasks.filter((t) => t.assigneeId === otto.id);
  assert.equal(ottoTasks.length, 2);
  assert.equal(ottoTasks[0].createdBy, mika.id);
  assert.match(adapters[1].prompts[0], /Message from your colleague Mika/);
  assert.equal(hub.sendMessage(mika.id, "Nobody", "hi"), "No colleague named Nobody.");
});

test("ask_manager pauses on the user; reply is delivered as a follow-up prompt", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "agy", cwd: "/tmp" });
  hub.askManager(e.id, "Which database?");
  const q = hub.snapshot().questions[0];
  await hub.reply(q.id, "SQLite");
  assert.match(adapters[0].prompts.at(-1)!, /Answer from the manager.*Which database\?[\s\S]*SQLite/);
  assert.equal(hub.snapshot().questions.length, 0);
});

test("fire stops the adapter and cancels its open tasks", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "codex", cwd: "/tmp" });
  const t = hub.assign({ assigneeId: e.id, title: "Long job" });
  await hub.fire(e.id);
  assert.equal(hub.snapshot().employees.length, 0);
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)?.status, "cancelled");
  assert.throws(() => hub.assign({ assigneeId: e.id, title: "x" }));
});

test("store round-trips employees and tasks", () => {
  const store = new Store(":memory:");
  const now = Date.now();
  store.saveEmployee({ id: "e1", name: "Mika", platform: "claude", gender: "f", seed: 7, cwd: "/p", status: "idle", createdAt: now });
  store.saveTask({ id: "t1", title: "T", body: "B", assigneeId: "e1", status: "queued", createdBy: "user", cwd: "/p", createdAt: now, updatedAt: now });
  assert.equal(store.listEmployees()[0].name, "Mika");
  assert.equal(store.listTasks()[0].body, "B");
  store.deleteEmployee("e1");
  assert.equal(store.listEmployees().length, 0);
});
