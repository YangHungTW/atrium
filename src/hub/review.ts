// What a person needs to judge a plan's result before landing it: for every item the proof
// the office holds (acceptance criteria, the command it ran itself and how that ended, the
// verdict of whoever checked it) next to exactly what the item changed, and the whole
// difference that Land would merge. Read off the plan and git; nothing is kept here.
import type { Employee, Plan, PlanItem, PublicPlan } from "../core/types.ts";
import { ahead, branchExists, cachedClashes, keptGit, repoOf, tryGit } from "./git.ts";

/** A project as a card names it: its folder's name, not the whole path to it. */
export const nameOf = (root: string): string => root.split("/").filter(Boolean).pop() ?? root;

export interface DiffLine { t: " " | "+" | "-"; o?: number; n?: number; s: string }
export interface DiffFile {
  path: string;
  /** The earlier path of a renamed file. */
  from?: string;
  status: "added" | "deleted" | "modified" | "renamed";
  binary: boolean;
  add: number;
  del: number;
  hunks: { head: string; lines: DiffLine[] }[];
  /** The file's difference was longer than a page should carry and is cut here. */
  cut?: boolean;
  /** Why this file deserves a closer look than its neighbours. */
  flags: string[];
}

/** Lines of one file's difference that a page carries; the rest is read in git. */
const MAX_LINES = 1500;
/** Bytes of difference git may hand over for one comparison. */
const MAX_DIFF = 8 * 1024 * 1024;

/** A unified diff as git prints it, as files with numbered lines. */
export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let f: DiffFile | undefined, hunk: DiffFile["hunks"][number] | undefined, o = 0, n = 0, kept = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      // "a/<path> b/<path>": for anything but a rename both halves are the same path.
      const rest = line.slice(11), half = (rest.length - 5) / 2;
      f = { path: Number.isInteger(half) && half > 0 ? rest.slice(2, 2 + half) : rest, status: "modified", binary: false, add: 0, del: 0, hunks: [], flags: [] };
      files.push(f);
      hunk = undefined; kept = 0;
      continue;
    }
    if (!f) continue;
    if (!hunk) {
      if (line.startsWith("new file mode")) f.status = "added";
      else if (line.startsWith("deleted file mode")) f.status = "deleted";
      else if (line.startsWith("rename from ")) { f.from = line.slice(12); f.status = "renamed"; }
      else if (line.startsWith("rename to ")) f.path = line.slice(10);
      else if (line.startsWith("Binary files ") || line === "GIT binary patch") f.binary = true;
      else if (line.startsWith("+++ b/")) f.path = line.slice(6);
      else if (line.startsWith("--- a/") && f.status === "deleted") f.path = line.slice(6);
    }
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (at) {
      o = Number(at[1]); n = Number(at[2]);
      hunk = { head: at[3].trim(), lines: [] };
      if (kept < MAX_LINES) f.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const t = line[0];
    if (t !== "+" && t !== "-" && t !== " ") continue; // "\ No newline at end of file", the empty tail
    if (t === "+") f.add++;
    if (t === "-") f.del++;
    const l: DiffLine = t === "+" ? { t, n: n++, s: line.slice(1) } : t === "-" ? { t, o: o++, s: line.slice(1) } : { t, o: o++, n: n++, s: line.slice(1) };
    if (kept++ < MAX_LINES) hunk.lines.push(l);
    else f.cut = true;
  }
  for (const x of files) x.flags = flagsOf(x);
  return files;
}

