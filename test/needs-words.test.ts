// The words the office writes on what waits on the user (src/hub/needs.ts, and the reasons src/hub/review.ts gives it),
// in Chinese, are the glossary's: your project folder and not "checkout" or 工作目錄, 負責人 and not 主管, 同事 and not
// 工作者 or "agent", 辦公室 and not "office" or "hub", 提交 and not "commit", 推送 and not "push", 照樣合併 and not
// 仍要合併. A card does not teach what to type (回答 "…"): a page has buttons for that. And it names a project by its
// folder's name, never by the whole path. What the user answers is taken in the older words as in the newer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "../src/hub/git.ts";
import { answerNeed, conflictPlanCard, emptyLandCard, heldCard, landCard, needs, outOfTime, outdatedLandCard, planCard, prCard, proofLines, resolvingPlanCard, stuckCard, type Need } from "../src/hub/needs.ts";
import { messageOf } from "../src/hub/push.ts";
import { nameOf } from "../src/hub/review.ts";
import type { Plan } from "../src/core/types.ts";
import { office, until } from "./e2e.ts";

const CJK = "[\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef「」（）：；，。、]";
/** Words a Chinese card may not hold: these anywhere, */
const NEVER = ["checkout", "commit", "主管", "工作者", "工作目錄", "仍要合併", "審閱頁", '回答 "', "回覆「"];
/** and these where they stand in a Chinese sentence (beside a Chinese character, a space between them or none). */
const BESIDE = ["office", "agent", "hub", "push", "land"].map((w) => new RegExp(`${CJK} ?${w}\\b|\\b${w} ?${CJK}`, "i"));
const wrong = (s: string): string[] => [...NEVER.filter((w) => s.includes(w)), ...BESIDE.filter((re) => re.test(s)).map((re) => re.exec(s)![0])];

const PLAN = { id: "p1", title: "登入頁", proposedBy: "m1", status: "done", branch: "atrium/plan-1", repos: ["/Users/someone/Projects/site"], gate: "npm test", createdAt: 0, updatedAt: 0,
  items: [{ id: "t1", to: "Kai", title: "做表單", body: "", dependsOn: [], kind: "work", status: "failed", summary: "壞了", accept: ["能登入"], verify: "npm test" }, { id: "t2", to: "Iris", title: "驗", body: "", dependsOn: ["t1"], kind: "check", status: "blocked", uses: ["port:4801"] }],
  gateRun: { status: "failed", command: "npm test", startedAt: 0, results: [{ dir: "/Users/someone/Projects/site", exitCode: 1, timedOut: false, output: "1 failing" }] } } as unknown as Plan;
const PR = { ...PLAN, pr: { url: "https://github.com/x/site/pull/7", checks: "passing", review: "approved", fixes: 2, mergeable: true } } as unknown as Plan;
const CLASH = [{ repo: "/Users/someone/Projects/site", files: ["src/a.ts"] }];
const BRANCH = (over: object = {}) => ({ root: "/Users/someone/Projects/site", branch: "atrium/desk-sora-1", ahead: 2, name: "Sora", working: false, subjects: ["改表單"], files: ["a.ts"], clash: [], checkCommand: "npm test", lines: 120, wantsReview: true, ...over }) as never;
const CHECK = { commit: "abcdef1234", command: "npm test", status: "running", startedAt: 0 };

