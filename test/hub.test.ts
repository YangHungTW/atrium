import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { persona } from "../src/hub/persona.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchExists, git, headOf } from "../src/hub/git.ts";
import { makeRepo, tmp } from "./repo.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { createHash } from "node:crypto";

/** The number a task's report is known by (hub.ts #reportOf): what report_done is answered with, and what the report's message to the manager begins with. */
const reportNumber = (taskId: string) => createHash("sha256").update(`report of ${taskId}`).digest("hex").slice(0, 8);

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
  /** Set to make the next adapters fail to start, the way a vendor CLI does when it is not logged in. */
  static failStart?: string;
  async start(opts: StartOptions) { this.started = opts; if (FakeAdapter.failStart) throw new Error(FakeAdapter.failStart); this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() { this.interrupted++; }
  answer(id: string, d: Decision) { this.answers.push([id, d]); }
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish(stopReason = "end_turn") { this.events.emit({ type: "done", stopReason }); this.events.emit({ type: "status", status: "idle" }); }
}

function makeHub(opts: { worktreeRoot?: string; gateTimeoutMs?: number; projectsRoot?: string; maxWorkers?: number; store?: Store; settings?: object } = {}) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({
    ...opts,
    store: opts.store ?? new Store(":memory:"),
    hubUrl: "http://127.0.0.1:0",
    officeScript: "/dev/null",
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
    maxRelaysPerTask: 2,
  });
  // Most tests here are about scheduling and use one worker for work and check alike; the rule against that has its own tests.
  hub.updateSettings({ independentChecks: false, ...opts.settings });
  hub.on((e) => events.push(e));
  return { hub, adapters, events };
}

/** Wait for something the hub does on its own time (a gate command finishing). */
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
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

  // With the number the report is known by: made from the task's id, the same wherever it is told.
  assert.equal(hub.reportDone(e.id, "done it"), `Recorded. Finish your reply and stop. (message ${reportNumber(t1.id)})`);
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

  // Each with the number of the message it became: the first 8 of that task's id. What is refused has none.
  const first = hub.sendMessage(mika.id, "otto", "please review PR 12"), second = hub.sendMessage(mika.id, "Otto", "second");
  const sent = hub.snapshot().tasks.filter((t) => t.assigneeId === otto.id);
  assert.equal(first, `Delivered to Otto. (message ${sent[0].id.slice(0, 8)})`);
  assert.equal(second, `Delivered to Otto. (message ${sent[1].id.slice(0, 8)})`);
  assert.equal(hub.sendMessage(mika.id, "Otto", "third"), "Relay limit reached; the manager has been asked.");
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
  assert.match(adapters[0].prompts.at(-1)!, /Answer from the user.*Which database\?[\s\S]*SQLite/);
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
  // Work handed on while answering the user belongs to that request, so its outcome can reach the user.
  assert.equal(instruction.forTask, undefined);
  assert.equal(task.forTask, instruction.id);
  assert.match(worker.prompts[0], /You are Mika, an engineer/);
  assert.match(worker.prompts[0], /Return 200 from GET \/health/);

  hub.reportDone(w.id, "added the route and a test");
  worker.finish();
  const report = hub.snapshot().tasks.find((t) => t.title.startsWith("Report from Mika"))!;
  assert.equal(report.assigneeId, m.id);
  assert.match(mgr.prompts.at(-1)!, /# Report from Mika \(Claude Code\)\nTask "Add route" ended with status: done\.\nSummary: added the route and a test/);
  // The report is one more step of the same request, and the manager is told its reply goes to the user.
  assert.equal(report.forTask, instruction.id);
  assert.match(mgr.prompts.at(-1)!, /The user is waiting for this: it follows from their request "Add a \/health endpoint"\. Your reply to this message is shown to them as the answer/);
  // Work given outside any request of the user's belongs to none.
  assert.match(hub.assignTask(m.id, "mika", "Tidy", "tidy up"), /Assigned/);
  assert.equal(hub.snapshot().tasks.find((t) => t.title === "Tidy")!.forTask, instruction.id, "still in the report's turn, which follows from the request");
  mgr.finish();
  // Finishing a report does not trigger another report (no loop).
  assert.equal(hub.snapshot().tasks.filter((t) => t.title.startsWith("Report from")).length, 1);
});

