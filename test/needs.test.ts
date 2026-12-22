import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { OUT_OF_TIME, STUCK_MANAGER, STUCK_YOURS, outOfTime, prCard, prStuck, proofLines, answerNeed, inQuiet, needs, pending, pendingView, reminder, Reminders, stuckCard, stuckWithManager, type Need } from "../src/hub/needs.ts";
import { decides } from "../src/hub/waiting.ts";
import { defaultSettings, loadSettings, mergeSettings } from "../src/hub/settings.ts";
import type { AgentAdapter, AgentEvent, Plan, Platform } from "../src/core/types.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commitAll, git } from "../src/hub/git.ts";
import { makeRepo, tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(p: Platform) { this.platform = p; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(t: string) { this.prompts.push(t); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() {}
}

async function office(manager = true) {
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const m = manager ? await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Mori" }) : undefined;
  const w = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Kai" });
  return { hub, adapters, m, w };
}

const ITEMS = [{ id: "t1", to: "Kai", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }];

test("a submitted plan waits on the user; approving it with another gate starts the plan", async () => {
  const { hub, adapters, m } = await office();
  assert.deepEqual(needs(hub), []);
  hub.submitPlan(m!.id, "Notes", ITEMS, "test -f notes.md");
  const plan = hub.snapshot().plans[0];
  const [need] = needs(hub);
  assert.equal(need.id, `plan:${plan.id}`);
  assert.equal(need.title, "Approve plan: Notes");
  assert.match(need.text, /t1 → Kai: Add notes/);
  assert.deepEqual(need.options, ["approve", "reject"]);
  await answerNeed(hub, need.id, "gate: npm test");
  assert.equal(plan.status, "running");
  assert.equal(plan.gate, "npm test");
  assert.equal(adapters[1].prompts.length, 1, "Kai got the item");
  assert.deepEqual(needs(hub), []);
  await assert.rejects(answerNeed(hub, need.id, "approve"), /no longer waits/);
});

test("any other answer to a plan sends it back to the manager with that as the reason", async () => {
  const { hub, adapters, m } = await office();
  hub.submitPlan(m!.id, "Notes", ITEMS);
  await answerNeed(hub, needs(hub)[0].id, "split it in two");
  assert.equal(hub.snapshot().plans.length, 0);
  assert.match(adapters[0].prompts.at(-1)!, /Reason: split it in two/);
});

test("a question for the user waits on the user, one for the manager does not; the answer reaches the asker", async () => {
  const withManager = await office();
  withManager.hub.askManager(withManager.w.id, "Which port?");
  assert.deepEqual(needs(withManager.hub), []);

  const { hub, adapters, w } = await office(false);
  hub.askManager(w.id, "Which port?");
  const [need] = needs(hub);
  assert.equal(need.kind, "question");
  assert.equal(need.title, "Kai asks");
  assert.equal(need.text, "Which port?");
  await answerNeed(hub, need.id, "8080");
  assert.match(adapters[0].prompts.at(-1)!, /8080/);
  assert.deepEqual(needs(hub), []);
});

test("a need the user put aside is left out", async () => {
  const { hub, m } = await office();
  hub.submitPlan(m!.id, "Notes", ITEMS);
  const id = needs(hub)[0].id;
  hub.dismiss(id);
  assert.deepEqual(needs(hub), []);
});

// ---- how much waits on the user, and when to remind them -------------------------------------

const HOUR = 3_600_000;
/** 2026-12-07 at that hour on this computer's clock. */
const at = (h: number, m = 0) => new Date(2026, 11, 7, h, m).getTime();
const need = (kind: Need["kind"], since?: number, id = `${kind}:${Math.random()}`): Need => ({ id, kind, title: "", text: "", options: [], office: "Main", since });
const R = () => defaultSettings().reminders;

test("the reminders are a setting, with their defaults, filled in for what an older version stored", () => {
  assert.deepEqual(R(), { thresholds: [3, 6], staleHours: 24, repeatHours: 4, quiet: { from: "22:00", to: "09:00" }, banner: true, mac: true });
  const old: any = defaultSettings();
  delete old.reminders;
  assert.deepEqual(loadSettings(old).reminders, R());
  assert.deepEqual(mergeSettings(old, { notify: false }).reminders, R());
  const s = mergeSettings(defaultSettings(), { reminders: { thresholds: [10, 2, 2], quiet: { from: "7:30" }, banner: false } });
  assert.deepEqual(s.reminders, { ...R(), thresholds: [2, 10], quiet: { from: "07:30", to: "09:00" }, banner: false });
  assert.equal(mergeSettings(s, { reminders: { quiet: null } }).reminders.quiet, null);
});

test("reminder settings that make no sense are refused, changing nothing", () => {
  const s = defaultSettings();
  for (const bad of [
    { thresholds: [0] }, { thresholds: [-1] }, { thresholds: [1.5] }, { thresholds: "3" }, { thresholds: Array(11).fill(1) },
    { staleHours: -1 }, { staleHours: 24 * 31 }, { repeatHours: -2 }, { repeatHours: 0.5 },
    { quiet: { from: "25:00" } }, { quiet: { to: "9" } }, { quiet: { from: "09:00", to: "09:00" } }, { quiet: "22-9" }, { quiet: { from: "22:00", till: "1" } },
    { banner: "yes" }, { mac: 1 }, { sms: true },
  ]) assert.throws(() => mergeSettings(s, { reminders: bad }), undefined, JSON.stringify(bad));
  assert.throws(() => mergeSettings(s, { reminders: null }));
  assert.deepEqual(s.reminders, R());
});

test("what waits is counted in all and by its four kinds", () => {
  const p = pending([need("plan", 5), need("referral"), need("question", 3), need("waiting"), need("stuck"), need("refused"), need("setup"), need("land"), need("pr", 9, "pr:p1:ready"), need("pr", 1, "pr:p2:stuck:0")]);
  assert.equal(p.total, 10);
  assert.deepEqual(p.groups, { approve: 2, answer: 2, stuck: 4, merge: 2 });
  assert.equal(p.oldest, 1);
  assert.equal(pending([]).oldest, undefined);
});

test("a reminder is due when the count reaches a threshold, and says which", () => {
  const two = pending([need("plan"), need("plan")]), three = pending([...Array(3)].map(() => need("question"))), seven = pending([...Array(7)].map(() => need("question")));
  assert.equal(reminder(two, R(), at(12)).due, false);
  assert.deepEqual(reminder(three, R(), at(12)), { due: true, reasons: [{ kind: "count", count: 3, threshold: 3 }], quiet: false, banner: true });
  assert.deepEqual(reminder(seven, R(), at(12)).reasons, [{ kind: "count", count: 7, threshold: 6 }]);
  assert.equal(reminder(seven, { ...R(), thresholds: [] }, at(12)).due, false, "no thresholds: never for the count");
});

test("a reminder is due when anything has waited 24 hours, however few wait", () => {
  const now = at(12);
  assert.equal(reminder(pending([need("plan", now - 23 * HOUR)]), R(), now).due, false);
  const old = pending([need("plan", now - 25 * HOUR)]);
  assert.deepEqual(reminder(old, R(), now).reasons, [{ kind: "stale", hours: 25 }]);
  assert.equal(reminder(old, { ...R(), staleHours: 0 }, now).due, false, "0: never for age");
  assert.equal(reminder(old, { ...R(), staleHours: 30 }, now).due, false);
});

test("the same count is reminded of once in 4 hours; another count is reminded of at once", () => {
  const r = new Reminders(), three = pending([...Array(3)].map(() => need("plan"))), four = pending([...Array(4)].map(() => need("plan")));
  assert.ok(r.next(three, R(), at(10)));
  assert.equal(r.next(three, R(), at(11)), undefined);
  assert.equal(r.next(three, R(), at(13, 59)), undefined);
  assert.ok(r.next(three, R(), at(14)), "4 hours later, again");
  assert.ok(r.next(four, R(), at(14, 1)), "a new count is said at once");
  assert.equal(r.next(four, R(), at(15)), undefined);
  // The page's banner is no notification: it stays while the reason does.
  assert.equal(reminder(four, R(), at(15)).banner, true);
});

test("nothing is reminded of in the quiet hours, which may run past midnight", () => {
  const q = R().quiet;
  assert.equal(inQuiet(q, at(22)), true);
  assert.equal(inQuiet(q, at(23, 30)), true);
  assert.equal(inQuiet(q, at(3)), true);
  assert.equal(inQuiet(q, at(8, 59)), true);
  assert.equal(inQuiet(q, at(9)), false);
  assert.equal(inQuiet(q, at(21, 59)), false);
  assert.equal(inQuiet({ from: "13:00", to: "14:00" }, at(13, 30)), true);
  assert.equal(inQuiet(null, at(23)), false);
  const many = pending([...Array(8)].map(() => need("plan", at(23) - 48 * HOUR)));
  assert.deepEqual(reminder(many, R(), at(23)), { due: false, reasons: [{ kind: "count", count: 8, threshold: 6 }, { kind: "stale", hours: 48 }], quiet: true, banner: false });
  const r = new Reminders();
  assert.equal(r.next(many, R(), at(23)), undefined);
  assert.equal(r.next(many, R(), at(8)), undefined);
  assert.ok(r.next(many, R(), at(9)), "said when the quiet hours end");
  assert.ok(new Reminders().next(many, { ...R(), quiet: null }, at(23)));
});

test("a channel switched off says nothing", async () => {
  const { hub, m } = await office();
  for (const t of ["a", "b", "c"]) hub.submitPlan(m!.id, t, ITEMS);
  hub.updateSettings({ reminders: { quiet: null } });
  assert.equal(pendingView(hub).reminder.banner, true);
  hub.updateSettings({ reminders: { banner: false } });
  const v = pendingView(hub);
  assert.equal(v.reminder.due, true, "still due: the count is still shown");
  assert.equal(v.reminder.banner, false, "but no banner");
  assert.equal(v.total, 3);
  assert.deepEqual(v.groups, { approve: 3, answer: 0, stuck: 0, merge: 0 });
  // The notification is sent by the hub only when both its switch and notify are on.
  const server = readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8");
  assert.match(server, /const rem = r\.mac && hub\.settings\.notify \? reminders\.next\(p, r\) : undefined;\n\s*if \(rem\) say\(/);
});

test("however much waits on the user, no work is held back or put off", async () => {
  const { hub, adapters, m } = await office();
  hub.updateSettings({ reminders: { quiet: null, thresholds: [1] } });
  for (let i = 0; i < 30; i++) hub.submitPlan(m!.id, `Plan ${i}`, ITEMS);
  const v = pendingView(hub);
  assert.equal(v.total, 30);
  assert.equal(v.reminder.due, true);
  // A plan approved now starts at once, and work given directly goes out at once.
  await answerNeed(hub, needs(hub)[0].id, "approve");
  assert.equal(adapters[1].prompts.length, 1, "Kai got the item at once");
  const other = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Ana" });
  const t = hub.assign({ assigneeId: other.id, title: "Do it", body: "now" });
  assert.notEqual(t.status, "queued", "not held back by what waits");
  assert.equal(adapters.at(-1)!.prompts.length, 1);
  assert.equal(pendingView(hub).total, 29);
});

test("the reminder settings are kept: a hub started again on the same store has them", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "atrium-rem-")), file = join(dir, "db.sqlite");
  try {
    const make = () => new Hub({ store: new Store(file), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
    make().updateSettings({ reminders: { thresholds: [2, 9], staleHours: 12, repeatHours: 1, quiet: { from: "23:00", to: "07:30" }, banner: false, mac: false } });
    assert.deepEqual(make().settings.reminders, { thresholds: [2, 9], staleHours: 12, repeatHours: 1, quiet: { from: "23:00", to: "07:30" }, banner: false, mac: false });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an answer is said to come from whoever gave it: the user on the card, the manager with answer_question", async () => {
  const { hub, adapters, m, w } = await office();
  hub.askManager(m!.id, "Which database?");
  const first = hub.snapshot().questions[0];
  await answerNeed(hub, needs(hub).find((n) => n.kind === "question")!.id, "SQLite");
  // Before it, the hub's line: which message (the question's id) and from whom.
  assert.equal(adapters[0].prompts.at(-1)!, `[Atrium message ${first.id.slice(0, 8)} from the user; question of 15 characters]\nAnswer from the user to your question "Which database?":\nSQLite`);
  hub.askManager(w.id, "Which port?");
  const q = hub.snapshot().questions[0];
  assert.match(hub.answerQuestion(m!.id, q.id, "5432"), /Answer delivered to Kai/);
  await new Promise((r) => setImmediate(r));
  assert.equal(adapters[1].prompts.at(-1)!, `[Atrium message ${q.id.slice(0, 8)} from the manager; question of 11 characters]\nAnswer from the manager to your question "Which port?":\n5432`);
});

test("replying to an open question in the conversation answers it; one answered already goes to whoever leads its office now", async () => {
  const { hub, adapters, m } = await office();
  const before = adapters[0].prompts.length;
  hub.askManager(m!.id, "Two things:\n1. Which database?\n2. Which port?");
  const q = hub.snapshot().questions[0];
  assert.equal(needs(hub).filter((n) => n.kind === "question").length, 1);
  const t = await hub.instructReply("1 SQLite, 2 5432", { question: q.id, part: 1 });
  // Delivered as the answer, with the question, from the user: no new turn of work is queued for it.
  assert.equal(adapters[0].prompts.at(-1)!, `[Atrium message ${q.id.slice(0, 8)} from the user; question of 45 characters]\nAnswer from the user to your question "Two things:\n1. Which database?\n2. Which port?":\n1 SQLite, 2 5432`);
  assert.equal(adapters[0].prompts.length, before + 1);
  assert.equal(hub.snapshot().questions.length, 0);
  assert.deepEqual(needs(hub).filter((n) => n.kind === "question"), []);
  // In the conversation: what the user said, done, quoting the question, and nothing new to read.
  const kept = hub.snapshot().tasks.find((x) => x.id === t.id)!;
  assert.deepEqual([kept.status, kept.createdBy, kept.assigneeId, kept.body], ["done", "user", m!.id, "# Instruction from the user\n1 SQLite, 2 5432"]);
  assert.deepEqual([kept.replyTo!.kind, kept.replyTo!.id, kept.replyTo!.from, kept.replyTo!.part, kept.replyTo!.excerpt], ["question", q.id, "Mori", 1, "1. Which database?"]);
  assert.ok(hub.read.includes(t.id));

  // Answered already: a reply to it is new work for whoever leads that office now.
  const again = await hub.instructReply("make it 5433", { question: q.id });
  assert.equal(again.assigneeId, m!.id);
  assert.equal(again.replyTo!.kind, "question");
  // Mori ends the turn the answer started; the reply is the next one.
  adapters[0].events.emit({ type: "done", stopReason: "end_turn" });
  adapters[0].events.emit({ type: "status", status: "idle" });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(adapters[0].prompts.at(-1)!, /# Replying to\nThe user is replying to Mori's question of [\s\S]*# Instruction from the user\nmake it 5433/);
  await assert.rejects(hub.instructReply("x", { question: "never-asked" }), /no question never-asked/);
});

test("land card priority: nothingToLand > resolving > conflicts > gateOutdated > land", async () => {
  const root = makeRepo();
  const adapters: Fake[] = [];
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"),
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
  });
  hub.updateSettings({ independentChecks: false, language: "zh-TW" });
  const m = await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Mori" });
  const w = await hub.hire({ platform: "codex", cwd: root, name: "Kai" });
  hub.submitPlan(m.id, "排序測試", [{ id: "t1", to: "Kai", title: "Edit", body: "Edit", accept: ["ok"] }], "true");
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(w.worktree!, "README.md"), "# Plan edit\n");
  hub.reportDone(w.id, "done");
  adapters[1].events.emit({ type: "done", stopReason: "end_turn" });
  adapters[1].events.emit({ type: "status", status: "idle" });
  for (const end = Date.now() + 30_000; plan.status !== "done";) {
    if (Date.now() > end) throw new Error("gate timeout");
    await new Promise((r) => setTimeout(r, 15));
  }

  // 1. Clean + valid gate -> land
  let card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, ["land"]);
  assert.match(card.title, /^可以合併：/);

  // 2. Branch advances without conflict -> gateOutdated -> rerun gate
  const wt = tmp("atrium-outdated-");
  git(root, ["worktree", "add", "-q", wt, plan.branch!]);
  writeFileSync(join(wt, "extra.txt"), "extra\n");
  commitAll(wt, "extra commit");
  git(root, ["worktree", "remove", "--force", wt]);
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, ["rerun gate"]);

  // 3. Checkout conflicts too -> clashes outranks gateOutdated -> resolve
  writeFileSync(join(root, "README.md"), "# Conflicting checkout\n");
  commitAll(root, "conflict");
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, ["resolve"]);
  assert.match(card.title, /^合併不了，和你的專案資料夾衝突：/);

  // 4. Resolving started -> resolving outranks clashes -> options: []
  hub.resolvePlanConflict(plan.id);
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, []);
  assert.match(card.title, /^解衝突中：/);

  // 5. Branch deleted -> nothingToLand outranks resolving -> empty card
  git(root, ["branch", "-D", plan.branch!]);
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, []);
  assert.match(card.title, /^計畫做完了，沒有改動要合併：/);
});

