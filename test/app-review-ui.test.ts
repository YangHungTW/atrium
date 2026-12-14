// /app's line-by-line review, hand-offs, reminders and record (src/hub/ui/diff.js, log.js): the
// same rules as the pages they stand in for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keyOf, paired, backText, FLAG } from "../src/hub/ui/diff.js";
import { whyWaited, countsOf, reminderText } from "../src/hub/ui/log.js";
import { flagsOf } from "../src/hub/review.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const APP = file("app.html"), DIFF = file("ui/diff.js"), LOG = file("ui/log.js");

test("removed lines stand beside the added ones that follow, and a line's name is the one comments are kept under", () => {
  const L = (t: string, o?: number, n?: number) => ({ t, o, n, s: "" }), [a, b, c, d, e] = [L(" ", 1, 1), L("-", 2), L("-", 3), L("+", undefined, 2), L(" ", 4, 3)];
  assert.deepEqual(paired([a, b, c, d, e]), [[a, a], [b, d], [c, undefined], [e, e]]);
  assert.equal(keyOf("t1", "a.ts", b), "t1|a.ts|old|2");
  assert.equal(keyOf("t1", "a.ts", a), "t1|a.ts|new|1");
  // comments kept in the browser stay under the same keys as before
  for (const key of ["atrium-review-prefs", "atrium-review-"]) assert.ok(DIFF.includes(key), key);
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

test("conflict UI and zh-TW labels: plan detail and diff views list conflict files, call /api/resolve, hide Land, and keep 44px phone buttons", () => {
  const I18N = file("i18n.js");
  assert.match(I18N, /"Resolving conflicts": "解衝突中"/);
  // Plan detail (app.html) and diff view (ui/diff.js) both render conflict banner with file list, one-click 解衝突 (/api/resolve), and resolving state.
  for (const [name, src] of [["app.html", APP], ["ui/diff.js", DIFF]]) {
    assert.match(src, /planAct\("\/api\/resolve", \{ planId: p\.id \}/, `${name} calls /api/resolve`);
    assert.match(src, /class: "banner clash"/, `${name} renders conflict banner`);
    assert.match(src, /衝突檔案：\$\{conflictFiles\.join\("、"\)\}/, `${name} lists conflict filenames`);
    assert.match(src, /"解衝突中…"/, `${name} shows resolving state`);
    assert.match(src, /"解衝突"/, `${name} offers one-click resolve button`);
  }
  // Plan detail zh-TW labels unified: 合併 / 確定合併 / 重跑關卡
  assert.match(APP, /sure\("land", "合併"/);
  assert.match(APP, /`確定\$\{label\}`/);
  assert.match(APP, /"重跑關卡"/);
  assert.doesNotMatch(APP, /sure\("land", "Land"/);
  assert.doesNotMatch(APP, /"重跑 gate"/);
  // Phone 44px touch targets for need card, banner, and planacts buttons.
  assert.match(APP, /@media \(max-width: 760px\)[\s\S]*\.need \.opts \.btn\.sm, \.banner \.btn\.sm, \.planacts \.btn \{ min-height: 44px; \}/);
});
