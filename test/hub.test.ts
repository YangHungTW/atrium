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

test("the manager starts read-only with manager tools, and there can be only one", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  assert.equal(m.role, "manager");
  assert.equal(adapters[0].started?.readOnly, true);
  assert.equal(adapters[0].started?.office.role, "manager");
  assert.equal(hub.manager?.id, m.id);
  await assert.rejects(hub.hire({ platform: "agy", cwd: "/tmp", role: "manager" }), /already a manager/);
  const w = await hub.hire({ platform: "agy", cwd: "/tmp" });
  assert.equal(w.role, "worker");
  assert.ok(!adapters[1].started?.readOnly);
});

test("instruct goes to the manager, who delegates with assign_task and gets a report back", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const [mgr, worker] = adapters;

  const instruction = hub.instruct("Add a /health endpoint\nIt should return 200.");
  assert.equal(instruction.assigneeId, m.id);
  assert.equal(instruction.title, "Add a /health endpoint");
  assert.match(mgr.prompts[0], /You are Nadia, the manager/);
  assert.match(mgr.prompts[0], /assign_task/);
  assert.match(mgr.prompts[0], /# Instruction from the user\nAdd a \/health endpoint\nIt should return 200\./);

  // Workers cannot assign; the manager can.
  assert.match(hub.assignTask(w.id, "Nadia", "x", "y"), /Only the manager/);
  assert.match(hub.assignTask(m.id, "Nobody", "x", "y"), /No colleague/);
  assert.match(hub.assignTask(m.id, "mika", "Add route", "Return 200 from GET /health"), /Assigned to Mika/);
  mgr.finish();

  const task = hub.snapshot().tasks.find((t) => t.title === "Add route")!;
  assert.equal(task.createdBy, m.id);
  assert.equal(task.status, "running");
  assert.match(worker.prompts[0], /You are Mika, an engineer/);
  assert.match(worker.prompts[0], /Return 200 from GET \/health/);

  hub.reportDone(w.id, "added the route and a test");
  worker.finish();
  const report = hub.snapshot().tasks.find((t) => t.title.startsWith("Report from Mika"))!;
  assert.equal(report.assigneeId, m.id);
  assert.match(mgr.prompts.at(-1)!, /# Report from Mika \(Claude Code\)\nTask "Add route" ended with status: done\.\nSummary: added the route and a test/);
  mgr.finish();
  // Finishing a report does not trigger another report (no loop).
  assert.equal(hub.snapshot().tasks.filter((t) => t.title.startsWith("Report from")).length, 1);
});

test("a worker's ask_manager is routed to the manager agent, who answers with answer_question", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Lena" });
  const [mgr, worker] = adapters;

  assert.match(hub.askManager(w.id, "Which database?"), /Nadia \(the manager\) has been asked/);
  const q = hub.snapshot().questions[0];
  assert.equal(q.forManager, true);
  assert.match(mgr.prompts[0], new RegExp(`# Question from Lena \\(Antigravity\\)\\nquestion_id: ${q.id}\\n\\nWhich database\\?`));

  assert.match(hub.answerQuestion(w.id, q.id, "no"), /Only the manager/);
  assert.match(hub.answerQuestion(m.id, q.id.slice(0, 8), "SQLite"), /Answer delivered to Lena/);
  await new Promise((r) => setImmediate(r));
  assert.match(worker.prompts.at(-1)!, /Answer from the manager.*Which database\?[\s\S]*SQLite/);
  assert.equal(hub.snapshot().questions.length, 0);
  assert.ok(events.some((e) => e.type === "question_resolved" && e.id === q.id));

  // The manager's own questions go to the user.
  assert.match(hub.askManager(m.id, "Ship it?"), /The user has been asked/);
  assert.equal(hub.snapshot().questions[0].forManager, false);
});

test("without a manager, instruct fails and ask_manager goes to the user", async () => {
  const { hub } = makeHub();
  const w = await hub.hire({ platform: "agy", cwd: "/tmp" });
  assert.throws(() => hub.instruct("do it"), /no manager/);
  assert.match(hub.askManager(w.id, "?"), /The user has been asked/);
  assert.equal(hub.snapshot().questions[0].forManager, false);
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
  store.saveEmployee({ id: "e1", name: "Mika", platform: "claude", role: "manager", gender: "f", seed: 7, cwd: "/p", status: "idle", createdAt: now });
  store.saveTask({ id: "t1", title: "T", body: "B", assigneeId: "e1", status: "queued", createdBy: "user", cwd: "/p", createdAt: now, updatedAt: now });
  assert.equal(store.listEmployees()[0].name, "Mika");
  assert.equal(store.listEmployees()[0].role, "manager");
  assert.equal(store.listTasks()[0].body, "B");
  store.deleteEmployee("e1");
  assert.equal(store.listEmployees().length, 0);
});

