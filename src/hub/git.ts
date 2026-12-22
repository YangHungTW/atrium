// The few git operations the hub needs to give every worker its own worktree and to
// integrate finished work. Integration is synchronous: the hub is single-threaded, so
// integrations are serialized for free (one car at a time, in merge-train terms).
// The throwaway checkouts a gate, a check or a review runs in are the exception
// (scratchWorktreeAsync, removeWorktreeAsync): checking out and deleting a large project
// (its node_modules or vendor after an install) takes seconds, during which a synchronous
// call would stop the hub answering the pages, the terminals and the agents' office tools.
// They touch only their own path, so nothing the hub decides waits on them.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";

export interface GitResult { ok: boolean; out: string; err: string }

/** Told of every git this starts and waits for (the ones that stop the hub while they run): a test counts them. */
export const gitWatch: { seen?: (dir: string, args: string[]) => void } = {};

/** What only reads: anything else may move a branch, so what was read of the repositories in this reading is read again after it. */
const READS = new Set(["rev-parse", "rev-list", "merge-base", "merge-tree", "for-each-ref", "show-ref", "log", "diff", "show", "cat-file", "remote", "config", "status", "ls-files"]);

/** Put before a git command that lists file names: a name with letters outside ASCII comes as it is written (很長的檔名.txt), not quoted and escaped ("\345\276\210…"). */
export const NAMES = ["-c", "core.quotePath=false"];

/** The command itself, past any `-c name=value` before it. */
const verbOf = (args: string[]): string => { let i = 0; while (args[i] === "-c") i += 2; return args[i]; };

export function tryGit(dir: string, args: string[]): GitResult {
  gitWatch.seen?.(dir, args);
  if (!READS.has(verbOf(args))) forgetReading();
  try {
    const out = execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out: out.trim(), err: "" };
  } catch (e: any) {
    return { ok: false, out: String(e.stdout ?? "").trim(), err: String(e.stderr ?? e.message).trim() };
  }
}

/** tryGit without stopping the hub while git runs. */
export function tryGitAsync(dir: string, args: string[]): Promise<GitResult> {
  return new Promise((done) => {
    execFile("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      forgetReading();
      if (!err) return done({ ok: true, out: String(stdout).trim(), err: "" });
      done({ ok: false, out: String(stdout ?? "").trim(), err: String(stderr || err.message).trim() });
    });
  });
}

export function git(dir: string, args: string[]): string {
  const r = tryGit(dir, args);
  if (!r.ok) throw new Error(`git ${verbOf(args)} failed in ${dir}: ${r.err || r.out}`);
  return r.out;
}

/** The repository `dir` belongs to, if it is a git checkout with at least one commit. */
export function repoOf(dir: string): { root: string; prefix: string } | undefined {
  const top = tryGit(dir, ["rev-parse", "--show-toplevel", "--show-prefix"]);
  if (!top.ok || !tryGit(dir, ["rev-parse", "--verify", "-q", "HEAD"]).ok) return undefined;
  const [root, prefix = ""] = top.out.split("\n");
  return { root, prefix };
}

export const headOf = (dir: string, ref = "HEAD"): string => git(dir, ["rev-parse", ref]);
export const branchExists = (root: string, branch: string): boolean => tryGit(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).ok;
/** How many commits `branch` has that `base` does not. */
export const ahead = (root: string, base: string, branch: string): number => Number(git(root, ["rev-list", "--count", `${base}..${branch}`]));
export const safeRef = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/** A linked worktree of `root` at `path` on `branch` (created from HEAD when new). Safe to call again. */
export function ensureWorktree(root: string, path: string, branch: string): void {
  if (existsSync(path) && tryGit(path, ["rev-parse", "--is-inside-work-tree"]).ok) return;
  mkdirSync(dirname(path), { recursive: true });
  tryGit(root, ["worktree", "prune"]);
  git(root, ["worktree", "add", "-f", ...(branchExists(root, branch) ? [path, branch] : ["-b", branch, path, "HEAD"])]);
}

export function removeWorktree(root: string, path: string): void {
  tryGit(root, ["worktree", "remove", "--force", path]);
}

/** removeWorktree without stopping the hub: a checkout after an install can hold many thousand files. */
export async function removeWorktreeAsync(root: string, path: string): Promise<void> {
  await tryGitAsync(root, ["worktree", "remove", "--force", path]);
}

