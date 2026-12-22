// The framework's guard (src/core/guard.ts): landing a plan, opening its pull request and merging
// one go through guard.check first. An engine saying the plan is done does not count: the gate the
// hub ran itself must have passed on the very commit that would go out, and the user must be the one asking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { commitAll, git, headOf, tryGit, type GitResult } from "../src/hub/git.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { reviewOf } from "../src/hub/review.ts";
import { check, GuardError, type GuardFacts } from "../src/core/guard.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

/** An agent that does what the test says: it only starts, takes a prompt, and ends its turn. */
class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_opts: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer(_id: string, _d: Decision) {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

async function until(cond: () => boolean, ms = 60_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A plan whose one item rewrote README.md, run on the built-in engine with `gate` (none: no gate). */
async function finished(gate?: string, language: "en" | "zh-TW" = "en") {
  const root = makeRepo();
  const adapters: FakeAdapter[] = [];
  const gh: string[][] = [];
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"),
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
    gh: (args): GitResult => { gh.push(args); return { ok: true, out: "", err: "" }; },
  });
  hub.updateSettings({ independentChecks: false, language });
  const m = await hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  hub.submitPlan(m.id, "Readme", [{ id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title", accept: ["ok"] }], gate);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Demo by Mika\n");
  hub.reportDone(a.id, "title rewritten");
  adapters[1].finish();
  await until(() => plan.status !== "running" && plan.status !== "gating");
  return { hub, root, plan, gh };
}

/** The refusal, checked to be the guard's, with its reasons in both languages. */
function refused(fn: () => unknown, en: RegExp, zh: RegExp): GuardError {
  let caught: unknown;
  assert.throws(() => { try { fn(); } catch (e) { caught = e; throw e; } });
  assert.ok(caught instanceof GuardError, `refused by the guard, not: ${(caught as Error).message}`);
  assert.ok(caught.reasons.some((r) => en.test(r.en)), caught.reasons.map((r) => r.en).join(" | "));
  assert.ok(caught.reasons.some((r) => zh.test(r.zh)), caught.reasons.map((r) => r.zh).join(" | "));
  return caught;
}

test("the engine says done, but the gate failed: landing is refused, with the reason in English and Chinese, and nothing is merged", async () => {
  const { hub, root, plan } = await finished("false");
  assert.equal(plan.status, "blocked");
  // Whoever says it is done, it is taken for done here.
  plan.status = "done";
  const before = headOf(root);
  const e = refused(() => hub.landPlan(plan.id), /gate \(`false`\) failed/, /關卡（`false`）在這個結果上沒有通過/);
  assert.match(e.message, /^Not landing:/);
  assert.equal(headOf(root), before, "the checkout is as it was");
  assert.equal(plan.landed, undefined);
});

test("the engine says done without the office having run the gate: refused", async () => {
  const { hub, plan } = await finished("false");
  plan.status = "done";
  plan.gateRun = undefined;
  refused(() => hub.landPlan(plan.id), /has not run the gate/, /還沒有在這個結果上跑過關卡/);
});

test("the gate passed, but on another commit than the one that would go out: refused", async () => {
  const { hub, root, plan } = await finished("true");
  assert.equal(plan.status, "done");
  // Something was added to the plan's branch after the gate ran.
  const wt = tmp("atrium-late-");
  git(root, ["worktree", "add", "-q", wt, plan.branch!]);
  writeFileSync(join(wt, "late.txt"), "not gated\n");
  commitAll(wt, "late");
  git(root, ["worktree", "remove", "--force", wt]);
  refused(() => hub.landPlan(plan.id), /not on [0-9a-f]{8}, which is what would go out/, /不是要送出去的 [0-9a-f]{8}/);
});

test("only the user's own press lands, opens or merges", async () => {
  const { hub, plan } = await finished("true");
  refused(() => hub.landPlan(plan.id, "agent"), /Only you can ask for landing: the agent asked/, /這次是 agent 要求的/);
  assert.equal(plan.landed, undefined);
});

test("the built-in engine's normal landing goes on as before, with a gate and without", async () => {
  for (const gate of ["true", undefined]) {
    const { hub, root, plan } = await finished(gate);
    assert.equal(plan.status, "done");
    const before = headOf(root);
    hub.landPlan(plan.id);
    assert.ok(plan.landed?.at, `landed with gate ${gate}`);
    assert.notEqual(headOf(root), before);
    assert.equal(git(root, ["show", "HEAD:README.md"]), "# Demo by Mika");
  }
});

test("guard.check: every reason at once, in both languages; a repository of another office is refused", () => {
  const facts: GuardFacts = {
    action: "merge_pr", by: "agent", gate: "npm test",
    gateRun: { status: "passed", results: [{ dir: "/p/shop", commit: "aaaaaaaa11", exitCode: 0, timedOut: false, output: "" }] },
    repos: [{ root: "/p/shop", commit: "bbbbbbbb22", gated: ["aaaaaaaa11"], inOffice: false }],
  };
  const v = check(facts);
  assert.equal(v.ok, false);
  if (v.ok) return;
  assert.equal(v.reasons.length, 3);
  for (const r of v.reasons) assert.ok(r.en && r.zh && /[一-鿿]/.test(r.zh) && !/[一-鿿]/.test(r.en), JSON.stringify(r));
  assert.match(v.reasons[2].en, /\/p\/shop is not one of this office's projects/);
  assert.match(v.reasons[2].zh, /不是這間辦公室的專案/);
  // All in order: the user asks, the gate passed on that commit, the project is the office's.
  assert.deepEqual(check({ ...facts, by: "user", repos: [{ ...facts.repos[0], commit: "aaaaaaaa11", inOffice: true }] }), { ok: true });
  // No gate: today's rules, nothing about one.
  assert.deepEqual(check({ action: "land", by: "user", repos: [{ root: "/p/shop", commit: null, gated: [], inOffice: true }] }), { ok: true });
  assert.equal(new GuardError("land", v.reasons, true).message.split("\n")[0], "沒有合併到你的 checkout：");
});

/** The plan's branch gets one more commit after its gate passed: what bb24db1 did to plan f8b48a52. */
function lateCommit(root: string, branch: string) {
  const wt = tmp("atrium-late-");
  git(root, ["worktree", "add", "-q", wt, branch]);
  writeFileSync(join(wt, "late.txt"), "not gated\n");
  commitAll(wt, "late");
  git(root, ["worktree", "remove", "--force", wt]);
}

test("the branch moved after its gate passed: the card offers to run the gate again, not a land that is refused; once it passes on the new commit, it lands", async () => {
  const { hub, root, plan } = await finished("true", "zh-TW");
  assert.equal(plan.status, "done");
  lateCommit(root, plan.branch!);
  const tip = headOf(root, `refs/heads/${plan.branch}`);
  // Landing it is still refused: the check is as strict as before.
  refused(() => hub.landPlan(plan.id), /not on [0-9a-f]{8}, which is what would go out/, /不是要送出去的 [0-9a-f]{8}/);

  const card = needs(hub).find((n) => n.id === `land:${plan.id}`);
  assert.ok(card, "the user is still told about the plan");
  assert.deepEqual(card.options, ["rerun gate"], "no land button that can only be refused");
  assert.match(card.title, /^要重跑關卡才能合併：/);
  assert.match(card.text, new RegExp(tip.slice(0, 7)), "the card names the commit the gate has not run on");
  const r = reviewOf(plan);
  assert.equal(r.canLand, false, "the review page does not offer Land either");
  assert.equal(r.canRegate, true);
  assert.match(r.landBlocked ?? "", new RegExp(tip.slice(0, 7)));

  // The user's answer runs the office's own gate on the branch as it is now.
  await answerNeed(hub, card.id, "rerun gate");
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "done");
  assert.ok(plan.gateRun!.results.some((x) => x.commit === tip), "the gate ran on the new commit");
  assert.deepEqual(needs(hub).find((n) => n.id === `land:${plan.id}`)?.options, ["land"]);
  assert.equal(reviewOf(plan).canLand, true);
  hub.landPlan(plan.id);
  assert.ok(tryGit(root, ["merge-base", "--is-ancestor", tip, "HEAD"]).ok, "the late commit is in the checkout");
});

/** The user's own checkout gets a commit of its own after the plan's gate passed, in a file the plan did not touch. */
function checkoutCommit(root: string, file: string) {
  writeFileSync(join(root, file), "from the checkout\n");
  commitAll(root, `add ${file}`);
  return headOf(root);
}

test("the checkout moved after the gate passed: landing waits for the gate to pass on the two together; the office merges the checkout into the branch and runs it there", async () => {
  const { hub, root, plan } = await finished("test ! -f BREAK", "zh-TW");
  assert.equal(plan.status, "done");
  const head = checkoutCommit(root, "other.txt");
  // It merges cleanly, and the gate passed on the branch's last commit: only the two together were never run.
  assert.throws(() => hub.landPlan(plan.id), /你的專案資料夾（[^）]+）又往前了[\s\S]*還沒有跑過關卡/);
  assert.equal(headOf(root), head, "nothing landed");
  const card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, ["rerun gate"]);
  assert.match(card.text, new RegExp(head.slice(0, 7)), "the card names where the checkout is now");
  assert.equal(reviewOf(plan).canLand, false);
  assert.equal(reviewOf(plan).canRegate, true);

  await answerNeed(hub, card.id, "rerun gate");
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "done");
  const tip = headOf(root, `refs/heads/${plan.branch}`);
  assert.ok(tryGit(root, ["merge-base", "--is-ancestor", head, tip]).ok, "the branch took the checkout in");
  assert.ok(plan.gateRun!.results.some((x) => x.commit === tip), "the gate ran on the two together");
  assert.equal(headOf(root), head, "the checkout was not touched by that");
  assert.deepEqual(needs(hub).find((n) => n.id === `land:${plan.id}`)?.options, ["land"]);
  hub.landPlan(plan.id);
  assert.equal(headOf(root), tip, "what landed is exactly what the gate ran on");
});

