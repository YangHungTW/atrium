import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { answerNeed, inQuiet, needs, pending, pendingView, reminder, Reminders, type Need } from "../src/hub/needs.ts";
import { defaultSettings, loadSettings, mergeSettings } from "../src/hub/settings.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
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
  assert.match(card.title, /^合併計畫：/);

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
  assert.match(card.title, /^合併不了計畫：/);

  // 4. Resolving started -> resolving outranks clashes -> options: []
  hub.resolvePlanConflict(plan.id);
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, []);
  assert.match(card.title, /^解衝突中：/);

  // 5. Branch deleted -> nothingToLand outranks resolving -> empty card
  git(root, ["branch", "-D", plan.branch!]);
  card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, []);
  assert.match(card.title, /^沒有東西可以合併：/);
});