const FLAGS: [string, RegExp][] = [
  ["tests", /(^|\/)(tests?|__tests__|specs?|e2e)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/i],
  ["ci", /(^|\/)\.github\/|(^|\/)\.gitlab-ci|(^|\/)\.circleci\/|(^|\/)Jenkinsfile$/],
  ["dependencies", /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.(toml|lock)|go\.(mod|sum)|requirements[^/]*\.txt|pyproject\.toml|uv\.lock|Gemfile(\.lock)?|composer\.(json|lock))$/],
  ["build", /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|Makefile|tsconfig[^/]*\.json|vite\.config\.[a-z]+|webpack\.config\.[a-z]+|wrangler\.(toml|jsonc?))$/],
  ["migration", /(^|\/)migrations?\/|\.sql$/i],
  ["secrets", /(^|\/)\.env[^/]*$|\.(pem|key|p12|keystore)$|(^|\/)(credentials|secrets?)[^/]*$/i],
  ["sensitive", /auth|login|session|token|password|permission|payment|billing|invoice|crypt|wallet/i],
  ["agent rules", /(^|\/)(CLAUDE|AGENTS|GEMINI)\.md$|(^|\/)\.(claude|codex|cursor)\//],
];

/**
 * Why a file should be read before the others: it is what proves the work (tests, CI), what
 * the work runs on (dependencies, build), or where a mistake costs most. A guess from the
 * path, there to order the reading, not to judge the change.
 */
export function flagsOf(f: Pick<DiffFile, "path" | "status">): string[] {
  const flags = FLAGS.filter(([, re]) => re.test(f.path)).map(([name]) => name);
  // A test that disappears makes whatever ran afterwards easier to pass.
  if (flags.includes("tests") && f.status === "deleted") flags.unshift("test removed");
  return flags;
}

const READ = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M", "--unified=3"];

function diffOf(root: string, range: string[]): DiffFile[] | undefined {
  const r = tryGit(root, [...READ, ...range]);
  if (!r.ok) return undefined;
  const files = parseDiff(r.out.length > MAX_DIFF ? r.out.slice(0, MAX_DIFF) : r.out);
  // What the user must not miss comes first; git's order (by path) otherwise.
  return files.map((f, i) => ({ f, i })).sort((a, b) => Number(b.f.flags.length > 0) - Number(a.f.flags.length > 0) || a.i - b.i).map((x) => x.f);
}

export interface ReviewItem {
  id: string;
  title: string;
  to: string;
  kind: PlanItem["kind"];
  status: PlanItem["status"];
  dependsOn: string[];
  accept: string[];
  verify?: string;
  verifyRun?: PlanItem["verifyRun"];
  summary?: string;
  /** The checks that rest on this item, with their verdicts. */
  checks: { id: string; to: string; status: PlanItem["status"]; summary?: string }[];
  /** What stands behind "done" besides the worker's own word. */
  proof: { command: boolean; check: boolean };
  /** What the item changed, once per time it was integrated. `pending`: not integrated, still on the item's own branch. */
  rounds: { repo: string; commit?: string; pending?: boolean; files: DiffFile[] }[];
  canRevise: boolean;
}

export interface Review {
  plan: Pick<Plan, "id" | "title" | "status" | "branch" | "gate" | "gateRun" | "landed" | "inMain" | "updatedAt" | "pr" | "history">;
  manager?: string;
  /** The plan's office, by name. */
  office?: string;
  items: ReviewItem[];
  /** Per repository, everything Land would merge (or did merge). `clean` false: it conflicts with the checkout as it is now. */
  whole: { repo: string; clean: boolean; conflicts: string[]; files: DiffFile[] }[];
  canLand: boolean;
  /** Why the finished plan cannot be landed although nothing else stops it: there is nothing of it to land, conflicts with the checkout, resolving conflicts, or its gate ran on an older commit. */
  landBlocked?: string;
  /** The gate passed, but the branch moved since: running it again (POST /api/gate) is the way to Land. */
  canRegate: boolean;
  /** Per-repository conflicting files against the current checkout, when the plan waits to land. */
  conflicts?: { repo: string; files: string[] }[];
  /** Active conflict resolution task on this plan, when one is running. */
  resolving?: { by: string; taskId: string } | null;
  /** True when one-click conflict resolution (POST /api/resolve) can be triggered. */
  canResolve?: boolean;
  totals: { files: number; add: number; del: number; flagged: number; unproven: number };
}

