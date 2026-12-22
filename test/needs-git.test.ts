// What waits on the user is read off git, and every open page asks for it again and again: what git said of a repository
// is kept while its HEAD and its branches are where they were (src/hub/git.ts keptGit), so that asking again starts
// no git but the one that says where they are, and the one question that reads git's configuration. Counted here, not
// timed: each git the hub starts and waits for is told to gitWatch. And what is kept is what git would say now: in
// every look a card has, the kept answer and the one asked afresh are the same, and when something moved (a commit in
// the folder, a landing, a branch deleted, a gate run again) the cards are as they are for where things stand then.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearClashCache, commitAll, git, gitWatch, tryGit } from "../src/hub/git.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { office, until } from "./e2e.ts";
import { tmp } from "./repo.ts";

const ME = ["-c", "user.name=t", "-c", "user.email=t@t"];
const SORA = "atrium/desk-sora-11112222", RIO = "atrium/desk-rio-33334444";
/** The two gits a reading costs when nothing moved: where the repository stands, and whether it has an origin (configuration: never kept). */
const STANDING = ["show-ref --head --heads", "remote get-url origin"];

/** Shop with its lead Nadia and Kai, two branches of their own outside any plan, and `done`: a plan of one item that Kai does (writing `file`, when given) and that is finished. */
async function shop() {
  const o = await office({ noKai: true });
  o.hub.updateSettings({ independentChecks: false, language: "zh-TW" });
  const g = (...args: string[]) => git(o.shop, [...ME, ...args]);
  const branch = (name: string, file: string) => { g("checkout", "-qb", name, "main"); writeFileSync(join(o.shop, file), `${name}\n`); g("add", "-A"); g("commit", "-qm", `work on ${file}`); g("checkout", "-q", "main"); };
  branch(SORA, "s.txt");
  branch(RIO, "r.txt");
  const at = o.hub.offices.find((x) => x.name === "Shop")!;
  const nadia = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: at.id, cwd: o.shop });
  const kai = await o.hub.hire({ platform: "claude", name: "Kai", office: at.id, cwd: o.shop });
  const plan = (title: string) => o.hub.snapshot().plans.find((p) => p.title === title)!;
  const done = async (title: string, file?: string, gate?: string) => {
    o.hub.submitPlan(nadia.id, title, [{ id: "t1", to: "Kai", title, body: `${title}.`, accept: ["done"] }], gate);
    o.hub.resolvePlan(plan(title).id, true);
    if (file) writeFileSync(join(kai.worktree!, file), `${title}\n`);
    o.hub.reportDone(kai.id, `${title}: done`);
    o.adapters[1].finish();
    await until(() => plan(title).status === "done", () => `plan ${title} is done (it is ${plan(title).status})`, 60_000);
    for (let i = 0; nadia.currentTaskId && i < 50; i++) o.adapters[0].finish();
    return plan(title);
  };
  /** The user commits in their own project folder. */
  const mine = (file: string, text: string) => { writeFileSync(join(o.shop, file), text); g("add", "-A"); g("commit", "-qm", `mine: ${file}`); };
  /** One more commit on a finished plan's branch, after its gate passed. */
  const later = (p: { branch?: string }) => {
    const wt = join(tmp("atrium-needs-git-"), "w");
    git(o.shop, ["worktree", "add", "-q", wt, p.branch!]);
    writeFileSync(join(wt, "late.txt"), "after the gate\n");
    commitAll(wt, "after the gate");
    git(o.shop, ["worktree", "remove", "--force", wt]);
  };
  const NOW = Date.now() + 1000;
  /** The cards, and every git started while they were read. */
  const read = () => {
    const seen: string[] = [];
    gitWatch.seen = (_dir, args) => { seen.push(args.join(" ")); };
    try { return { cards: needs(o.hub, NOW), seen }; } finally { gitWatch.seen = undefined; }
  };
  /** What the cards of plans and branches look like: kind, what it is of, and what can be answered. */
  const looks = (cards = needs(o.hub, NOW)) => cards.filter((n) => n.kind === "land" || n.kind === "branch").map((n) => `${n.kind} ${n.kind === "branch" ? n.branch!.branch : plan(n.title.split(/[:：]/).pop()!.trim())?.title ?? n.title}: ${n.options.join(",") || "-"}`).sort();
  return { o, nadia, kai, plan, done, mine, later, read, looks, NOW };
}

test("three finished plans and two branches: asked again, what waits costs two gits (where the repository stands, whether it has an origin) and says the same; a commit in the project folder is seen at the next asking, which asks git again, and the one after costs two again", async () => {
  const { o, done, mine, read, looks } = await shop();
  try {
    await done("A", "a1.txt");
    await done("B", "b1.txt", "true");
    await done("C", "c1.txt", "true");
    clearClashCache();
    const first = read();
    assert.deepEqual(looks(first.cards), [`branch ${RIO}: land,judge,delete branch`, `branch ${SORA}: land,judge,delete branch`, "land A: land", "land B: land", "land C: land"]);
    assert.ok(first.seen.length >= 20, `asked afresh it takes many (${first.seen.length})`);
    // Again, and again: the two, and the cards to the letter.
    for (let i = 0; i < 3; i++) {
      const again = read();
      assert.deepEqual(again.seen, STANDING);
      assert.deepEqual(again.cards, first.cards);
    }
    // The user commits in the folder: the gated plans' gates passed on what is now an older folder, and the next asking says so.
    mine("mine.txt", "mine\n");
    const moved = read();
    assert.ok(moved.seen.length > STANDING.length && moved.seen[0] === STANDING[0], `git is asked again (${moved.seen.length})`);
    assert.deepEqual(looks(moved.cards), [`branch ${RIO}: land,judge,delete branch`, `branch ${SORA}: land,judge,delete branch`, "land A: land", "land B: rerun gate", "land C: rerun gate"]);
    const settled = read();
    assert.deepEqual([settled.seen, settled.cards], [STANDING, moved.cards]);
    // Asked afresh with nothing kept, it is the same.
    clearClashCache();
    const afresh = read();
    assert.ok(afresh.seen.length > STANDING.length, `asked afresh it takes more (${afresh.seen.length}; the list of branches is the hub's own for some seconds)`);
    assert.deepEqual(afresh.cards, moved.cards);
  } finally { gitWatch.seen = undefined; await o.close(); }
});

