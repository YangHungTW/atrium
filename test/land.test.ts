// Landing a plan that no longer fits the checkout: the refusal says why and in which files,
// and the checkout is left exactly as it was. A plan with nothing to land is refused too: landed
// means the checkout holds the plan's last commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { branchExists, cachedClashes, clashes, clearClashCache, commitAll, git, gitWatch, headOf, tryGit } from "../src/hub/git.ts";
import { makeRepo, tmp } from "./repo.ts";
import { alreadyIn, contentThere, gateOutdated, mergedOutside, notPulled, reviewOf } from "../src/hub/review.ts";
import { answerNeed, landCard, needs, notPulledCard } from "../src/hub/needs.ts";
import type { Plan } from "../src/core/types.ts";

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

/** A finished plan whose one item rewrote the first line of README.md, not yet landed. */
async function finished() {
  const root = makeRepo();
  // The user's own settings must not decide what git says here: rerere is what hid the cause.
  git(root, ["config", "rerere.enabled", "true"]);
  const adapters: FakeAdapter[] = [];
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"),
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
  });
  hub.updateSettings({ independentChecks: false });
  const m = await hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  hub.submitPlan(m.id, "Readme", [{ id: "intro", to: "Mika", title: "Intro", body: "Rewrite the title", accept: ["ok"] }]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Demo by Mika\n");
  hub.reportDone(a.id, "title rewritten");
  adapters[1].finish();
  assert.equal(plan.status, "done");
  return { hub, root, plan, m, a, adapters };
}

/** Everything of the checkout that a failed landing could have left behind. */
const state = (root: string) => ({
  head: headOf(root),
  dirty: git(root, ["status", "--porcelain"]),
  merging: tryGit(root, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]).ok,
  remembered: existsSync(join(root, ".git", "rr-cache")),
});

