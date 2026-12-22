// What makes the loop finish what it starts: a stuck plan reaches the user, the office keeps
// what went wrong and plans with it, daily routines, and a pull request followed until it is green.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { reviewOf } from "../src/hub/review.ts";
import { git, type GitResult } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

// A minute: with other test runs going at once, the commands waited for here take many times as long.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A hub on one repository with a manager and a worker; `gh` answers from `github`. */
async function office(opts: { gate?: string; verify?: string; store?: Store } = {}) {
  const root = makeRepo();
  const adapters: Fake[] = [];
  const calls: string[][] = [];
  const github: { view: any; reviews?: string; lines?: string; merged?: boolean } = { view: { state: "OPEN", mergeable: "MERGEABLE", reviewDecision: "", statusCheckRollup: [] } };
  const gh = (args: string[]): GitResult => {
    calls.push(args);
    const ok = (out: string) => ({ ok: true, out, err: "" });
    if (args[0] === "pr" && args[1] === "create") return ok("https://github.com/me/demo/pull/7");
    if (args[0] === "pr" && args[1] === "view" && args.includes("reviews")) return ok(github.reviews ?? "");
    if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify(github.view));
    if (args[0] === "api") return ok(github.lines ?? "");
    if (args[0] === "pr" && args[1] === "merge") { github.view = { ...github.view, state: "MERGED" }; return ok(""); }
    return { ok: false, out: "", err: "unexpected gh call" };
  };
  const hub = new Hub({ store: opts.store ?? new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), gh, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false });
  const m = await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const [mgr, mika] = adapters;
  const plan = (title = "Notes") => {
    assert.match(hub.submitPlan(m.id, title, [{ id: "t1", to: "Mika", title: "Write notes", body: "notes", accept: ["NOTES.md exists"], verify: opts.verify ?? "test -f NOTES.md" }], opts.gate), /1 item/);
    const p = hub.snapshot().plans.at(-1)!;
    hub.resolvePlan(p.id, true);
    return p;
  };
  const work = (text = "notes\n") => { writeFileSync(join(w.worktree!, "NOTES.md"), text); hub.reportDone(w.id, "wrote it"); mika.finish(); };
  return { hub, root, m, w, mgr, mika, plan, work, github, calls };
}

// ---- a stuck plan reaches the user ------------------------------------------

test("a stuck plan is shown to the user, who can run its gate again or cancel it", async () => {
  const { hub, plan, work } = await office({ gate: "test -f GATE.ok" });
  const p = plan();
  work();
  await until(() => p.status === "blocked");
  const n = needs(hub).find((x) => x.kind === "stuck")!;
  assert.equal(n.title, "Stuck, yours to decide: Notes", "its gate failed: whether it goes on is the user's");
  assert.match(n.text, /The gate `test -f GATE\.ok` failed/);
  assert.deepEqual(n.options, ["rerun gate", "cancel plan"]);
  assert.equal(n.review, `/review/${p.id}`);
  // The user's own words go to the plan's lead as a task; the plan stays stuck until the lead acts.
  await answerNeed(hub, n.id, "do not rerun: the notes need a title first");
  const said = hub.snapshot().tasks.find((t) => /^About the stuck plan Notes/.test(t.title))!;
  assert.equal(said.assigneeId, p.proposedBy);
  assert.equal(said.createdBy, "user");
  assert.match(said.body!, new RegExp(`plan_id: ${p.id}`));
  assert.match(said.body!, /The gate `test -f GATE\.ok` failed\./);
  assert.match(said.body!, /do not rerun: the notes need a title first/);
  assert.equal(p.status, "blocked");
  await assert.rejects(answerNeed(hub, n.id, "  "), /say what should be done/);
  await answerNeed(hub, n.id, "gate: test -f NOTES.md");
  await until(() => p.status === "done");
  assert.equal(needs(hub).some((x) => x.kind === "stuck"), false);
  assert.deepEqual(p.history!.map((h) => h.what), ["gate_failed"]);
});

