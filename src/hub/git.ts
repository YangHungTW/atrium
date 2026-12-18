// The few git operations the hub needs to give every worker its own worktree and to
// integrate finished work. Integration is synchronous: the hub is single-threaded, so
// integrations are serialized for free (one car at a time, in merge-train terms).
// The throwaway checkouts a gate, a check or a review runs in are the exception
// (scratchWorktreeAsync, removeWorktreeAsync): checking out and deleting a large project
// (its node_modules or vendor after an install) takes seconds, during which a synchronous
// call would stop the hub answering the pages, the terminals and the agents' office tools.
// They touch only their own path, so nothing the hub decides waits on them.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";

export interface GitResult { ok: boolean; out: string; err: string }

export function tryGit(dir: string, args: string[]): GitResult {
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
      if (!err) return done({ ok: true, out: String(stdout).trim(), err: "" });
      done({ ok: false, out: String(stdout ?? "").trim(), err: String(stderr || err.message).trim() });
    });
  });
}

export function git(dir: string, args: string[]): string {
  const r = tryGit(dir, args);
  if (!r.ok) throw new Error(`git ${args[0]} failed in ${dir}: ${r.err || r.out}`);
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

export const unmerged = (dir: string): string[] => git(dir, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);

/**
 * The files in which merging `source` into `target` would conflict; none when it merges.
 * Asked of git merge-tree, so nothing is touched: no worktree, no index, no branch.
 */
export function clashes(root: string, target: string, source: string): string[] {
  const r = tryGit(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", target, source]);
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
  const r = tryGit(root, ["rev-parse", `${target}^{commit}`, `${source}^{commit}`]);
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

/** Drop cached conflict checks for one repository (when its checkout moves) or all repositories. */
export function clearClashCache(root?: string): void {
  if (!root) { clashCache.clear(); return; }
  const prefix = `${root}\n`;
  for (const key of [...clashCache.keys()]) if (key.startsWith(prefix)) clashCache.delete(key);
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
    const r = tryGit(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", t, s]);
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
