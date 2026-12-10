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
import { branchExists, clashes, commitAll, git, headOf, tryGit } from "../src/hub/git.ts";
import { makeRepo, tmp } from "./repo.ts";
import { reviewOf } from "../src/hub/review.ts";
import { needs } from "../src/hub/needs.ts";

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
  return { hub, root, plan };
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

test("the reason Land cannot be pressed is beside it on the review page, on a phone too", () => {
  const page = file("review.html");
  assert.match(page, /!landed && review\.landBlocked \? h\("p", \{ class: "land-why", role: "note" \}, review\.landBlocked\) : null/);
  const rule = page.match(/^\.land-why \{([^}]*)\}/m)?.[1] ?? "";
  assert.match(rule, /flex: 1 0 100%/, "a line of its own under the buttons");
  assert.match(rule, /overflow-wrap: anywhere/, "a long branch name or path wraps on a narrow screen");
});

test("the refusal is read in the user's language, and stays on the page long enough to be read", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  const said = "could not land atrium/plan-b074b626: it conflicts with what your checkout has now, in src/hub/office.html, README.md. Nothing was changed. The branch has to take in the checkout first: ask the manager to bring it up to date, then land again.";
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr(said), "無法合併 atrium/plan-b074b626：它和你工作目錄目前的內容有衝突，衝突的檔案是 src/hub/office.html, README.md。什麼都沒有改動。這個分支要先併入工作目錄目前的內容：請主管把它更新到最新，再合併一次。");
  assert.equal(I18N.tr("could not land atrium/plan-x in /repo: error: Your local changes would be overwritten"), "無法把 atrium/plan-x 合併進 /repo：error: Your local changes would be overwritten");

  const page = file("office.html");
  const lasts = new Function(`${page.match(/^function lasts\([^\n]*$/m)?.[0] ?? ""}; return lasts;`)() as (text: string) => number;
  assert.equal(lasts("Write the answer first."), 7000);
  assert.ok(lasts(said) > 20000, "a long refusal is not gone in seven seconds");
  assert.equal(lasts("x".repeat(5000)), 30000);
  assert.match(page, /toastTimer = setTimeout\(\(\) => box\.replaceChildren\(\), bad \? lasts\(text\) : 2800\)/);
});

test("the toast is as wide as the screen lets it be, and keeps off the box to write in", () => {
  const page = file("office.html");
  const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
  // Hung at the middle by its left edge, a place has half the screen to be wide in: 195px of a 390px phone.
  const place = rule("#toast");
  assert.doesNotMatch(place, /left:\s*50%|translateX/);
  assert.match(place, /left: 0; right: 0;/);
  assert.match(place, /display: flex; justify-content: center; padding: 0 4vw;/, "4% of the screen is left on either side");
  assert.match(place, /pointer-events: none/, "what is beside the note can still be pressed");
  const note = rule("#toast > div");
  assert.match(note, /max-width: 560px/);
  assert.match(note, /pointer-events: auto; cursor: pointer/, "the note can be clicked away, and looks it");
  // High, under the header: on a phone always, elsewhere when low would cover the box to write in.
  assert.match(rule("#toast.high"), /bottom: auto; top: calc\(var\(--top, 56px\) \+ 8px\)/);
  assert.match(page, /@media \(pointer: coarse\) and \(max-height: 500px\), \(max-width: 700px\) \{ #toast \{ bottom: auto; top: calc\(var\(--top, 56px\) \+ 8px\); \} \}/);

  const covers = new Function(`${page.match(/^function covers\([^\n]*$/m)?.[0] ?? ""}; return covers;`)() as (a: object, b: object) => boolean;
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  assert.equal(covers(box(98, 604, 293, 826), box(12, 794, 378, 838)), true, "as it was found: the note lay on the box to write in");
  assert.equal(covers(box(16, 64, 374, 180), box(12, 794, 378, 838)), false);
  assert.equal(covers(box(0, 0, 10, 10), box(10, 0, 20, 10)), false, "side by side is not on it");
  assert.match(page, /box\.classList\.toggle\("high", \[\.\.\.document\.querySelectorAll\("\.composer, \.tray, \.quote, \.jump button"\)\]\.some\(/);
  assert.match(page, /settleChat\(place\);\n  dodge\(\);/, "after every repaint, as the page may have changed under the note");
  assert.match(page, /new ResizeObserver\(dodge\)\.observe\(document\.getElementById\("app"\)\)/, "and when the page changes its size without one: a box that grows");
});