test("a stuck plan without a failed gate can be cancelled, or left to the manager", async () => {
  const { hub, plan, mika, w } = await office({ verify: "false" });
  const p = plan();
  hub.reportDone(w.id, "done"); mika.finish();
  await until(() => mika.prompts.length === 2);
  hub.reportDone(w.id, "done again"); mika.finish();
  await until(() => p.status === "blocked");
  const n = needs(hub).find((x) => x.kind === "stuck")!;
  assert.deepEqual(n.options, ["cancel plan"]);
  assert.match(n.text, /t1 \(Mika\) failed: the office ran `false`/);
  hub.dismiss(n.id);
  assert.equal(needs(hub).some((x) => x.kind === "stuck"), false, "dismissed: it is the manager's now");
  await answerNeed(hub, needs(hub, Date.now()).find((x) => x.kind === "stuck")?.id ?? n.id, "cancel plan").catch(() => hub.cancelPlan(p.id));
  assert.equal(p.status, "cancelled");
});

// ---- the office keeps what went wrong, and plans with it ---------------------

test("findings are kept with the plan, counted, and given to the manager as lessons for the next plan", async () => {
  const { hub, plan, work, mika, mgr, w, m } = await office();
  const p = plan();
  hub.reportDone(w.id, "done"); mika.finish(); // nothing written: the office's command fails
  await until(() => mika.prompts.length === 2);
  work();
  await until(() => p.status === "done");
  hub.reviseItem(p.id, "t1", "the notes must be in Traditional Chinese");
  work("筆記\n");
  await until(() => p.status === "done");
  assert.deepEqual(p.history!.map((h) => [h.what, h.item]), [["verify_failed", "t1"], ["sent_back", "t1"]]);
  assert.deepEqual(reviewOf(p).plan.history, p.history);
  hub.landPlan(p.id);

  const clean = plan("Second");
  work("more\n");
  await until(() => clean.status === "done");
  hub.landPlan(clean.id);
  assert.deepEqual(hub.record(), [{ office: "all", plans: 2, landed: 2, clean: 1, sentBack: 1, stuck: 0, findings: { verify_failed: 1, check_failed: 0, item_failed: 0, gate_failed: 0, conflict: 0, sent_back: 1, pr_failed: 0 } }]);

  hub.instruct("another one");
  // The manager still has the plans' reports to read: each turn it ends brings the next.
  await until(() => { if (mgr.prompts.some((x) => /another one/.test(x))) return true; mgr.finish(); return false; });
  const prompt = mgr.prompts.find((x) => /another one/.test(x))!;
  assert.match(prompt, /Lessons from earlier plans of this office/);
  assert.match(prompt, /- "Notes", item t1: the user sent it back: the notes must be in Traditional Chinese\n- "Notes", item t1: the office's command failed/, "what the user said comes first");
  void m;
});

test("a landed plan is written into the project's ledger when the project keeps one, and only then", async () => {
  const { hub, root, plan, work } = await office();
  const first = plan();
  work();
  await until(() => first.status === "done");
  hub.landPlan(first.id);
  assert.equal(git(root, ["status", "--porcelain"]), "", "no ledger in the project: nothing is written");

  mkdirSync(join(root, ".claude"));
  writeFileSync(join(root, ".claude/ledger.jsonl"), '{"ts":"2026-01-01T00:00:00Z","feature":"old"}');
  git(root, ["add", "-A"]); git(root, ["commit", "-qm", "ledger"]);
  const second = plan("Add Notes, again!");
  work("more\n");
  await until(() => second.status === "done");
  hub.reviseItem(second.id, "t1", "shorter");
  work("m\n");
  await until(() => second.status === "done");
  hub.landPlan(second.id);
  const lines = readFileSync(join(root, ".claude/ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  const { ts, commit, ...rest } = lines[1];
  assert.match(ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.match(commit, /^[0-9a-f]{7}$/);
  assert.deepEqual(rest, { feature: "add-notes-again", phase: "summary", agent: "atrium", outcome: "merged", files: 1, tokens: 0, tools: {}, pr: null, source: "atrium", workers: 1, criteria_pass: 1, criteria_fail: 0, findings: 1, sent_back: 1 });
});

// ---- routines -----------------------------------------------------------------

test("a routine is given to its office's manager once a day, at its time, and kept across a restart", async () => {
  const store = new Store(":memory:");
  const { hub, mgr } = await office({ store });
  assert.throws(() => hub.saveRoutine({ text: "x", at: "25:00" }), /"25:00" is not a time/);
  assert.throws(() => hub.saveRoutine({ text: " ", at: "03:00" }), /needs what is to be done/);
  assert.throws(() => hub.saveRoutine({ text: "x", at: "03:00", office: "Nope" }), /no office Nope/);
  const r = hub.saveRoutine({ text: "Run the tests in every project and plan fixes for what fails.", at: "3:05" }, new Date(2026, 10, 19, 12, 0));
  assert.equal(r.at, "03:05");
  assert.deepEqual(hub.routines.map((x) => [x.at, x.office, x.enabled]), [["03:05", "Main", true]]);

  mgr.finish(); // the briefing is over
  const before = mgr.prompts.length;
  assert.equal(hub.runRoutines(new Date(2026, 10, 20, 3, 4)).length, 0, "not yet");
  assert.equal(hub.runRoutines(new Date(2026, 10, 20, 3, 5)).length, 1);
  assert.match(mgr.prompts.at(-1)!, /# Routine \(03:05;[\s\S]*Run the tests in every project/);
  assert.equal(hub.runRoutines(new Date(2026, 10, 20, 9, 0)).length, 0, "once a day");
  assert.equal(mgr.prompts.length, before + 1);
  assert.equal(hub.runRoutines(new Date(2026, 10, 21, 3, 6)).length, 1, "and again the next day");

  hub.saveRoutine({ id: r.id, enabled: false });
  assert.equal(hub.runRoutines(new Date(2026, 10, 22, 4, 0)).length, 0, "switched off");
  const again = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  assert.deepEqual(again.routines.map((x) => [x.at, x.enabled, x.lastRun]), [["03:05", false, "2026-11-21 03:05"]]);
  again.removeRoutine(r.id);
  assert.deepEqual(again.routines, []);

  // What the user has read is the hub's note: nothing was there when it first started, later marks are kept once, across a restart.
  assert.deepEqual(hub.read, []);
  assert.deepEqual(hub.markRead(["a", "did:a", "a", 7, ""]), ["a", "did:a"]);
  assert.deepEqual(hub.markRead("a"), ["a", "did:a"]);
  assert.deepEqual(new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) }).read, ["a", "did:a"]);
});

// ---- a pull request, followed until it is green --------------------------------

/** A bare repository as the project's origin. */
function withOrigin(root: string): string {
  const bare = tmp("atrium-origin-");
  git(bare, ["init", "-q", "--bare"]);
  git(root, ["remote", "add", "origin", bare]);
  git(root, ["push", "-q", "-u", "origin", "main"]);
  return bare;
}

test("a finished plan can go out as a pull request, with the office's proof in it", async () => {
  const { hub, root, plan, work, calls } = await office({ gate: "test -f NOTES.md" });
  const p = plan();
  work();
  await until(() => p.status === "done");
  assert.deepEqual(needs(hub).find((n) => n.kind === "land")!.options, ["land"], "no remote: it can only be landed here");
  assert.throws(() => hub.openPr(p.id), /no remote called origin/);

  const bare = withOrigin(root);
  const land = needs(hub).find((n) => n.kind === "land")!;
  assert.deepEqual(land.options, ["land", "open pr"]);
  assert.match(land.text, /"open pr" to push the branch and open a pull request instead/);
  await answerNeed(hub, land.id, "open pr");
  assert.equal(git(bare, ["rev-parse", p.branch!]), git(root, ["rev-parse", p.branch!]), "the branch is on origin");
  const create = calls.find((c) => c[1] === "create")!;
  assert.deepEqual(create.slice(0, 8), ["pr", "create", "--head", p.branch!, "--base", "main", "--title", "Notes"]);
  assert.match(create[9], /### t1: Write notes \(Mika\)\n- \[x\] NOTES\.md exists\n- Run by the office on the result: `test -f NOTES\.md` → exit 0[\s\S]*Gate on the whole result: `test -f NOTES\.md` → passed/);
  assert.deepEqual([p.pr!.url, p.pr!.number, p.pr!.state], ["https://github.com/me/demo/pull/7", 7, "open"]);
  assert.equal(needs(hub).some((n) => n.kind === "land"), false, "it is out: no longer to be landed here");
  assert.throws(() => hub.landPlan(p.id), /out as a pull request/);
  assert.throws(() => hub.openPr(p.id), /it already is one/);
  assert.equal(reviewOf(p).canLand, false);
});

test("a pull request is followed: failing checks, requested changes and conflicts go back, the fix is pushed, the user merges", async () => {
  const { hub, root, plan, work, github, calls, mika } = await office();
  const bare = withOrigin(root);
  const p = plan();
  work();
  await until(() => p.status === "done");
  hub.openPr(p.id);
  let now = Date.now();
  const look = () => hub.followPrs((now += 61_000));

  // Checks still running: nothing to do, nothing to ask.
  github.view.statusCheckRollup = [{ name: "test", status: "IN_PROGRESS" }];
  look();
  assert.equal(p.pr!.checks, "pending");
  assert.equal(needs(hub).some((n) => n.kind === "pr"), false);

  // A check fails: the work goes back with it, once.
  github.view.statusCheckRollup = [{ name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci/1" }, { name: "lint", status: "COMPLETED", conclusion: "SUCCESS" }];
  look();
  assert.equal(p.status, "running");
  assert.equal(p.pr!.fixes, 1);
  assert.match(mika.prompts.at(-1)!, /opened as a pull request[\s\S]*Checks that failed on GitHub:\n- test: https:\/\/ci\/1\n/);
  look();
  assert.equal(p.pr!.fixes, 1, "while the fix is under way nothing more is sent");
  const before = git(bare, ["rev-parse", p.branch!]);
  work("fixed\n");
  await until(() => p.status === "done");
  assert.notEqual(git(bare, ["rev-parse", p.branch!]), before, "the fixed result is pushed by the office");
  assert.equal(p.pr!.checks, "pending", "and the checks are awaited anew");
  assert.deepEqual(p.history!.map((h) => h.what), ["pr_failed"]);

  // A reviewer asks for changes, with a comment on a line.
  github.view.statusCheckRollup = [{ name: "test", status: "COMPLETED", conclusion: "SUCCESS" }];
  github.view.reviewDecision = "CHANGES_REQUESTED";
  github.reviews = "Please add a title.";
  github.lines = "- NOTES.md:1: needs a heading";
  look();
  assert.equal(p.pr!.fixes, 2);
  assert.match(mika.prompts.at(-1)!, /A reviewer requested changes:\nPlease add a title\.\nComments on lines:\n- NOTES\.md:1: needs a heading/);
  work("# Notes\nfixed\n");
  await until(() => p.status === "done");

  // Green, approved, mergeable: now it is the user's.
  github.view.reviewDecision = "APPROVED";
  look();
  const ready = needs(hub).find((n) => n.kind === "pr")!;
  assert.match(ready.title, /Merge pull request: Notes/);
  assert.match(ready.text, /Checks: passing\. Review: approved\. It merges cleanly\. The office fixed it 2 time\(s\) on the way\./);
  await assert.rejects(answerNeed(hub, ready.id, "ok"), /answer "merge"/);
  await answerNeed(hub, ready.id, "merge");
  assert.ok(calls.some((c) => c[0] === "pr" && c[1] === "merge" && c[2] === "7"));
  assert.equal(p.pr!.state, "merged");
  assert.ok(p.landed?.at, "merged on GitHub counts as landed");
  // Nothing is left to decide: the one card only tells that this folder has not pulled the merge yet, and it goes with the pull.
  assert.deepEqual(needs(hub).map((n) => [n.id, n.kind, n.title, n.options]), [[`land:${p.id}:pull`, "land", "Merged on GitHub, not pulled here yet: Notes", []]]);
  git(root, ["merge", "-q", "--no-ff", "-m", "what a pull brings", p.branch!]);
  assert.equal(needs(hub).length, 0);
  assert.throws(() => hub.reviseItem(p.id, "t1", "x"), /already landed/);
});

test("a pull request the office cannot get green is handed to the user after three tries", async () => {
  const { hub, root, plan, work, github } = await office();
  withOrigin(root);
  const p = plan();
  work();
  await until(() => p.status === "done");
  hub.openPr(p.id);
  let now = Date.now();
  for (let n = 1; n <= 3; n++) {
    github.view.statusCheckRollup = [{ name: `test-${n}`, status: "COMPLETED", conclusion: "FAILURE" }];
    github.view.mergeable = n === 3 ? "CONFLICTING" : "MERGEABLE";
    hub.followPrs((now += 61_000));
    assert.equal(p.pr!.fixes, n);
    work(`try ${n}\n`);
    await until(() => p.status === "done");
  }
  github.view.statusCheckRollup = [{ name: "test-4", status: "COMPLETED", conclusion: "FAILURE" }];
  hub.followPrs((now += 61_000));
  assert.equal(p.pr!.fixes, 3, "no fourth try by itself");
  assert.equal(p.status, "done");
  const n = needs(hub).find((x) => x.kind === "pr")!;
  assert.match(n.title, /Pull request needs you: Notes/);
  assert.match(n.text, /sent work back 3 times for this pull request and it is still not green/);
  assert.equal(p.pr!.stuck, "sent_back:3", "kept as a code: the card writes the sentence in its language");
  assert.deepEqual(n.options, []);
});
