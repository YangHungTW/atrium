// /app's line-by-line review, hand-offs, reminders and record (src/hub/ui/diff.js, log.js): the
// same rules as the pages they stand in for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keyOf, paired, backText, FLAG } from "../src/hub/ui/diff.js";
import { whyWaited, countsOf, reminderText } from "../src/hub/ui/log.js";
import { flagsOf } from "../src/hub/review.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const APP = file("app.html"), DIFF = file("ui/diff.js"), LOG = file("ui/log.js"), REVIEW = file("review.html");

test("removed lines stand beside the added ones that follow, and a line's name is the /review page's", () => {
  const L = (t: string, o?: number, n?: number) => ({ t, o, n, s: "" }), [a, b, c, d, e] = [L(" ", 1, 1), L("-", 2), L("-", 3), L("+", undefined, 2), L(" ", 4, 3)];
  assert.deepEqual(paired([a, b, c, d, e]), [[a, a], [b, d], [c, undefined], [e, e]]);
  assert.equal(keyOf("t1", "a.ts", b), "t1|a.ts|old|2");
  assert.equal(keyOf("t1", "a.ts", a), "t1|a.ts|new|1");
  // comments begun on one page are there on the other
  assert.match(REVIEW, /\[item\?\.id, file\.path, l\.t === "-" \? "old" : "new", l\.t === "-" \? l\.o : l\.n\]\.join\("\|"\)/);
  for (const page of [DIFF, REVIEW]) for (const key of ["atrium-review-prefs", "atrium-review-"]) assert.ok(page.includes(key), key);
});

test("what goes back to the worker names each line and its code", () => {
  const c = { path: "a.ts", line: 3, side: "old", text: " 留著 ", code: "  x();" };
  assert.equal(backText(" 改一下 ", [c]), "改一下\n\nComments on lines:\n- a.ts:3 (removed line): 留著\n    > x();");
  assert.equal(backText("", []), "");
});

test("why a file is to be read first is said in Chinese", () => {
  for (const path of ["a.test.ts", "package.json", ".github/workflows/ci.yml", "db/migrations/1.sql", "Dockerfile", ".env", "src/auth.ts", "CLAUDE.md"]) for (const f of flagsOf({ path, status: "deleted" })) assert.ok((FLAG as Record<string, string>)[f], f);
});

test("every reason a hand-off waited is said, whatever the hub may add", () => {
  for (const code of ["untrusted", "attachments", "outside", "thread", "hour", "no-lead", "later"]) assert.match(whyWaited({ code } as any), /問/, code);
  assert.equal(whyWaited(undefined), "");
});

test("reminders: the counts as typed, and the banner closed for its count until it is time again", () => {
  assert.deepEqual(countsOf("3，6 9"), [3, 6, 9]); assert.deepEqual(countsOf(""), []);
  for (const bad of ["0", "1.5", "三"]) assert.equal(countsOf(bad), null);
  const p = { total: 3, reminder: { banner: true, reasons: [{ kind: "count", count: 3, threshold: 3 }, { kind: "stale", hours: 5 }] } }, now = 1e12;
  assert.match(reminderText(p, null, 4, 5, now)!, /3 件.*5 小時/);
  assert.equal(reminderText(p, { count: 3, at: now - 36e5 }, 4, 5, now), null);
  assert.ok(reminderText(p, { count: 2, at: now - 36e5 }, 4, 5, now)); assert.ok(reminderText(p, { count: 3, at: now - 5 * 36e5 }, 4, 5, now));
  assert.equal(reminderText({ ...p, reminder: { ...p.reminder, banner: false } }, null, 4, 5, now), null);
});

test("/app reads a plan's change itself; a to-do is put away only when pressed twice; nothing is drawn as markup", () => {
  assert.doesNotMatch(APP, /href: `\/review\/\$\{encodeURIComponent\(p\.id\)\}` \}, "看完整改動"/);
  assert.match(APP, /S\.away === n\.id \?[\s\S]{0,200}putAway\(n\)/);
  assert.match(APP, /"\/api\/needs\/dismiss"/);
  assert.doesNotMatch(DIFF + LOG, /innerHTML|insertAdjacentHTML|\bconfirm\(/);
});