test("a worker's report the manager never takes, while the user waits: the user hears so, with what the worker reported", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "agy", cwd: "/tmp", role: "manager", name: "Yusuf" });
  const w = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Sora" });
  const [mgr, worker] = adapters, said: any[] = [];
  hub.on((e: any) => { if (e.type === "said") said.push(e.said); });
  const instruction = hub.instruct("Pull pi-atrium and sum up the flow");
  assert.match(hub.assignTask(m.id, "Sora", "Pull and sum up", "pull, then sum up"), /Assigned/);
  mgr.finish();
  hub.reportDone(w.id, "pulled to 91bb877; the flow has six stages");
  worker.finish();
  const report = hub.snapshot().tasks.find((t) => t.title.startsWith("Report from Sora"))!;
  assert.equal(report.status, "running");
  mgr.finish("failed"); // its prompt never went in: the adapter gave the turn up
  assert.equal(hub.snapshot().tasks.find((t) => t.id === report.id)!.status, "failed");
  const told = said.filter((x) => x.toUser && x.taskId === instruction.id).at(-1);
  assert.match(told.text, /Yusuf did not get Sora's report/);
  assert.match(told.text, /pulled to 91bb877; the flow has six stages/);
  // A report the manager answers says nothing more.
  const before = said.length;
  hub.assignTask(m.id, "Sora", "Again", "again"); worker.finish(); mgr.finish();
  assert.ok(!said.slice(before).some((x) => /did not get/.test(x.text)));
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
  const path = join(mkdtempSync(join(tmpdir(), "atrium-")), "old.sqlite");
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
  assert.match(hub.submitPlan(m.id, "x", [{ to: "Ghost", title: "t", body: "b", accept: ["ok"] }]), /Unknown workers: Ghost/);
  assert.match(hub.submitPlan(m.id, "Auth rewrite", [{ to: "mika", title: "Login page", body: "Build it", accept: ["ok"] }, { to: "Mika", title: "Session store", body: "SQLite", accept: ["ok"] }]), /submitted to the user with 2 item/);
  const plan = hub.snapshot().plans[0];
  assert.equal(plan.items.length, 2);
  assert.equal(mika.prompts.length, 0, "nothing assigned before approval");

  hub.resolvePlan(plan.id, false, "too big");
  assert.equal(hub.snapshot().plans.length, 0);
  assert.ok(events.some((e) => e.type === "plan_resolved" && e.id === plan.id && !e.approved));
  assert.match(mgr.prompts.at(-1)!, /# Plan rejected by the user[\s\S]*Reason: too big/);
  assert.equal(mika.prompts.length, 0);

  hub.submitPlan(m.id, "Auth rewrite v2", [{ to: "Mika", title: "Login page", body: "Build it", accept: ["ok"] }]);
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
  const item = (id: string, depends_on: string[] = []) => ({ id, to: "Mika", title: id, body: id, depends_on, accept: ["ok"] });
  assert.match(hub.submitPlan(m.id, "p", [item("a"), item("a")]), /Duplicate item id a/);
  assert.match(hub.submitPlan(m.id, "p", [item("a", ["zz"])]), /a depends on unknown zz/);
  assert.match(hub.submitPlan(m.id, "p", [item("a", ["b"]), item("b", ["a"])]), /cycle/);
  assert.match(hub.submitPlan(m.id, "p", [{ to: "Nadia", title: "x", body: "x", accept: ["ok"] }]), /Nadia: not a worker/);
  assert.match(hub.submitPlan(m.id, "p", [{ to: "Mika", title: "x", body: "x", accept: ["ok"] }, { to: "Mika", title: "y", body: "y", depends_on: ["t1"], check: true }]), /2 item/);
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
    { id: "parser", to: "Mika", title: "Parser", body: "Write the parser", accept: ["ok"] },
    { id: "cli", to: "Jun", title: "CLI", body: "Write the CLI", accept: ["ok"] },
    { id: "wire", to: "Jun", title: "Wire up", body: "Connect CLI to parser", depends_on: ["parser", "cli"], accept: ["ok"] },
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
    { id: "t1", to: "Mika", title: "First", body: "Do first", accept: ["ok"] },
    { id: "t2", to: "Mika", title: "Second", body: "Do second", depends_on: ["t1"], accept: ["ok"] },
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
  const path = join(mkdtempSync(join(tmpdir(), "atrium-")), "loop.sqlite");
  const adapters: FakeAdapter[] = [];
  const mk = () => new Hub({ store: new Store(path), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  const hub1 = mk();
  const m = await hub1.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub1.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  hub1.submitPlan(m.id, "Persist", [{ id: "t1", to: "Mika", title: "First", body: "Do first", accept: ["ok"] }, { id: "t2", to: "Mika", title: "Second", body: "Do second", depends_on: ["t1"], accept: ["ok"] }]);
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
  const worktreeRoot = tmp("atrium-wt-");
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
  assert.match(a.branch!, /^atrium\/desk-mika-/);

  const plain = await hub.hire({ platform: "codex", cwd: tmp("atrium-plain-"), name: "Kai" });
  assert.equal(plain.worktree, undefined);
  assert.equal(adapters[3].started?.cwd, plain.cwd);
  const noGit = hub.assign({ assigneeId: plain.id, title: "No git here" });
  assert.equal(hub.reportDone(plain.id, "ok"), `Recorded. Finish your reply and stop. (message ${reportNumber(noGit.id)})`);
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
  assert.match(git(root, ["log", "-1", "--format=%B", a.branch!]), /Add a changelog\n\nAtrium task by Mika \(Claude Code\)/);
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
    { id: "lib", to: "Mika", title: "Library", body: "Write lib.js", accept: ["ok"] },
    { id: "cli", to: "Jun", title: "CLI", body: "Write cli.js", accept: ["ok"] },
    { id: "check", to: "Mika", title: "Verify", body: "Run it", depends_on: ["lib", "cli"], check: true },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  assert.equal(plan.branch, `atrium/plan-${plan.id.slice(0, 8)}`);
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
  assert.match(mgr.prompts[0], new RegExp(`The integrated result is on branch ${plan.branch} in ${root}[\\s\\S]*lands it from the Atrium panel`));
  assert.equal(headOf(root), before, "the user's checkout has not moved");
  assert.ok(!existsSync(join(root, "lib.js")));
  assert.deepEqual(git(root, ["branch", "--list", "atrium/item-*"]), "", "item branches are gone once integrated");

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
    { id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title", accept: ["ok"] },
    { id: "usage", to: "Jun", title: "Usage", body: "Rewrite the title too", accept: ["ok"] },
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
    { id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title", accept: ["ok"] },
    { id: "usage", to: "Jun", title: "Usage", body: "Rewrite the title too", accept: ["ok"] },
    { id: "extra", to: "Mika", title: "Extra", body: "Add extra.txt", depends_on: ["intro"], accept: ["ok"] },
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

// ---- acceptance criteria, check verdicts and the gate -----------------------

test("work items need acceptance criteria; the worker and the check get them", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const b = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Jun" });
  const [, mika, jun] = adapters;
  assert.match(hub.submitPlan(m.id, "p", [{ id: "a", to: "Mika", title: "x", body: "x", accept: ["ok"] }, { id: "b", to: "Mika", title: "y", body: "y" }, { id: "c", to: "Jun", title: "z", body: "z", accept: [" "] }]), /No acceptance criteria for b, c\. Give every work item accept/);
  assert.match(hub.submitPlan(m.id, "p", [{ id: "gate", to: "Mika", title: "x", body: "x", accept: ["ok"] }]), /"gate" is reserved/);
  assert.equal(hub.snapshot().plans.length, 0, "a rejected submission leaves no plan behind");

  assert.match(hub.submitPlan(m.id, "Limit flag", [
    { id: "flag", to: "Mika", title: "Add --limit", body: "Parse it", accept: ["`greet --limit 2` prints two names and exits 0", "`greet --limit 0` exits 2"] },
    { id: "docs", to: "Mika", title: "Document it", body: "README", depends_on: ["flag"], accept: "README shows --limit" },
    { id: "verify", to: "Jun", title: "Verify", body: "Check it", depends_on: ["docs"], check: true, accept: ["npm test exits 0"] },
  ], " npm test "), /3 item\(s\) \(2 work item\(s\) without a verify command rest on their worker's word until the check and the gate\) and the gate `npm test`/);
  const plan = hub.snapshot().plans[0];
  assert.equal(plan.gate, "npm test");
  assert.deepEqual(plan.items.map((i) => i.accept), [["`greet --limit 2` prints two names and exits 0", "`greet --limit 0` exits 2"], ["README shows --limit"], ["npm test exits 0"]]);

  hub.resolvePlan(plan.id, true, undefined, ""); // the user removes the gate when approving
  assert.equal(plan.gate, undefined);
  assert.match(mika.prompts[0], /Acceptance criteria \(the item is done only when every one holds[\s\S]*- `greet --limit 2` prints two names and exits 0\n- `greet --limit 0` exits 2/);
  hub.reportDone(a.id, "flag added"); mika.finish();
  hub.reportDone(a.id, "documented"); mika.finish();
  // The check gets the criteria of everything it depends on, also transitively, and its own.
  assert.match(jun.prompts[0], /Acceptance criteria to verify, one by one[\s\S]*- \[flag\] `greet --limit 2` prints two names and exits 0\n- \[flag\] `greet --limit 0` exits 2\n- \[docs\] README shows --limit\n- npm test exits 0\nPASS only if every criterion holds[\s\S]*verdict "pass" or "fail"/);
  hub.reportDone(b.id, "all four hold", "pass"); jun.finish();
  assert.equal(plan.items[2].summary, "PASS: all four hold");
  assert.equal(plan.status, "done");
  assert.match(adapters[0].prompts[0], /# Plan "Limit flag" finished[\s\S]*No gate command ran for this plan/);
});

test("a check passes only with an explicit PASS: FAIL or no verdict fails the item and stops the plan", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const [mgr, mika] = adapters;
  const run = (title: string) => {
    hub.submitPlan(m.id, title, [{ id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] }, { id: "v", to: "Mika", title: "Verify", body: "v", depends_on: ["t1"], check: true }]);
    const plan = hub.snapshot().plans.find((p) => p.title === title)!;
    hub.resolvePlan(plan.id, true);
    hub.reportDone(a.id, "worked"); mika.finish();
    return plan;
  };

  // The first FAIL sends the work back by itself (the test after this one); the second is the plan's.
  const redo = () => { hub.reportDone(a.id, "FAIL: first look"); mika.finish(); hub.reportDone(a.id, "worked again"); mika.finish(); };

  const failed = run("Says fail");
  redo();
  hub.reportDone(a.id, "FAIL: `greet --limit 2` exits 1"); mika.finish();
  assert.equal(failed.items[1].status, "failed");
  assert.equal(failed.status, "blocked");
  assert.match(mgr.prompts[0], /# Plan "Says fail" is stuck[\s\S]*- v \[check\] "Verify" \(Mika, Claude Code\): failed — FAIL: `greet --limit 2` exits 1/);
  mgr.finish();

  const silent = run("Says nothing clear");
  hub.reportDone(a.id, "Looked at it, the errors are expected."); mika.finish();
  assert.equal(silent.items[1].status, "failed");
  assert.match(silent.items[1].summary!, /^the check ended without a PASS or FAIL verdict\nLooked at it/);

  const noReport = run("Ends without a report");
  mika.events.emit({ type: "text", text: "seems fine" }); mika.finish();
  assert.equal(noReport.items[1].status, "failed");

  const argWins = run("Verdict argument wins");
  redo();
  hub.reportDone(a.id, "Passed two of three, the third errors", "fail"); mika.finish();
  assert.equal(argWins.items[1].status, "failed");
  assert.equal(argWins.items[1].summary, "FAIL: two of three, the third errors");

  const passed = run("Says pass");
  hub.reportDone(a.id, "**PASS** 30 tests"); mika.finish();
  assert.equal(passed.items[1].status, "done");
  assert.equal(passed.status, "done");
});

test("uses: an item that names what it needs outside its directory waits while another plan's item has it, and starts when that one ends", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  await hub.hire({ platform: "codex", cwd: "/tmp", name: "Jun" });
  const [, mika, jun] = adapters;
  hub.submitPlan(m.id, "Front", [{ id: "ui", to: "Mika", title: "Page", body: "p", accept: ["ok"], uses: [" Port:5173 ", "port:5173"] }]);
  hub.submitPlan(m.id, "Back", [{ id: "api", to: "Jun", title: "Route", body: "r", accept: ["ok"], uses: "port:5173, DB:dev" }]);
  const [front, back] = hub.snapshot().plans;
  assert.deepEqual(front.items[0].uses, ["port:5173"], "one spelling, each name once");
  assert.deepEqual(back.items[0].uses, ["port:5173", "db:dev"]);
  hub.resolvePlan(front.id, true);
  hub.resolvePlan(back.id, true);
  assert.equal(front.items[0].status, "running");
  assert.equal(back.items[0].status, "planned");
  assert.deepEqual(back.items[0].waitsOn, ["port:5173"]);
  assert.equal(jun.prompts.length, 0, "Jun is free, and still not started");
  assert.match(mika.prompts[0], /For this item you have port:5173: nobody else in the office uses it/);
  hub.reportDone(a.id, "page done"); mika.finish();
  assert.equal(front.status, "done");
  assert.equal(back.items[0].status, "running");
  assert.equal(back.items[0].waitsOn, undefined);
  assert.match(jun.prompts[0], /For this item you have port:5173, db:dev: nobody else in the office uses them/);
});

test("a check's first FAIL sends the work back to its author with the findings, and the check runs again; the manager hears only after a second FAIL", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const b = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Jun" });
  const [mgr, mika, jun] = adapters;
  const items = [
    { id: "w1", to: "Mika", title: "First", body: "one", accept: ["ok"] },
    { id: "w2", to: "Mika", title: "Second", body: "two", accept: ["ok"], depends_on: ["w1"] },
    { id: "c", to: "Jun", title: "Verify", body: "v", depends_on: ["w2"], check: true },
  ];
  const start = (title: string) => {
    hub.submitPlan(m.id, title, items);
    const plan = hub.snapshot().plans.find((p) => p.title === title)!;
    hub.resolvePlan(plan.id, true);
    hub.reportDone(a.id, "one done"); mika.finish();
    hub.reportDone(a.id, "two done"); mika.finish();
    return plan;
  };
  const state = (p: { items: { status: string }[] }) => p.items.map((i) => i.status).join(" ");

  const plan = start("Goes back");
  const before = { mika: mika.prompts.length, jun: jun.prompts.length, mgr: mgr.prompts.length };
  hub.reportDone(b.id, "`greet --limit 2` exits 1", "fail"); jun.finish();
  // The last work item the check rests on goes back; the one before it stays done.
  assert.equal(state(plan), "done running planned");
  assert.equal(plan.status, "running");
  assert.equal(plan.items[2].checkReworks, 1);
  assert.equal(mgr.prompts.length, before.mgr, "the manager is not woken");
  assert.match(mika.prompts[before.mika], /item c, by Jun\) said FAIL[\s\S]*The check's findings:\nFAIL: `greet --limit 2` exits 1/);
  assert.deepEqual(plan.history!.map((h) => [h.what, h.item]), [["check_failed", "c"]]);
  const checked = hub.snapshot().tasks.find((t) => t.planId === plan.id && t.itemId === "c")!;
  assert.equal(checked.status, "done");
  assert.match(checked.summary!, /^FAIL: [\s\S]*\(sent back once: Mika puts it right, then this check runs again\)$/);
  hub.reportDone(a.id, "fixed the limit"); mika.finish();
  assert.equal(state(plan), "done done running");
  assert.match(jun.prompts[before.jun], /You said FAIL, and item w2 went back to Mika[\s\S]*Check again/);
  hub.reportDone(b.id, "all three hold", "pass"); jun.finish();
  assert.equal(plan.status, "done");
  mgr.finish();

  // Once per check: the second FAIL is the manager's, as before.
  const twice = start("Fails twice");
  hub.reportDone(b.id, "wrong", "fail"); jun.finish();
  hub.reportDone(a.id, "fixed"); mika.finish();
  hub.reportDone(b.id, "still wrong", "fail"); jun.finish();
  assert.equal(state(twice), "done done failed");
  assert.equal(twice.status, "blocked");
  assert.match(mgr.prompts.at(-1)!, /# Plan "Fails twice" is stuck[\s\S]*- c \[check\] "Verify" \(Jun, Codex\): failed — FAIL: still wrong/);
  // The manager's retry gives the check its one send-back again.
  mgr.finish();
  assert.match(hub.retryItem(m.id, twice.id, "c"), /back in the plan/);
  assert.equal(twice.items[2].checkReworks, 0);
  hub.reportDone(b.id, "wrong again", "fail"); jun.finish();
  assert.equal(state(twice), "done running planned");
  hub.reportDone(a.id, "fixed for good"); mika.finish();
  hub.reportDone(b.id, "holds", "pass"); jun.finish();
  assert.equal(twice.status, "done");
  mgr.finish();

  // No verdict at all is the checker's failing, not the author's: nothing goes back.
  const silent = start("Says nothing clear");
  hub.reportDone(b.id, "Looked at it."); jun.finish();
  assert.equal(state(silent), "done done failed");
  assert.equal(silent.status, "blocked");
});

test("the gate: the hub runs the approved command itself; a failure reopens the work; exit 0 finishes the plan", async () => {
  const { hub, adapters, events } = makeHub();
  const dir = tmp();
  const m = await hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const [mgr, mika] = adapters;
  hub.submitPlan(m.id, "Ship it", [{ id: "t1", to: "Mika", title: "Write ok.txt", body: "Write it", accept: ["ok.txt exists"] }], "echo checking; cat ok.txt");
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  assert.match(hub.retryItem(m.id, plan.id, "gate"), /no failed gate/);

  // Mika says it is done, but wrote nothing: the worker's word does not finish the plan.
  hub.reportDone(a.id, "ok.txt written"); mika.finish();
  assert.equal(plan.items[0].status, "done");
  assert.equal(plan.status, "gating");
  assert.equal(plan.gateRun?.status, "running");
  assert.equal(mgr.prompts.length, 0, "the manager hears only once the gate has run");
  assert.throws(() => hub.landPlan(plan.id), /no branch to land|only a finished plan/);
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "blocked");
  assert.equal(plan.gateRun?.status, "failed");
  assert.deepEqual(plan.gateRun?.results.map((r) => [r.dir, r.exitCode, r.timedOut]), [[dir, 1, false]]);
  assert.match(plan.gateRun!.results[0].output, /checking[\s\S]*ok\.txt/);
  assert.match(mgr.prompts[0], /# Plan "Ship it" is stuck[\s\S]*- t1 "Write ok\.txt" \(Mika, Claude Code\): done — ok\.txt written[\s\S]*# Gate failed\nThe office itself ran `echo checking; cat ok\.txt` on the result:\n- in .*: exit 1\nOutput \(last lines\):[\s\S]*ok\.txt[\s\S]*does not pass the gate[\s\S]*retry_item\(plan_id, "gate"\)/);
  mgr.finish();

  // Running the gate again without a fix fails again, and the manager hears again.
  assert.match(hub.retryItem(m.id, plan.id, "gate"), /gate is running again/);
  assert.equal(plan.status, "gating");
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "blocked");
  assert.equal(mgr.prompts.length, 2);
  mgr.finish();

  // The manager reopens the item that was "done"; its worker gets the gate's output.
  assert.match(hub.retryItem(m.id, plan.id, "t1", "the file is missing"), /back in the plan; the gate runs again/);
  assert.equal(plan.status, "running");
  assert.equal(plan.items[0].status, "running");
  assert.match(mika.prompts[1], /reported done and integrated, but the office's gate \(`echo checking; cat ok\.txt`\) then failed[\s\S]*Note from the manager: the file is missing\nGate output \(last lines\):[\s\S]*ok\.txt/);
  writeFileSync(join(dir, "ok.txt"), "fine\n");
  hub.reportDone(a.id, "really written now"); mika.finish();
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "done");
  assert.equal(plan.gateRun?.status, "passed");
  assert.match(mgr.prompts[2], /# Plan "Ship it" finished[\s\S]*# Gate passed[\s\S]*exit 0/);
  assert.doesNotMatch(mgr.prompts[2], /No gate command ran|Output \(last lines\)/);
  assert.match(hub.retryItem(m.id, plan.id, "t1"), /is done; only failed or blocked/);
  assert.deepEqual(events.filter((e) => e.type === "plan").map((e) => (e as any).plan.id).filter((id) => id !== plan.id), []);
});

test("the gate: a command that runs too long fails; the user can correct and re-run it, or cancel while it runs", async () => {
  // The limit is for "sleep 20" to run into. It is also the time "echo" below has to start and
  // end in: on a busy computer starting a command alone can take longer than a fraction of a second.
  const { hub, adapters } = makeHub({ gateTimeoutMs: 3000 });
  const dir = tmp();
  const m = await hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const [mgr, mika] = adapters;
  hub.submitPlan(m.id, "Slow", [{ id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] }]);
  const plan = hub.snapshot().plans[0];
  assert.equal(plan.gate, undefined);
  hub.resolvePlan(plan.id, true, undefined, "sleep 20"); // the user adds the gate when approving
  assert.throws(() => hub.rerunGate(plan.id), /no failed gate/);
  hub.reportDone(a.id, "done"); mika.finish();
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "blocked");
  assert.deepEqual([plan.gateRun?.results[0].exitCode, plan.gateRun?.results[0].timedOut], [null, true]);
  assert.match(mgr.prompts[0], /# Gate failed[\s\S]*killed after the time limit/);
  mgr.finish();

  hub.rerunGate(plan.id, "echo fixed command");
  assert.equal(plan.gate, "echo fixed command");
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "done");
  mgr.finish();

  // Cancelling while the gate runs stops it; its result is not reported.
  hub.submitPlan(m.id, "Cancelled", [{ id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] }], "sleep 20");
  const second = hub.snapshot().plans[1];
  hub.resolvePlan(second.id, true);
  hub.reportDone(a.id, "done"); mika.finish();
  assert.equal(second.status, "gating");
  const before = mgr.prompts.length;
  hub.cancelPlan(second.id);
  assert.equal(second.status, "cancelled");
  assert.equal(second.gateRun?.status, "cancelled");
  mgr.finish();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(second.status, "cancelled");
  assert.deepEqual(mgr.prompts.slice(before).map((p) => /# Plan cancelled by the user/.test(p)), [true]);
});

test("the gate starts over after a restart", async () => {
  const dir = tmp();
  const path = join(tmp(), "gate.sqlite");
  const adapters: FakeAdapter[] = [];
  const mk = () => new Hub({ store: new Store(path), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  const hub1 = mk();
  const m = await hub1.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const a = await hub1.hire({ platform: "claude", cwd: dir, name: "Mika" });
  hub1.submitPlan(m.id, "Restart", [{ id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] }], "test -f go.txt || sleep 20");
  hub1.resolvePlan(hub1.snapshot().plans[0].id, true);
  hub1.reportDone(a.id, "done"); adapters[1].finish();
  assert.equal(hub1.snapshot().plans[0].status, "gating");
  await hub1.shutdown();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(hub1.snapshot().plans[0].status, "gating", "an interrupted gate decides nothing");

  writeFileSync(join(dir, "go.txt"), "");
  const hub2 = mk();
  await hub2.restore();
  const plan = hub2.snapshot().plans[0];
  assert.equal(plan.status, "gating");
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "done");
  assert.equal(plan.gateRun?.status, "passed");
});

test("worktrees: the gate tests the plan branch in a throwaway checkout, never the user's checkout", async () => {
  const { hub, root, worktreeRoot, m, a, mgr, mika } = await makeOffice();
  hub.submitPlan(m.id, "Lib", [{ id: "lib", to: "Mika", title: "Write lib.js", body: "Write it", accept: ["lib.js exports 42"] }], `node -e "process.exit(require('./lib.js') === 42 ? 0 : 1)"`);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  const desk = hub.snapshot().employees.find((e) => e.id === a.id)!.worktree!;
  writeFileSync(join(desk, "lib.js"), "module.exports = 41;\n");
  hub.reportDone(a.id, "lib written"); mika.finish();
  assert.equal(plan.status, "gating");
  // The gate runs `node`, and macOS (syspolicyd) queues a signature check for every program started: under a full test run node can wait about 10 s to start.
  await until(() => plan.status !== "gating", 60_000);
  assert.equal(plan.status, "blocked", "the integrated result is wrong although the item is done");
  assert.equal(plan.gateRun?.results[0].exitCode, 1);
  assert.equal(plan.gateRun?.results[0].commit, headOf(root, plan.branch!), "the gate ran on the plan branch");
  assert.ok(!existsSync(join(root, "lib.js")), "nothing reached the user's checkout");
  assert.ok(!existsSync(join(worktreeRoot, `gate-${plan.id.slice(0, 8)}-1`)), "the gate's checkout is removed");
  assert.doesNotMatch(git(root, ["worktree", "list"]), /gate-/);
  assert.throws(() => hub.landPlan(plan.id), /only a finished plan can be landed/);
  assert.match(mgr.prompts[0], /# Gate failed[\s\S]*on the integrated result \(branch atrium\/plan-/);
  mgr.finish();

  // Reopened, the worker starts from the integrated result; the fix is integrated and gated again.
  hub.retryItem(m.id, plan.id, "lib", "it must export 42");
  assert.equal(readFileSync(join(desk, "lib.js"), "utf8"), "module.exports = 41;\n");
  writeFileSync(join(desk, "lib.js"), "module.exports = 42;\n");
  hub.reportDone(a.id, "fixed"); mika.finish();
  await until(() => plan.status !== "gating", 60_000);
  assert.equal(plan.status, "done");
  assert.equal(plan.gateRun?.results[0].commit, headOf(root, plan.branch!));
  hub.landPlan(plan.id);
  assert.equal(readFileSync(join(root, "lib.js"), "utf8"), "module.exports = 42;\n");
});

// ---- projects: the manager finds the project and hires there -----------------

/** A projects root holding two repositories, `blog` and `shop`. */
function makeProjectsRoot(): string {
  const root = tmp("atrium-root-");
  for (const name of ["blog", "shop"]) mkdirSync(join(root, name, ".git"), { recursive: true });
  return root;
}

test("with a projects root, a manager needs no folder and a worker can be hired by project name", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  assert.equal(boss.cwd, root);
  assert.equal(adapters[0].started?.cwd, root);
  assert.equal(adapters[0].started?.readOnly, true);
  const w = await hub.hire({ platform: "codex", cwd: "Blog", name: "Kai" });
  assert.equal(w.cwd, join(root, "blog"));
  await assert.rejects(hub.hire({ platform: "codex" }), /which project/);
  await assert.rejects(hub.hire({ platform: "codex", cwd: "nowhere" }), /no project called "nowhere"/);
  await assert.rejects(hub.hire({ platform: "gpt" as Platform, cwd: "blog" }), /unknown platform/);
  const elsewhere = tmp();
  await hub.hire({ platform: "agy", cwd: elsewhere, name: "Jun" });
  const projects = hub.listProjects();
  assert.deepEqual(projects.find((p) => p.name === "blog")?.workers, ["Kai"]);
  assert.deepEqual(projects.find((p) => p.name === "shop")?.workers, []);
  assert.deepEqual(projects.find((p) => p.path === elsewhere)?.workers, ["Jun"], "a worker's folder outside the root is listed too");
  assert.ok(!projects.some((p) => p.path === root), "the manager's own folder is not a project");
});

test("without a projects root a manager still needs a folder", async () => {
  const { hub } = makeHub();
  await assert.rejects(hub.hire({ platform: "claude", role: "manager" }), /needs a folder/);
  const boss = await hub.hire({ platform: "claude", role: "manager", cwd: "/tmp" });
  assert.match(String(hub.listProjectsFor(boss.id)), /No projects folder/);
  assert.match(await hub.hireWorker(boss.id, "codex", "/tmp"), /No projects folder/);
});

test("the manager is told about projects and can list them", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  const kai = await hub.hire({ platform: "codex", cwd: "blog", name: "Kai" });
  hub.instruct("Fix the typo on the shop's front page");
  assert.match(adapters[0].prompts[0], /list_projects, hire_worker\(platform, project, name, reason\)/);
  assert.ok(adapters[0].prompts[0].includes(`folders under ${root}`));
  assert.match(adapters[0].prompts[0], /Never make the user type a path/);
  const listed = hub.listProjectsFor(boss.id) as { root: string; projects: Array<{ name: string; path: string; workers: string[] }> };
  assert.equal(listed.root, root);
  assert.deepEqual(listed.projects.map((p) => [p.name, p.workers]).sort(), [["blog", ["Kai"]], ["shop", []]]);
  assert.match(String(hub.listProjectsFor(kai.id)), /Only the manager/);
});

test("hire_worker hires at once, without asking the user, and the manager can assign in the same turn", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters, events } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Vera" });
  hub.instruct("Fix the typo on the shop's front page");
  assert.match(await hub.hireWorker(boss.id, "Codex", "Shop", "Otto", "to fix the typo"), /Hired Otto \(Codex\) in .*shop\. .*assign to them by name in this same turn/);
  assert.equal(hub.snapshot().permissions.length, 0, "no card for the user to answer");
  assert.equal(adapters.length, 2);
  const otto = hub.snapshot().employees.find((e) => e.name === "Otto")!;
  assert.deepEqual([otto.platform, otto.role, otto.cwd], ["codex", "worker", join(root, "shop")]);
  assert.equal(adapters[1].started?.readOnly, false);
  assert.ok(events.some((e) => e.type === "agent" && e.employeeId === otto.id && e.event.type === "log" && e.event.message === "hired by Vera: to fix the typo"), "the office log says who hired and why");
  assert.match(hub.assignTask(boss.id, "Otto", "Fix the typo", "…"), /Assigned to Otto/);
  assert.equal(adapters[1].prompts.length, 1);
});

test("hire_worker refuses what it cannot or should not do", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  const kai = await hub.hire({ platform: "codex", cwd: "blog", name: "Kai" });
  assert.match(await hub.hireWorker(kai.id, "codex", "shop"), /Only the manager can hire/);
  assert.match(await hub.hireWorker(boss.id, "codex", "nowhere"), /Cannot hire: no project called "nowhere".*list_projects/);
  assert.match(await hub.hireWorker(boss.id, "gemini", "shop"), /Unknown platform/);
  const outside = tmp();
  assert.match(await hub.hireWorker(boss.id, "codex", outside), /you hire only in projects inside .*ask_user/);
  assert.match(await hub.hireWorker(boss.id, "codex", root), /you hire only in projects inside/, "not in the projects folder itself");
  assert.match(await hub.hireWorker(boss.id, "codex", "shop/../.."), /Cannot hire/);
  assert.equal(adapters.length, 2, "none of these started an agent");
});

test("hire_worker does not hire where a worker of that platform has nothing to do", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  // named, so that the manager's random name cannot be one the test hires under
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Otto"), /Hired Otto/);
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Pia"), /Otto \(Codex\) already works in .*shop and has nothing to do: assign to them/);
  assert.equal(adapters.length, 2);
  assert.match(await hub.hireWorker(boss.id, "agy", "shop", "Pia"), /Hired Pia \(Antigravity\)/, "another platform in the same project is a different hire");
  assert.match(await hub.hireWorker(boss.id, "codex", "blog", "Quin"), /Hired Quin/, "so is the same platform in another project");
  hub.assignTask(boss.id, "Otto", "Fix the typo", "…");
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Rob"), /Hired Rob/, "a second one once the first is busy");
  assert.equal(adapters.length, 5);
});

test("a name is given out once, because people are addressed by it", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Otto" });
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "otto"), /Hiring failed: there is already someone called Otto in the office: choose another name/);
  await assert.rejects(hub.hire({ platform: "agy", cwd: "shop", name: " OTTO " }), /already someone called Otto/);
  assert.equal(adapters.length, 1, "nobody was started");
  assert.match(await hub.hireWorker(boss.id, "codex", "shop"), /Hired \S+ \(Codex\)/, "without a name one is given");
  const worker = hub.snapshot().employees.find((e) => e.role === "worker")!;
  assert.notEqual(worker.name.toLowerCase(), "otto");
});

