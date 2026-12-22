// Reviewing a plan before it lands: what each item changed beside the proof for it, and
// sending an item back with the review as its instruction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { needs } from "../src/hub/needs.ts";
import { flagsOf, parseDiff, reviewOf } from "../src/hub/review.ts";
import { git } from "../src/hub/git.ts";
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

// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A plan run to its end in worktrees: Mika writes code and a test, Jun (another vendor) checks it. */
async function finishedPlan() {
  const root = makeRepo();
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const m = await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const b = await hub.hire({ platform: "codex", cwd: root, name: "Jun" });
  const [, mika, jun] = adapters;
  const said = hub.submitPlan(m.id, "Greeting", [
    { id: "t1", to: "Mika", title: "Add greet", body: "greet()", accept: ["greet('a') returns 'hello a'"], verify: "test -f src/greet.js" },
    { id: "t2", to: "Mika", title: "Docs", body: "docs", depends_on: ["t1"], accept: ["README mentions greet()"] },
    { id: "c1", to: "Jun", title: "Check greet", body: "check", check: true, depends_on: ["t1"] },
  ], "test -f src/greet.js");
  assert.match(said, /3 item/);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  mkdirSync(join(a.worktree!, "src")); mkdirSync(join(a.worktree!, "test"));
  writeFileSync(join(a.worktree!, "src/greet.js"), "export const greet = (n) => `hello ${n}`;\n");
  writeFileSync(join(a.worktree!, "test/greet.test.js"), "// test\n");
  hub.reportDone(a.id, "added greet and its test"); mika.finish();
  await until(() => plan.items[0].status === "done" && mika.prompts.length === 2 && jun.prompts.length === 1);
  writeFileSync(join(a.worktree!, "README.md"), "# Demo\n\nUse greet().\n");
  hub.reportDone(a.id, "documented"); mika.finish();
  hub.reportDone(b.id, "greet('a') gives 'hello a'", "pass"); jun.finish();
  await until(() => plan.status === "done");
  return { hub, root, plan, a, b, mika, jun };
}

test("parseDiff: files, line numbers, renames, binaries, and a long file is cut", () => {
  const files = parseDiff([
    "diff --git a/src/a b.ts b/src/a b.ts", "index 1..2 100644", "--- a/src/a b.ts", "+++ b/src/a b.ts",
    "@@ -3,3 +3,4 @@ function x() {", " keep", "-old", "+new", "+more", " end", "\\ No newline at end of file",
    "diff --git a/old.md b/new.md", "similarity index 100%", "rename from old.md", "rename to new.md",
    "diff --git a/logo.png b/logo.png", "new file mode 100644", "Binary files /dev/null and b/logo.png differ",
    "diff --git a/test/x.test.ts b/test/x.test.ts", "deleted file mode 100644", "--- a/test/x.test.ts", "+++ /dev/null", "@@ -1,2 +0,0 @@", "-a", "-b",
  ].join("\n"));
  assert.deepEqual(files.map((f) => [f.path, f.status, f.add, f.del, f.binary]), [["src/a b.ts", "modified", 2, 1, false], ["new.md", "renamed", 0, 0, false], ["logo.png", "added", 0, 0, true], ["test/x.test.ts", "deleted", 0, 2, false]]);
  assert.equal(files[0].hunks[0].head, "function x() {");
  assert.deepEqual(files[0].hunks[0].lines, [{ t: " ", o: 3, n: 3, s: "keep" }, { t: "-", o: 4, s: "old" }, { t: "+", n: 4, s: "new" }, { t: "+", n: 5, s: "more" }, { t: " ", o: 5, n: 6, s: "end" }]);
  assert.equal(files[1].from, "old.md");
  assert.deepEqual(files[3].flags, ["test removed", "tests"]);

  const long = parseDiff(["diff --git a/big.txt b/big.txt", "--- a/big.txt", "+++ b/big.txt", "@@ -0,0 +1,2000 @@", ...Array.from({ length: 2000 }, (_, i) => `+${i}`)].join("\n"))[0];
  assert.equal(long.add, 2000, "the count is of the whole file");
  assert.equal(long.hunks[0].lines.length, 1500);
  assert.equal(long.cut, true);
});