/**
 * Why there is nothing of this plan to land, if so: its branch is missing in a repository it has
 * not landed in yet, or holds no commit that the checkout there does not have. Landing it would
 * mark the plan landed with nothing brought in.
 */
/** How many commits `branch` has that the folder's HEAD has not (git.ts ahead), kept while neither moved. */
function aheadKept(root: string, branch: string): number {
  const r = keptGit(root, ["rev-list", "--count", `HEAD..${branch}`]);
  return r.ok ? Number(r.out) : ahead(root, "HEAD", branch);
}

/** Whether `rev` is in what the folder's HEAD holds, kept while neither moved. A commit the folder does not know is not. */
const inHead = (root: string, rev: string): boolean => keptGit(root, ["merge-base", "--is-ancestor", rev, "HEAD"]).ok;
const branchThere = (root: string, branch: string): boolean => keptGit(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).ok;

/**
 * Whether merging `branch` into the folder would change nothing in it although the branch has commits the folder has not:
 * what it changed is all there already under other commits (a squash merge, a cherry-pick, the same change made again).
 * Asked of git merge-tree: nothing is touched.
 */
function bringsNothing(root: string, branch: string): boolean {
  const merged = keptGit(root, ["merge-tree", "--write-tree", "--no-messages", "HEAD", branch]), tree = keptGit(root, ["rev-parse", "--verify", "-q", "HEAD^{tree}"]);
  return merged.ok && tree.ok && Boolean(tree.out) && merged.out.split("\n")[0] === tree.out;
}

/**
 * Whether the user merged this finished plan themselves, outside the office (git merge in a terminal): in every repository it has
 * not landed in, its branch is there and the branch's last commit is in the folder's HEAD, and the plan did bring commits: an
 * item's work moved the plan's branch when it was integrated (PlanItem.rounds), and each such commit is in a folder's HEAD too.
 * A plan that changed nothing is not one (its branch was in the folder all along: nothingToLand says so). Only that: what a
 * squash merge leaves has other commits and is not taken for it (contentThere).
 */
export function mergedOutside(plan: Pick<Plan, "branch" | "repos" | "landed" | "items">): boolean {
  const branch = plan.branch, left = (plan.repos ?? []).filter((root) => !plan.landed?.commits[root]);
  if (!branch || !left.length) return false;
  const commits = [...new Set(plan.items.flatMap((i) => (i.status === "done" ? (i.rounds ?? []).map((r) => r.commit) : [])))];
  if (!commits.length) return false;
  if (!left.every((root) => branchThere(root, branch) && inHead(root, `refs/heads/${branch}`))) return false;
  return commits.every((c) => (plan.repos ?? []).some((root) => inHead(root, c)));
}

/** The repositories (of those the plan has not landed in) whose folder holds everything the plan's branch has there: nothing is left to merge in them. */
export function alreadyIn(plan: Pick<Plan, "branch" | "repos" | "landed">): string[] {
  const branch = plan.branch;
  return branch ? (plan.repos ?? []).filter((root) => !plan.landed?.commits[root] && branchThere(root, branch) && aheadKept(root, branch) === 0) : [];
}

/**
 * Whether the plan's branch has commits its folders have not, and yet everything they change is in the folders already
 * (in every repository left: nothing ahead, or merging would change nothing). The office does not take that for landed.
 */
export function contentThere(plan: Pick<Plan, "branch" | "repos" | "landed">): boolean {
  const branch = plan.branch, left = (plan.repos ?? []).filter((root) => !plan.landed?.commits[root]);
  if (!branch || !left.length || !left.every((root) => branchThere(root, branch))) return false;
  const ahead = left.filter((root) => aheadKept(root, branch) > 0);
  return ahead.length > 0 && ahead.every((root) => bringsNothing(root, branch));
}

