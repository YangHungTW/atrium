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
import { git } from "../src/hub/git.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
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