test("hire_worker stops at the office's size, which the user's own hires may exceed", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root, maxWorkers: 2 });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  await hub.hire({ platform: "codex", cwd: "blog", name: "Kai" });
  assert.match(await hub.hireWorker(boss.id, "agy", "shop"), /Hired/);
  assert.match(await hub.hireWorker(boss.id, "claude", "shop"), /The office is full: 2 workers.*only up to 2.*ask_user/);
  assert.equal(adapters.length, 3);
  await hub.hire({ platform: "claude", cwd: "shop", name: "Uma" });
  assert.equal(hub.snapshot().employees.length, 4);
});

test("hire_worker says so when the agent does not start", async () => {
  const root = makeProjectsRoot();
  const { hub, adapters } = makeHub({ projectsRoot: root });
  const boss = await hub.hire({ platform: "claude", role: "manager", name: "Boss" });
  FakeAdapter.failStart = "codex: not logged in";
  try {
    assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Otto"), /Hired Otto \(Codex\) in .*but the agent did not start, so do not assign to them/);
  } finally { FakeAdapter.failStart = undefined; }
  assert.equal(adapters.length, 2);
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Pia"), /Hired Pia/, "a worker that failed to start does not count as free");
});

test("firing an employee withdraws the permissions it was waiting on", async () => {
  const { hub, adapters, events } = makeHub();
  const e = await hub.hire({ platform: "codex", cwd: "/tmp" });
  adapters[0].events.emit({ type: "permission", requestId: "p1", title: "Run: rm -rf build" });
  assert.equal(hub.snapshot().permissions.length, 1);
  await hub.fire(e.id);
  assert.equal(hub.snapshot().permissions.length, 0);
  assert.ok(events.some((ev) => ev.type === "permission_resolved" && ev.id === "p1" && ev.decision === "deny"));
  assert.throws(() => hub.answer("p1", "allow"), /unknown permission/);
});