test("a plan that conflicts with the checkout is refused with the files named, and nothing is touched", async () => {
  const { hub, root, plan } = await finished();
  // Another plan landed in between: the checkout moved on the same line.
  writeFileSync(join(root, "README.md"), "# Demo, renamed\n");
  commitAll(root, "the checkout moves");
  assert.deepEqual(clashes(root, "HEAD", plan.branch!), ["README.md"]);
  const before = state(root);

  assert.throws(() => hub.landPlan(plan.id), (e: Error) => {
    assert.match(e.message, new RegExp(`^could not land ${plan.branch}: it conflicts with what your checkout has now, in README\\.md\\. Nothing was changed\\.`));
    assert.doesNotMatch(e.message, /Recorded preimage/, "what git noted for itself is not the reason");
    return true;
  });
  assert.deepEqual(state(root), before, "no merge was begun: nothing to undo, nothing remembered");
  assert.equal(before.merging, false);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Demo, renamed\n");
  assert.ok(branchExists(root, plan.branch!), "the work stays on its branch");
  assert.ok(!plan.landed?.at, "and the plan still waits to be landed");
  assert.throws(() => hub.landPlan(plan.id), /it conflicts with what your checkout has now/, "asking again says the same");

  // The branch takes in the checkout; then it lands.
  const scratch = join(tmp("atrium-fix-"), "w");
  git(root, ["worktree", "add", "-q", scratch, plan.branch!]);
  tryGit(scratch, ["merge", "--no-edit", before.head]);
  writeFileSync(join(scratch, "README.md"), "# Demo by Mika, renamed\n");
  commitAll(scratch, "take in the checkout");
  git(root, ["worktree", "remove", "--force", scratch]);
  assert.deepEqual(clashes(root, "HEAD", plan.branch!), []);
  hub.landPlan(plan.id);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Demo by Mika, renamed\n");
  assert.ok(plan.landed!.at > 0);
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("whatever else stops the merge is said in git's own words, and the user's unsaved work stays", async () => {
  const { hub, root, plan } = await finished();
  writeFileSync(join(root, "README.md"), "# Demo, half written\n"); // not committed
  const before = state(root);
  assert.throws(() => hub.landPlan(plan.id), (e: Error) => {
    assert.match(e.message, new RegExp(`^could not land ${plan.branch} in `));
    assert.match(e.message, /local changes[\s\S]*README\.md/);
    return true;
  });
  assert.deepEqual(state(root), before);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Demo, half written\n");
  assert.ok(!plan.landed?.at);
});

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");

test("a plan whose branch is not there is refused, says why in the user's language, and is not marked landed", async () => {
  const { hub, root, plan } = await finished();
  // As it was found: the work stayed on another branch, and the plan's own was never made.
  git(root, ["branch", "-D", plan.branch!]);
  const before = state(root);
  assert.throws(() => hub.landPlan(plan.id), (e: Error) => {
    assert.equal(e.message, `the plan's branch ${plan.branch} does not exist in ${root}: its work was never integrated there, so there is nothing to land. Ask the manager to integrate the items' work into that branch, then land again.`);
    const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
    I18N.lang = "zh-TW";
    assert.equal(I18N.tr(e.message), `這個計畫的分支 ${plan.branch} 在 ${root} 裡不存在：項目的成果從來沒有整合進去，所以沒有東西可以 land。請主管把項目的成果整合進這個分支，再 land 一次。`);
    return true;
  });
  assert.equal(plan.landed, undefined, "landed is not even begun");
  assert.deepEqual(state(root), before);
  // The review page cannot land it and says why; the card says why instead of asking to land.
  const r = reviewOf(plan);
  assert.equal(r.canLand, false);
  assert.match(r.landBlocked!, /does not exist/);
  hub.updateSettings({ language: "zh-TW" });
  const card = needs(hub).find((n) => n.id === `land:${plan.id}`)!;
  assert.deepEqual(card.options, [], "no land to answer with");
  assert.match(card.text, /不存在/);
});

test("a plan whose branch brings nothing the checkout does not have is refused: there is nothing to land", async () => {
  const { hub, root, plan } = await finished();
  git(root, ["branch", "-f", plan.branch!, "HEAD"]);
  const before = state(root);
  assert.throws(() => hub.landPlan(plan.id), (e: Error) => {
    assert.ok(e.message.startsWith(`the plan's branch ${plan.branch} has no change that ${root} does not already have: there is nothing to land.`), e.message);
    return true;
  });
  assert.equal(plan.landed, undefined);
  assert.deepEqual(state(root), before);
  assert.ok(branchExists(root, plan.branch!), "the branch is left where it is");
  assert.equal(reviewOf(plan).canLand, false);
  git(root, ["remote", "add", "origin", join(tmp("atrium-origin-"), "nowhere.git")]); // asked for, never reached
  assert.match(hub.cannotPr(plan) ?? "", /nothing to land/, "nor does it go out as a pull request");
});

test("a plan that lands leaves its last commit in the checkout, and the landing commit is kept", async () => {
  const { hub, root, plan } = await finished();
  const tip = headOf(root, `refs/heads/${plan.branch}`);
  const r = reviewOf(plan);
  assert.equal(r.canLand, true);
  assert.equal(r.landBlocked, undefined);
  hub.landPlan(plan.id);
  assert.ok(tryGit(root, ["merge-base", "--is-ancestor", tip, "HEAD"]).ok, "the checkout holds the plan's last commit");
  assert.deepEqual(plan.landed!.commits, { [root]: headOf(root) }, "and what is kept is the commit the checkout is on");
  assert.ok(plan.landed!.at > 0);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Demo by Mika\n");
});

test("the reason Land cannot be pressed is beside it in the plan's view and the change's", () => {
  for (const [name, page] of [["app.html", file("app.html")], ["ui/diff.js", file("ui/diff.js")]]) assert.match(page, /v\.landBlocked \? h\("div", \{ class: "banner" \}, v\.landBlocked\) : null/, name);
});

test("the refusal is read in the user's language", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  const said = "could not land atrium/plan-b074b626: it conflicts with what your checkout has now, in src/hub/office.html, README.md. Nothing was changed. The branch has to take in the checkout first: ask the manager to bring it up to date, then land again.";
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr(said), "無法合併 atrium/plan-b074b626：它和你工作目錄目前的內容有衝突，衝突的檔案是 src/hub/office.html, README.md。什麼都沒有改動。這個分支要先併入工作目錄目前的內容：請主管把它更新到最新，再合併一次。");
  assert.equal(I18N.tr("could not land atrium/plan-x in /repo: error: Your local changes would be overwritten"), "無法把 atrium/plan-x 合併進 /repo：error: Your local changes would be overwritten");
});