/**
 * A throwaway worktree of `root` at `path` with `ref` checked out detached; replaces whatever was at `path`.
 * Returns its commit. Asynchronous: the hub goes on answering while the old checkout is deleted and the new one written.
 */
export async function scratchWorktreeAsync(root: string, path: string, ref: string): Promise<string> {
  await removeWorktreeAsync(root, path);
  await rm(path, { recursive: true, force: true });
  await tryGitAsync(root, ["worktree", "prune"]);
  await mkdir(dirname(path), { recursive: true });
  const add = await tryGitAsync(root, ["worktree", "add", "-f", "--detach", path, ref]);
  if (!add.ok) throw new Error(`git worktree failed in ${root}: ${add.err || add.out}`);
  const head = await tryGitAsync(path, ["rev-parse", "HEAD"]);
  if (!head.ok) throw new Error(`git rev-parse failed in ${path}: ${head.err || head.out}`);
  return head.out;
}

/**
 * Commit everything in a worktree (also concludes a merge in progress). Returns the new
 * commit, or undefined when there was nothing to commit. Hooks and signing are skipped:
 * these are an agent's intermediate commits on an atrium/* branch, and nobody is there
 * to answer a hook or a passphrase prompt.
 */
export function commitAll(dir: string, message: string): string | undefined {
  git(dir, ["add", "-A"]);
  const merging = tryGit(dir, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]).ok;
  if (!merging && tryGit(dir, ["diff", "--cached", "--quiet"]).ok) return undefined;
  git(dir, [...identity(dir), "-c", "commit.gpgsign=false", "commit", "--no-verify", "-q", "-m", message]);
  return headOf(dir);
}

/** The user's own identity when configured; a neutral one otherwise so commits never fail. */
export function identity(dir: string): string[] {
  return tryGit(dir, ["config", "user.email"]).out ? [] : ["-c", "user.name=Atrium", "-c", "user.email=atrium@localhost"];
}