// ---- a stuck plan: its manager's to put right, or the user's to decide -------------------------

test("a stuck plan is its manager's while they are at it after an item failed; in every other case, and where it cannot be told, it is the user's to decide", () => {
  const m = { id: "m1" };
  const p = (over: Partial<Plan> = {}) => ({ id: "p1", title: "Notes", proposedBy: "m1", status: "blocked", createdAt: 0, updatedAt: 0, items: [{ id: "a", to: "Kai", title: "a", body: "", dependsOn: [], kind: "work", status: "failed", summary: "broke" }], ...over }) as Plan;
  const task = (over: object) => ({ assigneeId: "w1", createdBy: "user", status: "running" as const, ...over });
  const theirs = task({ assigneeId: "m1", createdBy: "hub" }), fix = task({ createdBy: "m1" });
  // The manager reads the report (a task of theirs runs or waits), or a fix they gave out by hand is being done.
  assert.equal(stuckWithManager(p(), m, [theirs], []), true);
  assert.equal(stuckWithManager(p(), m, [{ ...theirs, status: "queued" }], []), true);
  assert.equal(stuckWithManager(p(), m, [fix], []), true);
  // The user's: the gate failed; nobody leads; the manager asked the user; the manager was told and stopped; only other plans' items of theirs run; no item failed (it cannot be told why it stopped).
  const gate = { status: "failed", command: "npm test", startedAt: 0, results: [] } as Plan["gateRun"];
  assert.equal(stuckWithManager(p({ gateRun: gate }), m, [theirs], []), false, "gate failed");
  assert.equal(stuckWithManager(p(), undefined, [theirs], []), false, "no manager");
  assert.equal(stuckWithManager(p(), m, [theirs], [{ employeeId: "m1" }]), false, "the manager asked the user");
  assert.equal(stuckWithManager(p(), m, [theirs], [{ employeeId: "m1", forManager: true }, { employeeId: "w1" }]), true, "somebody else's question, or one for the manager, changes nothing");
  assert.equal(stuckWithManager(p(), m, [], []), false, "told, and stopped");
  assert.equal(stuckWithManager(p(), m, [{ ...theirs, status: "done" }, { ...fix, status: "failed" }], []), false, "what is over is not being at it");
  assert.equal(stuckWithManager(p(), m, [task({ createdBy: "m1", planId: "p2" })], []), false, "an item of another plan of theirs");
  assert.equal(stuckWithManager(p({ items: [{ ...p().items[0], status: "blocked" }] }), m, [theirs], []), false, "no item failed");

  // The card says which in its first sentence, in both languages; the two begin differently.
  assert.match(stuckCard(p(), true, true), /^Atrium：計畫「Notes」卡住了，等負責人處理；/);
  assert.match(stuckCard(p(), true), /^Atrium：計畫「Notes」卡住了，等你決定；/);
  assert.match(stuckCard(p(), false, true), /^Atrium: plan "Notes" is stuck and with its manager;/);
  assert.match(stuckCard(p(), false), /^Atrium: plan "Notes" is stuck and yours to decide;/);
  for (const zh of [true, false]) assert.match(stuckCard(p(), zh, true), /• a（Kai）失敗：broke|• a \(Kai\) failed: broke/);
});