test("cachedClashes memoises by ref SHAs and updates cleanly after checkout moves or clearClashCache", async () => {
  const { root, plan } = await finished();
  clearClashCache(root);
  assert.deepEqual(cachedClashes(root, "HEAD", plan.branch!), []);
  assert.deepEqual(cachedClashes(root, "HEAD", plan.branch!), [], "unchanged refs return cached clean result");

  writeFileSync(join(root, "README.md"), "# Moved on checkout\n");
  commitAll(root, "move head");
  assert.deepEqual(cachedClashes(root, "HEAD", plan.branch!), ["README.md"], "new HEAD SHA misses cache and detects conflict");
  const first = cachedClashes(root, "HEAD", plan.branch!);
  first.push("mutated.txt");
  assert.deepEqual(cachedClashes(root, "HEAD", plan.branch!), ["README.md"], "callers cannot mutate cached list");

  clearClashCache(root);
  assert.deepEqual(cachedClashes(root, "HEAD", plan.branch!), ["README.md"]);
});

/** Two finished plans on the same repo, both modifying README.md so landing A makes B conflict. */
async function twoPlans(gate?: string) {
  const root = makeRepo();
  const adapters: FakeAdapter[] = [];
  const data = tmp("atrium-two-");
  const store = new Store(join(data, "atrium.sqlite"));
  const hub = new Hub({
    store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"),
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
  });
  hub.updateSettings({ independentChecks: false, language: "zh-TW" });
  const m = await hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Nadia" });
  const a = await hub.hire({ platform: "claude", cwd: root, name: "Mika" });
  const waitDone = async (p: typeof hub extends never ? never : ReturnType<Hub["snapshot"]>["plans"][number]) => {
    for (const end = Date.now() + 30_000; p.status !== "done";) {
      if (Date.now() > end) throw new Error(`plan ${p.title} did not finish (status=${p.status})`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  hub.submitPlan(m.id, "計畫甲", [{ id: "a1", to: "Mika", title: "A1", body: "Edit README", accept: ["ok"] }], gate);
  const planA = hub.snapshot().plans[0];
  hub.resolvePlan(planA.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Plan A\n");
  hub.reportDone(a.id, "done A");
  adapters[1].finish();
  await waitDone(planA);

  hub.submitPlan(m.id, "計畫乙", [{ id: "b1", to: "Mika", title: "B1", body: "Edit README differently", accept: ["ok"] }], gate);
  const planB = hub.snapshot().plans[1];
  hub.resolvePlan(planB.id, true);
  writeFileSync(join(a.worktree!, "README.md"), "# Plan B\n");
  hub.reportDone(a.id, "done B");
  adapters[1].finish();
  await waitDone(planB);
  // Drain plan-finished notifications on the manager so Nadia is idle like in a real office.
  while (m.currentTaskId) adapters[0].finish();

  return { hub, store, data, root, m, a, adapters, planA, planB, waitDone };
}

test("landing plan A proactively rechecks plan B, emits plan+branches events, switches card to resolve, and refuses land in zh-TW", async () => {
  const { hub, store, root, planA, planB } = await twoPlans("true");
  try {
    assert.deepEqual(hub.planClashes(planB), []);
    assert.deepEqual(needs(hub).find((n) => n.id === `land:${planB.id}`)?.options, ["land"]);

    const seen: { type: string; planId?: string }[] = [];
    const off = hub.on((e) => seen.push(e.type === "plan" ? { type: e.type, planId: e.plan.id } : { type: e.type }));
    const prevUpdated = planB.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    hub.landPlan(planA.id);
    off();

    assert.ok(seen.some((e) => e.type === "branches"), "landing pushes branches event for SSE refresh");
    assert.ok(seen.some((e) => e.type === "plan" && e.planId === planB.id), "plan B emits plan event when its conflict state changes");
    assert.ok(planB.updatedAt >= prevUpdated);
    assert.deepEqual(hub.planClashes(planB), [{ repo: root, files: ["README.md"] }]);

    const card = needs(hub).find((n) => n.id === `land:${planB.id}`)!;
    assert.equal(card.title, "合併不了，和你的專案資料夾衝突：計畫乙");
    assert.deepEqual(card.options, ["resolve"]);
    assert.match(card.text, /README\.md/);
    assert.throws(() => hub.landPlan(planB.id), /無法合併.*README\.md/);

    const rev = reviewOf(planB, hub.snapshot().employees, undefined, { zh: true });
    assert.equal(rev.canLand, false);
    assert.equal(rev.canResolve, true);
    assert.equal(rev.whole[0].clean, false);
    assert.deepEqual(rev.whole[0].conflicts, ["README.md"]);
    assert.deepEqual(rev.conflicts, [{ repo: root, files: ["README.md"] }]);
    assert.match(rev.landBlocked ?? "", /README\.md/);
  } finally {
    store.close();
  }
});

test("resolvePlanConflict tracks task chain, clears on failure, auto-reruns outdated gate when resolved, and restore() prunes stale entries", async () => {
  const { hub, store, data, root, m, a, adapters, planA, planB, waitDone } = await twoPlans("true");
  try {
    hub.landPlan(planA.id);

    // 1. Dispatch conflict resolution through needs/answer ("resolve")
    await answerNeed(hub, `land:${planB.id}`, "resolve");
    const busy = needs(hub).find((n) => n.id === `land:${planB.id}`)!;
    assert.equal(busy.title, "解衝突中：計畫乙");
    assert.deepEqual(busy.options, []);
    assert.match(busy.text, /Nadia/);
    assert.match(busy.text, /README\.md/);
    assert.throws(() => hub.resolvePlanConflict(planB.id), /already being resolved/);

    const revBusy = reviewOf(planB, hub.snapshot().employees, undefined, { resolving: { by: "Nadia", taskId: hub.resolvingPlanOf(planB.id)!.task.id }, zh: true });
    assert.equal(revBusy.canLand, false);
    assert.equal(revBusy.canResolve, false);
    assert.equal(revBusy.resolving?.by, "Nadia");

    // 2. Manager delegates subtask to worker Mika (inherits forTask === rootTaskId) and ends turn: still resolving!
    const rootTaskId = hub.resolvingPlanOf(planB.id)!.task.id;
    const sub = hub.assign({ assigneeId: a.id, title: "解衝突子任務", body: "resolve", createdBy: m.id });
    assert.equal(sub.forTask, rootTaskId);
    hub.reportDone(m.id, "delegated to Mika");
    adapters[0].finish();
    assert.ok(hub.resolvingPlanOf(planB.id), "still resolving while worker subtask runs");

    // 3. Worker finishes without fixing conflict -> relays to manager -> manager finishes without moving branch: must NOT stay stuck!
    hub.reportDone(a.id, "could not resolve");
    adapters[1].finish();
    assert.ok(hub.resolvingPlanOf(planB.id), "still resolving while relay task waits on manager");
    hub.reportDone(m.id, "not resolved yet");
    adapters[0].finish();
    assert.equal(hub.resolvingPlanOf(planB.id), null, "resolving state cleared when task chain ends");
    assert.deepEqual(needs(hub).find((n) => n.id === `land:${planB.id}`)?.options, ["resolve"], "retryable resolve button restored");

    // 4. Second resolve attempt: branch takes in root's HEAD cleanly, then manager finishes -> auto rerunGate(planB.id)!
    hub.resolvePlanConflict(planB.id);
    const checkoutHead = headOf(root);
    const scratch = join(tmp("atrium-resolve-"), "w");
    git(root, ["worktree", "add", "-q", scratch, planB.branch!]);
    tryGit(scratch, ["merge", "--no-edit", checkoutHead]);
    writeFileSync(join(scratch, "README.md"), "# Plan A + Plan B\n");
    commitAll(scratch, "resolve conflict with HEAD");
    git(root, ["worktree", "remove", "--force", scratch]);
    assert.deepEqual(clashes(root, "HEAD", planB.branch!), [], "branch is now clean against checkout HEAD");
    assert.ok(gateOutdated(planB), "gate is outdated right after branch advances");

    hub.reportDone(m.id, "resolved and tested");
    adapters[0].finish();
    assert.equal(hub.resolvingPlanOf(planB.id), null);
    assert.equal(planB.status, "gating", "auto-triggered rerunGate started immediately");
    await waitDone(planB);
    assert.equal(gateOutdated(planB), undefined, "auto-triggered rerunGate passed on the resolved commit");
    assert.deepEqual(needs(hub).find((n) => n.id === `land:${planB.id}`)?.options, ["land"]);
    hub.landPlan(planB.id);
    assert.equal(readFileSync(join(root, "README.md"), "utf8"), "# Plan A + Plan B\n");

    // 5. restore() prunes any stale persisted planResolving entry whose task ended.
    store.set("planResolving", { [planB.id]: { taskId: "non-existent-ended-task", baseTips: {}, startedAt: Date.now() } });
    const hub2 = new Hub({ store: new Store(join(data, "atrium.sqlite")), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new FakeAdapter(p) });
    await hub2.restore();
    assert.equal(hub2.resolvingPlanOf(planB.id), null);
    assert.deepEqual(store.get("planResolving"), {});
  } finally {
    store.close();
  }
});

test("landDesk and landBranch also proactively recheck remaining unlanded plans on the same repo", async () => {
  const { hub, root, plan, a, adapters } = await finished();
  hub.updateSettings({ language: "zh-TW" });
  // Worker makes a conflicting change on their own desk branch outside the plan, then lands it via landDesk.
  hub.assign({ assigneeId: a.id, title: "Direct readme edit" });
  writeFileSync(join(a.worktree!, "README.md"), "# Direct desk change\n");
  hub.reportDone(a.id, "done");
  adapters[1].finish();

  const seen: { type: string; planId?: string }[] = [];
  const off = hub.on((e) => seen.push(e.type === "plan" ? { type: e.type, planId: e.plan.id } : { type: e.type }));
  hub.landDesk(a.id);
  off();

  assert.ok(seen.some((e) => e.type === "plan" && e.planId === plan.id), "unlanded plan emits plan event after landDesk");
  assert.ok(seen.some((e) => e.type === "branches"), "branches event emitted after landDesk");
  assert.deepEqual(hub.planClashes(plan), [{ repo: root, files: ["README.md"] }]);
  assert.deepEqual(needs(hub).find((n) => n.id === `land:${plan.id}`)?.options, ["resolve"]);
});

// ---- merged by the user, outside the office ------------------------------------------------

test("the user merges the plan's branch themselves (git merge): at the next listing the card is not there and the plan is landed; asked again it costs no git; a plan that changed nothing is not taken for merged", async () => {
  const { hub, root, plan, m, adapters } = await finished();
  assert.deepEqual(needs(hub).map((n) => [n.kind, n.title]), [["land", "Land plan: Readme"]]);
  assert.equal(mergedOutside(plan), false, "not while the folder does not hold the branch's last commit");
  const tip = headOf(root, plan.branch!);
  git(root, ["merge", "-q", "--no-ff", "-m", "merged by hand", plan.branch!]);
  assert.deepEqual(needs(hub), [], "no card");
  assert.ok(plan.landed?.at, "landed");
  assert.deepEqual([plan.status, plan.landed!.commits, tryGit(root, ["merge-base", "--is-ancestor", tip, "HEAD"]).ok, branchExists(root, plan.branch!)], ["done", {}, true, true], "as after 合併, with no merge commit of the office's own; the branch is the user's to delete");
  assert.throws(() => hub.landPlan(plan.id), /already landed/);
  assert.equal(reviewOf(plan).canLand, false);
  // Listed again: the plan is landed, nothing of it is asked of git.
  const seen: string[][] = [];
  gitWatch.seen = (_dir, args) => { seen.push(args); };
  try { assert.deepEqual(needs(hub), []); } finally { gitWatch.seen = undefined; }
  assert.deepEqual(seen.filter((x) => x.includes(plan.branch!) || x.includes(`refs/heads/${plan.branch}`)), []);
  // A fast-forward is the same to the office: the branch's last commit is the folder's.
  hub.submitPlan(m.id, "More", [{ id: "more", to: "Mika", title: "More", body: "Add more", accept: ["ok"] }]);
  const more = hub.snapshot().plans.find((p) => p.title === "More")!;
  hub.resolvePlan(more.id, true);
  const mika = hub.snapshot().employees.find((e) => e.name === "Mika")!;
  writeFileSync(join(mika.worktree!, "more.md"), "more\n");
  hub.reportDone(mika.id, "added");
  adapters[1].finish();
  assert.deepEqual([more.status, needs(hub).map((n) => n.title)], ["done", ["Land plan: More"]]);
  git(root, ["merge", "-q", "--ff-only", more.branch!]);
  assert.deepEqual([needs(hub), Boolean(more.landed?.at)], [[], true]);
  // A plan whose item changed nothing: its branch was in the folder all along. That is not a merge: it is told there is nothing to land, as before.
  hub.submitPlan(m.id, "Look", [{ id: "look", to: "Mika", title: "Look", body: "Only look", accept: ["ok"] }]);
  const look = hub.snapshot().plans.find((p) => p.title === "Look")!;
  hub.resolvePlan(look.id, true);
  hub.reportDone(mika.id, "looked");
  adapters[1].finish();
  assert.deepEqual([look.status, mergedOutside(look), needs(hub).map((n) => [n.title, n.options]), look.landed?.at], ["done", false, [["Nothing to land: Look", []]], undefined]);
});

test("a squash merge is not taken for landed (other commits, the same content): the card says so, has nothing to land and can be put aside; pressing land is refused with the same words", async () => {
  const { hub, root, plan } = await finished();
  git(root, ["merge", "-q", "--squash", plan.branch!]);
  git(root, ["commit", "-q", "-m", "Readme (squashed)"]);
  assert.deepEqual([mergedOutside(plan), contentThere(plan), tryGit(root, ["merge-base", "--is-ancestor", plan.branch!, "HEAD"]).ok], [false, true, false]);
  const [card] = needs(hub);
  assert.deepEqual([needs(hub).length, card.id, card.kind, card.title, card.options, plan.landed?.at], [1, `land:${plan.id}`, "land", "Nothing to land: Readme", [], undefined]);
  assert.match(card.text, /^Atrium: plan "Readme" is done, and what it changed seems to be in your checkout already\.\nEverything the plan's branch atrium\/plan-[0-9a-f]+ changes is in .+ already, under other commits \(most often a squash merge made outside the office, or the same change committed again\)\. The office does not take that for landed, and landing now would bring nothing in\.\nIf nothing is left to do, put this card aside; the branch atrium\/plan-[0-9a-f]+ stays\.$/);
  hub.updateSettings({ language: "zh-TW" });
  const zh = needs(hub)[0];
  assert.equal(zh.title, "計畫做完了，沒有改動要合併：Readme");
  assert.equal(zh.text, [`Atrium：計畫「Readme」完成了，它的改動看起來已經在你的專案資料夾裡。`,
    `這個計畫的分支 ${plan.branch} 改的東西，專案 ${root.split("/").pop()} 已經都有了，只是提交不一樣（多半是你在外面用 squash 合併，或另外提交過同樣的改動）。辦公室認不出這種合併，不會自動記成已合併；現在合併也不會帶進任何東西。`,
    `不用再處理的話，把這張卡收掉就好；分支 ${plan.branch} 會留著。`].join("\n"));
  assert.throws(() => hub.landPlan(plan.id), /everything the plan's branch atrium\/plan-[0-9a-f]+ changes is in .+ already, under other commits/);
  assert.equal(plan.landed?.at, undefined);
  // Put aside (知道了 on the page): it does not come back, and the plan is not marked landed by that.
  hub.dismiss(zh.id);
  assert.deepEqual([needs(hub), plan.landed?.at], [[], undefined]);
  // Content that differs is not that: a plan whose change is only partly in the folder still waits to be landed.
  const other = await finished();
  writeFileSync(join(other.root, "README.md"), "# Demo by Mika\nand more of my own\n");
  commitAll(other.root, "mine, on the same line and more");
  assert.equal(contentThere(other.plan), false);
});

test("a plan in two projects, merged by hand in one only: the card stays and says which project is still to be merged; merged in both it is landed", async () => {
  const one = await finished();
  const { hub, plan, root } = one, second = makeRepo();
  // The same plan with a second repository, where its branch holds a commit of its own.
  git(second, ["checkout", "-q", "-b", plan.branch!]);
  writeFileSync(join(second, "second.md"), "second\n");
  commitAll(second, "second");
  git(second, ["checkout", "-q", "main"]);
  plan.repos = [root, second];
  hub.updateSettings({ language: "zh-TW" });
  assert.deepEqual([alreadyIn(plan), needs(hub).map((n) => n.title)], [[], ["可以合併：Readme"]]);
  assert.doesNotMatch(needs(hub)[0].text, /已經有這些改動/);
  git(root, ["merge", "-q", "--no-ff", "-m", "merged by hand", plan.branch!]);
  const [card] = needs(hub);
  assert.deepEqual([needs(hub).length, card.title, card.options.includes("land"), plan.landed?.at, mergedOutside(plan), alreadyIn(plan)], [1, "可以合併：Readme", true, undefined, false, [root]]);
  assert.ok(card.text.includes(`其中專案 ${root.split("/").pop()} 已經有這些改動了；還沒合併的是 ${second.split("/").pop()}。`), card.text);
  assert.equal(landCard(plan, false, false, [root]).split("\n")[2], `${root} has it already; still to land: ${second}.`);
  git(second, ["merge", "-q", "--no-ff", "-m", "merged by hand", plan.branch!]);
  assert.deepEqual([needs(hub), Boolean(plan.landed?.at)], [[], true]);
});

test("a pull request merged on GitHub that the folder here has not pulled: a card says so, with nothing to press; pulled, it is gone; not asked for after two weeks, nor of a plan that never was a pull request", async () => {
  const { hub, root, plan } = await finished();
  const tip = headOf(root, plan.branch!), NOW = Date.now();
  // As the hub records GitHub's merge (hub.ts followPrs): landed, with GitHub's merge commit, which this folder does not have.
  const merged = (commit?: string) => { plan.pr = { url: "https://github.com/acme/demo/pull/7", repo: root, number: 7, state: "merged", checks: "passing", review: "approved", mergeable: true, checkedAt: NOW, fixes: 0 } as Plan["pr"]; plan.landed = { at: NOW, commits: commit ? { [root]: commit } : {} }; };
  merged("0123456789abcdef0123456789abcdef01234567");
  assert.equal(notPulled(plan), true);
  hub.updateSettings({ language: "zh-TW" });
  const [card] = needs(hub);
  assert.deepEqual([needs(hub).length, card.id, card.kind, card.title, card.options], [1, `land:${plan.id}:pull`, "land", "已經在 GitHub 合併，你的專案資料夾還沒拉下來：Readme", []]);
  assert.equal(card.text, [`Atrium：「Readme」的 PR 已經在 GitHub 合併，你的專案資料夾（${root.split("/").pop()}）還沒拉下來。`, "https://github.com/acme/demo/pull/7", "在專案資料夾裡 git pull 之後，這張卡會自己消失。在那之前，你的專案資料夾裡沒有這個計畫的改動。"].join("\n"));
  assert.equal(notPulledCard(plan).split("\n")[0], `Atrium: the pull request for "Readme" is merged on GitHub, and your checkout of ${root} has not pulled it yet.`);
  // GitHub gave no merge commit: the branch's last commit says it. Pulled (the folder holds it): no card.
  merged();
  assert.equal(notPulled(plan), true);
  git(root, ["merge", "-q", "--no-ff", "-m", "what a pull brings", plan.branch!]);
  assert.deepEqual([notPulled(plan), needs(hub)], [false, []]);
  merged(headOf(root));
  assert.deepEqual([notPulled(plan), needs(hub)], [false, []]);
  merged(tip);
  assert.equal(notPulled(plan), false);
  // Put aside, it stays away; two weeks on it is not asked for; a plan that is not a merged pull request has none.
  merged("0123456789abcdef0123456789abcdef01234567");
  assert.equal(needs(hub).length, 1);
  hub.dismiss(`land:${plan.id}:pull`);
  assert.deepEqual(needs(hub), []);
  assert.deepEqual([notPulled(plan, NOW + 13 * 24 * 3600_000), notPulled(plan, NOW + 15 * 24 * 3600_000)], [true, false]);
  assert.equal(notPulled({ ...plan, pr: { ...plan.pr!, state: "open" } }), false);
  assert.equal(notPulled({ ...plan, pr: undefined }), false);
});
