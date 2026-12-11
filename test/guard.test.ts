// The framework's guard (src/core/guard.ts): landing a plan, opening its pull request and merging
// one go through guard.check first. An engine saying the plan is done does not count: the gate the
// hub ran itself must have passed on the very commit that would go out, a review the engine gave
// must pass, and the user must be the one asking. A merge an engine asks for is only a card.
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
import type { EngineEvent, Requirement } from "../src/core/engine.ts";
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

/**
 * An engine as a command would be one: it says what it likes about a requirement, done included,
 * prepares pull requests with its review, and asks for merges. Its events are what the hub is given.
 */
class FakeEngine {
  #seq = 0;
  project: string;
  id: string;
  constructor(project: string, id: string) { this.project = project; this.id = id; }
  #event<T extends EngineEvent["type"]>(type: T, extra: object, id = this.id): EngineEvent {
    return { protocol: 1, seq: ++this.#seq, ts: new Date().toISOString(), type, project: this.project, id, ...extra } as EngineEvent;
  }
  /** What it says of the requirement: done. */
  get(): Requirement {
    return { project: this.project, id: this.id, kind: "requirement", title: "Readme", status: "done", open: false, stage: null, stages: [], index: null, total: 0, spec: null, prs: {}, verified: {}, updated: new Date().toISOString() };
  }
  prepared(verdict: string, summary: string) { return this.#event("pr.prepared", { branch: "b", base: "main", env: "prod", review: { verdict, summary } }); }
  /** Of its own requirement, or of another one (`id`), in the same stream of events. */
  mergeRequested(url?: string, id?: string) { return this.#event("merge.requested", { env: "prod", ...(url ? { url } : {}) }, id); }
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
  return { hub, root, plan, gh, engine: new FakeEngine("main", plan.id) };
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
  const { hub, root, plan, engine } = await finished("false");
  assert.equal(plan.status, "blocked");
  // The engine's word is taken for the plan's state: done.
  assert.equal(engine.get().status, "done");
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

test("the review the engine gave says fail: landing, opening the pull request and merging are all refused", async () => {
  const { hub, root, plan, gh, engine } = await finished("true", "zh-TW");
  assert.equal(plan.status, "done");
  hub.engineEvent("main", engine.prepared("fail", "沒有處理空的購物車"));
  assert.equal(plan.review?.verdict, "fail");
  const before = headOf(root);
  const land = refused(() => hub.landPlan(plan.id), /review \(REVIEW\.md\) says fail: 沒有處理空的購物車/, /審查（REVIEW\.md）的結論是 fail：沒有處理空的購物車/);
  assert.match(land.message, /^沒有合併到你的 checkout：/, "the message is in the user's language");
  git(root, ["remote", "add", "origin", tmp("atrium-origin-")]);
  refused(() => hub.openPr(plan.id), /REVIEW\.md\) says fail/, /結論是 fail/);
  // Out as a pull request already (opened before the review came): merging it is refused too.
  plan.pr = { repo: root, url: "https://github.com/acme/demo/pull/7", number: 7, state: "open", checks: "passing", review: "approved", mergeable: true, checkedAt: 0, fixes: 0 };
  refused(() => hub.mergePr(plan.id), /REVIEW\.md\) says fail/, /結論是 fail/);
  assert.deepEqual(gh, [], "GitHub was never asked for anything");
  assert.equal(headOf(root), before);
  assert.equal(tryGit(root, ["ls-remote", "--heads", "origin"]).out, "", "nothing was pushed");
  // A review that passes lets it go.
  hub.engineEvent("main", engine.prepared("pass", "ok"));
  plan.pr = undefined;
  hub.landPlan(plan.id);
  assert.ok(plan.landed?.at);
});

test("only the user's own press lands, opens or merges", async () => {
  const { hub, plan } = await finished("true");
  refused(() => hub.landPlan(plan.id, "engine"), /Only you can ask for landing: the engine asked/, /這次是引擎要求的/);
  refused(() => hub.landPlan(plan.id, "agent"), /the agent asked/, /這次是agent要求的/);
  assert.equal(plan.landed, undefined);
});

test("merge.requested from the engine is only a card waiting on the user", async () => {
  const { hub, root, plan, gh, engine } = await finished("true");
  plan.pr = { repo: root, url: "https://github.com/acme/demo/pull/7", number: 7, state: "open", checks: "passing", review: "approved", mergeable: true, checkedAt: 0, fixes: 0 };
  const before = { head: headOf(root), pr: structuredClone(plan.pr), status: plan.status, plans: hub.snapshot().plans.length };
  const ask = engine.mergeRequested(plan.pr.url);
  hub.engineEvent("main", ask);
  hub.engineEvent("main", ask); // read twice: still one card
  assert.deepEqual(gh, [], "GitHub was not asked to merge");
  assert.equal(headOf(root), before.head);
  assert.deepEqual(plan.pr, before.pr);
  assert.equal(plan.status, before.status);
  assert.equal(plan.landed, undefined);
  const cards = needs(hub).filter((n) => n.id.includes(":asked:"));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, `pr:${plan.id}:asked:${ask.seq}`);
  assert.equal(cards[0].kind, "pr");
  assert.deepEqual(cards[0].options, ["merge"]);
  assert.match(cards[0].text, /merges nothing itself/);
  // For a requirement the office has no plan of, the card has nothing to press.
  const elsewhere = engine.mergeRequested(undefined, "elsewhere");
  hub.engineEvent("main", elsewhere);
  const other = needs(hub).find((n) => n.id === `pr:asked:${elsewhere.seq}`);
  assert.deepEqual(other?.options, []);
  // Merging stays the user's answer, through the guard: here it passes, and only then is GitHub asked.
  hub.mergePr(plan.id);
  assert.deepEqual(gh[0], ["pr", "merge", "7", "--merge"]);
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
    action: "merge_pr", by: "engine", gate: "npm test",
    gateRun: { status: "passed", results: [{ dir: "/p/shop", commit: "aaaaaaaa11", exitCode: 0, timedOut: false, output: "" }] },
    repos: [{ root: "/p/shop", commit: "bbbbbbbb22", gated: ["aaaaaaaa11"], inOffice: false }],
    review: { verdict: "FAIL", summary: "no tests" },
  };
  const v = check(facts);
  assert.equal(v.ok, false);
  if (v.ok) return;
  assert.equal(v.reasons.length, 4);
  for (const r of v.reasons) assert.ok(r.en && r.zh && /[一-鿿]/.test(r.zh) && !/[一-鿿]/.test(r.en.replace(/no tests/, "")), JSON.stringify(r));
  assert.match(v.reasons[3].en, /\/p\/shop is not one of this office's projects/);
  assert.match(v.reasons[3].zh, /不是這間辦公室的專案/);
  // All in order: the user asks, the gate passed on that commit, the review passes, the project is the office's.
  assert.deepEqual(check({ ...facts, by: "user", repos: [{ ...facts.repos[0], commit: "aaaaaaaa11", inOffice: true }], review: { verdict: "pass" } }), { ok: true });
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
  assert.match(card.title, /關卡要重跑/);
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

test("running the gate again is only for a failed gate, or a passed one the branch has moved past", async () => {
  const { hub, plan } = await finished("true");
  assert.equal(plan.status, "done");
  assert.throws(() => hub.rerunGate(plan.id), /no failed gate to run again|already passed/);
  assert.equal(reviewOf(plan).canRegate, false);
  assert.equal(plan.status, "done");
});