test("what is kept is what git says now, in every look: a plan to land, one that clashes, one whose gate is outdated, one with nothing to land, and with changes in the folder that are not committed", async () => {
  const { o, done, mine, later, read, looks } = await shop();
  try {
    await done("ready", "a1.txt");
    await done("clashes", "x.txt");
    later(await done("outdated", "c1.txt", "true"));
    await done("empty");
    mine("x.txt", "mine\n");
    /** Read twice (the second from what was kept), then with nothing kept: all three the same. */
    const same = (why: string) => {
      const a = read(), b = read();
      clearClashCache();
      const c = read();
      assert.deepEqual(b.seen, STANDING, why);
      assert.deepEqual(b.cards, a.cards, why);
      assert.deepEqual(c.cards, b.cards, `${why}: kept and asked afresh`);
      return looks(b.cards);
    };
    const LOOKS = [`branch ${RIO}: land,judge,delete branch`, `branch ${SORA}: land,judge,delete branch`, "land clashes: resolve", "land empty: -", "land outdated: rerun gate", "land ready: land"];
    assert.deepEqual(same("as they stand"), LOOKS);
    // Changes in the folder that are not committed (a file changed, one staged, one new): no card reads them, and none is other than it was.
    writeFileSync(join(o.shop, "a.txt"), "changed and not committed\n");
    writeFileSync(join(o.shop, "staged.txt"), "staged\n");
    git(o.shop, ["add", "staged.txt"]);
    writeFileSync(join(o.shop, "new.txt"), "untracked\n");
    assert.ok(tryGit(o.shop, ["status", "--porcelain"]).out.split("\n").length >= 3);
    assert.deepEqual(same("with changes that are not committed"), LOOKS);
  } finally { gitWatch.seen = undefined; await o.close(); }
});

test("after a landing, a branch deleted, a gate run again, conflicts given to the team and a commit of the user's, each card is as it is for where things stand then, and asking again costs two gits", async () => {
  const { o, plan, done, mine, read, looks } = await shop();
  try {
    await done("first", "a1.txt");
    await done("gated", "b1.txt", "true");
    await done("clashes", "x.txt");
    const id = (title: string) => `land:${plan(title).id}`, branchId = (name: string) => `branch:${o.shop}\n${name}`;
    // (Whether there is an origin is asked only where a plan could be opened as a pull request: with no such card, one git.)
    const settle = (why: string) => { const a = read(), b = read(); assert.deepEqual([b.seen, b.cards], [STANDING.slice(0, Math.max(1, b.seen.length)), a.cards], why); return looks(b.cards); };
    assert.deepEqual(settle("at first"), [`branch ${RIO}: land,judge,delete branch`, `branch ${SORA}: land,judge,delete branch`, "land clashes: land", "land first: land", "land gated: land"]);

    // Landed: its card is gone, and the gated plan's gate passed on a folder that has moved on since.
    await answerNeed(o.hub, id("first"), "land");
    assert.ok(tryGit(o.shop, ["show", "main:a1.txt"]).ok);
    assert.deepEqual(settle("after a landing"), [`branch ${RIO}: land,judge,delete branch`, `branch ${SORA}: land,judge,delete branch`, "land clashes: land", "land gated: rerun gate"]);

    // A branch of its own landed, another deleted.
    await answerNeed(o.hub, branchId(SORA), "land");
    await answerNeed(o.hub, branchId(RIO), "delete branch");
    assert.deepEqual([tryGit(o.shop, ["show", "main:s.txt"]).ok, tryGit(o.shop, ["rev-parse", "--verify", "-q", `refs/heads/${RIO}`]).ok], [true, false]);
    assert.deepEqual(settle("after a branch landed and one deleted"), ["land clashes: land", "land gated: rerun gate"]);

    // The gate run again: the office takes the folder into the branch and runs it there; passed, it can be landed.
    await answerNeed(o.hub, id("gated"), "rerun gate");
    await until(() => plan("gated").gateRun?.status === "passed" && !plan("gated").gateRun?.queued, "the gate has passed again", 60_000);
    assert.deepEqual(settle("after the gate ran again"), ["land clashes: land", "land gated: land"]);

    // The user's own commit of the same file: that plan clashes now, and the gated one's gate is outdated again.
    mine("x.txt", "mine\n");
    assert.deepEqual(settle("after the user's commit"), ["land clashes: resolve", "land gated: rerun gate"]);

    // Its conflicts given to its team: the card tells so and offers nothing until they are done.
    await answerNeed(o.hub, id("clashes"), "resolve");
    assert.deepEqual(settle("while its team resolves"), ["land clashes: -", "land gated: rerun gate"]);
  } finally { gitWatch.seen = undefined; await o.close(); }
});