test("in the office: the stuck plan's card is titled 等你決定 and counts while nobody is at it; 等負責人處理 and only told while its manager works on it; 等你決定 again once they ask the user", async () => {
  const { hub, m } = await office();
  hub.updateSettings({ language: "zh-TW" });
  hub.submitPlan(m!.id, "Notes", ITEMS);
  await answerNeed(hub, needs(hub)[0].id, "approve");
  // (The plan as the hub holds it: stopped, its item failed.)
  const plan = hub.snapshot().plans[0];
  Object.assign(plan.items[0], { status: "failed", summary: "broke" });
  plan.status = "blocked";
  const card = () => needs(hub).find((n) => n.kind === "stuck")!;
  const looks = () => { const n = card(); return [n.title, decides(n), n.options, n.text.split("\n")[0]]; };
  // Its manager has nothing running: nobody is at it.
  for (const t of hub.snapshot().tasks) if (t.assigneeId === m!.id) t.status = "done";
  assert.deepEqual(looks(), ["計畫卡住，等你決定：Notes", true, ["cancel plan"], "Atrium：計畫「Notes」卡住了，等你決定；目前什麼都不能合併。"]);
  // The manager is given the report and works on it.
  hub.assign({ assigneeId: m!.id, title: "Plan stuck: Notes", body: "…", createdBy: "hub" });
  assert.deepEqual(looks(), ["計畫卡住，等負責人處理：Notes", false, ["cancel plan"], "Atrium：計畫「Notes」卡住了，等負責人處理；目前什麼都不能合併。"]);
  assert.ok(STUCK_MANAGER.some((h) => card().title.startsWith(h)) && !STUCK_YOURS.some((h) => card().title.startsWith(h)));
  // They ask the user: the user's again.
  hub.askManager(m!.id, "Cancel it, or try another way?");
  assert.deepEqual(looks().slice(0, 2), ["計畫卡住，等你決定：Notes", true]);
  // In English.
  hub.updateSettings({ language: "en" });
  assert.equal(card().title, "Stuck, yours to decide: Notes");
});

