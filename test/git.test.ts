import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, tmp } from "./repo.ts";
import { ahead, branchExists, clashes, commitAll, ensureWorktree, git, headOf, mergeInto, removeWorktree, removeWorktreeAsync, repoOf, safeRef, scratchWorktreeAsync, tryGit, unmerged } from "../src/hub/git.ts";

test("repoOf: only a checkout with a commit counts; a subdirectory reports its prefix", () => {
  const plain = tmp();
  assert.equal(repoOf(plain), undefined);
  git(plain, ["init", "-q"]);
  assert.equal(repoOf(plain), undefined, "no commit yet: nothing to branch from");
  const root = makeRepo();
  assert.deepEqual(repoOf(root), { root, prefix: "" });
  mkdirSync(join(root, "packages/app"), { recursive: true });
  assert.deepEqual(repoOf(join(root, "packages/app")), { root, prefix: "packages/app/" });
});

test("safeRef makes branch-safe names", () => {
  assert.equal(safeRef("Add --json flag!"), "add-json-flag");
  assert.equal(safeRef("小美"), "x");
});

test("commitAll commits tracked and untracked changes and reports when there was nothing", () => {
  const root = makeRepo();
  assert.equal(commitAll(root, "nothing"), undefined);
  writeFileSync(join(root, "new.txt"), "hi\n");
  const sha = commitAll(root, "add new.txt");
  assert.equal(sha, headOf(root));
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.equal(git(root, ["log", "-1", "--format=%s"]), "add new.txt");
});

test("ensureWorktree is idempotent and reuses an existing branch", () => {
  const root = makeRepo(), path = join(tmp(), "wt");
  ensureWorktree(root, path, "atrium/desk-a");
  ensureWorktree(root, path, "atrium/desk-a");
  assert.ok(existsSync(join(path, "README.md")));
  assert.equal(git(path, ["rev-parse", "--abbrev-ref", "HEAD"]), "atrium/desk-a");
  writeFileSync(join(path, "a.txt"), "a\n");
  commitAll(path, "a");
  assert.equal(ahead(root, "HEAD", "atrium/desk-a"), 1);
  removeWorktree(root, path);
  assert.ok(!existsSync(path));
  assert.ok(branchExists(root, "atrium/desk-a"), "the branch outlives the worktree");
  ensureWorktree(root, path, "atrium/desk-a");
  assert.ok(existsSync(join(path, "a.txt")));
});

test("mergeInto: fast-forward, a real merge and a conflict, without touching any checkout", () => {
  const root = makeRepo();
  git(root, ["branch", "plan"]);
  const a = join(tmp(), "a"), b = join(tmp(), "b"), c = join(tmp(), "c");
  ensureWorktree(root, a, "item-a"); ensureWorktree(root, b, "item-b"); ensureWorktree(root, c, "item-c");
  writeFileSync(join(a, "a.txt"), "a\n"); commitAll(a, "a");
  writeFileSync(join(b, "b.txt"), "b\n"); commitAll(b, "b");
  writeFileSync(join(c, "a.txt"), "c's idea of a\n"); commitAll(c, "c");

  const ff = mergeInto(root, "plan", "item-a", "Integrate a");
  assert.deepEqual(ff, { ok: true, commit: headOf(root, "item-a") });
  assert.deepEqual(mergeInto(root, "plan", "item-a", "again"), ff, "already contained: nothing to do");

  const merged = mergeInto(root, "plan", "item-b", "Integrate b");
  assert.ok(merged.ok);
  assert.equal(git(root, ["log", "-1", "--format=%s %p", "plan"]).split(" ").length, 4, "a merge commit with two parents");
  assert.equal(git(root, ["ls-tree", "--name-only", "plan"]), "README.md\na.txt\nb.txt");
  assert.ok(!existsSync(join(root, "a.txt")), "the main checkout is untouched");

  const before = headOf(root, "plan");
  assert.deepEqual(mergeInto(root, "plan", "item-c", "Integrate c"), { ok: false, files: ["a.txt"] });
  assert.equal(headOf(root, "plan"), before, "a conflict changes nothing");
  assert.equal(readFileSync(join(c, "a.txt"), "utf8"), "c's idea of a\n");
  assert.deepEqual(unmerged(c), []);
});

