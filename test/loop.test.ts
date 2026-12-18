// What makes the loop trustworthy: the hub proves work itself, nothing waits for ever, the
// one who checks did not write the work, and the user's limits hold while the office runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { answerNeed, needs, planCard } from "../src/hub/needs.ts";
import { defaultSettings, loadSettings, mergeSettings } from "../src/hub/settings.ts";
import { takeLock } from "../src/hub/lock.ts";
import { agyHasOffice, CHROME_READS, launchEnv, vendorArgs } from "../src/adapters/launch.ts";
import { piAccount } from "../src/hub/accounts.ts";
import { git } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Plan, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  interrupted = 0;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() { this.interrupted++; }
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  status(status: "idle" | "working" | "waiting" | "offline") { this.events.emit({ type: "status", status }); }
  finish(stopReason = "end_turn") { this.events.emit({ type: "done", stopReason }); this.events.emit({ type: "status", status: "idle" }); }
}

function makeHub(opts: { store?: Store; worktreeRoot?: string; projectsRoot?: string } = {}) {
  const adapters: Fake[] = [];
  const hub = new Hub({ ...opts, store: opts.store ?? new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  return { hub, adapters };
}

// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const MIN = 60_000;

// ---- the hub proves a work item itself --------------------------------------

test("verify: the hub runs the item's command when the turn ends; only exit 0 makes it done", async () => {
  const dir = tmp("atrium-verify-");
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const [mgr, mika] = adapters;
  assert.match(hub.submitPlan(m.id, "Notes", [{ id: "t1", to: "Mika", title: "Write notes", body: "notes.md", accept: ["notes.md exists"], verify: " test -f notes.md " }]), /1 item\(s\) and no gate/);
  const plan = hub.snapshot().plans[0];
  assert.equal(plan.items[0].verify, "test -f notes.md");
  assert.match(planCard(plan, (n) => n), /✓ notes\.md exists\n    \$ test -f notes\.md\n[\s\S]*commands the office runs itself/);
  assert.match(planCard({ ...plan, items: [{ ...plan.items[0], uses: ["port:5173", "db:dev"] }] }, (n) => n), /\$ test -f notes\.md\n    ⇄ alone on: port:5173, db:dev\n/);
  assert.match(planCard({ ...plan, items: [{ ...plan.items[0], uses: ["port:5173"] }] }, (n) => n, true), /⇄ 獨占：port:5173\n/);
  hub.resolvePlan(plan.id, true);
  assert.match(mika.prompts[0], /the office itself runs `test -f notes\.md` in your working directory, and the item is done only if it exits 0/);

  // The worker says done, but the file is not there: its word is not enough.
  hub.reportDone(w.id, "wrote the notes"); mika.finish();
  assert.equal(plan.items[0].status, "running", "not done while the command runs");
  assert.equal(plan.items[0].verifyRun?.status, "running");
  await until(() => mika.prompts.length === 2);
  assert.equal(plan.items[0].verifyRun?.status, "failed");
  assert.match(mika.prompts[1], /IMPORTANT: your earlier work on this item is still here, but the office ran that command on it and it exited 1/);
  assert.equal(plan.status, "running", "the first failure goes back to the worker; the manager is not woken");
  assert.equal(mgr.prompts.length, 0, "nothing for the manager yet");

  // Second attempt really does it.
  writeFileSync(join(dir, "notes.md"), "notes\n");
  hub.reportDone(w.id, "now it is there"); mika.finish();
  await until(() => plan.status === "done");
  assert.equal(plan.items[0].verifyRun?.status, "passed");
  assert.equal(plan.items[0].verifyRun?.exitCode, 0);
});

test("the hub's own commands take turns: two verifies do not overlap, a queued gate says so, and cancelling it means it never runs", async () => {
  const dir = tmp("atrium-turns-"), marks = join(dir, "marks");
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const w1 = await hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const w2 = await hub.hire({ platform: "claude", cwd: dir, name: "Lena" });
  const [, mika, lena] = adapters;
  const mark = (n: string) => `echo start-${n} >> marks; sleep 0.5; echo end-${n} >> marks`;
  hub.submitPlan(m.id, "Both", [
    { id: "t1", to: "Mika", title: "One", body: "one", accept: ["ok"], verify: mark("one") },
    { id: "t2", to: "Lena", title: "Two", body: "two", accept: ["ok"], verify: mark("two") },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  hub.reportDone(w1.id, "done"); mika.finish();
  hub.reportDone(w2.id, "done"); lena.finish();
  assert.equal(plan.items[0].verifyRun?.queued, undefined, "the first starts at once");
  assert.equal(plan.items[1].verifyRun?.status, "running", "the page still shows it running");
  assert.equal(plan.items[1].verifyRun?.queued, true, "and that it waits its turn");
  await until(() => plan.status === "done");
  assert.equal(plan.items[1].verifyRun?.queued, undefined);
  assert.deepEqual(readFileSync(marks, "utf8").trim().split("\n"), ["start-one", "end-one", "start-two", "end-two"]);

  // A gate asked for while a verify runs waits; cancelled meanwhile, it is taken out of the line and never starts.
  hub.submitPlan(m.id, "Slow", [{ id: "t1", to: "Mika", title: "Slow", body: "slow", accept: ["ok"], verify: mark("three") }]);
  hub.submitPlan(m.id, "Gated", [{ id: "t1", to: "Lena", title: "Gated", body: "gated", accept: ["ok"] }], "touch gate-ran");
  const [, slow, gated] = hub.snapshot().plans;
  hub.resolvePlan(slow.id, true);
  hub.resolvePlan(gated.id, true);
  hub.reportDone(w1.id, "done"); mika.finish();
  hub.reportDone(w2.id, "done"); lena.finish();
  assert.equal(gated.status, "gating");
  await until(() => gated.gateRun?.queued === true);
  hub.cancelPlan(gated.id);
  assert.equal(gated.gateRun?.status, "cancelled");
  await until(() => slow.status === "done");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(existsSync(join(dir, "gate-ran")), false, "the cancelled gate never ran");
  assert.equal(gated.status, "cancelled");
  assert.equal(gated.gateRun?.queued, undefined);
});

test("verify: a second failure fails the item with the command's output, and the manager hears", async () => {
  const dir = tmp("atrium-verify-");
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const [mgr, mika] = adapters;
  hub.submitPlan(m.id, "Broken", [{ id: "t1", to: "Mika", title: "Fix", body: "fix", accept: ["tests pass"], verify: "echo two tests failed; exit 3" }]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  hub.reportDone(w.id, "fixed"); mika.finish();
  await until(() => mika.prompts.length === 2);
  hub.reportDone(w.id, "fixed, really"); mika.finish();
  await until(() => plan.status === "blocked");
  assert.equal(plan.items[0].status, "failed");
  assert.match(plan.items[0].summary!, /the office ran `echo two tests failed; exit 3` on the result and it exited 3\nOutput \(last lines\):\ntwo tests failed\nThe worker reported: fixed, really/);
  assert.match(mgr.prompts.at(-1)!, /# Plan "Broken" is stuck[\s\S]*failed — the office ran/);
  // The manager's retry gives the worker a fresh pair of attempts.
  hub.retryItem(m.id, plan.id, "t1", "look at the second test");
  assert.equal(plan.items[0].verifyReworks, 0);
  assert.equal(mika.prompts.length, 3);
});

test("verify in a worktree: what the command leaves behind is not integrated", async () => {
  const root = makeRepo();
  const { hub, adapters } = makeHub({ worktreeRoot: tmp("atrium-wt-") });
  const m = await hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  hub.submitPlan(m.id, "Notes", [{ id: "t1", to: "Mika", title: "Write notes", body: "notes", accept: ["NOTES.md exists"], verify: "test -f NOTES.md && echo junk > build.log" }]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(w.worktree!, "NOTES.md"), "notes\n");
  hub.reportDone(w.id, "done"); adapters[1].finish();
  await until(() => plan.status === "done");
  assert.equal(git(root, ["ls-tree", "--name-only", plan.branch!]), "NOTES.md\nREADME.md");
  assert.ok(!existsSync(join(w.worktree!, "build.log")));
});

test("a check item takes no verify command", async () => {
  const { hub } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  assert.match(hub.submitPlan(m.id, "p", [{ id: "c", to: "Mika", title: "Check", body: "c", check: true, verify: "true" }]), /c is a check: it has no verify command of its own/);
});

// ---- the one who checks did not write the work ------------------------------

test("a check by an author is refused, naming who can take it; the setting turns the rule off", async () => {
  const { hub } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const items = (checker: string) => [
    { id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] },
    { id: "t2", to: "Mika", title: "More", body: "w", depends_on: ["t1"], accept: ["ok"] },
    { id: "v", to: checker, title: "Verify", body: "v", depends_on: ["t2"], check: true },
  ];
  assert.match(hub.submitPlan(m.id, "p", items("Mika")), /v is a check given to Mika, who also wrote t1, t2: .*Nobody else on the team can take it: hire_worker one more/);
  await hub.hire({ platform: "codex", cwd: "/tmp", name: "Jun" });
  assert.match(hub.submitPlan(m.id, "p", items("Mika")), /Give it to Jun \(Codex\)\./);
  assert.equal(hub.snapshot().plans.length, 0);
  assert.match(hub.submitPlan(m.id, "p", items("Jun")), /3 item\(s\)/);

  // Codex is not to be used for checks: Jun cannot take it either.
  hub.updateSettings({ platforms: { codex: { checker: false } } });
  assert.match(hub.submitPlan(m.id, "p2", items("Jun")), /v is a check given to Jun, but Codex is not to be used for checks/);
  hub.updateSettings({ independentChecks: false, platforms: { codex: { checker: true } } });
  assert.match(hub.submitPlan(m.id, "p3", items("Mika")), /3 item\(s\)/);
});

// ---- nothing waits for ever -------------------------------------------------

test("sweep: a task that ran out of time is told to stop and fails with the reason", async () => {
  const { hub, adapters } = makeHub();
  hub.updateSettings({ taskTimeoutMin: 30 });
  const w = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const task = hub.assign({ assigneeId: w.id, title: "Long one" });
  const now = Date.now();
  hub.sweep(now + 29 * MIN);
  assert.equal(adapters[0].interrupted, 0);
  hub.sweep(now + 31 * MIN);
  assert.equal(adapters[0].interrupted, 1);
  hub.sweep(now + 31 * MIN + 1000);
  assert.equal(adapters[0].interrupted, 1, "told once");
  adapters[0].finish();
  assert.equal(task.status, "failed");
  assert.match(task.summary!, /stopped by the office: still not finished after 30 minutes/);
});

test("sweep: an agent that does not stop when told is given up on, and its next work starts", async () => {
  const { hub, adapters } = makeHub();
  hub.updateSettings({ taskTimeoutMin: 30 });
  const w = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const first = hub.assign({ assigneeId: w.id, title: "Stuck" });
  const second = hub.assign({ assigneeId: w.id, title: "Next" });
  const now = Date.now();
  hub.sweep(now + 31 * MIN);
  adapters[0].status("idle");
  hub.sweep(now + 31 * MIN + 30_000);
  assert.equal(first.status, "running", "it still has its minute to stop");
  hub.sweep(now + 32 * MIN + 1000);
  assert.equal(first.status, "failed");
  assert.equal(second.status, "running");
});

test("sweep: time spent waiting for the user in the terminal is not the task's; 0 minutes means no limit", async () => {
  const { hub, adapters } = makeHub();
  hub.updateSettings({ taskTimeoutMin: 30, waitingAlertMin: 5 });
  const w = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const task = hub.assign({ assigneeId: w.id, title: "Needs a permission" });
  adapters[0].status("waiting");
  const now = Date.now();
  hub.sweep(now + 300 * MIN);
  assert.equal(adapters[0].interrupted, 0, "the user is who is late, not the agent");
  // The user hears about it instead, once it has waited long enough.
  assert.deepEqual(needs(hub, now + 4 * MIN), []);
  const [need] = needs(hub, now + 12 * MIN);
  assert.equal(need.kind, "waiting");
  assert.match(need.text, /Mika has been waiting for an answer in its terminal for 12 min, on "Needs a permission"/);
  await assert.rejects(answerNeed(hub, need.id, "yes"), /that no longer waits|answer it in the agent's own terminal/);
  adapters[0].status("working");
  assert.deepEqual(needs(hub, now + 12 * MIN), []);

  hub.updateSettings({ taskTimeoutMin: 0 });
  hub.sweep(now + 10_000 * MIN);
  assert.equal(adapters[0].interrupted, 0);
  assert.equal(task.status, "running");
});

test("sweep: work queued for someone whose terminal is gone fails, so its plan gets stuck instead of hanging", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const [mgr, mika] = adapters;
  mika.status("offline");
  hub.submitPlan(m.id, "p", [{ id: "t1", to: "Mika", title: "Work", body: "w", accept: ["ok"] }]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  assert.equal(plan.items[0].status, "queued");
  hub.sweep(Date.now() + 10_000);
  assert.equal(plan.items[0].status, "queued", "a terminal may only be starting");
  hub.sweep(Date.now() + 2 * MIN);
  assert.equal(plan.items[0].status, "failed");
  assert.equal(plan.status, "blocked");
  assert.match(mgr.prompts.at(-1)!, /Mika is offline: its terminal is gone/);
});

// ---- the user's limits ------------------------------------------------------

test("limits: no more workers on a turn than the settings allow, per platform and in all; raising a limit starts what waited", async () => {
  const { hub, adapters } = makeHub();
  hub.updateSettings({ maxConcurrent: 2, platforms: { claude: { maxConcurrent: 1 } } });
  const m = await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Nadia" });
  const c1 = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const c2 = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Lena" });
  const x1 = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Jun" });
  const x2 = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Otto" });
  const tasks = [c1, c2, x1, x2].map((e) => hub.assign({ assigneeId: e.id, title: `for ${e.name}` }));
  assert.deepEqual(tasks.map((t) => t.status), ["running", "queued", "running", "queued"], "one Claude worker at a time, two workers in all");
  // The manager is never held back by the limits.
  assert.equal(hub.instruct("how is it going?").status, "running");
  assert.equal(m.currentTaskId !== undefined, true);

  adapters[3].finish(); // Jun ends: room for one more in all, and Otto is not a Claude worker
  assert.deepEqual(tasks.map((t) => t.status), ["running", "queued", "done", "running"]);
  hub.updateSettings({ maxConcurrent: 3, platforms: { claude: { maxConcurrent: 2 } } });
  assert.deepEqual(tasks.map((t) => t.status), ["running", "running", "done", "running"]);
});

test("limits: work held back by them is told to the user, at once for a platform switched off, after a while for a limit", async () => {
  const { hub } = makeHub();
  hub.updateSettings({ maxConcurrent: 1 });
  await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  const b = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Jun" });
  const ta = hub.assign({ assigneeId: a.id, title: "first" });
  const tb = hub.assign({ assigneeId: b.id, title: "behind the limit" });
  assert.deepEqual([ta.status, tb.status], ["running", "queued"]);
  assert.deepEqual(hub.held().map((h) => [h.employee.name, h.task.title, h.hold.why]), [["Jun", "behind the limit", "office"]], "Mika is on a turn: only Jun is held");
  const held = (at: number) => needs(hub, at).filter((n) => n.kind === "held");
  assert.equal(held(Date.now()).length, 0, "waiting behind a limit is ordinary queuing: not told at once");
  const later = held(tb.updatedAt + 31 * MIN);
  assert.equal(later.length, 1, "told after HELD_ALERT_MIN");
  assert.match(later[0].text, /Jun's work \("behind the limit"\) has been queued for 31 min because a limit on how much runs at once is reached \(at most 1 at once in the whole office\)/);

  hub.updateSettings({ maxConcurrent: 3, platforms: { codex: { enabled: false } } });
  assert.equal(tb.status, "queued", "Codex switched off: Jun's work does not start");
  const off = held(Date.now());
  assert.equal(off.length, 1, "a platform switched off holds the work for ever: told at once");
  assert.match(off[0].text, /Codex is switched off in the settings, so it will not start/);
  assert.equal(off[0].office, hub.officeName(b));
  await assert.rejects(answerNeed(hub, off[0].id, "ok"), /nothing to answer here/);

  hub.updateSettings({ platforms: { codex: { enabled: true } } });
  assert.equal(tb.status, "running", "switched on again: it starts");
  assert.deepEqual(hub.held(), [], "and nothing is held any more");
  assert.equal(held(Date.now() + 60 * MIN).length, 0);
});

test("settings: a platform switched off or kept out of a role hires nobody; a default model goes to new hires", async () => {
  const root = tmp("atrium-set-");
  mkdirSync(join(root, "shop"));
  const { hub } = makeHub({ projectsRoot: root });
  hub.updateSettings({ platforms: { agy: { enabled: false }, codex: { manager: false }, pi: { worker: false, model: "anthropic/claude-haiku-5-5" } } });
  await assert.rejects(hub.hire({ platform: "agy", cwd: "shop" }), /Antigravity is switched off in the office's settings/);
  await assert.rejects(hub.hire({ platform: "codex", role: "manager" }), /Codex is not to be used as a manager/);
  const boss = await hub.hire({ platform: "pi", role: "manager", name: "Boss" });
  assert.equal(boss.model, "anthropic/claude-haiku-5-5");
  assert.match(await hub.hireWorker(boss.id, "pi", "shop"), /^Cannot hire on Pi: Pi is not to be used as a worker.*Hire on claude or codex instead\.$/);
  assert.match(await hub.hireWorker(boss.id, "codex", "shop", "Jun"), /^Hired Jun \(Codex\)/);
  // Changed while the office runs: the next hire goes by the new rule.
  hub.updateSettings({ platforms: { pi: { worker: true } } });
  assert.match(await hub.hireWorker(boss.id, "pi", "shop", "Pia"), /^Hired Pia \(Pi\)/);
});

test("settings: only what a change names changes, nonsense is refused whole, and they outlive a restart", () => {
  const d = defaultSettings();
  const next = mergeSettings(d, { taskTimeoutMin: 90, platforms: { pi: { model: " openai/gpt-6.1 ", checker: false } } });
  assert.equal(next.taskTimeoutMin, 90);
  assert.deepEqual(next.platforms.pi, { ...d.platforms.pi, model: "openai/gpt-6.1", checker: false });
  assert.deepEqual(next.platforms.claude, d.platforms.claude);
  assert.equal(mergeSettings(next, { platforms: { pi: { model: "" } } }).platforms.pi.model, undefined);
  assert.throws(() => mergeSettings(d, { maxConcurrent: 0 }), /maxConcurrent must be a whole number from 1 to 32/);
  assert.throws(() => mergeSettings(d, { platforms: { grok: {} } }), /unknown platform: grok/);
  assert.throws(() => mergeSettings(d, { platforms: { pi: { enabled: "yes" } } }), /pi\.enabled must be true or false/);
  assert.throws(() => mergeSettings(d, { colour: "blue" }), /unknown setting: colour/);
  assert.deepEqual(loadSettings({ maxConcurrent: "many" }), d, "stored nonsense falls back to the defaults");

  const store = new Store(":memory:");
  const { hub } = makeHub({ store });
  assert.throws(() => hub.updateSettings({ taskTimeoutMin: 45, maxConcurrent: -1 }));
  assert.equal(hub.settings.taskTimeoutMin, 60, "a refused change changes nothing");
  hub.updateSettings({ taskTimeoutMin: 45 });
  assert.equal(makeHub({ store }).hub.settings.taskTimeoutMin, 45);
});

// ---- what a restart keeps ---------------------------------------------------

test("an open question and what the user put aside are still there after a restart", async () => {
  const store = new Store(":memory:");
  const { hub } = makeHub({ store });
  const w = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Mika" });
  hub.askManager(w.id, "Which database?");
  hub.askManager(w.id, "And which port?");
  const [q1, q2] = needs(hub);
  hub.dismiss(q2.id);

  const again = makeHub({ store });
  await again.hub.restore();
  const open = needs(again.hub);
  assert.deepEqual(open.map((n) => n.text), ["Which database?"]);
  await answerNeed(again.hub, q1.id, "SQLite");
  assert.match(again.adapters[0].prompts.at(-1)!, /Answer from the user to your question "Which database\?":\nSQLite/);
  assert.equal(store.listQuestions().length, 1, "the answered one is gone, the one put aside is still kept");
  await again.hub.fire(w.id);
  assert.equal(store.listQuestions().length, 0, "nobody is left to hear the answer");
});

// ---- one hub per data folder ------------------------------------------------

test("lock: a second hub on the same data folder is refused; a dead hub's lock is taken over", () => {
  const file = join(tmp("atrium-lock-"), "hub.lock");
  const release = takeLock(file, "http://127.0.0.1:4800", process.pid);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, process.pid);
  // Another live process (our parent) holding it: refused, naming it.
  writeFileSync(file, JSON.stringify({ pid: process.ppid, url: "http://127.0.0.1:4811", at: 1 }));
  assert.throws(() => takeLock(file, "http://127.0.0.1:4800", process.pid), new RegExp(`another Atrium hub \\(pid ${process.ppid}, http://127\\.0\\.0\\.1:4811\\) already runs`));
  release();
  assert.ok(existsSync(file), "a lock that is someone else's is not removed");
  // A pid nobody has: the hub that wrote it is gone.
  writeFileSync(file, JSON.stringify({ pid: 2 ** 22 - 3, url: "x", at: 1 }));
  const mine = takeLock(file, "http://127.0.0.1:4800", process.pid);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, process.pid);
  mine();
  assert.ok(!existsSync(file));
  // A file that is no lock at all is taken over too.
  writeFileSync(file, "not json");
  takeLock(file, "u", process.pid)();
  assert.ok(!existsSync(file));
});

// ---- Pi as a fourth platform ------------------------------------------------

test("pi: the office tools come from an extension written for the run; the manager gets no tool that writes", () => {
  const dir = tmp("atrium-pi-");
  const opts = (role: "worker" | "manager"): StartOptions => ({ cwd: "/tmp", model: "anthropic/claude-haiku-5-5", readOnly: role === "manager", office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role } });
  const worker = vendorArgs("pi", join(dir, "w"), opts("worker"));
  assert.deepEqual(worker.slice(0, 5), ["-e", join(dir, "w", "office.ts"), "--model", "anthropic/claude-haiku-5-5", "--session-id"]);
  const ext = readFileSync(join(dir, "w", "office.ts"), "utf8");
  assert.match(ext, /^export default function \(pi\) \{\n  pi\.registerMcpServer\("office", \{"command":/);
  assert.match(ext, /"ATRIUM_AGENT_ID":"abc","ATRIUM_ROLE":"worker"/);
  assert.match(ext, /"exposure":"direct"/);
  assert.deepEqual(vendorArgs("pi", join(dir, "m"), opts("manager")).slice(2, 4), ["--tools", "read,grep,find,ls,mcp__office__*"]);
});

test("pi auth check: ready is signed in to that provider, not_ready says how to sign in", () => {
  assert.deepEqual(piAccount('{"status":"ready","provider":"anthropic"}', "anthropic/x"), { state: "in", plan: "anthropic", limits: [] });
  const out = piAccount('{"status":"not_ready","provider":"anthropic","reason":"credentials_not_configured"}', "anthropic/x");
  assert.equal(out.state, "out");
  assert.match(out.detail!, /pi auth login anthropic/);
  assert.equal(piAccount("", "a/b").state, "unknown");
  assert.equal(piAccount('{"status":"invalid","reason":"expired"}', "a/b").detail, "expired");
});

test("a plan card without commands says what the result rests on", () => {
  const plan = { id: "p", title: "Notes", items: [{ id: "t1", to: "Kai", title: "Add notes", body: "", dependsOn: [], kind: "work", accept: ["notes.md exists"], status: "planned" }], status: "proposed", proposedBy: "m", createdAt: 0, updatedAt: 0 } as Plan;
  assert.match(planCard(plan, (to) => to), /No gate command: the result rests on the workers' own reports\./);
});

test("codex in a worktree: the project it belongs to is trusted too, so it starts without a question", () => {
  const root = makeRepo(), wt = join(tmp("atrium-wt-"), "desk");
  git(root, ["worktree", "add", "-q", "-b", "desk", wt]);
  const args = vendorArgs("codex", tmp("atrium-codex-"), { cwd: wt, readOnly: false, office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role: "worker" } });
  assert.deepEqual(args.filter((a) => a.includes("trust_level")), [`projects.${JSON.stringify(wt)}.trust_level="trusted"`, `projects.${JSON.stringify(root)}.trust_level="trusted"`]);
  const plain = vendorArgs("codex", tmp("atrium-codex-"), { cwd: "/tmp", readOnly: false, office: { script: "/x", hubUrl: "http://x", agentId: "a", role: "worker" } });
  assert.equal(plain.filter((a) => a.includes("trust_level")).length, 1, "outside git: the folder itself");
});

test("an agent that never gets past starting is shown as waiting in its terminal", async () => {
  const { hub, adapters } = makeHub();
  const w = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Elif" });
  const t0 = Date.now();
  assert.deepEqual(hub.waiting(t0 + 10 * MIN), [], "idle after starting: nothing to say");
  adapters[0].events.emit({ type: "status", status: "starting" });
  assert.deepEqual(hub.waiting(t0 + 1 * MIN), [], "starting takes a moment");
  assert.equal(hub.waiting(t0 + 4 * MIN)[0]?.employee.id, w.id);
  assert.match(needs(hub, t0 + 4 * MIN)[0].title, /Elif waits in its terminal/);
  adapters[0].status("idle");
  assert.deepEqual(hub.waiting(t0 + 10 * MIN), []);
});

test("claude: the browser is given only when the setting says so, to read without asking and never to act without asking", () => {
  const dir = tmp("atrium-chrome-");
  const opts = (chrome: boolean, role: "worker" | "manager" = "worker"): StartOptions => ({ cwd: dir, chrome, readOnly: role === "manager", office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role } });
  const off = vendorArgs("claude", join(dir, "off"), opts(false));
  assert.ok(off.includes("--no-chrome") && !off.includes("--chrome"));
  assert.equal(off[off.indexOf("--allowedTools") + 1], "mcp__office");
  for (const role of ["worker", "manager"] as const) {
    const on = vendorArgs("claude", join(dir, role), opts(true, role));
    assert.ok(on.includes("--chrome") && !on.includes("--no-chrome"));
    const allowed = on[on.indexOf("--allowedTools") + 1].split(",");
    assert.deepEqual(allowed, ["mcp__office", ...CHROME_READS]);
    assert.deepEqual(JSON.parse(readFileSync(on[on.indexOf("--settings") + 1], "utf8")).permissions.allow.slice(2), CHROME_READS);
    for (const acts of ["computer", "form_input", "javascript_tool", "file_upload", "browser_batch"]) assert.ok(!allowed.includes(`mcp__claude-in-chrome__${acts}`), `${acts} stays a question`);
  }
  // The other vendors have no such browser: the setting changes nothing for them.
  assert.deepEqual(vendorArgs("codex", join(dir, "c1"), opts(true)), vendorArgs("codex", join(dir, "c1"), opts(false)));
});

test("claude: no agent is offered the auto-mode setup, and every role keeps its permission mode", () => {
  const dir = tmp("atrium-automode-");
  const start = (role: "worker" | "manager" | "post"): string[] => vendorArgs("claude", join(dir, role), {
    cwd: dir, readOnly: role === "manager", allow: role === "post" ? [`Edit(/${dir}/**)`] : undefined,
    office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role },
  });
  const mode = (args: string[]) => (args.includes("--permission-mode") ? args[args.indexOf("--permission-mode") + 1] : undefined);
  for (const role of ["worker", "manager", "post"] as const) {
    const args = start(role);
    const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    assert.deepEqual(settings.skillOverrides, { "auto-mode-setup": "off" }, `${role}: no setup offer`);
    assert.equal(settings.permissions.defaultMode, undefined, `${role}: the settings choose no mode`);
    assert.equal(settings.skipAutoPermissionPrompt, undefined);
  }
  assert.equal(mode(start("worker")), undefined, "a worker keeps Claude Code's own starting mode");
  assert.equal(mode(start("manager")), "dontAsk", "read-only by refusals, never plan mode");
  assert.equal(mode(start("post")), "dontAsk");
});

test("agy: who it is travels in its environment; its settings hold for the run; the manager can neither write nor run", () => {
  const dir = tmp("atrium-agy-");
  const opts = (role: "worker" | "manager"): StartOptions => ({ cwd: dir, model: "gemini-x", readOnly: role === "manager", office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role } });
  assert.deepEqual(launchEnv("agy", dir, opts("worker")), { ATRIUM_HUB_URL: "http://127.0.0.1:4800", ATRIUM_AGENT_ID: "abc", ATRIUM_ROLE: "worker" });
  assert.deepEqual(launchEnv("claude", dir, opts("worker")), {}, "the others are told in their arguments");
  const worker = vendorArgs("agy", join(dir, "w"), opts("worker"));
  assert.deepEqual([worker[0], ...worker.slice(2)], ["--settings", "--mode", "auto", "--model", "gemini-x"]);
  assert.deepEqual(JSON.parse(worker[1]), { permissions: { allow: ["mcp(office/*)"] }, trustedWorkspaces: [dir] });
  const manager = vendorArgs("agy", join(dir, "m"), opts("manager"));
  assert.deepEqual(JSON.parse(manager[1]).permissions, { allow: ["mcp(office/*)"], deny: ["write_file(*)", "command(*)"] });
  assert.equal(manager.includes("--mode"), false, "plan mode would hold back the office tools as well");
});

test("agy can be hired only once its global configuration starts this office's bridge", () => {
  const file = join(tmp("atrium-agy-"), "mcp_config.json");
  assert.equal(agyHasOffice("/x/office-mcp.ts", file), false, "no file");
  writeFileSync(file, "");
  assert.equal(agyHasOffice("/x/office-mcp.ts", file), false, "an empty file");
  writeFileSync(file, JSON.stringify({ mcpServers: { office: { command: "node", args: ["/other/office-mcp.ts"] } } }));
  assert.equal(agyHasOffice("/x/office-mcp.ts", file), false, "another office's bridge");
  writeFileSync(file, JSON.stringify({ mcpServers: { office: { command: "node", args: ["/x/office-mcp.ts"], disabled: true } } }));
  assert.equal(agyHasOffice("/x/office-mcp.ts", file), false, "switched off");
  writeFileSync(file, JSON.stringify({ mcpServers: { office: { command: "node", args: ["/x/office-mcp.ts"], disabled: false } } }));
  assert.equal(agyHasOffice("/x/office-mcp.ts", file), true);
});
