import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, tmp } from "./repo.ts";
import { ahead, branchExists, commitAll, ensureWorktree, git, headOf, mergeInto, removeWorktree, repoOf, safeRef, unmerged } from "../src/hub/git.ts";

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
  ensureWorktree(root, path, "openplan/desk-a");
  ensureWorktree(root, path, "openplan/desk-a");
  assert.ok(existsSync(join(path, "README.md")));
  assert.equal(git(path, ["rev-parse", "--abbrev-ref", "HEAD"]), "openplan/desk-a");
  writeFileSync(join(path, "a.txt"), "a\n");
  commitAll(path, "a");
  assert.equal(ahead(root, "HEAD", "openplan/desk-a"), 1);
  removeWorktree(root, path);
  assert.ok(!existsSync(path));
  assert.ok(branchExists(root, "openplan/desk-a"), "the branch outlives the worktree");
  ensureWorktree(root, path, "openplan/desk-a");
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