// ---- a branch's check: waiting for its turn, and stopped at the time limit ---------------------

test("a branch's card says 排隊中 while its check waits behind another command, and that it runs once its turn has come; stopped at the time limit, how long it ran and what the limit is", () => {
  const b = (check: object) => ({ root: "/w", branch: "atrium/desk-sora-1", ahead: 1, name: "Sora", working: false, subjects: [], files: [], clash: [], checkCommand: "npm test", check: { commit: "abcdef1234", command: "npm test", status: "running", startedAt: 0, ...check } }) as never;
  assert.deepEqual(proofLines(b({ queued: true }), true), ["驗證：`npm test` 排隊中，前面有別的指令在跑。"]);
  assert.deepEqual(proofLines(b({ queued: true }), false), ["Check: `npm test` is queued behind another command the office is running."]);
  assert.deepEqual(proofLines(b({}), true), ["驗證：辦公室正在跑 `npm test`…"]);
  assert.deepEqual(proofLines(b({ status: "failed", timedOut: true, exitCode: null, output: "a\nb", endedAt: 600_000 }), true), ["驗證：辦公室在 abcdef1 上跑 `npm test`，超過時間被停掉。停掉前最後印出的：", "```", "a\nb", "```"]);
  assert.deepEqual(proofLines(b({ status: "failed", exitCode: 1, output: "1 failing", endedAt: 5 }), true), ["驗證：辦公室在 abcdef1 上跑了 `npm test` → ✗ 沒過（exit 1）", "```", "1 failing", "```"]);
  // Ten minutes, as the office's limit is: said in minutes; a short one in seconds.
  assert.equal(outOfTime({ startedAt: 0, endedAt: 600_400 }, 600_000, true), "辦公室的驗證指令跑了 10 分鐘還沒跑完，被停掉了。這不代表有測試沒過。時間上限是 10 分鐘；可以按「重新驗收」再跑一次。");
  assert.equal(outOfTime({ startedAt: 0, endedAt: 600_400 }, 600_000), `The office's check ran for 10 min without finishing and was stopped. This does not mean a test failed. The time limit is 10 min; "recheck" runs it again.`);
  assert.deepEqual(OUT_OF_TIME, ["超過時間：", "Out of time: "]);
});