test("store adds the role column to databases created before roles existed", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const path = join(mkdtempSync(join(tmpdir(), "openplan-")), "old.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE employees (id TEXT PRIMARY KEY, name TEXT, platform TEXT, gender TEXT, seed INTEGER, cwd TEXT, model TEXT, createdAt INTEGER);
            INSERT INTO employees VALUES ('e1', 'Kai', 'codex', 'm', 3, '/p', NULL, 1)`);
  old.close();
  const store = new Store(path);
  assert.equal(store.listEmployees()[0].role, "worker");
  store.close();
});

test("restore closes tasks that were running when the hub stopped and restarts employees", async () => {
  const store = new Store(":memory:");
  const mk = () => new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new FakeAdapter(p) });
  const first = mk();
  const e = await first.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const t = first.assign({ assigneeId: e.id, title: "Long job" });
  assert.equal(t.status, "running");
  await first.shutdown();

  const second = mk();
  await second.restore();
  assert.equal(second.snapshot().tasks.find((x) => x.id === t.id)?.status, "failed");
  assert.equal(second.manager?.id, e.id);
  assert.equal(second.manager?.status, "idle");
});

test("a meeting collects one proposal per attendee, then the manager gets the results", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const b = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Lena" });
  const [mgr, mika, lena] = adapters;

  assert.match(hub.conveneMeeting(a.id, "x", "y"), /Only the manager/);
  assert.match(hub.conveneMeeting(m.id, "Rewrite the auth flow", "We need SSO and sessions."), /Meeting convened with Mika, Lena/);
  assert.match(hub.conveneMeeting(m.id, "another", "z"), /already in progress/);
  const meeting = hub.snapshot().meetings[0];
  assert.equal(meeting.status, "collecting");
  assert.deepEqual(meeting.attendees, [a.id, b.id]);
  assert.equal(hub.snapshot().employees.find((e) => e.id === a.id)?.meetingId, meeting.id);
  assert.match(mika.prompts[0], /# Meeting: Rewrite the auth flow[\s\S]*We need SSO[\s\S]*propose\(text\)/);
  assert.match(lena.prompts[0], /Do NOT change any files/);

  assert.match(hub.propose(a.id, "Split into login + session store."), /Proposal recorded/);
  assert.match(hub.propose(a.id, "again"), /already proposed/);
  mika.finish();
  assert.equal(hub.snapshot().employees.find((e) => e.id === a.id)?.meetingId, undefined, "Mika left the meeting");
  assert.equal(mgr.prompts.length, 0, "manager waits for everyone");

  // Lena ends her turn without proposing: the meeting still closes.
  lena.finish();
  const results = mgr.prompts.at(-1)!;
  assert.match(results, /# Meeting results: Rewrite the auth flow/);
  assert.match(results, /## Mika \(Claude Code\)\nSplit into login \+ session store\./);
  assert.match(results, /## Lena \(Antigravity\)\n\(no proposal\)/);
  assert.match(results, /submit_plan/);
  assert.equal(hub.snapshot().meetings[0].status, "done");
  assert.ok(!events.some((e) => e.type === "task" && e.task.title.startsWith("Report from")), "meeting tasks do not produce reports");
  assert.match(hub.propose(b.id, "late"), /not in a meeting/);
});

test("submit_plan waits for the user; approval assigns, rejection goes back to the manager", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const [mgr, mika] = adapters;

  assert.match(hub.submitPlan(a.id, "x", []), /Only the manager/);
  assert.match(hub.submitPlan(m.id, "x", []), /at least one item/);
  assert.match(hub.submitPlan(m.id, "x", [{ to: "Ghost", title: "t", body: "b" }]), /Unknown workers: Ghost/);
  assert.match(hub.submitPlan(m.id, "Auth rewrite", [{ to: "mika", title: "Login page", body: "Build it" }, { to: "Mika", title: "Session store", body: "SQLite" }]), /submitted to the user with 2 item/);
  const plan = hub.snapshot().plans[0];
  assert.equal(plan.items.length, 2);
  assert.equal(mika.prompts.length, 0, "nothing assigned before approval");

  hub.resolvePlan(plan.id, false, "too big");
  assert.equal(hub.snapshot().plans.length, 0);
  assert.ok(events.some((e) => e.type === "plan_resolved" && e.id === plan.id && !e.approved));
  assert.match(mgr.prompts.at(-1)!, /# Plan rejected by the user[\s\S]*Reason: too big/);
  assert.equal(mika.prompts.length, 0);

  hub.submitPlan(m.id, "Auth rewrite v2", [{ to: "Mika", title: "Login page", body: "Build it" }]);
  const plan2 = hub.snapshot().plans[0];
  hub.resolvePlan(plan2.id, true);
  const task = hub.snapshot().tasks.find((t) => t.title === "Login page")!;
  assert.equal(task.createdBy, m.id);
  assert.equal(task.status, "running");
  assert.match(mika.prompts[0], /Build it/);
  assert.throws(() => hub.resolvePlan(plan2.id, true), /unknown plan/);
});