test("flagsOf: what proves the work, what it runs on, and where a mistake costs most", () => {
  const f = (path: string) => flagsOf({ path, status: "modified" });
  assert.deepEqual(f("src/greet.ts"), []);
  assert.deepEqual(f("src/greet.test.ts"), ["tests"]);
  assert.deepEqual(f("package.json"), ["dependencies"]);
  assert.deepEqual(f(".github/workflows/ci.yml"), ["ci"]);
  assert.deepEqual(f("db/migrations/001.sql"), ["migration"]);
  assert.deepEqual(f(".env.local"), ["secrets"]);
  assert.deepEqual(f("src/auth/session.ts"), ["sensitive"]);
  assert.deepEqual(f("CLAUDE.md"), ["agent rules"]);
});

test("review: each item's own changes beside its proof, and the whole of what Land would merge", async () => {
  const { hub, root, plan } = await finishedPlan();
  const r = reviewOf(plan, hub.snapshot().employees);
  assert.equal(r.manager, "Nadia");
  assert.equal(r.canLand, true);
  const [t1, t2, c1] = r.items;
  // What /api/review gives of the plan itself: its gate as it is and how it ran, and of every item what is accepted and the command run on it.
  assert.deepEqual([r.plan.gate, r.plan.gateRun?.status], ["test -f src/greet.js", "passed"]);
  assert.deepEqual(r.items.map((i) => [i.id, i.accept, i.verify]), [["t1", ["greet('a') returns 'hello a'"], "test -f src/greet.js"], ["t2", ["README mentions greet()"], undefined], ["c1", [], undefined]]);
  assert.deepEqual(t1.rounds.map((x) => x.files.map((f) => f.path)), [["test/greet.test.js", "src/greet.js"]], "only what this item changed, the test first");
  assert.deepEqual(t1.rounds[0].files[0].flags, ["tests"]);
  assert.deepEqual(t1.proof, { command: true, check: true });
  assert.deepEqual(t1.checks, [{ id: "c1", to: "Jun", status: "done", summary: "PASS: greet('a') gives 'hello a'" }]);
  assert.equal(t1.verifyRun?.exitCode, 0);
  assert.deepEqual(t2.rounds.map((x) => x.files.map((f) => f.path)), [["README.md"]]);
  assert.deepEqual(t2.proof, { command: false, check: false });
  assert.deepEqual(c1.rounds.map((x) => x.files.map((f) => f.path)), []);
  assert.equal(c1.canRevise, false);
  assert.deepEqual(r.whole.map((w) => [w.repo, w.clean, w.files.map((f) => f.path).sort()]), [[root, true, ["README.md", "src/greet.js", "test/greet.test.js"]]]);
  assert.deepEqual(r.totals, { files: 3, add: 4, del: 0, flagged: 1, unproven: 1 });
  assert.equal(needs(hub).find((n) => n.kind === "land")?.review, `/review/${plan.id}`);

  // The checkout moves so that the plan no longer merges: the review says so before Land refuses.
  writeFileSync(join(root, "README.md"), "# Other\n");
  git(root, ["commit", "-qam", "meanwhile"]);
  const conflicted = reviewOf(plan);
  assert.equal(conflicted.whole[0].clean, false);
  assert.deepEqual(conflicted.whole[0].conflicts, ["README.md"]);
  assert.deepEqual(conflicted.conflicts, [{ repo: root, files: ["README.md"] }]);
  assert.equal(conflicted.canLand, false);
  assert.equal(conflicted.canResolve, true);
  assert.match(conflicted.landBlocked ?? "", /README\.md/);
  const resolvingRev = reviewOf(plan, [], undefined, { resolving: { by: "Nadia", taskId: "t-1" }, zh: true });
  assert.equal(resolvingRev.canLand, false);
  assert.equal(resolvingRev.canResolve, false);
  assert.deepEqual(resolvingRev.resolving, { by: "Nadia", taskId: "t-1" });
  assert.match(resolvingRev.landBlocked ?? "", /Nadia.*README\.md/);
  git(root, ["reset", "-q", "--hard", "HEAD~1"]);

  hub.landPlan(plan.id);
  const after = reviewOf(plan);
  assert.equal(after.canLand, false);
  assert.ok(after.items.every((i) => !i.canRevise));
  assert.deepEqual(after.items[0].rounds[0].files.map((f) => f.path), ["test/greet.test.js", "src/greet.js"], "the items can still be read after landing");
});

