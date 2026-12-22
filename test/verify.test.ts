// Work done outside plans is verified by the office before it is landed: the project's check
// command run by the hub on the branch's last commit, what the branch did to the tests shown, and
// for a bigger change a fresh reviewer (the platform set in the settings) that is given what was
// asked, the difference and the check's output, never the worker's own account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { git, mergeInto, tryGit } from "../src/hub/git.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { decides } from "../src/hub/waiting.ts";
import { isTestPath, testChanges, testNote, testsWeakened } from "../src/hub/verify.ts";
import { makeRepo, tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(opts: StartOptions) { this.started = opts; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const commit = (dir: string, msg: string) => { git(dir, ["add", "-A"]); git(dir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", msg]); };

async function office(reviewer: { platform: Platform | "off"; minLines: number } = { platform: "off", minLines: 80 }) {
  const root = makeRepo();
  const adapters: Fake[] = [];
  const store = new Store(":memory:");
  const hub = new Hub({
    store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), verifyBranches: true,
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
  });
  hub.updateSettings({ reviewer });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const mika = adapters[0];
  /** Mika does a task in her worktree and her turn ends: her branch waits in 待辦. */
  const work = (title: string, files: Record<string, string | null>) => {
    hub.assign({ assigneeId: a.id, title, body: `Please: ${title}. Acceptance: it works.` });
    for (const [p, t] of Object.entries(files)) {
      if (t === null) rmSync(join(a.worktree!, p));
      else { mkdirSync(join(a.worktree!, p, ".."), { recursive: true }); writeFileSync(join(a.worktree!, p), t); }
    }
    hub.reportDone(a.id, "All done, tests pass, trust me.");
    mika.finish();
  };
  const card = () => needs(hub).find((n) => n.kind === "branch");
  return { hub, root, a, mika, adapters, work, card, store };
}

test("what a branch does to the tests: deleted files, assertions taken out, a skip added are flagged; a test added is not", () => {
  for (const p of ["test/a.test.ts", "src/x.spec.js", "pkg/thing_test.go", "tests/test_api.py", "e2e/flow.ts", "__tests__/b.js"]) assert.ok(isTestPath(p), p);
  for (const p of ["src/hub/verify.ts", "README.md", "src/testing.ts"]) assert.ok(!isTestPath(p), p);
  const root = makeRepo();
  mkdirSync(join(root, "test"));
  writeFileSync(join(root, "test", "a.test.ts"), `test("a", () => {\n  assert.equal(f(1), 2);\n  assert.equal(f(2), 4);\n});\n`);
  writeFileSync(join(root, "test", "b.test.ts"), `test("b", () => { assert.ok(true); });\n`);
  commit(root, "tests");
  git(root, ["checkout", "-qb", "atrium/desk-x-11111111"]);
  writeFileSync(join(root, "test", "a.test.ts"), `test.skip("a", () => {\n  assert.equal(f(1), 2);\n});\n`);
  rmSync(join(root, "test", "b.test.ts"));
  commit(root, "make it pass");
  git(root, ["checkout", "-q", "main"]);
  const { tests, lines } = testChanges(root, "atrium/desk-x-11111111");
  assert.deepEqual(tests.deleted, ["test/b.test.ts"]);
  assert.equal(tests.removedAsserts, 2, "a line taken out of a, and b's");
  assert.equal(tests.addedSkips, 1);
  assert.ok(testsWeakened(tests));
  assert.ok(lines > 0);
  assert.match(testNote(tests, true), /^⚠ 測試可能被放寬：.*刪掉 test\/b\.test\.ts.*skip/);

  git(root, ["checkout", "-qb", "atrium/desk-y-22222222", "main"]);
  writeFileSync(join(root, "test", "c.test.ts"), `test("c", () => { assert.equal(g(), 1); });\n`);
  commit(root, "a test");
  git(root, ["checkout", "-q", "main"]);
  const added = testChanges(root, "atrium/desk-y-22222222").tests;
  assert.ok(!testsWeakened(added));
  assert.match(testNote(added, false), /^Tests: changes 1 test file/);
});

test("a waiting branch is checked by the hub on its last commit; failed, its card offers send back and land anyway, and landing without anyway is refused", async () => {
  const { hub, root, a, mika, work, card } = await office();
  hub.setCheckCommand(root, `test -f OK || { echo "OK is missing"; exit 3; }`);
  work("Add a changelog", { "CHANGELOG.md": "# Changes\n" });
  await until(() => card()?.title.startsWith("Not passed") ?? false);
  const c = card()!;
  assert.match(c.text, /Check: the office ran `test -f OK.*` on [0-9a-f]{7} → ✗ failed \(exit 3\)/);
  assert.match(c.text, /OK is missing/, "with what it printed");
  assert.deepEqual(c.options, ["send back", "land anyway", "recheck", "judge"]);
  assert.throws(() => hub.landBranch(root, a.branch!), /is not proven yet: its check failed .* Land it anyway, or send it back/);

  // Sent back: the worker gets what the check said, and that a test is never loosened to pass.
  await answerNeed(hub, c.id, "send back");
  const sent = mika.prompts.at(-1)!;
  assert.match(sent, /The office ran `test -f OK.*` on it and it exited 3/);
  assert.match(sent, /OK is missing/);
  assert.match(sent, /Never delete, skip or loosen a test/);
  writeFileSync(join(a.worktree!, "OK"), "");
  hub.reportDone(a.id, "fixed");
  mika.finish();
  // Its new last commit is checked again, and passes: the card offers land.
  await until(() => card()?.options[0] === "land");
  assert.match(card()!.text, /→ ✓ passed/);
  await answerNeed(hub, card()!.id, "land");
  assert.ok(existsSync(join(root, "CHANGELOG.md")) && existsSync(join(root, "OK")));
});

test("no check command: the card says how to set one, and an answer sets it; land anyway lands what failed", async () => {
  const { hub, root, work, card } = await office();
  work("Touch a file", { "a.txt": "a\n" });
  await until(() => Boolean(card()));
  assert.match(card()!.text, /this project has no check command yet/);
  assert.equal(card()!.options[0], "land", "nothing to wait for");
  await answerNeed(hub, card()!.id, "check: exit 1");
  assert.equal(hub.checkCommandOf(root), "exit 1");
  await until(() => card()?.options.includes("send back") ?? false);
  await answerNeed(hub, card()!.id, "land anyway");
  assert.ok(existsSync(join(root, "a.txt")));
});

test("a big change is reviewed by a fresh agent of the platform set, in a checkout of its last commit, given what was asked and never the worker's account; FAIL holds it, PASS lets it land", async () => {
  const { hub, root, a, adapters, work, card } = await office({ platform: "codex", minLines: 1 });
  hub.setCheckCommand(root, "true");
  work("Add a changelog", { "CHANGELOG.md": "# Changes\n" });
  await until(() => adapters.length === 2);
  const rev = adapters[1];
  assert.equal(rev.platform, "codex");
  const reviewer = hub.snapshot().employees.find((e) => e.platform === "codex")!;
  assert.ok(reviewer.reviews && rev.started?.cwd === reviewer.reviews.path, "it works in the throwaway checkout");
  assert.ok(existsSync(join(reviewer.reviews.path, "CHANGELOG.md")), "of exactly the branch's last commit");
  await until(() => rev.prompts.length > 0);
  const brief = rev.prompts.at(-1)!;
  assert.match(brief, /Please: Add a changelog\. Acceptance: it works\./, "what was asked");
  assert.match(brief, /`git diff [0-9a-f]{40} HEAD`/);
  assert.match(brief, /`true` → passed/);
  assert.match(brief, /approving flawed work is the failure to avoid/);
  assert.doesNotMatch(brief, /trust me/, "never the worker's own account");
  assert.match(card()!.text, /is reviewing it \(codex\)/);
  assert.throws(() => hub.landBranch(root, a.branch!), /its review is not done/);

  hub.reportDone(reviewer.id, "The changelog is empty of entries; the request wanted the last release listed.", "FAIL");
  rev.finish();
  await until(() => card()?.options[0] === "send back");
  assert.match(card()!.text, /Review \(.+\): ✗ FAIL: The changelog is empty/);
  await until(() => !hub.snapshot().employees.some((e) => e.id === reviewer.id));
  assert.ok(!existsSync(reviewer.reviews!.path), "the reviewer leaves and its checkout goes");

  // Fixed and checked again: a new reviewer for the new commit, and PASS lets it land.
  await answerNeed(hub, card()!.id, "send back");
  writeFileSync(join(a.worktree!, "CHANGELOG.md"), "# Changes\n\n## 1.0\n- first\n");
  hub.reportDone(a.id, "listed it");
  adapters[0].finish();
  await until(() => adapters.length === 3 && adapters[2].prompts.length > 0);
  const second = hub.snapshot().employees.find((e) => e.reviews && e.id !== reviewer.id)!;
  hub.reportDone(second.id, "Checked the file and ran the tests.", "PASS");
  adapters[2].finish();
  await until(() => card()?.options[0] === "land");
  assert.match(card()!.text, /✓ PASS: Checked the file/);
  await answerNeed(hub, card()!.id, "land");
});

test("small changes are not reviewed unless they weaken the tests; the reviewer setting takes off and a platform, and nothing else", async () => {
  const { hub, root, work, card, adapters } = await office({ platform: "claude", minLines: 100 });
  hub.setCheckCommand(root, "true");
  work("Tiny", { "a.txt": "a\n" });
  await until(() => card()?.options[0] === "land");
  assert.equal(adapters.length, 1, "no reviewer for 1 line");
  assert.throws(() => hub.updateSettings({ reviewer: { platform: "gpt" } }), /reviewer\.platform must be off or one of/);
  assert.throws(() => hub.updateSettings({ reviewer: { minLines: -1 } }), /reviewer\.minLines/);
  hub.updateSettings({ reviewer: { platform: "off" } });
  assert.deepEqual(hub.settings.reviewer, { platform: "off", minLines: 100 });
});

test("a worker is told to prove its work and never loosen a test; screenshots it gives with report_done are attached to its task, what is not a picture is said", async () => {
  const { Uploads } = await import("../src/hub/uploads.ts");
  const root = makeRepo(), store = new Store(":memory:"), adapters: Fake[] = [];
  const uploads = new Uploads({ dir: tmp("atrium-up-"), store });
  const hub = new Hub({ store, uploads, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const t = hub.assign({ assigneeId: a.id, title: "Restyle the button" });
  assert.match(adapters[0].prompts.at(-1)!, /Never delete, skip or loosen a test to make it pass/);
  assert.match(adapters[0].prompts.at(-1)!, /take a screenshot in that same session, look at it yourself, and give it to report_done\(screenshots\)/);
  // A 1×1 PNG the worker took, and a text file that is not one.
  writeFileSync(join(a.worktree!, "shot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  writeFileSync(join(a.worktree!, "notes.txt"), "hi");
  const said = await hub.keepScreenshots(a.id, ["shot.png", "notes.txt", "/nope/x.png"]);
  assert.match(said, /^1 screenshot\(s\) attached to the task\. Not attached: notes\.txt \(not a picture\), \/nope\/x\.png/);
  const kept = hub.snapshot().tasks.find((x) => x.id === t.id)!;
  assert.equal(kept.attachments?.length, 1);
  assert.equal(kept.attachments![0].name, "shot.png");
});

// ---- a check stopped at the time limit is not a check that failed ----------------------------

/** The hub's own log lines of branch checks while `fn` runs. */
async function logged(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [], was = console.error;
  console.error = (...a: unknown[]) => { const l = a.join(" "); if (l.startsWith("[check] ")) lines.push(l); else was(...a); };
  try { await fn(); } finally { console.error = was; }
  return lines;
}

test("a check stopped at the time limit (1 s, the command sleeps 5): the card is titled 超過時間 and says no test is said to have failed; one that exits 1 is 沒通過 as before; the log has a line when each check starts and one when it ends", async () => {
  const root = makeRepo(), adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), verifyBranches: true, gateTimeoutMs: 1000, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ reviewer: { platform: "off", minLines: 80 }, language: "zh-TW" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const card = () => needs(hub).find((n) => n.kind === "branch");
  const lines = await logged(async () => {
    hub.setCheckCommand(root, "echo counting; sleep 5");
    hub.assign({ assigneeId: a.id, title: "Add a changelog", body: "Please." });
    writeFileSync(join(a.worktree!, "CHANGELOG.md"), "# Changes\n");
    hub.reportDone(a.id, "done");
    adapters[0].finish();
    await until(() => card()?.options.includes("send back") ?? false);
    const late = card()!;
    assert.match(late.title, /^超過時間：Mika 的工作：/);
    // How long it ran is measured: stopped at 1 s, a busy computer reports it a little later (2 in a whole run of the tests). The limit is the one given.
    assert.match(late.text, /^辦公室的驗證指令跑了 [12] 秒還沒跑完，被停掉了。這不代表有測試沒過。時間上限是 1 秒；可以按「重新驗收」再跑一次。\n\nMika 在計畫之外做的工作/);
    assert.match(late.text, /驗證：辦公室在 [0-9a-f]{7} 上跑 `echo counting; sleep 5`，超過時間被停掉。停掉前最後印出的：\n```\ncounting\n```/);
    assert.doesNotMatch(`${late.title}\n${late.text}`, /沒有通過|沒通過|沒過（|✗/);
    assert.deepEqual(late.options, ["send back", "land anyway", "recheck", "judge"], "the same buttons as a check that failed");
    assert.equal(decides(late), true, "still the user's to decide");
    assert.throws(() => hub.landBranch(root, a.branch!), /is not proven yet: its check was stopped at the time limit \(echo counting; sleep 5\)\. Land it anyway, or send it back/);
    // In English.
    hub.updateSettings({ language: "en" });
    assert.match(card()!.title, /^Out of time: Mika's work: /);
    assert.match(card()!.text, /^The office's check ran for [12] s without finishing and was stopped\. This does not mean a test failed\. The time limit is 1 s; "recheck" runs it again\./);
    assert.doesNotMatch(card()!.text, /✗ failed|Not passed/);
    hub.updateSettings({ language: "zh-TW" });

    // The same branch with a command that really fails (exit 1): not passed, as before.
    hub.setCheckCommand(root, "echo two tests failed; exit 1");
    await until(() => card()?.title.startsWith("沒通過：") ?? false);
    assert.match(card()!.text, /^Mika 在計畫之外做的工作/);
    assert.match(card()!.text, /→ ✗ 沒過（exit 1）\n```\ntwo tests failed\n```/);
    assert.doesNotMatch(card()!.text, /超過時間|這不代表/);
    assert.deepEqual([card()!.options, decides(card()!)], [["send back", "land anyway", "recheck", "judge"], true]);
  });
  // Two lines for each of the two checks: when it started and when it ended, with how long it ran.
  const tip = "[0-9a-f]{7}", b = a.branch!.replace(/[/]/g, "\\/");
  assert.equal(lines.length, 4, lines.join("\n"));
  assert.match(lines[0], new RegExp(`^\\[check\\] ${b} at ${tip}: echo counting; sleep 5 started$`));
  assert.match(lines[1], new RegExp(`^\\[check\\] ${b} at ${tip}: echo counting; sleep 5 → failed \\(time limit\\) after [12] s$`));
  assert.match(lines[2], new RegExp(`^\\[check\\] ${b} at ${tip}: echo two tests failed; exit 1 started$`));
  assert.match(lines[3], new RegExp(`^\\[check\\] ${b} at ${tip}: echo two tests failed; exit 1 → failed \\(exit 1\\) after [01] s$`));
});

// ---- a worker's branch whose work is all in a plan's branch has no card of its own ------------

/**
 * A manager and two workers on one project. Mika did work outside any plan (her branch waits with a card of its own), and
 * then a plan took it in: its branch holds every commit of hers, as when a manager brings a worker's branch into the plan.
 * Kai's item of the plan still runs.
 */
async function planned() {
  const root = makeRepo(), adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), verifyBranches: true, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ reviewer: { platform: "off", minLines: 80 }, independentChecks: false });
  const lead = await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Nadia" });
  const mika = await hub.hire({ platform: "claude", cwd: root, name: "Mika" }), kai = await hub.hire({ platform: "claude", cwd: root, name: "Kai" });
  const cards = () => needs(hub).filter((n) => n.kind === "branch").map((n) => n.title);
  /** Mika does a task outside the plan: one more commit on her own branch. */
  const outside = (title: string, file: string) => { hub.assign({ assigneeId: mika.id, title, body: "Please." }); writeFileSync(join(mika.worktree!, file), `${title}\n`); hub.reportDone(mika.id, "done"); adapters[1].finish(); };
  outside("Add notes", "notes.md");
  await until(() => cards().length === 1);
  assert.match(cards()[0], /^Land Mika's work: Add notes/, "by itself it waits with its own card");
  hub.submitPlan(lead.id, "Notes", [{ id: "t1", to: "Kai", title: "Add more", body: "Add more.md", accept: ["it exists"] }]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  await until(() => Boolean(plan.branch) && tryGit(root, ["rev-parse", "--verify", "-q", `refs/heads/${plan.branch}`]).ok);
  assert.ok(mergeInto(root, plan.branch!, mika.branch!, "Bring Mika's notes into the plan").ok);
  // (The list of branches is the hub's own for some seconds: checking the branch again reads it anew.)
  const fresh = () => hub.recheckBranch(root, mika.branch!);
  fresh();
  /** Kai's item is done too: the plan is done and waits to be landed. */
  const finish = async () => { writeFileSync(join(kai.worktree!, "more.md"), "more\n"); hub.reportDone(kai.id, "added"); adapters[2].finish(); await until(() => plan.status === "done"); };
  return { hub, root, adapters, mika, kai, plan, cards, finish, outside, fresh };
}

test("a worker's branch whose commits are all in a plan's branch has no card of its own, while the plan runs and when it is done and not landed; one more commit the plan does not have, and it has its card", async () => {
  const { hub, root, mika, plan, cards, finish, outside } = await planned();
  const inPlan = () => tryGit(root, ["merge-base", "--is-ancestor", mika.branch!, plan.branch!]).ok;
  assert.equal(plan.status, "running");
  assert.ok(Number(tryGit(root, ["rev-list", "--count", `HEAD..${mika.branch}`]).out) > 0 && inPlan(), "her branch is ahead of the folder, and all of it is in the plan's branch");
  assert.deepEqual(cards(), [], "no card for her branch: it lands with the plan");
  assert.deepEqual(hub.deskBranches.map((b) => b.branch), [], "nor is it checked on its own");
  await finish();
  assert.deepEqual(needs(hub).filter((n) => n.kind === "land" || n.kind === "branch").map((n) => n.title), ["Land plan: Notes"], "done and not landed: the plan's card, and only that");

  // Work of hers outside the plan, on the same branch: the plan's branch does not hold it, and it waits by itself.
  outside("Fix a typo", "typo.md");
  await until(() => cards().length === 1);
  assert.equal(inPlan(), false);
  assert.match(cards()[0], /^Land Mika's work: Fix a typo/);
});

test("the plan is cancelled: the branch whose work was all in it has its card again", async () => {
  const { hub, mika, plan, cards } = await planned();
  assert.deepEqual(cards(), []);
  hub.cancelPlan(plan.id);
  assert.equal(plan.status, "cancelled");
  assert.match(cards().join("\n"), /^Land Mika's work: /);
  assert.deepEqual(hub.deskBranches.filter((b) => !b.working).map((b) => b.branch), [mika.branch]);
});