test("a worker's own branch with work to land is a card in 待辦, even after the worker left; landing it merges it and the card goes", async () => {
  const { hub, root, a, mika } = await makeOffice();
  hub.assign({ assigneeId: a.id, title: "Add a changelog" });
  writeFileSync(join(a.worktree!, "CHANGELOG.md"), "# Changes\n");
  hub.reportDone(a.id, "added");
  // At work, it is not finished: no card yet.
  assert.ok(!needs(hub).some((n) => n.kind === "branch"));
  mika.finish();
  const card = needs(hub).find((n) => n.kind === "branch")!;
  assert.equal(card.title, "Land Mika's work: Add a changelog");
  assert.deepEqual(card.options, ["land", "judge"], "still here: not deleted from a card");
  assert.match(card.text, /CHANGELOG\.md/);
  const branch = a.branch!;
  // The worker leaves: the branch stays, and so does the card, read off the branch.
  await hub.fire(a.id);
  const kept = needs(hub).find((n) => n.kind === "branch")!;
  assert.equal(kept.id, card.id);
  assert.equal(kept.title, "Land Mika's work: Add a changelog");
  await assert.rejects(answerNeed(hub, kept.id, "maybe"), /answer "land"/);
  await answerNeed(hub, kept.id, "land");
  assert.equal(readFileSync(join(root, "CHANGELOG.md"), "utf8"), "# Changes\n");
  assert.ok(!git(root, ["branch", "--list", branch]).trim(), "a left worker's branch is deleted once it is in");
  assert.ok(!needs(hub).some((n) => n.kind === "branch"));
  assert.throws(() => hub.landBranch(root, branch), /has nothing to land/);
});