test("the checkout moved to something the plan's result does not pass the gate with: the gate fails on the two together and nothing lands", async () => {
  const { hub, root, plan } = await finished("test ! -f BREAK");
  const head = checkoutCommit(root, "BREAK");
  assert.throws(() => hub.landPlan(plan.id), /your checkout of .* moved on[\s\S]*have not been through the gate/);
  hub.rerunGate(plan.id);
  await until(() => plan.status !== "gating");
  assert.equal(plan.status, "blocked");
  assert.equal(plan.gateRun!.status, "failed");
  assert.throws(() => hub.landPlan(plan.id), /only a finished plan can be landed/);
  assert.equal(headOf(root), head);
});

test("a plan without a gate lands as before when the checkout has moved", async () => {
  const { hub, root, plan } = await finished();
  checkoutCommit(root, "other.txt");
  assert.equal(reviewOf(plan).canLand, true);
  hub.landPlan(plan.id);
  assert.ok(plan.landed?.at);
  assert.deepEqual(git(root, ["ls-files", "other.txt", "README.md"]).split("\n"), ["README.md", "other.txt"], "the checkout holds both");
});

test("running the gate again is only for a failed gate, or a passed one the branch has moved past", async () => {
  const { hub, plan } = await finished("true");
  assert.equal(plan.status, "done");
  assert.throws(() => hub.rerunGate(plan.id), /no failed gate to run again|already passed/);
  assert.equal(reviewOf(plan).canRegate, false);
  assert.equal(plan.status, "done");
});