test("send back: the item is redone on the integrated result, and its check and the gate run again", async () => {
  const { hub, plan, a, b, mika, jun } = await finishedPlan();
  assert.throws(() => hub.reviseItem(plan.id, "t1", "  "), /say what must change/);
  assert.throws(() => hub.reviseItem(plan.id, "c1", "x"), /only work items can be sent back/);
  assert.throws(() => hub.reviseItem(plan.id, "nope", "x"), /no item nope/);

  hub.reviseItem(plan.id, "t1", "greet must say hi\n- src/greet.js:1: not hello");
  assert.equal(plan.status, "running");
  assert.deepEqual(plan.items.map((i) => i.status), ["running", "done", "planned"], "the docs stay; the check waits for the new work");
  assert.equal(needs(hub).some((n) => n.kind === "land"), false);
  assert.match(mika.prompts[2], /The user reviewed the result of this item and sent it back\. Your earlier work is integrated[\s\S]*greet must say hi\n- src\/greet\.js:1: not hello/);
  assert.throws(() => hub.reviseItem(plan.id, "t2", "x"), /the plan is running/);

  writeFileSync(join(a.worktree!, "src/greet.js"), "export const greet = (n) => `hi ${n}`;\n");
  hub.reportDone(a.id, "says hi now"); mika.finish();
  await until(() => jun.prompts.length === 2);
  assert.match(jun.prompts[1], /Item t1 was changed after the user's review\. Check again/);
  hub.reportDone(b.id, "says hi", "pass"); jun.finish();
  await until(() => plan.status === "done");
  assert.equal(plan.gateRun?.status, "passed");

  const t1 = reviewOf(plan).items[0];
  assert.equal(t1.rounds.length, 2, "what the review changed is shown apart from the first round");
  assert.deepEqual(t1.rounds[1].files.map((f) => [f.path, f.add, f.del]), [["src/greet.js", 1, 1]]);

  hub.landPlan(plan.id);
  assert.throws(() => hub.reviseItem(plan.id, "t1", "x"), /already landed/);
});

test("review: work that was never integrated is shown from the item's own branch", async () => {
  const root = makeRepo();
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false });
  const m = await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  assert.match(hub.submitPlan(m.id, "Notes", [{ id: "t1", to: "Mika", title: "Notes", body: "n", accept: ["NOTES.md exists"], verify: "false" }]), /1 item/);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(a.worktree!, "NOTES.md"), "notes\n");
  hub.reportDone(a.id, "done"); adapters[1].finish();
  await until(() => adapters[1].prompts.length === 2);
  hub.reportDone(a.id, "done again"); adapters[1].finish();
  await until(() => plan.status === "blocked");
  const r = reviewOf(plan);
  assert.equal(r.canLand, false);
  assert.deepEqual(r.items[0].rounds.map((x) => [x.pending, x.files.map((f) => f.path)]), [[true, ["NOTES.md"]]]);
  assert.equal(r.items[0].verifyRun?.exitCode, 1);
  assert.equal(r.items[0].canRevise, true);
  rmSync(root, { recursive: true, force: true });
});