test("a worker's branch that clashes with the checkout is a card that says so and offers no land", async () => {
  const { hub, root, a, mika } = await makeOffice();
  hub.assign({ assigneeId: a.id, title: "Reword the readme" });
  writeFileSync(join(a.worktree!, "README.md"), "theirs\n");
  hub.reportDone(a.id, "done"); mika.finish();
  writeFileSync(join(root, "README.md"), "mine\n");
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "mine"]);
  assert.throws(() => hub.landBranch(root, a.branch!), /conflicts with what your checkout has now, in README\.md/);
  const card = needs(hub).find((n) => n.kind === "branch")!;
  assert.equal(card.title, "Cannot land Mika's work: Reword the readme");
  assert.deepEqual(card.options, ["resolve", "judge"], "the worker is still here: their branch is not deleted from a card");
  assert.match(card.text, /clashes with what .* has now, in README\.md/);
  // 解衝突: the office's lead is asked to have it merged into what the project has now; pressed once.
  await answerNeed(hub, card.id, "resolve");
  const asked = hub.snapshot().tasks.at(-1)!;
  assert.equal(asked.assigneeId, hub.managerOf(a.officeId ?? "main")!.id);
  assert.match(asked.body, new RegExp(`git merge --no-ff --no-commit ${a.branch!.replace(/\//g, "\\/")}`));
  assert.match(asked.body, /README\.md/);
  const busy = needs(hub).find((n) => n.kind === "branch")!;
  assert.equal(busy.title, "Resolving: Mika's work");
  assert.deepEqual(busy.options, []);
  assert.throws(() => hub.resolveBranch(root, a.branch!), /with its team already/);
});