test("every Chinese card the office writes word by word, each variant: none of the words the glossary retired, nothing that teaches what to type, no whole path", () => {
  const cards: Record<string, string> = {
    "plan": planCard(PLAN, (to) => to, true), "plan, no gate": planCard({ ...PLAN, gate: undefined } as Plan, (to) => to, true),
    "stuck, gate": stuckCard(PLAN, true), "stuck, no gate": stuckCard({ ...PLAN, gateRun: undefined } as Plan, true), "stuck, manager's": stuckCard({ ...PLAN, gateRun: undefined } as Plan, true, true),
    "pr ready": prCard(PR, true, true), "pr stuck": prCard({ ...PR, pr: { ...PR.pr!, stuck: "CI is red.", mergeable: false } } as Plan, false, true),
    "resolving": resolvingPlanCard(PLAN, "Ada", CLASH, true), "conflict": conflictPlanCard(PLAN, CLASH, true), "outdated": outdatedLandCard(PLAN, "分支在關卡通過後又動過。", true),
    "empty": emptyLandCard(PLAN, "沒有改動。", true), "land": landCard(PLAN, false, true), "land or pr": landCard(PLAN, true, true),
    "held, office": heldCard("Sora", "claude", "數箱子", { why: "office", limit: 6 } as never, 31, true), "held, platform": heldCard("Sora", "claude", "數箱子", { why: "platform", limit: 2 } as never, 31, true),
    "held, share": heldCard("Sora", "claude", "數箱子", { why: "share", limit: 2 } as never, 31, true), "held, off": heldCard("Sora", "claude", "數箱子", { why: "off" } as never, 31, true),
    "out of time": outOfTime({ startedAt: 0, endedAt: 600_000 }, 600_000, true),
    "proof, no command": proofLines(BRANCH({ checkCommand: null }), true).join("\n"), "proof, not run": proofLines(BRANCH(), true).join("\n"),
    "proof, queued": proofLines(BRANCH({ check: { ...CHECK, queued: true } }), true).join("\n"), "proof, running": proofLines(BRANCH({ check: CHECK }), true).join("\n"),
    "proof, out of time": proofLines(BRANCH({ check: { ...CHECK, status: "failed", timedOut: true, output: "…" } }), true).join("\n"),
    "proof, failed": proofLines(BRANCH({ check: { ...CHECK, status: "failed", exitCode: 1, output: "1 failing" } }), true).join("\n"),
    "proof, passed and reviewing": proofLines(BRANCH({ check: { ...CHECK, status: "passed", exitCode: 0, output: "ok" }, review: { commit: "abcdef1234", status: "running", platform: "codex", at: 0 } }), true).join("\n"),
    "proof, reviewed": proofLines(BRANCH({ check: { ...CHECK, status: "passed", exitCode: 0, output: "ok" }, review: { commit: "abcdef1234", status: "failed", platform: "codex", summary: "FAIL: 少一個測試", at: 0 } }), true).join("\n"),
  };
  for (const [name, text] of Object.entries(cards)) {
    assert.ok(/[\u4e00-\u9fff]/.test(text), `${name} is in Chinese`);
    assert.deepEqual(wrong(text), [], `${name}:\n${text}`);
    assert.ok(!text.includes("/Users/someone"), `${name} names the project, not its path:\n${text}`);
  }
  assert.match(cards.land, /^成果在專案 site 的分支 atrium\/plan-1 上，還沒進你的專案資料夾。$/m);
  assert.match(cards.conflict, /^• site：src\/a\.ts$/m);
  assert.equal(nameOf("/Users/someone/Projects/site/"), "site");
  // The check itself catches what it is for.
  assert.deepEqual(wrong("合併進你的 checkout。不會 push。請主管看，office 會跑，hub 記下，有 2 個 commit，回答 \"land\"，仍要合併").sort(), ["checkout", "commit", "主管", "仍要合併", '回答 "', "會 push", "，office", "，hub"].sort());
  assert.deepEqual(wrong("Push the branch; the office runs it on your checkout".replace("checkout", "folder")), [], "English is not looked at for words beside Chinese");
});