/**
 * Whether a plan merged on GitHub as a pull request is not in its folder here yet (the user has not pulled): GitHub's merge
 * commit, or without one the branch's last commit, is not in the folder's HEAD. Asked for two weeks after the merge, no longer.
 */
export function notPulled(plan: Pick<Plan, "branch" | "landed" | "pr">, now = Date.now()): boolean {
  const pr = plan.pr, at = plan.landed?.at;
  if (pr?.state !== "merged" || !at || now - at > 14 * 24 * 3600_000) return false;
  const rev = plan.landed!.commits[pr.repo] ?? (plan.branch && branchThere(pr.repo, plan.branch) ? `refs/heads/${plan.branch}` : undefined);
  return rev ? !inHead(pr.repo, rev) : false;
}

export function nothingToLand(plan: Pick<Plan, "branch" | "repos" | "landed">, zh = false): string | undefined {
  const branch = plan.branch;
  const left = (plan.repos ?? []).filter((root) => !plan.landed?.commits[root]);
  if (!branch || !left.length) return undefined;
  const missing = left.find((root) => !keptGit(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).ok);
  if (missing) return zh
    ? `這個計畫的分支 ${branch} 在專案 ${nameOf(missing)} 裡不存在：項目的成果從來沒有整合進去，所以沒有東西可以合併。請負責人把項目的成果整合進這個分支，再合併一次。`
    : `the plan's branch ${branch} does not exist in ${missing}: its work was never integrated there, so there is nothing to land. Ask the manager to integrate the items' work into that branch, then land again.`;
  if (left.every((root) => aheadKept(root, branch) === 0)) return zh
    ? `這個計畫的分支 ${branch} 對專案 ${left.map(nameOf).join("、")} 沒有任何改動，沒有東西可以合併。如果項目的成果在別的分支上，請負責人把它整合到這個分支，再合併一次。`
    : `the plan's branch ${branch} has no change that ${left.join(", ")} does not already have: there is nothing to land. If the items' work is on another branch, ask the manager to bring it onto this one, then land again.`;
  if (contentThere(plan)) return zh
    ? `這個計畫的分支 ${branch} 改的東西，專案 ${left.map(nameOf).join("、")} 已經都有了，只是提交不一樣（多半是你在外面用 squash 合併，或另外提交過同樣的改動）。辦公室認不出這種合併，不會自動記成已合併；現在合併也不會帶進任何東西。`
    : `everything the plan's branch ${branch} changes is in ${left.join(", ")} already, under other commits (most often a squash merge made outside the office, or the same change committed again). The office does not take that for landed, and landing now would bring nothing in.`;
  return undefined;
}

/**
 * Why a gate that passed on the plan's branch says nothing yet about landing it: the checkout got
 * commits the branch does not hold, so what Land would make (the two together) was never run.
 * undefined when the branch holds everything the checkout has.
 */
export function checkoutAhead(root: string, branch: string, zh = false): string | undefined {
  const head = keptGit(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]).out;
  if (!head || keptGit(root, ["merge-base", "--is-ancestor", head, `refs/heads/${branch}`]).ok) return undefined;
  return zh
    ? `關卡通過之後，你的專案資料夾（${nameOf(root)}）又往前了（現在是 ${head.slice(0, 7)}），分支 ${branch} 沒有這些改動：兩邊合在一起的結果還沒有跑過關卡。重跑關卡：辦公室會先把你的專案資料夾現在的內容併進分支（不動你的專案資料夾），在合併後的結果上跑，通過後就能合併。`
    : `your checkout of ${root} moved on (to ${head.slice(0, 7)}) after the gate passed, and the branch ${branch} does not hold that: the two together have not been through the gate. Run the gate again: the office first merges the checkout into the branch (your checkout is not touched) and runs the gate on the result; once it passes it can land.`;
}

/**
 * Why the plan's passed gate no longer counts, if so: its branch got commits after the gate ran,
 * in a repository it has not landed in yet, so the commit that would go out is not the one the
 * gate passed on. The guard refuses landing it (src/core/guard.ts) until the gate runs again on it.
 */