test("a left worker's branch: the team judges it without changing anything, then the user deletes it, and where it pointed is kept", async () => {
  const { hub, root, a, mika, mgr, store } = await makeOffice() as any;
  hub.assign({ assigneeId: a.id, title: "Try a theme" });
  writeFileSync(join(a.worktree!, "THEME.md"), "dark\n");
  hub.reportDone(a.id, "done"); mika.finish();
  const branch = a.branch!, tip = git(root, ["rev-parse", branch]).trim();
  await hub.fire(a.id);
  const card = needs(hub).find((n: any) => n.kind === "branch")!;
  assert.deepEqual(card.options, ["land", "judge", "delete branch"]);
  await answerNeed(hub, card.id, "judge");
  const asked = hub.snapshot().tasks.at(-1)!;
  assert.match(asked.body, /judge work Mika did outside a plan[\s\S]*Change nothing/);
  const busy = needs(hub).find((n: any) => n.kind === "branch")!;
  assert.equal(busy.title, "Being judged: Mika's work");
  assert.deepEqual(busy.options, []);
  await assert.rejects(answerNeed(hub, busy.id, "delete branch"), /its team has it/);
  await new Promise((r) => setTimeout(r, 20)); mgr.finish(); await new Promise((r) => setTimeout(r, 20));
  const back = needs(hub).find((n: any) => n.kind === "branch")!;
  assert.deepEqual(back.options, ["land", "judge", "delete branch"], "judged: the buttons are back");
  await answerNeed(hub, back.id, "delete branch");
  assert.ok(!git(root, ["branch", "--list", branch]).trim());
  assert.ok(!needs(hub).some((n: any) => n.kind === "branch"));
  assert.ok(git(root, ["cat-file", "-t", tip]).trim() === "commit", "the commit is still there to make the branch again");
});

test("deleting a left worker's branch still checked out in a worktree nobody uses: the worktree goes when it is clean, else nothing is deleted", async () => {
  const { hub, root, a, mika } = await makeOffice();
  hub.assign({ assigneeId: a.id, title: "Try a font" });
  writeFileSync(join(a.worktree!, "FONT.md"), "serif\n");
  hub.reportDone(a.id, "done"); mika.finish();
  const branch = a.branch!;
  await hub.fire(a.id);
  const stray = tmp("atrium-stray-");
  git(root, ["worktree", "add", "-q", join(stray, "w"), branch]);
  writeFileSync(join(stray, "w", "NOTE.md"), "mine\n");
  assert.throws(() => hub.deleteBranch(root, branch), /checked out in .* uncommitted changes: nothing was deleted/);
  assert.ok(git(root, ["branch", "--list", branch]).trim(), "still there");
  git(join(stray, "w"), ["clean", "-fdq"]);
  hub.deleteBranch(root, branch);
  assert.ok(!git(root, ["branch", "--list", branch]).trim());
  assert.ok(!existsSync(join(stray, "w")));
});

