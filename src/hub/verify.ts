// What the office checks of work done outside a plan before the user lands it: the project's own
// check command, run by the hub on exactly the branch's last commit (never taken on an agent's
// word), and what the branch did to the tests. Agents that are told "make it pass" have been seen
// to edit the tests instead of the code (delete them, loosen assertions, skip them): such a change
// is not refused, it is shown, so the user and the reviewer look at it first.
import type { Platform } from "../core/types.ts";
import { keptGit, tryGit } from "./git.ts";

/** The project's check command run on a branch's last commit, by the hub. */
export interface BranchCheck {
  /** The commit it ran on: a branch that moved on is checked again. */
  commit: string;
  command: string;
  status: "running" | "passed" | "failed";
  exitCode?: number | null;
  timedOut?: boolean;
  /** The last of what it printed. */
  output?: string;
  startedAt: number;
  endedAt?: number;
  /** Waiting for its turn behind another command the hub runs (Turns in gate.ts): not started yet. */
  queued?: boolean;
}

/** A reviewer's verdict on a branch: a fresh agent given what was asked, the difference and the check's output. */
export interface BranchReview {
  commit: string;
  status: "running" | "passed" | "failed" | "error";
  platform: Platform;
  reviewer?: string;
  taskId?: string;
  /** What the reviewer said (its verdict first), or why there was none. */
  summary?: string;
  at: number;
}

/** What a branch did to the project's tests. */
export interface TestChanges {
  /** Test files it changes (some). */
  files: string[];
  /** Test files it deletes. */
  deleted: string[];
  /** Assertion lines taken out, and put in, in test files. */
  removedAsserts: number;
  addedAsserts: number;
  /** Lines it adds that skip a test or run one alone (.skip, .only, xit, @pytest.mark.skip…). */
  addedSkips: number;
}

/** A path that holds tests, by the common conventions. */
export function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|__tests__|spec|specs|e2e)\//i.test(path)
    || /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path)
    || /(_test\.(go|py|rb)|_spec\.rb)$/i.test(path)
    || /(^|\/)test_[^/]*\.py$/i.test(path);
}

const ASSERT = /\b(assert\w*|expect|should|deepEqual|strictEqual|toBe\w*|toEqual|toMatch\w*|toThrow\w*|assertEquals|assertTrue|assertFalse)\b/;
const SKIP = /(\b(it|test|describe|suite)\.(skip|only|todo)\s*\(|\bx(it|describe|test)\s*\(|\{\s*skip\s*:\s*true|\bt\.skip\s*\(|@pytest\.mark\.(skip|xfail)|@(Disabled|Ignore)\b|\bpending\s*\()/;

/** What `branch` does to the tests and how many lines it changes, against where it left `base` (the checkout's HEAD). */
export function testChanges(root: string, branch: string, base = "HEAD"): { tests: TestChanges; lines: number } {
  const range = `${base}...${branch}`;
  let lines = 0;
  const files: string[] = [], deleted: string[] = [];
  for (const row of keptGit(root, ["diff", "--numstat", "--no-renames", range]).out.split("\n").filter(Boolean)) {
    const [add, del, path] = row.split("\t");
    lines += (Number(add) || 0) + (Number(del) || 0);
    if (path && isTestPath(path)) files.push(path);
  }
  for (const row of keptGit(root, ["diff", "--name-status", "--no-renames", range]).out.split("\n").filter(Boolean)) {
    const [s, path] = row.split("\t");
    if (s === "D" && path && isTestPath(path)) deleted.push(path);
  }
  let removedAsserts = 0, addedAsserts = 0, addedSkips = 0;
  if (files.length) {
    for (const l of keptGit(root, ["diff", "-U0", "--no-renames", range, "--", ...files.slice(0, 200)]).out.split("\n")) {
      if (l.startsWith("+++") || l.startsWith("---")) continue;
      if (l.startsWith("-") && ASSERT.test(l)) removedAsserts++;
      if (l.startsWith("+") && ASSERT.test(l)) addedAsserts++;
      if (l.startsWith("+") && SKIP.test(l)) addedSkips++;
    }
  }
  return { tests: { files: files.slice(0, 30), deleted, removedAsserts, addedAsserts, addedSkips }, lines };
}

/** Whether what a branch did to the tests is worth a closer look: tests gone, fewer assertions, or one skipped. */
export function testsWeakened(t: TestChanges): boolean {
  return t.deleted.length > 0 || t.removedAsserts > t.addedAsserts || t.addedSkips > 0;
}

/** The tests changes in words, for the card and for the reviewer; empty when it touched none. */
export function testNote(t: TestChanges, zh: boolean): string {
  if (!t.files.length && !t.deleted.length) return "";
  const parts = zh
    ? [`改到 ${t.files.length} 個測試檔`, t.deleted.length ? `刪掉 ${t.deleted.join("、")}` : "", `斷言 -${t.removedAsserts} / +${t.addedAsserts} 行`, t.addedSkips ? `新加了 ${t.addedSkips} 處跳過或只跑單一測試（skip / only）` : ""]
    : [`changes ${t.files.length} test file(s)`, t.deleted.length ? `deletes ${t.deleted.join(", ")}` : "", `assertion lines -${t.removedAsserts} / +${t.addedAsserts}`, t.addedSkips ? `adds ${t.addedSkips} skip/only` : ""];
  const said = parts.filter(Boolean).join(zh ? "，" : ", ");
  return testsWeakened(t) ? (zh ? `⚠ 測試可能被放寬：${said}。先看這部分。` : `⚠ The tests may have been weakened: ${said}. Look at that first.`) : (zh ? `測試：${said}。` : `Tests: ${said}.`);
}