test("a pull request that is stuck: the hub keeps why as a code and the card writes the sentence in its language; the values of checks and review are Chinese on a Chinese card; a sentence kept before that is shown as it is", () => {
  const OLD = "the office sent work back 3 times for this pull request and it is still not green";
  // The three codes the hub writes (hub.ts #pushPr and #followPr), in both languages. English is the sentence it used to keep.
  assert.deepEqual([prStuck("sent_back:3", true), prStuck("sent_back:3")], ["辦公室為這個 PR 把工作退回了 3 次，檢查還是沒有全過。", OLD]);
  assert.deepEqual([prStuck("no_item", true), prStuck("no_item")], ["沒有已經做完的項目可以把這些問題退回去。", "there is no finished work item to send the findings back to"]);
  assert.deepEqual([prStuck("push_failed:remote: Permission denied", true), prStuck("push_failed:remote: Permission denied")], ["修好的結果推送不上去（git 說：remote: Permission denied）", "the fixed result could not be pushed: remote: Permission denied"]);
  // What a plan already holds (the sentences of before, or anything else) comes out untouched, in either language.
  for (const kept of [OLD, "there is no finished work item to send the findings back to", "the fixed result could not be pushed: fatal: no", "sent_back:x", ""]) assert.deepEqual([prStuck(kept, true), prStuck(kept)], [kept, kept]);
  const hub = readFileSync(fileURLToPath(new URL("../src/hub/hub.ts", import.meta.url)), "utf8");
  assert.deepEqual(hub.match(/pr\.stuck = (?!undefined)[^;]+;/g), ["pr.stuck = `push_failed:${(r.err || r.out).slice(0, 300)}`;", 'pr.stuck = "no_item";', "pr.stuck = `sent_back:${pr.fixes}`;"], "the hub writes codes, and only these three");

  const plan = (pr: object) => ({ id: "p1", title: "登入頁", items: [], pr: { url: "https://github.com/x/site/pull/7", checks: "failing", review: "changes_requested", fixes: 3, mergeable: false, stuck: "sent_back:3", ...pr } }) as unknown as Plan;
  assert.equal(prCard(plan({}), false, true), [
    "Atrium：「登入頁」的 PR 沒辦法自己走完。", "https://github.com/x/site/pull/7", "辦公室為這個 PR 把工作退回了 3 次，檢查還是沒有全過。",
    "檢查：沒過。審查：要求修改。它和基底分支有衝突。", "到 GitHub 上看，或從審查頁把項目退回並說明要怎麼做。"].join("\n"));
  const line = (pr: object) => prCard(plan(pr), false, true).split("\n")[3];
  assert.deepEqual([line({ checks: "passing", review: "approved", mergeable: true }), line({ checks: "pending", review: "none", mergeable: null }), line({ checks: "none", review: "none", mergeable: true })],
    ["檢查：通過。審查：已核准。", "檢查：還在跑。審查：還沒有人看。", "檢查：沒有設定。審查：還沒有人看。"]);
  // The whole Chinese card, for each code: no English word but the names PR, GitHub, Atrium, the address, and what git said in its brackets.
  for (const stuck of ["sent_back:3", "no_item", "push_failed:remote: Permission denied"]) {
    const bare = prCard(plan({ stuck }), false, true).replace("https://github.com/x/site/pull/7", "").replace(/（git 說：[^）]*）/, "").replace(/\b(Atrium|PR|GitHub)\b/g, "");
    assert.doesNotMatch(bare, /[A-Za-z_]/, stuck);
  }
  // The English card is as it was, and one kept from before is as it was in Chinese too.
  assert.equal(prCard(plan({}), false).split("\n").slice(2, 4).join("\n"), `${OLD}\nChecks: failing. Review: changes requested. It conflicts with its base.`);
  assert.equal(prCard(plan({ stuck: OLD }), false, true).split("\n")[2], OLD);
});