// ---- the number a tool that handed words on is answered with ----
test("each of the fifteen tools that hand words on is answered, when the office took them, with the number of the message they became, the one that stands before that message where it arrives; what is refused has no number", async () => {
  const root = tmp("atrium-numbers-");
  for (const p of ["atrium", "pi-atrium"]) mkdirSync(join(root, p));
  const adapters: FakeAdapter[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: root, postsRoot: tmp("atrium-numbers-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false, taskTimeoutMin: 0 });
  const wait = () => new Promise((r) => setTimeout(r, 20));
  const of = (id: string) => adapters.find((a) => a.started?.office.agentId === id)!;
  const NUMBER = / \(message ([0-9a-f]{8})\)$/;
  /** The number at the end of a tool's answer; none is a failure of the test. */
  const taken = (answer: string, what: string) => { const m = NUMBER.exec(answer); assert.ok(m, `${what}: answered with a number at its end, was ${JSON.stringify(answer)}`); return m![1]; };
  /** Refused: no number, nowhere in the answer. */
  const refused = (answer: string, what: string) => { assert.ok(!answer.includes("(message "), `${what}: refused without a number, was ${JSON.stringify(answer)}`); return answer; };
  /** The message with that number, as it arrived in `who`'s terminal: their turns are ended until it comes. Its line says `from`. */
  const arrived = async (who: { id: string; name: string }, ref: string, from: string, what: string) => {
    const has = () => of(who.id)?.prompts.find((p) => p.split("\n").includes(`[Atrium message ${ref} from ${from}]`));
    for (let k = 0; k < 30 && !has(); k++) { await wait(); if (!has()) { of(who.id)?.finish(); await wait(); } }
    assert.ok(has(), `${what}: the message ${ref} from ${from} arrived with ${who.name}`);
    assert.equal(adapters.filter((a) => a.prompts.some((p) => p.includes(`[Atrium message ${ref} from `))).length, 1, `${what}: with nobody else`);
    return has()!;
  };
  const seen = new Set<string>();
  const once = (ref: string, what: string) => { assert.ok(!seen.has(ref), `${what}: a number of its own`); seen.add(ref); return ref; };

  // The front desk: give_to_team, give_to_post.
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Ines" });
  hub.assign({ assigneeId: desk.id, title: "look at atrium", body: "# Request from the user\nlook at atrium" });
  await wait();
  refused(await hub.giveToTeam(desk.id, "atrium", "  "), "give_to_team with nothing");
  refused(await hub.giveToTeam(desk.id, "no-such-project", "look"), "give_to_team to no project");
  const toTeam = once(taken(await hub.giveToTeam(desk.id, "atrium", "look at atrium"), "give_to_team"), "give_to_team");
  const yuna = hub.managerOf(hub.offices.find((o) => o.name === "atrium")!.id)!;
  assert.match(await arrived(yuna, toTeam, "the user", "give_to_team"), /\n# Instruction from the user|\n# Request from the user/);
  await hub.giveToTeam(desk.id, "pi-atrium", "look at pi-atrium");
  const elif = hub.managerOf(hub.offices.find((o) => o.name === "pi-atrium")!.id)!;
  assert.match(hub.createPost(desk.id, "Mail", "read the mail"), /Made the post/);
  refused(await hub.giveToPost(desk.id, "no-such-post", "anything new?"), "give_to_post to no post");
  const toPost = once(taken(await hub.giveToPost(desk.id, "Mail", "anything new?"), "give_to_post"), "give_to_post");
  const holder = hub.managerOf(hub.offices.find((o) => o.name === "Mail")!.id)!;
  assert.match(await arrived(holder, toPost, "the user", "give_to_post"), /\n# Request from the user \(through the front desk\)\nanything new\?/);

  // A lead and its worker: assign_task, send_message, convene_meeting, propose, submit_plan.
  assert.match(await hub.hireWorker(yuna.id, "claude", "atrium", "Wim"), /Hired Wim/);
  const wim = hub.snapshot().employees.find((e) => e.name === "Wim")!;
  refused(hub.assignTask(yuna.id, "Nobody", "count", "count the boxes"), "assign_task to nobody");
  refused(hub.assignTask(wim.id, "Wim", "count", "count the boxes"), "assign_task by a worker");
  const assigned = hub.assignTask(yuna.id, "Wim", "count", "count the boxes");
  const toWim = once(taken(assigned, "assign_task"), "assign_task");
  assert.ok(assigned.startsWith(`Assigned to Wim (task ${toWim}). Their report will arrive`), "assign_task still names the task, with the same 8");
  assert.match(await arrived(wim, toWim, yuna.name, "assign_task"), /\n# Task: count\ncount the boxes\n/);

  // report_done: the number its report to the lead comes with, once the worker's turn has ended. (It refuses nothing.)
  const counted = hub.snapshot().tasks.find((t) => t.id.startsWith(toWim))!;
  const report = once(taken(hub.reportDone(wim.id, "three boxes"), "report_done"), "report_done");
  assert.equal(report, reportNumber(counted.id));
  of(wim.id).finish();
  assert.match(await arrived(yuna, report, "the office", "report_done"), /\n# Report from Wim \(Claude Code\)\nTask "count" ended with status: done\.\nSummary: three boxes/);

  refused(hub.sendMessage(yuna.id, "Nobody", "hello"), "send_message to nobody");
  const message = once(taken(hub.sendMessage(yuna.id, "Wim", "the list goes in docs"), "send_message"), "send_message");
  assert.match(await arrived(wim, message, yuna.name, "send_message"), /\n# Task: Message from \S+\nMessage from your colleague \S+ \(Claude Code\):\nthe list goes in docs\n/);
  const back = once(taken(hub.sendMessage(wim.id, yuna.name, "fine"), "send_message to a lead"), "send_message to a lead");
  assert.ok((await arrived(yuna, back, "Wim", "send_message to a lead")).includes(`\n\n[Atrium message ${back} from Wim]\nMessage from your colleague Wim (Claude Code):\nfine\n`));
  of(wim.id).finish();
  await wait();

  // ask_manager (a worker's goes to the lead as a message; a lead's goes to the user, with the question's number), answer_question.
  refused(hub.answerQuestion(yuna.id, "no-such-question", "yes"), "answer_question to no question");
  refused(hub.answerQuestion(wim.id, "no-such-question", "yes"), "answer_question by a worker");
  hub.assign({ assigneeId: wim.id, title: "sort", createdBy: yuna.id });
  await wait();
  const asked = once(taken(hub.askManager(wim.id, "small boxes too?"), "ask_manager"), "ask_manager");
  const question = hub.snapshot().questions.find((q) => q.employeeId === wim.id)!;
  assert.ok((await arrived(yuna, asked, "Wim", "ask_manager")).includes(`\n# Question from Wim (Claude Code)\nquestion_id: ${question.id}\n\nsmall boxes too?`));
  const answered = once(taken(hub.answerQuestion(yuna.id, question.id, "only the big ones"), "answer_question"), "answer_question");
  assert.equal(answered, question.id.slice(0, 8), "an answer has the question's number");
  await wait();
  assert.equal(of(wim.id).prompts.at(-1), `[Atrium message ${answered} from the manager; question of 16 characters]\nAnswer from the manager to your question "small boxes too?":\nonly the big ones`);
  const ofUser = once(taken(hub.askManager(yuna.id, "which shelf?"), "ask_user"), "ask_user");
  const mine = hub.snapshot().questions.find((q) => q.employeeId === yuna.id)!;
  assert.equal(ofUser, mine.id.slice(0, 8), "asked of the user: the question's number");
  await hub.reply(mine.id, "the top one", "user");
  await wait();
  assert.equal(of(yuna.id).prompts.at(-1), `[Atrium message ${ofUser} from the user; question of 12 characters]\nAnswer from the user to your question "which shelf?":\nthe top one`, "and the answer comes back with it");
  of(wim.id).finish(); of(yuna.id).finish();
  await wait();

  // convene_meeting: the number of the (first) attendee's message; propose: of the results as they reach the lead.
  refused(hub.conveneMeeting(wim.id, "how", "how to sort"), "convene_meeting by a worker");
  refused(hub.propose(wim.id, "by size"), "propose outside a meeting");
  const convened = once(taken(hub.conveneMeeting(yuna.id, "how", "how to sort"), "convene_meeting"), "convene_meeting");
  refused(hub.conveneMeeting(yuna.id, "again", "again"), "convene_meeting during one");
  assert.match(await arrived(wim, convened, yuna.name, "convene_meeting"), /\n# Task: Meeting: how\n# Meeting: how\n/);
  const proposed = once(taken(hub.propose(wim.id, "by size"), "propose"), "propose");
  refused(hub.propose(wim.id, "by colour"), "propose twice");
  of(wim.id).finish();
  assert.match(await arrived(yuna, proposed, "the office", "propose"), /\n# Meeting results: how\n\n## Wim \(Claude Code\)\nby size\n/);

  // submit_plan: the plan's number (a plan is no message: nobody has it in their conversation).
  refused(hub.submitPlan(yuna.id, "sorting", []), "submit_plan with no items");
  refused(hub.submitPlan(wim.id, "sorting", [{ to: "Wim", title: "sort", body: "sort", accept: ["sorted"] }]), "submit_plan by a worker");
  const planned = once(taken(hub.submitPlan(yuna.id, "sorting", [{ to: "Wim", title: "sort", body: "sort them", accept: ["they are sorted"] }]), "submit_plan"), "submit_plan");
  assert.equal(planned, hub.snapshot().plans.find((p) => p.title === "sorting")!.id.slice(0, 8));
  assert.equal(await hub.findMessage(planned), undefined);

  // answer_user: work the front desk gave comes back to the desk as a message; a worker may not.
  refused(hub.answerUser(wim.id, "done"), "answer_user by a worker");
  refused(hub.answerUser(yuna.id, "  "), "answer_user with nothing");
  hub.assign({ assigneeId: desk.id, title: "sort the boxes", body: "# Request from the user\nsort the boxes" });
  for (let k = 0; k < 30 && hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId === undefined; k++) await wait();
  for (let k = 0; k < 30 && !of(desk.id).prompts.at(-1)!.includes("sort the boxes"); k++) { of(desk.id).finish(); await wait(); }
  const given = taken(await hub.giveToTeam(desk.id, "atrium", "sort the boxes"), "give_to_team again");
  of(desk.id).finish();
  await arrived(yuna, given, "the user", "give_to_team again");
  const answer = hub.answerUser(yuna.id, "sorted by size");
  assert.match(answer, /^The front desk \(Ines\) has it and tells the user\. End your turn\. \(message [0-9a-f]{8}\)$/);
  const relayed = once(taken(answer, "answer_user"), "answer_user");
  assert.match(await arrived(desk, relayed, "the office", "answer_user"), /\n# Answer from atrium \(\S+\)\n[\s\S]*\nsorted by size\n/);
  // For the user alone (the desk's own answer): a number that no message has.
  const told = once(taken(hub.answerUser(desk.id, "it is sorted"), "answer_user to the user"), "answer_user to the user");
  assert.equal(await hub.findMessage(told), undefined);

  // hand_over: kept with the office; a number no message has.
  refused(hub.handOver(yuna.id, " "), "hand_over with nothing");
  refused(hub.handOver(wim.id, "notes"), "hand_over by a worker");
  const kept = once(taken(hub.handOver(yuna.id, "the list is in docs"), "hand_over"), "hand_over");
  assert.equal(await hub.findMessage(kept), undefined);

  // ask_office, reply_office: the hand-off's number, which the message to the other office's lead begins with.
  refused(hub.askOffice(yuna.id, "atrium", "x"), "ask_office of one's own");
  refused(hub.askOffice(yuna.id, "no-such-office", "x"), "ask_office of none");
  refused(hub.askOffice(wim.id, "pi-atrium", "x"), "ask_office by a worker");
  const request = hub.askOffice(yuna.id, "pi-atrium", "which protocol?");
  assert.match(request, /^Passed on to pi-atrium directly/);
  const toOther = once(taken(request, "ask_office"), "ask_office");
  assert.equal(hub.handoffsView().handoffs.find((h) => h.kind === "ask")!.id, toOther);
  assert.ok((await arrived(elif, toOther, yuna.name, "ask_office")).includes(`reply_office(request: "${toOther}", text)`));
  refused(hub.replyOffice(elif.id, "nope", "x"), "reply_office to no request");
  refused(hub.replyOffice(wim.id, toOther, "x"), "reply_office by a worker");
  const replied = hub.replyOffice(elif.id, toOther, "protocol 1");
  assert.match(replied, /^Your answer goes to \S+ of atrium/);
  const reply = once(taken(replied, "reply_office"), "reply_office");
  assert.match(await arrived(yuna, reply, elif.name, "reply_office"), /\n# Reply from pi-atrium \([\s\S]*\nprotocol 1\n/);
  refused(hub.replyOffice(elif.id, toOther, "again"), "reply_office twice");
  // One that waits for the user first (an office the user does not trust so): the same number, on the card's hand-off.
  const waiting = hub.askOffice(holder.id, "atrium", "a mail says the build is broken");
  assert.match(waiting, /^The user is asked whether atrium is to get it/);
  const card = once(taken(waiting, "ask_office through the user"), "ask_office through the user");
  assert.equal(hub.referrals.at(-1)!.id, card);
  assert.equal(await hub.findMessage(card), undefined, "in nobody's conversation until the user passes it on");
  await hub.resolveReferral(card, true);
  assert.match(await arrived(yuna, card, holder.name, "ask_office through the user"), /\n# Request from Mail \(/);

  // Every task still has an id written as the hub writes them, and what is found by a number is who it arrived with.
  for (const t of hub.snapshot().tasks) assert.match(t.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  for (const [ref, who] of [[toTeam, yuna], [toPost, holder], [toWim, wim], [report, yuna], [message, wim], [back, yuna], [asked, yuna], [answered, wim], [ofUser, yuna], [convened, wim], [proposed, yuna], [relayed, desk], [toOther, elif], [reply, yuna], [card, yuna]] as const)
    assert.deepEqual(await hub.findMessage(ref), { employeeId: who.id, name: who.name }, ref);
  assert.equal(seen.size, 18, "eighteen answers taken here, each with a number of its own");
});

test("what the user says to the front desk from the main box goes out with what waits on them after it, read when it is written: none when nothing waits, none in the task or the state, and written again as things stand when the desk is given it later", async () => {
  const { hub, adapters } = makeHub({ projectsRoot: tmp("atrium-waiting-") });
  await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Mona" });
  const [d] = adapters, HEAD = "# Waiting on the user now (added by the office; not the user's words)";
  const tick = () => new Promise((r) => setTimeout(r, 10));
  // Nothing waits: the line and the words as they were.
  const a = hub.instruct("先看一下 blog\n[第二行]");
  await tick();
  assert.ok(d.prompts[0].includes(`\n\n[Atrium message ${a.id.slice(0, 8)} from the user]\n# Request from the user\n先看一下 blog\n[第二行]\n\nLanguage: `));
  assert.ok(!d.prompts[0].includes(HEAD) && !d.prompts[0].includes("added by the office"));
  // Said while the desk is at work and something comes to wait before the desk gets to it: the list is as things are when it is given.
  const b = hub.instruct("好");
  const asked = hub.askManager(m.id, "要用哪個資料庫？"), ref = /\(message ([0-9a-f]{8})\)$/.exec(asked)![1];
  await tick();
  assert.equal(d.prompts.length, 1, "the desk is still at the first");
  d.finish(); await tick();
  const got = d.prompts[1], line = got.split("\n").find((l) => l.startsWith(`[Atrium message ${b.id.slice(0, 8)}`))!;
  const added = got.slice(got.indexOf(HEAD), got.indexOf("\n\nLanguage: "));
  assert.equal(line, `[Atrium message ${b.id.slice(0, 8)} (${added.length} characters added by the office) from the user]`);
  assert.ok(got.includes(`${line}\n# Request from the user\n好\n\n${HEAD}\nOnly this waits on the user: question ${ref} · Main · Mona asks: "要用哪個資料庫？" · waiting under a minute\n`));
  assert.equal(got.split(HEAD).length - 1, 1);
  // The task and the state: the user's words alone.
  assert.deepEqual([b.title, b.body], ["好", "# Request from the user\n好"]);
  const state = JSON.stringify(hub.snapshot());
  assert.ok(!state.includes("Waiting on the user now") && !state.includes("added by the office") && !state.includes("Only this waits"));
  // Answered: the next thing said has no list again, and its line is as it was.
  await hub.reply(hub.snapshot().questions[0].id, "SQLite", "user");
  d.finish(); await tick();
  const c = hub.instruct("還有一件事");
  await tick();
  assert.ok(d.prompts.at(-1)!.includes(`\n\n[Atrium message ${c.id.slice(0, 8)} from the user]\n# Request from the user\n還有一件事\n\nLanguage: `));
  assert.ok(!d.prompts.at(-1)!.includes(HEAD));
});