export function gateOutdated(plan: Pick<Plan, "branch" | "repos" | "landed" | "gate" | "gateRun">, zh = false): string | undefined {
  const branch = plan.branch, run = plan.gateRun;
  if (!branch || !plan.gate?.trim() || run?.status !== "passed") return undefined;
  for (const root of (plan.repos ?? []).filter((r) => !plan.landed?.commits[r])) {
    const tip = keptGit(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`]).out;
    if (!tip) continue; // a missing branch is nothingToLand's to say
    // (A gate run in the repository's own folder needs no git to say whose it is.)
    const gated = run.results.filter((r) => r.exitCode === 0 && r.commit && (r.dir === root || repoOf(r.dir)?.root === root)).map((r) => r.commit!);
    if (gated.includes(tip)) {
      const moved = checkoutAhead(root, branch, zh);
      if (moved) return moved;
      continue;
    }
    const was = gated.length ? gated.map((c) => c.slice(0, 7)).join(zh ? "、" : ", ") : (zh ? "辦公室不知道的提交" : "no commit the office knows");
    return zh
      ? `關卡通過之後，分支 ${branch} 在專案 ${nameOf(root)} 又多了提交：關卡跑的是 ${was}，現在要合併的是 ${tip.slice(0, 7)}。沒有在它上面通過關卡就不能合併；重跑關卡，通過後就能合併。`
      : `the branch ${branch} got commits in ${root} after its gate passed: the gate ran on ${was}, and what would land now is ${tip.slice(0, 7)}. It cannot land until the gate passes on that; run the gate again, and once it passes it can land.`;
  }
  return undefined;
}

export function reviewOf(plan: Plan | PublicPlan, employees: Employee[] = [], office?: string, opts?: { resolving?: { by: string; taskId: string } | null; zh?: boolean }): Review {
  const repos = plan.repos ?? [];
  const stopped = plan.status === "done" || plan.status === "blocked";
  const landed = Boolean(plan.landed?.at);
  const has = (root: string, commit: string) => tryGit(root, ["cat-file", "-e", `${commit}^{commit}`]).ok;

  const items = plan.items.map((i): ReviewItem => {
    const checks = plan.items.filter((c) => c.kind === "check" && restsOn(plan, c, i.id)).map((c) => ({ id: c.id, to: c.to, status: c.status, summary: c.summary }));
    const rounds: ReviewItem["rounds"] = [];
    // Plans from before rounds were recorded: the integration commit against its first parent.
    const known = i.rounds ?? (i.commit ? [{ base: `${i.commit}^1`, commit: i.commit }] : []);
    for (const r of known) {
      const repo = repos.find((root) => has(root, r.commit));
      const files = repo && diffOf(repo, [r.base, r.commit]);
      if (repo && files) rounds.push({ repo, commit: r.commit, files });
    }
    if (i.branch && plan.branch) {
      for (const repo of repos) {
        if (!branchExists(repo, i.branch) || !branchExists(repo, plan.branch)) continue;
        const files = diffOf(repo, [`${plan.branch}...${i.branch}`]);
        if (files?.length) rounds.push({ repo, pending: true, files });
      }
    }
    return {
      id: i.id, title: i.title, to: i.to, kind: i.kind, status: i.status, dependsOn: i.dependsOn, accept: i.accept ?? [],
      verify: i.verify, verifyRun: i.verifyRun, summary: i.summary, checks,
      proof: { command: i.verifyRun?.status === "passed", check: checks.some((c) => c.status === "done") },
      rounds,
      canRevise: stopped && !landed && i.kind === "work" && (i.status === "done" || i.status === "failed"),
    };
  });

  const whole: Review["whole"] = [];
  for (const repo of repos) {
    const at = plan.landed?.commits[repo];
    if (at) {
      // A merge commit shows what it brought in; a fast-forward leaves nothing to compare with.
      const merge = tryGit(repo, ["rev-parse", "--verify", "-q", `${at}^2`]).ok;
      const files = merge ? diffOf(repo, [`${at}^1`, at]) : undefined;
      if (files) whole.push({ repo, clean: true, conflicts: [], files });
    } else if (plan.branch && branchExists(repo, plan.branch)) {
      const files = diffOf(repo, [`HEAD...${plan.branch}`]);
      const clashes = (() => { try { return cachedClashes(repo, "HEAD", plan.branch); } catch { return []; } })();
      if (files) whole.push({ repo, clean: clashes.length === 0, conflicts: clashes, files });
    }
  }

  const waits = plan.status === "done" && !landed && plan.pr?.state !== "open";
  const zh = Boolean(opts?.zh);
  const empty = waits ? nothingToLand(plan, zh) : undefined;
  const resolving = waits ? (opts?.resolving ?? null) : null;
  const conflicts = waits && !empty ? whole.filter((w) => w.conflicts.length).map((w) => ({ repo: w.repo, files: w.conflicts })) : [];
  const clashMsg = conflicts.length
    ? (zh
      ? `和你的專案資料夾現在的內容有衝突（${conflicts.map((c) => c.files.join("、")).join("；")}），請先解衝突後再合併。`
      : `conflicts with what your checkout has now (${conflicts.map((c) => c.files.join(", ")).join("; ")}): resolve the conflicts before landing.`)
    : undefined;
  const resolvingMsg = resolving
    ? (zh
      ? `${resolving.by} 正在解決衝突${conflicts.length ? `（${conflicts.flatMap((c) => c.files).join("、")}）` : ""}，完成後會自動重跑關卡或回到可合併狀態。`
      : `${resolving.by} is resolving conflicts${conflicts.length ? ` (${conflicts.flatMap((c) => c.files).join(", ")})` : ""}; once done it will rerun the gate or return to landable.`)
    : undefined;
  const outdated = waits && !empty && !resolving && !conflicts.length ? gateOutdated(plan, zh) : undefined;
  const blocked = waits ? empty ?? resolvingMsg ?? clashMsg ?? outdated : undefined;
  const all = whole.length ? whole.flatMap((w) => w.files) : items.flatMap((i) => i.rounds.flatMap((r) => r.files));
  return {
    plan: { id: plan.id, title: plan.title, status: plan.status, branch: plan.branch, gate: plan.gate, gateRun: plan.gateRun, landed: plan.landed, inMain: plan.inMain, updatedAt: plan.updatedAt, pr: plan.pr, history: plan.history },
    manager: employees.find((e) => e.id === plan.proposedBy)?.name,
    office,
    items, whole,
    canLand: plan.status === "done" && Boolean(plan.branch) && repos.length > 0 && !landed && plan.pr?.state !== "open" && !blocked,
    ...(blocked ? { landBlocked: blocked } : {}),
    canRegate: Boolean(outdated),
    ...(conflicts.length ? { conflicts } : {}),
    ...(resolving ? { resolving } : {}),
    canResolve: Boolean(waits && !empty && conflicts.length > 0 && !resolving),
    totals: {
      files: all.length,
      add: all.reduce((s, f) => s + f.add, 0),
      del: all.reduce((s, f) => s + f.del, 0),
      flagged: all.filter((f) => f.flags.length).length,
      unproven: items.filter((i) => i.kind === "work" && i.status === "done" && !i.proof.command && !i.proof.check).length,
    },
  };
}

/** Whether `item` depends on `id`, directly or through other items. */
function restsOn(plan: Plan, item: PlanItem, id: string, seen = new Set<string>()): boolean {
  return item.dependsOn.some((d) => {
    if (d === id) return true;
    if (seen.has(d)) return false;
    seen.add(d);
    const next = plan.items.find((x) => x.id === d);
    return next ? restsOn(plan, next, id, seen) : false;
  });
}
