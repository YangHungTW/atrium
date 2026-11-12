import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { persona } from "../src/hub/persona.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchExists, git, headOf } from "../src/hub/git.ts";
import { makeRepo, tmp } from "./repo.ts";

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

function makeHub(opts: { worktreeRoot?: string } = {}) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({
    ...opts,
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

test("plan validation: ids, depends_on, cycles, non-workers", async () => {
  const { hub } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const item = (id: string, depends_on: string[] = []) => ({ id, to: "Mika", title: id, body: id, depends_on });
  assert.match(hub.submitPlan(m.id, "p", [item("a"), item("a")]), /Duplicate item id a/);
  assert.match(hub.submitPlan(m.id, "p", [item("a", ["zz"])]), /a depends on unknown zz/);
  assert.match(hub.submitPlan(m.id, "p", [item("a", ["b"]), item("b", ["a"])]), /cycle/);
  assert.match(hub.submitPlan(m.id, "p", [{ to: "Nadia", title: "x", body: "x" }]), /Nadia: not a worker/);
  assert.match(hub.submitPlan(m.id, "p", [{ to: "Mika", title: "x", body: "x" }, { to: "Mika", title: "y", body: "y", depends_on: ["t1"], check: true }]), /2 item/);
  const plan = hub.snapshot().plans[0];
  assert.deepEqual(plan.items.map((i) => [i.id, i.dependsOn, i.kind, i.status]), [["t1", [], "work", "planned"], ["t2", ["t1"], "check", "planned"]]);
});

test("the plan loop: dependencies gate assignment, the cap limits in-flight, the manager hears once at the end", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const b = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Jun" });
  const [mgr, mika, jun] = adapters;
  hub.submitPlan(m.id, "Greet CLI", [
    { id: "parser", to: "Mika", title: "Parser", body: "Write the parser" },
    { id: "cli", to: "Jun", title: "CLI", body: "Write the CLI" },
    { id: "wire", to: "Jun", title: "Wire up", body: "Connect CLI to parser", depends_on: ["parser", "cli"] },
    { id: "check", to: "Mika", title: "Verify", body: "Run the suite", depends_on: ["wire"], check: true },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  const items = () => Object.fromEntries(plan.items.map((i) => [i.id, i.status]));
  assert.deepEqual(items(), { parser: "running", cli: "running", wire: "planned", check: "planned" });
  assert.equal(plan.status, "running");
  assert.match(mika.prompts[0], /Part of plan "Greet CLI" \(item parser\)[\s\S]*Write the parser/);

  // Jun finishes the CLI without report_done: the last text becomes the summary; "wire" still waits for the parser.
  jun.events.emit({ type: "text", text: "CLI written in bin/greet.js" });
  jun.finish();
  assert.equal(items().cli, "done");
  assert.match(plan.items[1].summary!, /no report; last words.*bin\/greet\.js/);
  assert.equal(items().wire, "planned");
  assert.equal(mgr.prompts.length, 0, "no per-item report to the manager");

  hub.reportDone(a.id, "parser in lib/parse.js");
  mika.finish();
  assert.deepEqual(items(), { parser: "done", cli: "done", wire: "running", check: "planned" });
  assert.match(jun.prompts[1], /Already done before you:[\s\S]*parser "Parser" by Mika: parser in lib\/parse\.js[\s\S]*Connect CLI to parser/);

  hub.reportDone(b.id, "wired");
  jun.finish();
  assert.equal(items().check, "running");
  assert.match(mika.prompts[1], /a check[\s\S]*PASS or FAIL[\s\S]*Run the suite/);
  hub.reportDone(a.id, "PASS: 18 tests");
  mika.finish();
  assert.equal(plan.status, "done");
  assert.equal(mgr.prompts.length, 1);
  assert.match(mgr.prompts[0], /# Plan "Greet CLI" finished[\s\S]*- parser "Parser" \(Mika, Claude Code\): done — parser in lib\/parse\.js[\s\S]*- check \[check\] "Verify" \(Mika, Claude Code\): done — PASS: 18 tests/);
});

test("the plan loop: a failed item blocks its dependents; the manager can retry; the user can cancel", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const [mgr, mika] = adapters;
  hub.submitPlan(m.id, "Two steps", [
    { id: "t1", to: "Mika", title: "First", body: "Do first" },
    { id: "t2", to: "Mika", title: "Second", body: "Do second", depends_on: ["t1"] },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  mika.finish("error");
  assert.equal(plan.items[0].status, "failed");
  assert.equal(plan.items[1].status, "blocked");
  assert.equal(plan.status, "blocked");
  assert.match(mgr.prompts[0], /# Plan "Two steps" is stuck[\s\S]*- t1 "First" \(Mika, Claude Code\): failed[\s\S]*- t2 "Second" \(Mika, Claude Code\): blocked \(needs t1\)[\s\S]*retry_item/);

  assert.match(hub.retryItem(a.id, plan.id, "t1"), /Only the manager/);
  assert.match(hub.retryItem(m.id, "nope", "t1"), /No plan/);
  assert.match(hub.retryItem(m.id, plan.id.slice(0, 8), "t9"), /no item t9/);
  assert.match(hub.retryItem(m.id, plan.id, "t2"), /blocked by t1; retry those first/);
  assert.match(hub.retryItem(m.id, plan.id, "t1", "use the other API"), /back in the plan/);
  assert.equal(plan.status, "running");
  assert.equal(plan.items[0].status, "running");
  assert.equal(plan.items[1].status, "planned");
  assert.match(mika.prompts[1], /Do first[\s\S]*Note from the manager: use the other API/);
  assert.match(hub.retryItem(m.id, plan.id, "t1"), /is running; only failed or blocked/);

  mgr.finish();
  hub.cancelPlan(plan.id);
  assert.equal(plan.status, "cancelled");
  assert.equal(plan.items[1].status, "cancelled");
  assert.equal(plan.items[0].status, "running", "a running item finishes");
  assert.match(mgr.prompts.at(-1)!, /# Plan cancelled by the user/);
  hub.reportDone(a.id, "done anyway");
  mika.finish();
  assert.equal(plan.items[0].status, "done");
  assert.equal(plan.status, "cancelled", "a cancelled plan does not resume");
  assert.ok(!events.some((e) => e.type === "task" && e.task.title.startsWith("Report from")));
});

test("plans and their progress survive a restart; an interrupted item is re-assigned", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const path = join(mkdtempSync(join(tmpdir(), "openplan-")), "loop.sqlite");
  const adapters: FakeAdapter[] = [];
  const mk = () => new Hub({ store: new Store(path), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  const hub1 = mk();
  const m = await hub1.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub1.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  hub1.submitPlan(m.id, "Persist", [{ id: "t1", to: "Mika", title: "First", body: "Do first" }, { id: "t2", to: "Mika", title: "Second", body: "Do second", depends_on: ["t1"] }]);
  hub1.resolvePlan(hub1.snapshot().plans[0].id, true);
  hub1.reportDone(a.id, "first done");
  adapters[1].finish();
  assert.equal(hub1.snapshot().plans[0].items[1].status, "running");
  await hub1.shutdown();

  const hub2 = mk();
  await hub2.restore();
  const plan = hub2.snapshot().plans[0];
  assert.equal(plan.status, "running");
  assert.equal(plan.items[0].status, "done");
  assert.equal(plan.items[1].status, "running", "re-assigned with a fresh task");
  const tasks = hub2.snapshot().tasks.filter((t) => t.itemId === "t2");
  assert.deepEqual(tasks.map((t) => t.status), ["failed", "running"]);
  assert.match(adapters.at(-1)!.prompts[0], /Do second/);
});

// ---- worktrees ------------------------------------------------------------

/** A hub with worktrees on, a repository, a manager and two workers hired in it. */
async function makeOffice() {
  const root = makeRepo();
  const worktreeRoot = tmp("openplan-wt-");
  const made = makeHub({ worktreeRoot });
  const m = await made.hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Nadia" });
  const a = await made.hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const b = await made.hub.hire({ platform: "agy", cwd: root, name: "Jun" });
  const [mgr, mika, jun] = made.adapters;
  return { ...made, root, worktreeRoot, m, a, b, mgr, mika, jun };
}

test("a worker in a git project gets its own worktree; the manager and non-git projects do not", async () => {
  const { hub, adapters, root, worktreeRoot, m, a, b, mgr, mika } = await makeOffice();
  assert.equal(m.worktree, undefined);
  assert.equal(mgr.started?.cwd, root);
  assert.ok(a.worktree!.startsWith(worktreeRoot) && a.worktree !== b.worktree);
  assert.equal(mika.started?.cwd, a.worktree);
  assert.equal(a.cwd, root, "the employee still belongs to the project");
  assert.ok(existsSync(join(a.worktree!, "README.md")));
  assert.match(a.branch!, /^openplan\/desk-mika-/);

  const plain = await hub.hire({ platform: "codex", cwd: tmp("openplan-plain-"), name: "Kai" });
  assert.equal(plain.worktree, undefined);
  assert.equal(adapters[3].started?.cwd, plain.cwd);
  hub.assign({ assigneeId: plain.id, title: "No git here" });
  assert.equal(hub.reportDone(plain.id, "ok"), "Recorded. Finish your reply and stop.");
  assert.equal(hub.snapshot().tasks.at(-1)?.status, "done", "without a worktree report_done closes the task as before");
});

test("work outside a plan is committed on the worker's branch and lands when the user says so", async () => {
  const { hub, root, a, mika } = await makeOffice();
  const t = hub.assign({ assigneeId: a.id, title: "Add a changelog" });
  assert.match(mika.prompts[0], new RegExp(`Work in ${a.worktree}\\.[\\s\\S]*your own git worktree of ${root}[\\s\\S]*do not commit`));
  writeFileSync(join(a.worktree!, "CHANGELOG.md"), "# Changes\n");
  assert.match(hub.reportDone(a.id, "added"), /integrates your work when your turn ends/);
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)?.status, "running", "done only once the turn has ended");
  mika.finish();
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)?.status, "done");
  assert.equal(a.unlanded, 1);
  assert.match(git(root, ["log", "-1", "--format=%B", a.branch!]), /Add a changelog\n\nOpenplan task by Mika \(Claude Code\)/);
  assert.ok(!existsSync(join(root, "CHANGELOG.md")), "nothing reaches the project until it is landed");

  assert.throws(() => hub.landDesk("nope"), /unknown employee/);
  hub.landDesk(a.id);
  assert.equal(readFileSync(join(root, "CHANGELOG.md"), "utf8"), "# Changes\n");
  assert.equal(a.unlanded, 0);

  // The project moves on; the next task starts from the new HEAD.
  writeFileSync(join(root, "LICENSE"), "MIT\n");
  git(root, ["add", "-A"]); git(root, ["commit", "-q", "-m", "license"]);
  hub.assign({ assigneeId: a.id, title: "Next" });
  assert.ok(existsSync(join(a.worktree!, "LICENSE")));
});

test("plan items are integrated into the plan branch; dependents start from it; the user lands the result", async () => {
  const { hub, root, m, a, b, mgr, mika, jun } = await makeOffice();
  hub.submitPlan(m.id, "Greet", [
    { id: "lib", to: "Mika", title: "Library", body: "Write lib.js" },
    { id: "cli", to: "Jun", title: "CLI", body: "Write cli.js" },
    { id: "check", to: "Mika", title: "Verify", body: "Run it", depends_on: ["lib", "cli"], check: true },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  assert.equal(plan.branch, `openplan/plan-${plan.id.slice(0, 8)}`);
  assert.deepEqual(plan.repos, [root]);
  const before = headOf(root);

  writeFileSync(join(a.worktree!, "lib.js"), "export const greet = () => 'hi';\n");
  writeFileSync(join(b.worktree!, "cli.js"), "import './lib.js';\n");
  hub.reportDone(a.id, "lib written");
  assert.equal(plan.items[0].status, "running", "not done before the turn ends");
  mika.finish();
  assert.equal(plan.items[0].status, "done");
  assert.equal(plan.items[0].commit, headOf(root, plan.branch));
  assert.equal(plan.items[2].status, "planned");
  hub.reportDone(b.id, "cli written");
  jun.finish();

  // The check runs in Mika's worktree on the integrated state: both files are there.
  assert.equal(plan.items[2].status, "running");
  assert.ok(existsSync(join(a.worktree!, "lib.js")) && existsSync(join(a.worktree!, "cli.js")));
  assert.match(mika.prompts[1], /already merged into your worktree/);
  hub.reportDone(a.id, "PASS");
  mika.finish();
  assert.equal(plan.status, "done");
  assert.match(mgr.prompts[0], new RegExp(`The integrated result is on branch ${plan.branch} in ${root}[\\s\\S]*Land button`));
  assert.equal(headOf(root), before, "the user's checkout has not moved");
  assert.ok(!existsSync(join(root, "lib.js")));
  assert.deepEqual(git(root, ["branch", "--list", "openplan/item-*"]), "", "item branches are gone once integrated");

  hub.landPlan(plan.id);
  assert.ok(existsSync(join(root, "lib.js")) && existsSync(join(root, "cli.js")));
  assert.equal(plan.landed!.commits[root], headOf(root));
  assert.ok(plan.landed!.at > 0);
  assert.ok(!branchExists(root, plan.branch!));
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.throws(() => hub.landPlan(plan.id), /already landed/);
});

test("an item that conflicts with integrated work goes back to its worker once, with the markers in place", async () => {
  const { hub, root, m, a, b, mgr, mika, jun } = await makeOffice();
  hub.submitPlan(m.id, "Readme", [
    { id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title" },
    { id: "usage", to: "Jun", title: "Usage", body: "Rewrite the title too" },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Demo by Mika\n");
  writeFileSync(join(b.worktree!, "README.md"), "# Demo by Jun\n");
  mika.finish();
  assert.equal(plan.items[0].status, "done");

  hub.reportDone(b.id, "title rewritten");
  jun.finish();
  const usage = plan.items[1];
  assert.equal(usage.status, "running", "re-assigned by the hub, not reported to the manager");
  assert.equal(usage.reworks, 1);
  assert.deepEqual(usage.conflicts, ["README.md"]);
  assert.equal(mgr.prompts.length, 0);
  assert.match(jun.prompts[1], /conflicts with what colleagues finished[\s\S]*conflict markers[\s\S]*README\.md/);
  const text = readFileSync(join(b.worktree!, "README.md"), "utf8");
  assert.match(text, /<<<<<<< [\s\S]*# Demo by Jun[\s\S]*=======[\s\S]*# Demo by Mika[\s\S]*>>>>>>> /);
  const tasks = hub.snapshot().tasks.filter((t) => t.itemId === "usage");
  assert.deepEqual(tasks.map((t) => t.status), ["done", "running"]);
  assert.match(tasks[0].summary!, /title rewritten\n\(sent back once: conflicts with integrated work in README\.md\)/);

  writeFileSync(join(b.worktree!, "README.md"), "# Demo by Mika and Jun\n");
  hub.reportDone(b.id, "resolved");
  jun.finish();
  assert.equal(usage.status, "done");
  assert.equal(usage.conflicts, undefined);
  assert.equal(plan.status, "done");
  assert.equal(git(root, ["show", `${plan.branch}:README.md`]), "# Demo by Mika and Jun");
  hub.landPlan(plan.id);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Demo by Mika and Jun\n");
});

test("leftover conflict markers fail the item; a failed turn keeps its work on the item branch for the retry", async () => {
  const { hub, root, m, a, b, mgr, mika, jun } = await makeOffice();
  hub.submitPlan(m.id, "Readme", [
    { id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title" },
    { id: "usage", to: "Jun", title: "Usage", body: "Rewrite the title too" },
    { id: "extra", to: "Mika", title: "Extra", body: "Add extra.txt", depends_on: ["intro"] },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Demo by Mika\n");
  writeFileSync(join(b.worktree!, "README.md"), "# Demo by Jun\n");
  mika.finish();
  jun.finish(); // conflict: sent back
  jun.finish(); // ends the second turn without resolving anything
  const [, usage, extra] = plan.items;
  assert.equal(usage.status, "failed");
  assert.match(usage.summary!, /conflict markers are still in README\.md/);
  assert.notEqual(git(root, ["show", `${plan.branch}:README.md`]), "", "the plan branch keeps the integrated state");
  assert.equal(git(root, ["show", `${plan.branch}:README.md`]), "# Demo by Mika");

  // Mika's second item fails mid-way: the work in progress is committed on the item branch, not merged.
  assert.equal(extra.status, "running");
  writeFileSync(join(a.worktree!, "extra.txt"), "half\n");
  mika.finish("error");
  assert.equal(extra.status, "failed");
  assert.equal(git(root, ["show", `${extra.branch}:extra.txt`]), "half");
  assert.ok(!git(root, ["ls-tree", "--name-only", plan.branch!]).includes("extra.txt"));
  assert.equal(plan.status, "blocked");
  assert.match(mgr.prompts[0], /is stuck[\s\S]*nothing can be landed until the plan is done/);
  assert.throws(() => hub.landPlan(plan.id), /only a finished plan can be landed/);

  mgr.finish();
  hub.retryItem(m.id, plan.id, "extra", "finish it");
  assert.equal(readFileSync(join(a.worktree!, "extra.txt"), "utf8"), "half\n", "the retry continues from the earlier work");
  assert.match(mika.prompts.at(-1)!, /Your earlier work on this item is still in the worktree/);
  writeFileSync(join(a.worktree!, "extra.txt"), "whole\n");
  mika.finish();
  assert.equal(extra.status, "done");
  assert.equal(git(root, ["show", `${plan.branch}:extra.txt`]), "whole");
});

test("firing a worker removes the worktree and keeps unlanded work on its branch", async () => {
  const { hub, root, a, b, mika } = await makeOffice();
  hub.assign({ assigneeId: a.id, title: "Add notes" });
  writeFileSync(join(a.worktree!, "NOTES.md"), "notes\n");
  mika.finish();
  writeFileSync(join(a.worktree!, "later.txt"), "typed after the task\n");
  const [wa, wb, branchA, branchB] = [a.worktree!, b.worktree!, a.branch!, b.branch!];
  await hub.fire(a.id);
  await hub.fire(b.id);
  assert.ok(!existsSync(wa) && !existsSync(wb));
  assert.equal(git(root, ["ls-tree", "--name-only", branchA]), "NOTES.md\nREADME.md\nlater.txt");
  assert.ok(!branchExists(root, branchB), "a branch with nothing on it is removed");
});