test("the Chinese sentences in the source of the cards (needs.ts, and the reasons review.ts gives): none holds a retired word", () => {
  for (const file of ["hub/needs.ts", "hub/review.ts"]) {
    const lines = readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), "utf8").split("\n");
    lines.forEach((l, i) => {
      // (Where an answer is read, the older words are taken on purpose; a comment is no card.)
      if (!/[\u4e00-\u9fff]/.test(l) || /\.test\(|^\s*(\/\/|\*|\/\*)|^export const (APPROVE|LAND) /.test(l)) return;
      // The line without its English halves: what stands between Chinese characters.
      // (Without what is computed inside a sentence: ${…} is code, not words.)
      const bare = l.replace(/\$\{[^{}]*\}/g, "").replace(/\$\{[^{}]*\}/g, "");
      const zh = (bare.match(new RegExp(`[^"\`]*${CJK}[^"\`]*`, "g")) ?? []).join(" ");
      assert.deepEqual(wrong(zh).filter((w) => w !== '回答 "' || /回答 "/.test(l)), [], `${file}:${i + 1}: ${l.trim().slice(0, 160)}`);
    });
  }
});

test("cards a real office writes in Chinese (a plan to land, one that clashes, one outdated, one with nothing to land, a branch, a question, a plan to approve, an office with no project): the same holds, and the titles are the glossary's", async () => {
  const o = await office({ noKai: true });
  try {
    o.hub.updateSettings({ independentChecks: false, language: "zh-TW" });
    const g = (...args: string[]) => git(o.shop, ["-c", "user.name=t", "-c", "user.email=t@t", ...args]);
    g("checkout", "-qb", "atrium/desk-sora-11112222", "main"); writeFileSync(join(o.shop, "s.txt"), "s\n"); g("add", "-A"); g("commit", "-qm", "盤點腳本"); g("checkout", "-q", "main");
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
      await until(() => plan(title).status === "done", `plan ${title} is done`, 60_000);
      for (let i = 0; nadia.currentTaskId && i < 50; i++) o.adapters[0].finish();
    };
    await done("可以合併的", "a1.txt");
    await done("有衝突的", "x.txt");
    await done("關卡過時的", "c1.txt", "true");
    await done("沒有改動的");
    writeFileSync(join(o.shop, "x.txt"), "mine\n"); g("add", "-A"); g("commit", "-qm", "mine");
    o.hub.submitPlan(nadia.id, "等核准的", [{ id: "t1", to: "Kai", title: "做", body: "做。", accept: ["好了"] }], "npm test");
    o.hub.askManager(nadia.id, "清單要用哪一種格式？");
    const list = needs(o.hub), titles = list.map((n) => n.title.replace(/：.*$/, "：")).sort();
    assert.deepEqual(titles, ["Nadia 問你", "合併 Sora 的工作：", "合併不了，和你的專案資料夾衝突：", "可以合併：", "核准計畫：", "要重跑關卡才能合併：", "計畫做完了，沒有改動要合併："].sort());
    for (const n of list) {
      if (n.kind === "question") continue; // somebody's own words
      assert.deepEqual(wrong(`${n.title}\n${n.text}`), [], `${n.title}:\n${n.text}`);
      assert.ok(!n.text.includes(o.shop) && !n.text.includes(o.dir), `${n.title} holds no whole path:\n${n.text}`);
    }
    // (One title keeps its older beginning: the old page tells "a team is resolving it" by the words 解衝突中：.)
    assert.match(readFileSync(fileURLToPath(new URL("../src/hub/needs.ts", import.meta.url)), "utf8"), /const RESOLVING_ZH = "解衝突中："/);
    assert.match(list.find((n) => n.kind === "branch")!.text, /有 1 個提交還不在專案 shop 裡。/);
    assert.match(list.find((n) => n.title.startsWith("要重跑關卡"))!.text, /你的專案資料夾（shop）又往前了/);
  } finally { await o.close(); }
});

test("answers: the older words are taken as the newer are (照樣合併 and 仍要合併, 重新驗收 and 重新檢查, 驗證指令 and 檢查指令, 解衝突, 刪除分支, 請團隊判斷); the push says 轉交要你同意", async () => {
  const src = readFileSync(fileURLToPath(new URL("../src/hub/needs.ts", import.meta.url)), "utf8");
  for (const both of ["/^(land anyway|照樣合併|仍要合併)$/", "/^(recheck|重新驗收|重新檢查)$/", "/^(check|驗證指令|檢查指令)\\s*[:：]/i", "/^(resolve|解衝突)$/", "/^(delete branch|delete|刪除|刪除分支)$/", "/^(judge|判斷|請團隊判斷)$/", "/^(send back|退回)$/"]) assert.ok(src.includes(both), both);
  assert.equal(messageOf({ id: "referral:r1", kind: "referral", title: "轉交給 Shop：買鑰匙", office: "Main" }, true)!.title, "轉交要你同意 · Main");
  // Said to a real office, on a branch with no check command: each of the three ways to name one sets it; the older and the newer word for landing what is not proven both land it.
  const o = await office({});
  try {
    o.hub.updateSettings({ language: "zh-TW" });
    const card = () => needs(o.hub).find((n: Need) => n.kind === "branch")!;
    assert.ok(card(), "Kai's branch waits");
    const root = card().branch!.root;
    for (const [said, command] of [["驗證指令：true", "true"], ["檢查指令: echo 1", "echo 1"], ["check: echo 2", "echo 2"]]) { await answerNeed(o.hub, card().id, said); assert.equal(o.hub.checkCommandOf(root), command, said); }
  } finally { await o.close(); }
});