export const unmerged = (dir: string): string[] => git(dir, [...NAMES, "diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);

/**
 * The files in which merging `source` into `target` would conflict; none when it merges.
 * Asked of git merge-tree, so nothing is touched: no worktree, no index, no branch.
 */
export function clashes(root: string, target: string, source: string): string[] {
  const r = tryGit(root, [...NAMES, "merge-tree", "--write-tree", "--name-only", "--no-messages", target, source]);
  if (r.ok) return [];
  const [tree, ...files] = r.out.split("\n").filter(Boolean);
  if (!/^[0-9a-f]{40,64}$/.test(tree ?? "")) throw new Error(`git merge-tree failed in ${root}: ${r.err || r.out}`);
  return files;
}

const CLASH_CACHE_MAX = 200;
const clashCache = new Map<string, string[]>();

/**
 * Like `clashes`, but memoised by `(root, target commit sha, source commit sha)` in a bounded LRU map
 * so polling `/api/needs` or `/api/review` does not re-run `git merge-tree` while refs have not moved.
 */
export function cachedClashes(root: string, target: string, source: string): string[] {
  const r = keptGit(root, ["rev-parse", `${target}^{commit}`, `${source}^{commit}`]);
  const [t, s] = r.ok ? r.out.split("\n") : [];
  if (!t || !s || !/^[0-9a-f]{40,64}$/.test(t) || !/^[0-9a-f]{40,64}$/.test(s)) return clashes(root, target, source);
  const key = `${root}\n${t}\n${s}`;
  const hit = clashCache.get(key);
  if (hit !== undefined) {
    clashCache.delete(key);
    clashCache.set(key, hit);
    return [...hit];
  }
  const files = clashes(root, t, s);
  clashCache.set(key, [...files]);
  if (clashCache.size > CLASH_CACHE_MAX) clashCache.delete(clashCache.keys().next().value!);
  return files;
}

/** Drop cached conflict checks, and every answer kept of git (keptGit), for one repository (when its checkout moves) or all repositories. */
export function clearClashCache(root?: string): void {
  forgetReading();
  if (!root) { clashCache.clear(); kept.clear(); return; }
  const prefix = `${root}\n`;
  for (const key of [...clashCache.keys()]) if (key.startsWith(prefix)) clashCache.delete(key);
  for (const key of [...kept.keys()]) if (key.startsWith(prefix)) kept.delete(key);
}

// ---- what git said, kept while nothing it was said of has moved ----
// What waits on the user is asked for by every open page, again and again, and most of it is read off git: whether a
// plan's branch holds anything, clashes with the folder, got commits after its gate. Each such question is a program
// started and waited for, during which the hub answers nobody; with every program slow to start (a full test run beside
// it) three finished plans stopped the hub for seconds at each asking. The answers depend only on which commit the
// folder's HEAD and its branches are at, and that is one git to ask: so an answer is kept by those, and asked again
// only when one of them moved. What the working tree holds (changes not committed) is in no such answer: a question
// that reads the working tree, or git's configuration, is not kept.

const KEPT_MAX = 2000;
const kept = new Map<string, GitResult>();
/** While something is read (reading()): where each repository stands, asked once, and what was asked of it that is not kept longer. */
const stands = new Map<string, string>(), once = new Map<string, GitResult>();
let readings = 0;
function forgetReading(): void { if (stands.size) stands.clear(); if (once.size) once.clear(); }

/**
 * `fn` reads how things stand: within it a repository is asked once where its HEAD and branches are, however many
 * questions follow. Not across it: what moved between two readings is seen by the second. Nested, the outermost counts.
 */
export function reading<T>(fn: () => T): T {
  readings++;
  try { return fn(); } finally { if (!--readings) forgetReading(); }
}

/** Where `dir`'s repository stands: its HEAD's commit and every branch's, as one word; undefined where git cannot say. */
function standOf(dir: string): string | undefined {
  const known = readings ? stands.get(dir) : undefined;
  if (known !== undefined) return known || undefined;
  const r = tryGit(dir, ["show-ref", "--head", "--heads"]);
  const at = r.ok && r.out ? createHash("sha1").update(r.out).digest("hex") : "";
  if (readings) stands.set(dir, at);
  return at || undefined;
}

/**
 * tryGit for a question whose answer depends only on commits and branches (never on the working tree, the index or the
 * configuration): answered from what git said before while HEAD and every branch of the repository are where they were.
 * A failure git explained (it wrote to stderr) is asked again each time: it may be of the moment.
 */
export function keptGit(dir: string, args: string[]): GitResult {
  const at = standOf(dir);
  if (!at) return tryGit(dir, args);
  const key = `${dir}\n${at}\n${args.join("\u0000")}`, hit = kept.get(key);
  if (hit) {
    kept.delete(key);
    kept.set(key, hit);
    return { ...hit };
  }
  const r = tryGit(dir, args);
  if (r.ok || !r.err) {
    kept.set(key, { ...r });
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
  }
  return r;
}

/** tryGit for a question that is not kept (it reads the configuration), asked once in a reading however often it comes up. */
export function onceGit(dir: string, args: string[]): GitResult {
  if (!readings) return tryGit(dir, args);
  const key = `${dir}\n${args.join("\u0000")}`, hit = once.get(key);
  if (hit) return { ...hit };
  const r = tryGit(dir, args);
  once.set(key, { ...r });
  return r;
}

/**
 * Merge `source` into the branch `target` without checking either out (git merge-tree), so
 * no worktree is disturbed. On conflict nothing changes and the conflicted files are returned.
 */
export function mergeInto(root: string, target: string, source: string, message: string): { ok: true; commit: string } | { ok: false; files: string[] } {
  const t = headOf(root, `refs/heads/${target}`), s = headOf(root, source);
  if (tryGit(root, ["merge-base", "--is-ancestor", s, t]).ok) return { ok: true, commit: t };
  let commit = s; // fast-forward when target has not moved
  if (!tryGit(root, ["merge-base", "--is-ancestor", t, s]).ok) {
    const r = tryGit(root, [...NAMES, "merge-tree", "--write-tree", "--name-only", "--no-messages", t, s]);
    const [tree, ...files] = r.out.split("\n").filter(Boolean);
    if (!r.ok) {
      if (!/^[0-9a-f]{40,64}$/.test(tree ?? "")) throw new Error(`git merge-tree failed in ${root}: ${r.err || r.out}`);
      return { ok: false, files };
    }
    commit = git(root, [...identity(root), "commit-tree", tree, "-p", t, "-p", s, "-m", message]);
  }
  git(root, ["update-ref", `refs/heads/${target}`, commit, t]);
  return { ok: true, commit };
}