test("a file whose name is not ASCII is listed by its own name, not as git quotes it: where a merge would conflict, where one did, and in a merge that is refused", () => {
  const root = makeRepo();
  const NAME = "很長的檔名 結帳頁.txt", QUOTED = /\\[0-7]{3}/;
  git(root, ["branch", "plan"]);
  const a = join(tmp(), "a"), b = join(tmp(), "b");
  ensureWorktree(root, a, "item-a"); ensureWorktree(root, b, "item-b");
  writeFileSync(join(a, NAME), "a\n"); commitAll(a, "a");
  writeFileSync(join(b, NAME), "b\n"); commitAll(b, "b");
  assert.equal(tryGit(a, ["diff", "--name-only", "HEAD^", "HEAD"]).out.match(QUOTED)?.length, 1, "left to itself git here writes the name quoted: the test would see it");
  assert.deepEqual(clashes(root, "item-a", "item-b"), [NAME]);
  assert.ok(mergeInto(root, "plan", "item-a", "Integrate a").ok);
  assert.deepEqual(mergeInto(root, "plan", "item-b", "Integrate b"), { ok: false, files: [NAME] });
  assert.ok(!tryGit(b, ["merge", "-q", "item-a"]).ok, "a merge in a checkout stops at the conflict");
  assert.deepEqual(unmerged(b), [NAME]);
  // A command with -c before it is still known for what it is: one that only reads keeps what was read of the repository (r2), one that writes names itself in its error.
  assert.throws(() => git(root, ["-c", "core.quotePath=false", "diff", "--name-only", "no-such-ref"]), /^Error: git diff failed in /);
});

test("scratchWorktreeAsync: a detached checkout at the ref, replacing what was there; the hub keeps answering while it is made and removed", async () => {
  const root = makeRepo();
  git(root, ["checkout", "-q", "-b", "work"]);
  // enough files that checking out and deleting them takes a while
  for (let i = 0; i < 3000; i++) writeFileSync(join(root, `f${i}.txt`), `${i}\n`);
  const tip = commitAll(root, "many files")!;
  git(root, ["checkout", "-q", "main"]);
  const path = join(tmp("atrium-scratch-"), "gate-1");
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "left-over"), "from before\n");

  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const made = scratchWorktreeAsync(root, path, "work");
  assert.ok(made instanceof Promise, "it returns at once");
  const commit = await made;
  const whileMaking = ticks;
  assert.equal(commit, tip);
  assert.equal(readFileSync(join(path, "f2999.txt"), "utf8"), "2999\n");
  assert.equal(existsSync(join(path, "left-over")), false, "what was at the path is gone");
  assert.equal(tryGit(path, ["symbolic-ref", "-q", "HEAD"]).ok, false, "detached: no branch is checked out there");
  assert.equal(headOf(root), headOf(root, "main"), "the project's checkout did not move");

  await removeWorktreeAsync(root, path);
  clearInterval(timer);
  assert.equal(existsSync(path), false);
  assert.doesNotMatch(git(root, ["worktree", "list"]), /gate-1/);
  assert.ok(whileMaking > 0 && ticks > whileMaking, `timers ran while git did (${whileMaking}, then ${ticks})`);
});

test("scratchWorktreeAsync: a ref that does not exist is an error, not a checkout", async () => {
  const root = makeRepo();
  const path = join(tmp("atrium-scratch-"), "gate-2");
  await assert.rejects(scratchWorktreeAsync(root, path, "no-such-branch"), /git worktree failed/);
  assert.equal(existsSync(join(path, "README.md")), false);
});