test("a plan to approve comes with its gate and the number of its items beside its words: 80 items are cut at a length and the two are still whole; none has no gate", async () => {
  const { hub, m } = await office();
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, to: "Kai", title: `Count shelf ${i + 1}`, body: "Count it.", accept: [`shelf ${i + 1} is counted`], verify: `test -f shelf-${i + 1}.txt` }));
  hub.submitPlan(m!.id, "Eighty", many(80), "make check");
  hub.submitPlan(m!.id, "Twelve", many(12), "make check");
  hub.submitPlan(m!.id, "Notes", ITEMS);
  const [long, twelve, none] = ["Eighty", "Twelve", "Notes"].map((t) => needs(hub).find((n) => n.title === `Approve plan: ${t}`)!);
  assert.deepEqual([long.items, long.gate, long.text.endsWith("\n… (cut)"), long.text.length <= 3920, long.text.includes("make check")], [80, "make check", true, true, false], "the words are cut as before; the gate is not lost with them");
  assert.deepEqual([twelve.items, twelve.gate, twelve.text.endsWith("make check\n\nAnswer \"approve\", or \"gate: <command>\" to approve with another gate (\"gate: none\" for none), or anything else to send it back with that as the reason.")], [12, "make check", true]);
  assert.deepEqual([none.items, "gate" in none], [1, false]);
  // The gate is the one of now: approving with another changes the plan, and a card of another kind has neither.
  hub.askManager(m!.id, "Which one?");
  for (const n of needs(hub).filter((x) => x.kind !== "plan")) assert.deepEqual(["gate" in n, "items" in n], [false, false], n.kind);
});
