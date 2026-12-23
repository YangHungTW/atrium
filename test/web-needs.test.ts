// How the new page reads one thing that waits on the user (src/hub/web/need-model.js): which of its 25 looks it has,
// whether it is the user's to decide (the same as the hub's own decides(), held together here), its title in the page's
// words, the office's words without the sentences on what to answer where only text goes, its buttons, its address.
// And how the page draws them (needs.js, need-card.js), in node from the very files it is served: the two parts of 待辦,
// a card of each look, and the numbers that count only what is the user's to decide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { conflictPlanCard, emptyLandCard, heldCard, landCard, needs, outdatedLandCard, planCard, prCard, readPlanAnswer, resolvingPlanCard, stuckCard, type Need } from "../src/hub/needs.ts";
import { decides as hubDecides } from "../src/hub/waiting.ts";
import type { AgentAdapter, AgentEvent, Plan, Platform } from "../src/core/types.ts";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
import { Shell } from "../src/hub/web/shell.js";
import { Board } from "../src/hub/web/board.js";
import { VIEWS } from "../src/hub/web/views.js";
import { NOTHING } from "../src/hub/web/office.js";
import { MOVED, PARTS, countOf, onTheFloor } from "../src/hub/web/place.js";
import { ALL, NOT_HERE, Needs } from "../src/hub/web/needs.js";
import { TalkView, waitsOf } from "../src/hub/web/talk.js";
import { NO_TALK } from "../src/hub/web/talk-store.js";
import { FOLD_CHARS, FOLD_LINES, KIND, NeedCard, shortOf, waited, whyWaited } from "../src/hub/web/need-card.js";
import { ANSWER_MAX, GONE, NeedStore, UNTOUCHED, isGone, storeOf, whyNotTaken, DRAFT_KEY } from "../src/hub/web/need-store.js";
// @ts-ignore a page module, plain JavaScript
import { DECIDE, FIRST_MAX, OPTION_MAX, REJECT, SHAPES, TELL, TITLE_MAX, actionsOf, decides, gated, HERE, idOf, line, linkOf, shapeOf, textOf, titleOf, waiterOf, needsOf, namesCard, itemsOf, planCut, planCounted, planGateOf, planPageOf } from "../src/hub/web/need-model.js";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(p: Platform) { this.platform = p; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() {}
  async interrupt() {}
  answer() {}
  async stop() {}
}

const NOW = Date.UTC(2026, 11, 22, 8, 0, 0), MIN = 60_000, P = "5e1f0a2c-0000-4000-8000-000000000001", BRANCH = "branch:/work/shop\natrium/desk-sora-11112222";
const need = (id: string, kind: Need["kind"], more: Partial<Need> = {}): Need => ({ id, kind, title: "t", text: "", options: [], office: "Shop", ...more });

/** One card of each look: [the look, the card as the office gives it in Chinese, its title in English, its title on the page]. */
const SAMPLES: [string, Need, string, string][] = [
  ["plan", need(`plan:${P}`, "plan", { title: "核准計畫：把盤點做成每週例行", options: ["approve", "reject"] }), "Approve plan: 把盤點做成每週例行", "核准計畫：把盤點做成每週例行"],
  ["land-ready", need(`land:${P}`, "land", { title: "合併計畫：把盤點做成每週例行", options: ["land", "open pr"] }), "Land plan: 把盤點做成每週例行", "可以合併：把盤點做成每週例行"],
  ["land-outdated", need(`land:${P}`, "land", { title: "關卡要重跑才能合併：盤點", options: ["rerun gate"] }), "Run the gate again to land: 盤點", "要重跑關卡才能合併：盤點"],
  ["land-clash", need(`land:${P}`, "land", { title: "合併不了計畫：盤點", options: ["resolve"] }), "Cannot land plan: 盤點", "合併不了，和你的專案資料夾衝突：盤點"],
  ["stuck", need(`stuck:${P}:1797895810000`, "stuck", { title: "計畫卡住，等你決定：盤點", options: ["rerun gate", "cancel plan"] }), "Stuck, yours to decide: 盤點", "計畫卡住，等你決定：盤點"],
  ["pr-ready", need(`pr:${P}:ready`, "pr", { title: "合併 PR：盤點", options: ["merge"] }), "Merge pull request: 盤點", "PR 可以合併：盤點"],
  ["pr-stuck", need(`pr:${P}:stuck:2`, "pr", { title: "PR 需要你：盤點" }), "Pull request needs you: 盤點", "PR 卡住，要你看：盤點"],
  ["question", need("question:c4a81f06", "question", { title: "Offy 提問", text: "清單要用哪一種格式？\n（第二行）", options: ["CSV", "JSON"] }), "Offy asks", "Offy 問你：清單要用哪一種格式？"],
  ["waiting-choice", need(`waiting:e-kai:${NOW - 5 * MIN}`, "waiting", { title: "Kai 在等你選", text: "要執行 npm test 嗎？\n（正在做「數箱子」）", options: ["Yes", "No"], since: NOW - 5 * MIN }), "Kai waits for your pick", "Kai 等你選：要執行 npm test 嗎？"],
  ["waiting-terminal", need(`waiting:e-kai:${NOW - 5 * MIN}`, "waiting", { title: "Kai 在終端機裡等你", text: "Kai 已經在終端機裡等了 5 分鐘。", since: NOW - 5 * MIN }), "Kai waits in its terminal", "Kai 在終端機等你 5 分鐘了"],
  ["referral", need("referral:7a7a7a7a", "referral", { title: "轉交給 Main：請幫忙查發票", options: ["approve", "reject"], body: "請幫忙查發票", around: ["Atrium：Shop 的 Kai 想把這件事交給 Main：", "核准後…"] }), "Pass on to Main: 請幫忙查發票", "Shop 想轉交給 Main：請幫忙查發票"],
  ["refused", need("refused:8b8b8b8b", "refused", { title: "Shop 被擋：curl", options: ["allow"], rules: ["Bash(curl *)"] }), "Shop was refused: curl", "Shop 被擋下：curl"],
  ["branch-ready", need(BRANCH, "branch", { title: "合併 Sora 的工作：盤點腳本", options: ["land", "judge"] }), "Land Sora's work: 盤點腳本", "合併 Sora 的工作：盤點腳本"],
  ["branch-failed", need(BRANCH, "branch", { title: "沒通過：Sora 的工作：盤點腳本", options: ["send back", "land anyway", "recheck", "judge"] }), "Not passed: Sora's work: 盤點腳本", "沒通過：Sora 的工作：盤點腳本"],
  ["branch-clash", need(BRANCH, "branch", { title: "合併不了 Sora 的工作：盤點腳本", options: ["resolve", "judge", "delete branch"] }), "Cannot land Sora's work: 盤點腳本", "合併不了 Sora 的工作：盤點腳本"],
  ["setup", need("setup:o-shop", "setup", { title: "Shop 沒有專案", text: "Kai 負責 Shop，但這間辦公室沒有專案：…" }), "Shop has no projects", "Shop 還沒有專案，Kai 沒辦法做事"],
  ["doc", need("doc:/docs\natrium/glossary.html", "doc", { title: "看文件：glossary.html", text: "Iris 請你看這份文件。\n名詞表", options: ["seen"], doc: { root: "/docs", path: "atrium/glossary.html" } }), "Look at: glossary.html", "Iris 請你看文件：glossary.html"],
  ["land-empty", need(`land:${P}`, "land", { title: "沒有東西可以合併：盤點" }), "Nothing to land: 盤點", "計畫做完了，沒有改動要合併：盤點"],
  ["land-resolving", need(`land:${P}`, "land", { title: "解衝突中：盤點" }), "Resolving: 盤點", "團隊正在解衝突：盤點"],
  ["branch-resolving", need(BRANCH, "branch", { title: "解衝突中：Sora 的工作" }), "Resolving: Sora's work", "團隊正在解衝突：Sora 的工作"],
  ["branch-fixing", need(BRANCH, "branch", { title: "團隊正在修：Sora 的工作" }), "Being fixed: Sora's work", "團隊正在修：Sora 的工作"],
  ["branch-judging", need(BRANCH, "branch", { title: "團隊判斷中：Sora 的工作" }), "Being judged: Sora's work", "團隊正在判斷 Sora 的工作"],
  ["branch-verifying", need(BRANCH, "branch", { title: "驗證中：Sora 的工作：盤點腳本", options: ["land anyway", "judge"] }), "Being verified: Sora's work: 盤點腳本", "辦公室正在驗證 Sora 的工作：盤點腳本"],
  ["held", need("held:e-sora:t1:office", "held", { title: "Sora 的工作沒有開始", text: heldCard("Sora", "claude", "數箱子", { why: "office", limit: 6 } as never, 31, true) }), "Sora's work has not started", "Sora 的工作還沒開始：同時最多 6 位在工作"],
  ["stuck-manager", need(`stuck:${P}:1797895810000`, "stuck", { title: "計畫卡住，等負責人處理：盤點", options: ["cancel plan"] }), "Stuck, with its manager: 盤點", "計畫卡住，等負責人處理：盤點"],
];
/** The same card as an office set to English gives it: its title, and the English words of the kinds whose words a title is read from. */
const inEnglish = ([, n, title]: [string, Need, string, string]): Need => ({
  ...n, title,
  ...(n.kind === "setup" ? { text: "Kai manages Shop, but the office has no projects: …" } : {}),
  ...(n.kind === "doc" ? { text: "Iris asks you to look at this document.\n名詞表" } : {}),
  ...(n.kind === "held" ? { text: heldCard("Sora", "claude", "數箱子", { why: "office", limit: 6 } as never, 31) } : {}),
});

test("25 looks, a sample of each: the look is told, and whether it is the user's to decide is what the hub's own decides() says, card by card", () => {
  assert.equal(SHAPES.length, 25);
  assert.deepEqual([DECIDE.length, TELL.length, new Set(SHAPES).size], [17, 8, 25]);
  assert.deepEqual(SAMPLES.map(([shape]) => shape), SHAPES, "one sample of each look, in the order of the two tables");
  for (const sample of SAMPLES) {
    const [shape, n] = sample;
    for (const card of [n, inEnglish(sample)]) {
      assert.equal(shapeOf(card), shape, card.title);
      assert.equal(decides(card), hubDecides(card), `${shape}: the page and the hub agree (${card.title})`);
      assert.equal(decides(card), DECIDE.includes(shape), `${shape} is in the table it belongs to`);
    }
  }
  // Each kind the hub knows has a look; one it does not know has none, is the user's to decide (as the hub says) and has no button.
  const kinds: Need["kind"][] = ["plan", "land", "question", "waiting", "stuck", "pr", "setup", "referral", "refused", "doc", "branch", "held"];
  assert.deepEqual([...new Set(SAMPLES.map(([, n]) => n.kind))].sort(), [...kinds].sort());
  const unknown = need("new:1", "later" as never, { title: "Something new" });
  assert.deepEqual([shapeOf(unknown), decides(unknown), hubDecides(unknown), titleOf(unknown), actionsOf(unknown)], [null, true, true, "Something new", []]);
});

test("the two agree on every set of answers a land or a branch card can offer, and on a card with none of its fields", () => {
  const all = ["land", "open pr", "rerun gate", "resolve", "send back", "land anyway", "recheck", "judge", "delete branch", "seen", "x"];
  for (const kind of ["land", "branch", "held", "pr", "plan"] as const) {
    for (let bits = 0; bits < 1 << all.length; bits += 7) {
      const n = need(`${kind}:x`, kind, { options: all.filter((_, i) => bits & (1 << i)) });
      assert.equal(decides(n), hubDecides(n), `${kind} ${n.options.join(",")}`);
      assert.equal(SHAPES.includes(shapeOf(n)), true);
      assert.equal(DECIDE.includes(shapeOf(n)), decides(n), `${kind} ${n.options.join(",")}: its look is in the table decides() says`);
    }
  }
  for (const broken of [undefined, null, {}, { kind: "land" }, { kind: "branch", options: "land" }, { kind: "pr", id: 7, options: [1, null] }]) {
    for (const f of [decides, shapeOf, gated, titleOf, textOf, actionsOf]) assert.doesNotThrow(() => f(broken));
  }
  assert.deepEqual([decides({ kind: "land" }), decides({ kind: "branch", options: "land" }), decides({})], [false, false, true]);
});

test("a pull request's look is read from how its id ends; a land or a branch card with no answer from how its title begins", () => {
  assert.equal(shapeOf(need(`pr:${P}:stuck:12`, "pr", { options: ["merge"] })), "pr-stuck");
  assert.equal(shapeOf(need(`pr:${P}:stuck`, "pr")), "pr-stuck");
  assert.equal(shapeOf(need(`pr:${P}:ready`, "pr")), "pr-ready");
  assert.equal(shapeOf(need(`pr:${P}`, "pr", { options: ["merge"] })), "pr-ready", "an id that says neither: by the answer offered");
  assert.equal(shapeOf(need(`land:${P}`, "land", { title: "解衝突中：x" })), "land-resolving");
  assert.equal(shapeOf(need(`land:${P}`, "land", { title: "盤點：解衝突中" })), "land-empty", "only how it begins");
  assert.equal(shapeOf(need(BRANCH, "branch", { title: "別的" })), "branch-judging", "its team has it");
  assert.equal(shapeOf(need(BRANCH, "branch", { title: "驗證中：Sora 的工作：x", options: ["judge"] })), "branch-verifying");
});

test("gated: a refusal, a plan to land, a branch and a pull request that are the user's to decide; what only tells is not", () => {
  const which = () => { const is = Object.fromEntries(SAMPLES.map(([shape, n]) => [shape, gated(n)])); return Object.keys(is).filter((s) => is[s]); };
  // The kinds whose buttons are on this page (HERE) are gated no longer; the others still are.
  assert.deepEqual(HERE, ["refused", "land", "branch", "pr"]);
  assert.deepEqual(which(), [], "every kind that lets something through is decided on this page");
  for (const [, n] of SAMPLES) if (gated(n)) assert.deepEqual(actionsOf(n), [], `${n.title}: no button here yet`);
  // Without "gates" among what is written again, every one of them is, as before.
  withoutGates(() => {
    assert.deepEqual(which(), ["land-ready", "land-outdated", "land-clash", "pr-ready", "pr-stuck", "refused", "branch-ready", "branch-failed", "branch-clash"]);
    for (const [, n] of SAMPLES) if (gated(n)) assert.deepEqual(actionsOf(n), [], `${n.title}: no button here yet`);
  });
});

test("titles: each look's title in the page's words, from the office's title in either language; one that is not known stays the office's", () => {
  for (const sample of SAMPLES) {
    const [shape, n, , title] = sample;
    assert.equal(titleOf(n, NOW), title, shape);
    assert.equal(titleOf(inEnglish(sample), NOW), title, `${shape}, from English`);
  }
  // A stuck plan as an office not started again since titles it: the user's to decide, as it was, under the title it had.
  for (const title of ["卡住：盤點", "Stuck: 盤點"]) {
    const old = need(`stuck:${P}:1`, "stuck", { title, options: ["cancel plan"] });
    assert.deepEqual([shapeOf(old), decides(old), hubDecides(old), titleOf(old, NOW)], ["stuck", true, true, "計畫卡住：盤點"]);
  }
  // A branch whose check was stopped at the time limit: the same look and buttons as one that failed, the user's to decide, and titled as what it is.
  for (const title of ["超過時間：Sora 的工作：盤點腳本", "Out of time: Sora's work: 盤點腳本"]) {
    const late = need(BRANCH, "branch", { title, options: ["send back", "land anyway", "recheck", "judge"] });
    assert.deepEqual([shapeOf(late), decides(late), hubDecides(late), titleOf(late, NOW)], ["branch-failed", true, true, "超過時間：Sora 的工作：盤點腳本"]);
    assert.deepEqual(actionsOf(late).map((a: { label: string }) => a.label), actionsOf(SAMPLES.find(([s]) => s === "branch-failed")![1]).map((a: { label: string }) => a.label));
  }
  // The office's Chinese titles in the glossary's words (as it writes them once started again): each is known for the look it is, and comes out as it went in.
  const NEWER: [string, Need][] = [
    ["land-ready", need(`land:${P}`, "land", { title: "可以合併：盤點", options: ["land"] })],
    ["land-outdated", need(`land:${P}`, "land", { title: "要重跑關卡才能合併：盤點", options: ["rerun gate"] })],
    ["land-clash", need(`land:${P}`, "land", { title: "合併不了，和你的專案資料夾衝突：盤點", options: ["resolve"] })],
    ["land-empty", need(`land:${P}`, "land", { title: "計畫做完了，沒有改動要合併：盤點" })],
    ["land-resolving", need(`land:${P}`, "land", { title: "團隊正在解衝突：盤點" })],
    ["stuck", need(`stuck:${P}:1`, "stuck", { title: "計畫卡住，等你決定：盤點", options: ["cancel plan"] })],
    ["stuck-manager", need(`stuck:${P}:1`, "stuck", { title: "計畫卡住，等負責人處理：盤點", options: ["cancel plan"] })],
    ["pr-ready", need(`pr:${P}:ready`, "pr", { title: "PR 可以合併：盤點", options: ["merge"] })],
    ["pr-stuck", need(`pr:${P}:stuck:2`, "pr", { title: "PR 卡住，要你看：盤點" })],
    ["branch-resolving", need(BRANCH, "branch", { title: "團隊正在解衝突：Sora 的工作" })],
    ["branch-judging", need(BRANCH, "branch", { title: "團隊正在判斷 Sora 的工作" })],
    ["branch-verifying", need(BRANCH, "branch", { title: "辦公室正在驗證 Sora 的工作：盤點腳本", options: ["land anyway", "judge"] })],
  ];
  for (const [shape, n] of NEWER) {
    const older = SAMPLES.find(([s]) => s === shape)!;
    assert.deepEqual([shapeOf(n), titleOf(n, NOW), decides(n), hubDecides(n)], [shape, n.title, DECIDE.includes(shape), DECIDE.includes(shape)], n.title);
    // (The older title of the same look comes out beginning with the same words.)
    const head = n.title.slice(0, Math.max(n.title.indexOf("盤點"), n.title.indexOf("Sora")));
    assert.ok(head.length > 3 && titleOf(older[1], NOW).startsWith(head), `${shape}: ${titleOf(older[1], NOW)} begins with ${head}`);
  }
  const asks = need("question:q1", "question", { title: "有位同事 問你", text: "要用哪一種？" }), refusedNew = need("refused:r1", "refused", { title: "市場 被擋下：curl", office: "市場" });
  assert.deepEqual([titleOf(need("question:q1", "question", { title: "Kai 問你", text: "要用哪一種？" }), NOW), titleOf(asks, NOW), titleOf(refusedNew, NOW)], ["Kai 問你：要用哪一種？", "有位同事問你：要用哪一種？", "市場 被擋下：curl"]);
  // A title the office words another way: shown as it is, on one line.
  assert.equal(titleOf(need(`land:${P}`, "land", { title: "Ready:\n盤點", options: ["land"] })), "Ready: 盤點");
  assert.equal(titleOf(need(`plan:${P}`, "plan", { title: "" })), "");
  // Nobody named, no first line, no time known, no limit said, nobody leading: what is known and nothing made up.
  assert.equal(titleOf(need("question:1", "question", { title: "有位 agent 提問", text: "\n\n  要不要？" })), "有位同事問你：要不要？");
  assert.equal(titleOf(need("question:1", "question", { title: "an agent asks", text: "" })), "有位同事問你");
  assert.equal(titleOf(need("waiting:e:1", "waiting", { title: "Kai 在終端機裡等你" }), NOW), "Kai 在終端機等你");
  assert.equal(titleOf(need("waiting:e:1", "waiting", { title: "Kai 在終端機裡等你", since: NOW - 20_000 }), NOW), "Kai 在終端機等你 1 分鐘了");
  assert.equal(titleOf(need("held:e:t:off", "held", { title: "Sora 的工作沒有開始", text: heldCard("Sora", "claude", "數箱子", { why: "off" } as never, 3, true) })), "Sora 的工作還沒開始");
  assert.equal(titleOf(need("setup:o", "setup", { title: "Shop 沒有專案", text: "" })), "Shop 還沒有專案");
  assert.equal(titleOf(need("doc:/d\na.md", "doc", { title: "看文件：a.md", text: "", options: ["seen"] })), "請你看文件：a.md");
  assert.equal(titleOf(need("referral:1", "referral", { title: "回覆給 Main：查到了", office: "Shop" })), "Shop 回答 Main：查到了");
  assert.equal(titleOf(need("referral:1", "referral", { title: "Answer to Main: found: it", office: "" })), "有間辦公室 回答 Main：found: it");
  // A question's first line is cut, and says so.
  const long = titleOf(need("question:1", "question", { title: "Kai 提問", text: "字".repeat(500) }));
  assert.equal(long, `Kai 問你：${"字".repeat(FIRST_MAX - 1)}…`);
});

// ---- the card's words ---------------------------------------------------------------------

const PLAN = {
  id: "p1", title: "登入頁", status: "done", branch: "plan/p1", repos: ["/x/site"], gate: "npm test",
  items: [{ id: "a", title: "改表單", to: "Ada", kind: "work", status: "done", dependsOn: [], accept: ["能登入"], verify: "test -f form.html" }, { id: "b", title: "看一遍", to: "Bo", kind: "check", status: "failed", dependsOn: ["a"], summary: "表單送不出去\n第二行" }],
} as unknown as Plan;
const GATED = { ...PLAN, gateRun: { status: "failed", command: "npm test", results: [{ output: "1 failing\nexit 1" }] } } as unknown as Plan;
const WITH_PR = (stuck?: string) => ({ ...PLAN, pr: { url: "https://github.com/x/site/pull/7", checks: stuck ? "failing" : "passing", review: "approved", fixes: 2, mergeable: !stuck, ...(stuck ? { stuck } : {}) } }) as unknown as Plan;
const CLASH = [{ repo: "/x/site", files: ["form.html", "a.css"] }];
/** What only a text interface is told: nothing of it is left in a card's words on the page. */
const FOR_TEXT = [/回答 "/, /Answer "/, /Atrium：要核准計畫/, /Atrium: approve plan/, /其他任何文字都會/, /Anything else goes to the manager/];
const none = (text: string, what: string) => { for (const re of FOR_TEXT) assert.doesNotMatch(text, re, what); };
const lines = (s: string) => s.split("\n");

test("the office's words, both languages: the sentences on what to answer are gone, every other line is as the office wrote it", () => {
  for (const zh of [true, false]) {
    const lang = zh ? "zh" : "en", titled = (head: [string, string]) => `${head[zh ? 0 : 1]}${PLAN.title}`;
    // [what, the card, its words as the office gives them, what the page shows: the same lines, less what is named]
    const cut = (s: string, from: number, to?: number) => lines(s).slice(from, to).join("\n"), lastIs = (s: string, last: string) => [...lines(s).slice(0, -1), last].join("\n");
    const plan = planCard(PLAN, (to) => to, zh), noGate = planCard({ ...PLAN, gate: undefined, items: [PLAN.items[0]] } as Plan, (to) => to, zh);
    const stuck = stuckCard(GATED, zh), stuckNoGate = stuckCard(PLAN, zh), stuckTheirs = stuckCard(PLAN, zh, true), ready = prCard(WITH_PR(), true, zh), prStuck = prCard(WITH_PR("CI is red."), false, zh);
    const clash = conflictPlanCard(PLAN, CLASH, zh), outdated = outdatedLandCard(PLAN, zh ? "分支在關卡通過後又動過。" : "the branch moved after its gate passed.", zh);
    const land = landCard(PLAN, false, zh), landPr = landCard(PLAN, true, zh), empty = emptyLandCard(PLAN, zh ? "沒有改動。" : "nothing changed.", zh), resolving = resolvingPlanCard(PLAN, "Ada", CLASH, zh);
    const cards: [string, Need, string][] = [
      // The first line asks what the title asks, the last says what to answer: both go, with the empty line beside each.
      // (In Chinese the office no longer writes what to answer: there the card's words are whole as they are, but for a plan's first line.)
      ["plan", need("plan:p1", "plan", { title: titled(["核准計畫：", "Approve plan: "]), text: plan, options: ["approve", "reject"] }), cut(plan, 2, zh ? undefined : -2)],
      ["plan, no gate", need("plan:p1", "plan", { title: titled(["核准計畫：", "Approve plan: "]), text: noGate, options: ["approve", "reject"] }), cut(noGate, 2, zh ? undefined : -2)],
      ["stuck, gate failed", need("stuck:p1:1", "stuck", { title: titled(["計畫卡住，等你決定：", "Stuck, yours to decide: "]), text: stuck, options: ["rerun gate", "cancel plan"] }), zh ? stuck : cut(stuck, 0, -1)],
      ["stuck, no gate", need("stuck:p1:1", "stuck", { title: titled(["計畫卡住，等你決定：", "Stuck, yours to decide: "]), text: stuckNoGate, options: ["cancel plan"] }), zh ? stuckNoGate : cut(stuckNoGate, 0, -1)],
      ["stuck, with its manager", need("stuck:p1:1", "stuck", { title: titled(["計畫卡住，等負責人處理：", "Stuck, with its manager: "]), text: stuckTheirs, options: ["cancel plan"] }), zh ? stuckTheirs : cut(stuckTheirs, 0, -1)],
      ["pr ready", need("pr:p1:ready", "pr", { title: titled(["合併 PR：", "Merge pull request: "]), text: ready, options: ["merge"] }), zh ? ready : cut(ready, 0, -1)],
      ["pr stuck", need("pr:p1:stuck:2", "pr", { title: titled(["PR 需要你：", "Pull request needs you: "]), text: prStuck }), prStuck],
      // The button stays said and the word to answer goes; in English the sentence is all about the answer and goes whole.
      ["land, clash", need("land:p1", "land", { title: titled(["合併不了計畫：", "Cannot land plan: "]), text: clash, options: ["resolve"] }),
        zh ? clash : lastIs(clash, "Until then, nothing in your checkout has changed.")],
      ["land, gate outdated", need("land:p1", "land", { title: titled(["關卡要重跑才能合併：", "Run the gate again to land: "]), text: outdated, options: ["rerun gate"] }),
        zh ? outdated : lastIs(outdated, "Until then, nothing in your checkout has changed.")],
      ["land", need("land:p1", "land", { title: titled(["合併計畫：", "Land plan: "]), text: land, options: ["land"] }), zh ? land : cut(land, 0, -1)],
      ["land or pr", need("land:p1", "land", { title: titled(["合併計畫：", "Land plan: "]), text: landPr, options: ["land", "open pr"] }), zh ? landPr : cut(landPr, 0, -1)],
      ["land, nothing", need("land:p1", "land", { title: titled(["沒有東西可以合併：", "Nothing to land: "]), text: empty }), empty],
      ["land, resolving", need("land:p1", "land", { title: titled(["解衝突中：", "Resolving: "]), text: resolving }), resolving],
    ];
    for (const [what, n, shown] of cards) {
      assert.equal(textOf(n), shown, `${lang} ${what}`);
      none(textOf(n), `${lang} ${what}`);
      assert.ok(textOf(n).length > 20, `${lang} ${what}: something is left to read`);
    }
    // What was taken out was there: the office does write these sentences, so the samples are not empty of them.
    assert.equal(cards.filter(([, n]) => FOR_TEXT.some((re) => re.test(n.text))).length, zh ? 2 : 10, `${lang}: in English ten of the thirteen say what to answer; in Chinese only the two plans' first line asks`);
    assert.match(plan, zh ? /^Atrium：要核准計畫「登入頁」嗎？\n\n/ : /^Atrium: approve plan "登入頁"\?\n\n/);
    assert.match(textOf(cards[0][1]), /^• a → Ada: 改表單\n    ✓ 能登入\n    \$ test -f form\.html\n• b/, `${lang}: the plan's words begin with its items`);
  }
});

test("a branch's words (as src/hub/needs.ts writes them): in Chinese they name the buttons and stay; in English the sentence on what to answer goes", () => {
  const head = "Work Sora did outside a plan, on the branch atrium/desk-sora-1: 2 commit(s) /work/shop does not have yet.\n\n• 盤點腳本\n\n";
  const b = (text: string, options: string[]) => need(BRANCH, "branch", { title: "x", text, options });
  assert.equal(textOf(b(`${head}Answer "land" to merge it into your checkout (refused, with nothing changed, if it clashes with what the checkout has). Nothing is pushed.`, ["land"])), `${head}Nothing is pushed.`);
  assert.equal(textOf(b(`${head}Answer "send back" to give the above to whoever did it to fix; it is checked again after. Or "land anyway".`, ["send back", "land anyway"])), head.trimEnd());
  const verifying = `${head}This card changes when the office has verified it. Or "land anyway" without waiting.`;
  assert.equal(textOf(b(verifying, ["land anyway"])), verifying);
  for (const zh of ["按「退回」把上面的結果交給做的人修，修好會再檢查一次。確定要的話也可以「仍要合併」。", "按「合併」把它合併進你的 checkout（和你現在的內容衝突時不會動任何東西，會告訴你哪些檔案）。不會 push。"]) assert.equal(textOf(b(`頭\n\n${zh}`, ["land"])), `頭\n\n${zh}`);
});

test("a referral and a refusal a real hub wrote, both languages: the request whole between the office's words; what to answer gone", async () => {
  for (const language of ["zh-TW", "en"] as const) {
    const store = new Store(":memory:"), was = { officeId: "p1", tool: "Bash", shaped: false, by: "Yusuf", count: 1 }, zh = language === "zh-TW";
    store.set("offices", [{ id: "p1", name: "Shop", projects: ["/tmp"], allow: [] }]);
    store.set("refusals", [
      { ...was, id: "aaaa1111", show: `curl -s https://a.example/q\nAnswer "allow" is what the command prints.`, rules: ["Bash(curl *)"], at: NOW },
      { ...was, id: "bbbb2222", show: 'grep -rl "x" /etc', rules: [], noRule: "wide", at: NOW },
    ]);
    const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
    hub.updateSettings({ language });
    const mona = await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Mona" });
    // The request says "answer" in its own words: they are somebody's, and stay.
    const asked = `Export the orders.\nAnswer "approve" is in my words. 回答 "approve" 也是。\n\n<b>last</b> line`;
    assert.match(hub.askOffice(mona.id, "Shop", asked), /The user is asked/);
    const cards = needs(hub), referral = cards.find((n) => n.kind === "referral")!, [allow, noRule] = cards.filter((n) => n.kind === "refused");
    assert.deepEqual([cards.length, referral.body, allow.options, noRule.options], [3, asked, ["allow"], []]);

    const [before, after] = referral.around!;
    assert.equal(textOf(referral), `${before}\n\n${asked}\n\n${lines(after)[0]}`, "the request is whole, the office's last line is gone");
    none(textOf(referral).replace(asked, ""), `${language}: referral, the office's own words`);
    if (zh) assert.equal(lines(after).length, 1, "in Chinese the office writes no line on what to answer");
    else assert.match(after, /\nAnswer "approve" to pass it on; /);
    assert.deepEqual([shapeOf(referral), titleOf(referral)], ["referral", "Main 想轉交給 Shop：Export the orders."]);
    // The same card from an office that gives no request apart: its one text, with only that line gone.
    const { body, around, ...inOne } = referral;
    assert.equal(textOf(inOne), lines(referral.text).filter((l) => l !== lines(after)[1]).join("\n"));
    assert.equal(lines(textOf(inOne)).length, lines(referral.text).length - (zh ? 0 : 1));

    // A refusal with rules: the sentence goes, what holds from when stays; the command, whatever it says, is not touched.
    assert.equal(textOf(allow), zh ? allow.text : [...lines(allow.text).slice(0, -1), "It holds from the next holder on."].join("\n"));
    if (zh) assert.match(allow.text, /\n也可以自己寫規則（一行一條，例如 Bash\(curl -s https:\/\/example\.com\/\*\)）只放行較窄的範圍。放行從下一位負責人開始生效；略過這張卡就維持拒絕。$/);
    assert.match(textOf(allow), /\nAnswer "allow" is what the command prints\.\n/);
    none(textOf(allow).replace(`Answer "allow" is what the command prints.`, ""), `${language}: refusal`);
    assert.deepEqual([shapeOf(allow), titleOf(allow), gated(allow), withoutGates(() => gated(allow))], ["refused", "Shop 被擋下：curl", false, true]);
    // One with no rule to offer says nothing on what to answer: as it is.
    assert.equal(textOf(noRule), noRule.text);
    none(noRule.text, `${language}: refusal with no rule`);
    await hub.shutdown();
  }
});

test("somebody's own words are never touched: a question, a pick, a document's note, a held card; nor a card cut short", () => {
  const said = `回答 "yes" 就好。\nAnswer "yes" to go on. Or "land anyway".\nAtrium：要核准計畫「x」嗎？`;
  for (const kind of ["question", "waiting", "doc", "held", "setup"] as const) assert.equal(textOf(need(`${kind}:1`, kind, { text: said, options: ["a"] })), said, kind);
  // Only the last line of the office's words is read: a plan's item or a refused command that says the same stays.
  const plan = `Atrium：要核准計畫「盤點」嗎？\n\n• a → Kai: 回答 "approve" 核准。\n    ✓ 回答 "x"。\n\n回答 "approve" 核准；其他任何文字都會當成退回的理由。`;
  assert.equal(textOf(need("plan:1", "plan", { title: "核准計畫：盤點", text: plan })), `• a → Kai: 回答 "approve" 核准。\n    ✓ 回答 "x"。`);
  // A title with a line break in it: the first line is still the office's question, and goes.
  assert.equal(textOf(need("plan:1", "plan", { title: "核准計畫：盤\n點", text: `Atrium：要核准計畫「盤\n點」嗎？\n\n• a\n\n回答 "approve" 核准。` })), "• a");
  // Another plan's question in the words (the title says another): not this card's first line, so it stays.
  assert.equal(textOf(need("plan:1", "plan", { title: "核准計畫：別的", text: `Atrium：要核准計畫「盤點」嗎？\n\n• a` })), `Atrium：要核准計畫「盤點」嗎？\n\n• a`);
  // Cut short by the office (its last line is the cut): nothing to take out, nothing changed.
  const cut = `${"• 很長的一項\n".repeat(300)}… (cut)`;
  assert.equal(textOf(need("land:1", "land", { title: "合併計畫：x", text: cut, options: ["land"] })), cut);
  assert.equal(textOf(need("land:1", "land", { text: "" })), "");
  assert.equal(textOf(need("land:1", "land", { text: `回答 "land" 立刻合併。` })), "", "all of it was what to answer");
});

// ---- the card's buttons -------------------------------------------------------------------

test("buttons: each kind's, in the page's words, with what each sends; 12 kinds", () => {
  const b = (label: string, send: string | null, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
  const skip = b("略過", null, { dismiss: true }), gotIt = b("知道了", null, { dismiss: true }), own = b("用自己的話", "", { own: true });
  const of = (shape: string) => actionsOf(SAMPLES.find(([s]) => s === shape)![1]);
  const all: Record<string, unknown[]> = {
    "plan": [b("核准", "approve"), b("退回", "reject: ", { reason: true }), b("換關卡", "gate: ", { gate: true }), b("不用關卡", "gate: none", { twice: true, sure: "確定核准而且不跑關卡？" }), skip],
    "stuck": [b("重跑關卡", "rerun gate"), b("取消計畫", "cancel plan", { danger: true, twice: true }), own],
    "question": [b("CSV", "CSV"), b("JSON", "JSON"), own],
    "waiting-choice": [b("Yes", "Yes"), b("No", "No")],
    "waiting-terminal": [],
    "referral": [b("同意轉交", "approve"), b("不轉交", "reject: ", { reason: true })],
    "doc": [b("看過了", "seen")],
    "setup": [],
    "held": [gotIt],
    // A stuck plan its manager is putting right only tells; the user can still stop it or say a word.
    "stuck-manager": [b("取消計畫", "cancel plan", { danger: true, twice: true }), own],
    "land-empty": [gotIt], "land-resolving": [], "branch-resolving": [], "branch-fixing": [], "branch-judging": [],
    // A branch the office is still verifying only tells, and can be landed without waiting: asked once more.
    "branch-verifying": [b("照樣合併", "land anyway", { twice: true, sure: "還沒驗證完，確定照樣合併？" }), gotIt],
    // Allowing is asked once more before it is sent, whichever way; the card put aside stays refused, and says so.
    "refused": [b("放行", "allow", { twice: true, sure: "確定照上面的規則放行？" }), b("自己寫規則", "", { own: true, twice: true, sure: "確定照你寫的規則放行？", always: false }), b("略過", null, { dismiss: true, sure: "維持不放行，這張卡收起來" })],
    // A finished plan: landing and a pull request are asked once more; the gate run again and the conflicts given to the team are sent at once. Put aside, it stays on its branch.
    "land-ready": [b("合併", "land", { twice: true, sure: "確定合併進你的專案資料夾？" }), b("改開 PR", "open pr", { twice: true, sure: "確定推送分支並開 PR？" }), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    "land-outdated": [b("重跑關卡", "rerun gate"), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    "land-clash": [b("解衝突", "resolve"), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    // A branch of its own: what the office offers and nothing else. Landing (also what did not pass) and deleting are asked once more; the rest is sent at once.
    "branch-ready": [b("合併", "land", { twice: true, sure: "確定合併進你的專案資料夾？" }), b("請團隊判斷", "judge"), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    "branch-failed": [b("退回", "send back"), b("照樣合併", "land anyway", { twice: true, sure: "還沒通過，確定照樣合併？" }), b("重新驗收", "recheck"), b("請團隊判斷", "judge"), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    "branch-clash": [b("解衝突", "resolve"), b("請團隊判斷", "judge"), b("刪除分支", "delete branch", { danger: true, twice: true, sure: "確定刪除這個分支？" }), b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" })],
    // A pull request: merged on GitHub, asked once more. One that is stuck has nothing to answer: it is put aside, or dealt with through its links.
    "pr-ready": [b("在 GitHub 合併", "merge", { twice: true, sure: "確定在 GitHub 上合併這個 PR？" }), b("略過", null, { dismiss: true, sure: "PR 留在 GitHub 上，這張卡收起來" })], "pr-stuck": [b("略過", null, { dismiss: true, sure: "PR 留在 GitHub 上，這張卡收起來" })],
  };
  for (const shape of ["land-ready", "land-outdated", "land-clash", "branch-ready", "branch-failed", "branch-clash", "branch-verifying", "pr-ready", "pr-stuck"]) withoutGates(() => assert.deepEqual(of(shape), [], `${shape} without gates: on the old page, as before`));
  withoutGates(() => assert.deepEqual(of("refused"), [], "without gates: on the old page, as before"));
  assert.deepEqual(Object.keys(all).sort(), [...SHAPES].sort(), "every look is in the table");
  for (const shape of SHAPES) assert.deepEqual(of(shape), all[shape], shape);
  assert.equal(REJECT, "reject: ");
  // A stuck plan with no gate has none to run again; a question with no option is answered in the user's own words.
  assert.deepEqual(actionsOf(need("stuck:p:1", "stuck", { options: ["cancel plan"] })).map((a: { label: string }) => a.label), ["取消計畫", "用自己的話"]);
  assert.deepEqual(actionsOf(need("question:1", "question")), [own]);
  // What only tells is put aside with 知道了, what is the user's to decide with 略過: never the other's word.
  for (const [shape, n] of SAMPLES) for (const a of actionsOf(n)) if (a.dismiss) assert.equal(a.label, DECIDE.includes(shape) ? "略過" : "知道了", shape);
  // A button's word is the option on one line, cut; what it sends is the option itself, whole.
  const odd = `是\n<b>的</b> [ok] ${"長".repeat(300)}`, [first] = actionsOf(need("question:1", "question", { options: [odd] }));
  assert.equal(first.send, odd);
  assert.equal(first.label, `是 <b>的</b> [ok] ${"長".repeat(OPTION_MAX - 17)}…`);
  assert.equal(first.label.length, OPTION_MAX);
});

// ---- the card's address -------------------------------------------------------------------

test("a card's address and back: any id, also one with a line break; a broken address is no card, and nothing throws", () => {
  for (const [, n] of SAMPLES) {
    const link = linkOf(n.id);
    assert.match(link, /^#needs\/[A-Za-z0-9%._~!*'()-]+$/, n.id);
    assert.equal(idOf(link), n.id);
    assert.equal(idOf(link.slice(1)), n.id, "without its #");
  }
  assert.equal(linkOf(BRANCH), "#needs/branch%3A%2Fwork%2Fshop%0Aatrium%2Fdesk-sora-11112222");
  assert.equal(idOf("#needs/計畫 <b>#1</b>"), "計畫 <b>#1</b>");
  for (const broken of ["#needs/%E0%A4%A", "#needs/%", "#needs/%zz", "#needs/", "#needs", "#board", "", "#talk/needs/x", undefined, null, 7, {}]) assert.equal(idOf(broken), null, String(broken));
  for (const noId of ["", undefined, null, 7, "\ud800"]) assert.equal(linkOf(noId), null, String(noId));
});

// ---- whatever it is given -----------------------------------------------------------------

test("a title, a name and words are text: line breaks, brackets and markup stay characters, on one line where a line is shown", () => {
  const odd = `# 標題\r\n[第二行] <img src=x onerror=alert(1)>\u2028&amp;\u0000\t尾`;
  assert.equal(line(odd), "# 標題 [第二行] <img src=x onerror=alert(1)> &amp; 尾");
  for (const [shape, n] of SAMPLES) {
    const t = titleOf({ ...n, title: odd, office: odd, text: odd }, NOW);
    assert.doesNotMatch(t, /[\n\r\u2028\u0000\t]/, shape);
    assert.ok(t.length <= TITLE_MAX + 2 * FIRST_MAX + 20, shape);
    // Nothing is taken out of what somebody wrote: the page shows it as text.
    if (!["question", "waiting-choice"].includes(shape)) assert.equal(t, line(odd), `${shape}: a title that is not the office's is shown as it is`);
  }
  assert.equal(titleOf(need("question:1", "question", { title: "<i>Kai</i> 提問", text: "[x](javascript:1)\nb" })), "<i>Kai</i> 問你：[x](javascript:1)");
  assert.equal(titleOf(need("plan:1", "plan", { title: `核准計畫：${"長".repeat(500)}` })), `核准計畫：${"長".repeat(TITLE_MAX - 6)}…`);
  // The words of a card are kept whole, breaks and all.
  assert.equal(textOf(need("question:1", "question", { text: odd })), odd);
});

test("1 MB with no space in it, as a title, as words, as an office's name, as an option, as an id: every function is back within a second", () => {
  const MB = 1 << 20, fills = ["x".repeat(MB), "字".repeat(MB), "\n".repeat(MB), `Answer "${"a".repeat(MB)}`, `回答 "${"啊".repeat(MB)}`, ". Answer \"".repeat(MB / 10), "。回答 \"".repeat(MB / 5), "%".repeat(MB), "<".repeat(MB), `${"\n".repeat(MB)}x`, " ".repeat(MB), "'s work".repeat(MB / 7)];
  let slowest = 0, runs = 0;
  const timed = (what: string, f: () => unknown) => {
    const from = performance.now();
    f();
    const ms = performance.now() - from;
    slowest = Math.max(slowest, ms); runs++;
    assert.ok(ms < 1000, `${what}: ${Math.round(ms)} ms`);
  };
  for (const [shape, n] of SAMPLES) {
    for (const [i, big] of fills.entries()) {
      const cards: [string, Need][] = [
        ["title", { ...n, title: big }], ["title after its beginning", { ...n, title: n.title + big }], ["text", { ...n, text: big }], ["text after its own", { ...n, text: `${n.text}\n${big}` }],
        ["office", { ...n, office: big }], ["option", { ...n, options: [...n.options, big] }], ["id", { ...n, id: n.id + big }],
        ...(n.kind === "referral" ? [["body", { ...n, body: big }], ["around", { ...n, around: [big, big] }]] as [string, Need][] : []),
      ];
      for (const [field, card] of cards) {
        for (const [name, f] of Object.entries({ decides, shapeOf, gated, titleOf, textOf, actionsOf })) timed(`${shape} ${field} #${i} ${name}`, () => f(card));
        timed(`${shape} ${field} #${i} linkOf`, () => linkOf(card.id));
      }
    }
  }
  for (const [i, big] of fills.entries()) {
    timed(`idOf #${i}`, () => idOf(`#needs/${big}`));
    timed(`line #${i}`, () => line(big));
    assert.ok(line(big).length <= TITLE_MAX);
  }
  assert.ok(runs > 10_000, `${runs} calls timed`);
  // A title of 1 MB is shown cut; words of 1 MB that are somebody's are kept whole.
  assert.equal(titleOf(need("plan:1", "plan", { title: "x".repeat(MB) })).length, TITLE_MAX);
  assert.equal(textOf(need("question:1", "question", { text: "x".repeat(MB) })).length, MB);
  assert.equal(idOf(linkOf("字".repeat(MB / 4))), "字".repeat(MB / 4));
  console.log(`web-needs: ${runs} calls on 1 MB inputs, the slowest ${Math.round(slowest)} ms`);
});

// ---- drawn: the list and the card (needs.js, need-card.js), in node ---------------------------

/** What `fn` gives with "gates" not among what is written again (place.js MOVED), as it was before allowing moved here; put back after. */
function withoutGates<T>(fn: () => T): T {
  const at = MOVED.indexOf("gates");
  assert.ok(at >= 0, "gates is among what is written again");
  MOVED.splice(at, 1);
  try { return fn(); } finally { MOVED.splice(at, 0, "gates"); }
}
const NOTE = '<p class="need-note" role="note">合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。</p><a class="btn need-old" href="/app1#needs">到舊畫面處理</a>';
/** Text as React writes it into a page. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const markup = (what: unknown) => renderToStaticMarkup(what).replace(/<link rel="preload" as="image" href="[^"]*"\/>/g, "");
const card = (n: object, now = NOW) => markup(html`<${NeedCard} need=${n} now=${now} />`);
const read = (needs: object[], more: object = {}) => ({ ...NOTHING, state: {}, needs, lastOk: NOW - 1000, live: true, ...more });
const list = (needs: object[], more: object = {}) => markup(html`<${Needs} office=${read(needs, more)} now=${NOW} />`);

test("drawn: each of the 25 looks is a card named by its title, with its kind, office and how long in its first line; one decided on the old page says so and has no button", () => {
  const kinds: Record<string, string> = { plan: "計畫", land: "合併", stuck: "卡住", pr: "PR", question: "提問", waiting: "終端機", referral: "轉交", refused: "被擋下", branch: "分支", setup: "設定", doc: "文件", held: "排隊" };
  assert.deepEqual(KIND, kinds);
  for (const [shape, n, , title] of SAMPLES) {
    const page = card({ ...n, since: NOW - 5 * MIN, text: n.text || "一行字" });
    const head = `<article class="need ${DECIDE.includes(shape) ? "n-decide" : "n-tell"}" aria-label="${esc(title)}"><div class="need-meta"><span class="chip">${kinds[n.kind]}</span><span class="need-office">Shop</span><span class="need-since">等了 5 分鐘</span><a class="need-link" href="${esc(linkOf(n.id)!)}" aria-label="這張卡的網址" title="這張卡的網址">#</a></div><h3 class="need-title">${esc(title)}</h3>`;
    assert.ok(page.startsWith(head), `${shape}: ${page.slice(0, 300)}`);
    assert.ok(page.endsWith("</article>"), shape);
    // Where its buttons are not on this page yet: the note and the way to the old page, the last things on the card and outside what is folded.
    assert.equal(page.endsWith(`${NOTE}</article>`), gated(n), `${shape}: the note`);
    // (A refused command's card has a note of its own: what allowing it opens. test/web-gates.test.ts)
    // (So has a plan whose gate is to be run again: why it cannot be landed yet.)
    // (And a pull request that is stuck: where it is dealt with.)
    assert.equal(page.includes('role="note"'), gated(n) || shape === "refused" || shape === "land-outdated" || shape === "pr-stuck", shape);
    // Without "gates" among what is written again: every card that lets something through says so, to the letter, the refused command's too.
    withoutGates(() => {
      const before = card({ ...n, since: NOW - 5 * MIN, text: n.text || "一行字" });
      assert.equal(before.endsWith(`${NOTE}</article>`), gated(n), `${shape}: the note, without gates`);
      assert.equal(before.includes('role="note"'), gated(n), `${shape}, without gates`);
      assert.equal(gated(n), ["land-ready", "land-outdated", "land-clash", "pr-ready", "pr-stuck", "refused", "branch-ready", "branch-failed", "branch-clash"].includes(shape), shape);
    });
    assert.doesNotMatch(page.replace(/<button type="button" class="btn sm need-more"[^>]*>看全部<\/button>/, ""), /<button|<input|<textarea/, `${shape}: drawn without a store, a card is only read`);
  }
  // No office named, since when not known: neither is made up. A kind this page does not know: its own name, the office's title.
  assert.equal(card(need("question:1", "question", { title: "Kai 提問", text: "好嗎？", office: "" })),
    '<article class="need n-decide" aria-label="Kai 問你：好嗎？"><div class="need-meta"><span class="chip">提問</span><a class="need-link" href="#needs/question%3A1" aria-label="這張卡的網址" title="這張卡的網址">#</a></div><h3 class="need-title">Kai 問你：好嗎？</h3><div class="need-text">好嗎？</div></article>');
  assert.match(card(need("new:1", "later" as never, { title: "Something new" })), /^<article class="need n-decide" aria-label="Something new"><div class="need-meta"><span class="chip">later<\/span>/);
  assert.doesNotThrow(() => card({ id: "n1" }));
  assert.deepEqual([waited(NOW - 20_000, NOW), waited(NOW - 59 * MIN, NOW), waited(NOW - 60 * MIN, NOW), waited(NOW - 47 * 60 * MIN, NOW), waited(NOW - 72 * 60 * MIN, NOW), waited(undefined, NOW), waited(NOW + MIN, NOW)],
    ["剛剛", "等了 59 分鐘", "等了 1 小時", "等了 47 小時", "等了 3 天", "", "剛剛"]);
});

test("drawn: a title, an office's name and words with line breaks, brackets and markup are shown as their characters, never as markup", () => {
  const odd = `# 標題\n[第二行](javascript:alert(1)) <img src=x onerror=alert(1)> <b>粗</b> &amp; "引"`;
  for (const [shape, n] of SAMPLES) {
    const page = card({ ...n, title: odd, office: odd, text: odd, body: odd, around: [odd, odd] });
    assert.doesNotMatch(page, /<img|<b>|<a href="javascript|<script/, shape);
    assert.ok(page.includes(`aria-label="${esc(titleOf({ ...n, title: odd, office: odd, text: odd }, NOW))}"`), shape);
    assert.ok(page.includes(`<span class="need-office">${esc(line(odd, 60))}</span>`), `${shape}: the office's name on one line`);
    assert.ok(page.includes("&lt;img src=x onerror=alert(1)&gt; &lt;b&gt;粗&lt;/b&gt; &amp;amp; &quot;引&quot;"), `${shape}: its words, character for character`);
  }
  // A card's words keep their line breaks (the style shows them): two lines are two lines.
  assert.match(card(need("question:1", "question", { title: "Kai 提問", text: "第一行\n[x] 第二行" })), /<div class="need-text">第一行\n\[x\] 第二行<\/div><\/article>$/);
  // A referral's request is text between the office's words; why it waits is said in the page's words under them.
  const referral = need("referral:1", "referral", { title: "轉交給 Main：查發票", options: ["approve", "reject"], body: "查發票\n<b>急</b>", around: ["Atrium：Shop 的 Kai 想把這件事交給 Main：", `核准後，Main 會照這段文字去做。\n回答 "approve" 轉交；其他任何文字都會當成不轉交的理由，告訴 Kai。`], why: { code: "untrusted", office: "Shop" } as never });
  assert.ok(card(referral).endsWith('<div class="need-why">「Shop」沒有開放直接交辦，所以先問你。</div></article>'));
  assert.doesNotMatch(card(referral), /回答 &quot;|role="note"/);
  assert.deepEqual([whyWaited(undefined), whyWaited({ code: "thread", round: 4, limit: 3 }), whyWaited({ code: "later" }), whyWaited({ code: "untrusted", office: "<i>x</i>\n" })],
    ["", "同一件事來回 4 次了（上限 3），可能在繞圈子，所以先問你。", "先問過你。", "「<i>x</i>」沒有開放直接交辦，所以先問你。"]);
});

test("drawn: words of more than 3 lines or 140 characters are folded to their beginning with 看全部; shorter ones are whole and have no button", () => {
  assert.deepEqual([FOLD_LINES, FOLD_CHARS], [3, 140]);
  assert.equal(shortOf("一\n二\n三"), "一\n二\n三");
  assert.equal(shortOf("一\n二\n三\n四"), "一\n二\n三\n…");
  assert.equal(shortOf("字".repeat(140)), "字".repeat(140));
  assert.equal(shortOf("字".repeat(141)), `${"字".repeat(140)}…`);
  assert.equal(shortOf(`${"字".repeat(200)}\n二`), `${"字".repeat(140)}…`);
  assert.equal(shortOf(""), "");
  const three = card(need("question:1", "question", { title: "Kai 提問", text: "一\n二\n三" })), four = card(need("question:1", "question", { title: "Kai 提問", text: "一\n二\n三\n四" }));
  assert.doesNotMatch(three, /<button/);
  assert.ok(four.endsWith('<div class="need-text">一\n二\n三\n…</div><button type="button" class="btn sm need-more" aria-expanded="false">看全部</button></article>'));
  // The note of a card decided on the old page is after the fold's button: never inside what is folded.
  const refused = card(need("refused:1", "refused", { title: "Shop 被擋：curl", options: ["allow"], text: "很長\n".repeat(30) }));
  assert.ok(refused.endsWith('<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button><div class="need-rule no" role="note"><b>這張不能直接放行</b><span>沒有比「所有 shell 指令」更窄的規則能讓它通過。</span><span>要讓它通過：在下面寫一條規則（例如 Read(//Users/你/資料夾/**)，只開放它需要的那個資料夾），或到這個崗位的設定，加進「不用問就能用」。不需要的話按「略過」，它會維持被擋。</span></div></article>'), refused.slice(-400));
  withoutGates(() => assert.ok(card(need("refused:1", "refused", { title: "Shop 被擋：curl", options: ["allow"], text: "很長\n".repeat(30) })).endsWith(`<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button>${NOTE}</article>`)));
  const branch = card(need("branch:e-1:atrium/desk-1", "branch", { title: "合併 Sora 的工作：x", options: ["land", "judge"], text: "很長\n".repeat(30) }));
  // (Decided here now, and only read without a store: folded, and nothing under it. Without gates, D1's note as before.)
  assert.ok(branch.endsWith(`<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button></article>`));
  withoutGates(() => assert.ok(card(need("branch:e-1:atrium/desk-1", "branch", { title: "合併 Sora 的工作：x", options: ["land", "judge"], text: "很長\n".repeat(30) })).endsWith(`<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button>${NOTE}</article>`)));
  // 1 MB of words: folded, drawn at once.
  const from = performance.now(), big = card(need("question:1", "question", { title: "Kai 提問", text: "x".repeat(1 << 20) }));
  assert.ok(performance.now() - from < 1000 && big.length < 2000, `${big.length} characters`);
});

test("drawn: the list has 要你決定 above and 讓你知道 below, each with how many; a part with nothing is not drawn; nothing at all says so, and only once the hub has answered", () => {
  const of = (...shapes: string[]) => shapes.map((s, i) => ({ ...SAMPLES.find(([shape]) => shape === s)![1], id: `${s}:${i}` }));
  const both = list(of("land-empty", "plan", "held", "question", "branch-judging"));
  const parts = [...both.matchAll(/<section class="needs-sec( tell)?" aria-label="([^"]+)"><div class="sec"><span>([^<]+)<\/span><b>(\d+)<\/b><\/div>/g)].map((m) => [m[2], m[3], Number(m[4]), !!m[1]]);
  assert.deepEqual(parts, [["要你決定", "要你決定", 2, false], ["讓你知道", "讓你知道", 3, true]]);
  const titles = (page: string) => [...page.matchAll(/<article class="need (n-\w+)" aria-label="([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(titles(both), ["n-decide 核准計畫：把盤點做成每週例行", "n-decide Offy 問你：清單要用哪一種格式？", "n-tell 計畫做完了，沒有改動要合併：盤點", "n-tell Sora 的工作還沒開始：同時最多 6 位在工作", "n-tell 團隊正在判斷 Sora 的工作"]);
  assert.ok(both.startsWith('<div class="needs"><section class="needs-sec" aria-label="要你決定">') && both.endsWith("</article></section></div>"));
  // Only one of the two: the other is not on the page, not even its name.
  assert.deepEqual([list(of("plan")).includes("讓你知道"), list(of("held")).includes("要你決定"), list(of("held")).includes('<b>1</b>')], [false, false, true]);
  assert.equal(list([]), '<div class="empty needs-none"><b>沒有要你決定的事</b></div>');
  assert.equal(list([], { lastOk: 0 }), "", "not read yet: not said that nothing waits");
  assert.equal(list([null, 7, "x"] as never), '<div class="empty needs-none"><b>沒有要你決定的事</b></div>');
  // All 25 at once.
  const all = list(SAMPLES.map(([, n], i) => ({ ...n, id: `${n.id}#${i}` })));
  assert.deepEqual([all.match(/<article /g)?.length, all.match(/class="need n-decide"/g)?.length, all.match(/class="need n-tell"/g)?.length, all.match(/role="note"/g)?.length], [25, 17, 8, 4]);
  // The notes: none decided on the old page any more; the stuck pull request's (where it is dealt with), the refused command's own (what allowing opens), the plan's whose gate is run again first, the plan's to approve (its gate is changed on the old page) and the one that waits in a terminal.
  assert.deepEqual([all.match(/合併和放行還沒搬到新畫面/g)?.length, all.match(/<div class="need-rule" role="note"/g)?.length, all.match(/<p class="need-rule" role="note">關卡是在分支比較舊的樣子上通過的/g)?.length, all.match(/要換關卡請到舊畫面|到舊畫面的待辦/g)?.length, all.match(/要在 Kai 的終端機裡回答。/g)?.length, all.match(/<p class="need-rule" role="note">到 GitHub 上看，或從審查頁把項目退回。/g)?.length], [undefined, 1, 1, undefined, 1, 1]);
  // Without gates: nine decided on the old page, as before.
  withoutGates(() => {
    const before = list(SAMPLES.map(([, n], i) => ({ ...n, id: `${n.id}#${i}` })));
    assert.deepEqual([before.match(/role="note"/g)?.length, before.match(/合併和放行還沒搬到新畫面/g)?.length, before.match(/need-rule/g)?.length ?? 0], [10, 9, 0]);
  });
});

test("in the frame: the numbers are how many are the user's to decide (2 of 5); 待辦 is drawn at the right, wide, and in its tab on a phone; without needs in MOVED the page says, to the letter, that it is not moved yet", () => {
  const five = ["plan", "question", "land-empty", "held", "branch-judging"].map((s) => SAMPLES.find(([shape]) => shape === s)![1]);
  const office = read(five, { state: { employees: [], offices: [], tasks: [], plans: [] } });
  const two = { page: "old", asking: false, busy: null, cannot: null }, on = { go() {}, reload() {}, ask() {}, cancel() {}, toNew() {}, toOld() {}, person() {}, closePerson() {} };
  const shell = (props: object) => markup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${office} now=${NOW} two=${two} on=${on} views=${VIEWS} ...${props} />`);
  assert.equal(VIEWS.needs, Needs);
  assert.deepEqual([countOf("needs", office), countOf("needs", read([])), countOf("needs", read(five.slice(2)))], [2, 0, 0]);
  const wide = shell({});
  assert.equal(wide.match(/<span class="chip c-wait">2 等你<\/span>/g)?.length, 2, "beside the title, and at the top of a phone");
  assert.match(wide, /data-tab="needs"><svg.*?<\/svg>待辦<span class="badge">2<\/span>/);
  assert.doesNotMatch(wide, /5 等你|<span class="badge">5<\/span>/);
  // What only tells is not counted: three of them and nothing to decide is no number at all.
  const told = markup(html`<${Shell} tab="board" at="" wide=${true} phone=${false} office=${read(five.slice(2))} now=${NOW} two=${two} on=${on} views=${VIEWS} />`);
  assert.doesNotMatch(told, /等你<\/span>|data-tab="needs"><svg.*?<\/svg>待辦<span class="badge">/);
  assert.match(told, /<section class="needs-sec tell" aria-label="讓你知道"><div class="sec"><span>讓你知道<\/span><b>3<\/b>/);
  // A phone's line above the floor says the same number.
  const board = onTheFloor(buildBoard({ state: office.state, needs: five, now: NOW }));
  assert.match(markup(html`<${Board} board=${board} office=${office} now=${NOW} phone=${true} />`), /<span style="flex:1">2 件事等你決定<\/span>/);
  assert.doesNotMatch(markup(html`<${Board} board=${board} office=${read(five.slice(2), { state: office.state })} now=${NOW} phone=${true} />`), /件事等你決定/);

  // Wide: the right column is 待辦 (its two parts) and then 回報, the list of the reports. The column keeps its name for what reads the page aloud.
  const right = wide.slice(wide.indexOf('<aside class="col right"'));
  assert.ok(right.startsWith('<aside class="col right" aria-label="待辦"><div class="col-head"><div class="sec">待辦</div></div><div class="col-body" style="gap:10px"><div class="needs"><section class="needs-sec" aria-label="要你決定">'));
  assert.match(right, /<\/section><\/div><div class="sec">回報<\/div><div class="reports"><div class="sec report-head"><span>回報<\/span>/);
  assert.doesNotMatch(right, /回報還沒搬到新畫面/);
  // Without reports in MOVED the same place says they are not moved yet and leads to the old page. Put back after.
  const reportsAt = MOVED.indexOf("reports");
  assert.ok(reportsAt >= 0, "reports is in MOVED");
  MOVED.splice(reportsAt, 1);
  try {
    const off = shell({}), offRight = off.slice(off.indexOf('<aside class="col right"'));
    assert.match(offRight, /<\/section><\/div><div class="sec">回報<\/div><div class="notyet" role="group" aria-label="回報還沒搬到新畫面">/);
    assert.ok(offRight.includes('<a class="btn" href="/app1#reports">開舊畫面的這一頁</a>'));
  } finally { MOVED.splice(reportsAt, 0, "reports"); }
  assert.doesNotMatch(wide, /待辦還沒搬到新畫面/);
  // A phone: the tab 待辦 holds the list, and the right column holds nothing.
  const phone = shell({ wide: false, phone: true, tab: "needs", at: "needs" });
  assert.match(phone, /<div class="col-body"><div class="needs"><section class="needs-sec" aria-label="要你決定">/);
  assert.equal(phone.match(/<article /g)?.length, 5);
  assert.match(phone, /<aside class="col right" aria-label="待辦"><div class="col-head"><div class="sec">待辦<\/div><\/div><\/aside>/);

  // The switch: needs taken out of MOVED, and the page is as it was before 待辦 was moved. Put back after.
  const NOT_YET = '<div class="notyet" role="group" aria-label="待辦還沒搬到新畫面"><b>這一頁還沒搬到新畫面</b><span>「待辦」還在舊畫面裡，功能都和原來一樣。</span><a class="btn" href="/app1#needs">開舊畫面的這一頁</a></div>';
  const at = MOVED.indexOf("needs");
  assert.ok(at >= 0, "needs is in MOVED");
  MOVED.splice(at, 1);
  try {
    const back = shell({}), backPhone = shell({ wide: false, phone: true, tab: "needs", at: "needs" });
    assert.ok(back.includes(`<div class="col-body" style="gap:10px">${NOT_YET}<div class="sec">回報</div>`), "wide: in the right column");
    assert.ok(backPhone.includes(`<div class="col-body">${NOT_YET}</div>`), "a phone: in its tab");
    for (const page of [back, backPhone]) assert.doesNotMatch(page, /<article |needs-sec|要你決定|讓你知道/);
  } finally { MOVED.splice(at, 0, "needs"); }
  assert.deepEqual(MOVED, ["board", "talk", "say", "cards", "links", "needs", "states", "gates", "chat", "reports", "fresh", "reply", "queue", "person", "stop"]);
  assert.deepEqual([PARTS.states, PARTS.gates], ["人的狀態", "放行和合併"]);
});

// ---- what is done on a card (need-store.js), and its buttons as drawn -------------------------

type Sent = { path: string; body: any };
/** A window of the test's own: what the page asks is kept, and answered as `answer` says (a status and what the office said, or a throw). */
function win(answer: (path: string) => { status: number; body?: object } | Promise<{ status: number; body?: object }> = () => ({ status: 200, body: { ok: true } })) {
  const sent: Sent[] = [], tabs: { location: string; closed: boolean; close(): void }[] = [];
  const w = {
    sent, tabs, popups: true,
    fetch: async (path: string, init: { body?: string } = {}) => {
      sent.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
      const a = await answer(path);
      return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body ?? {} };
    },
    open: () => { if (!w.popups) return null; const tab = { location: "about:blank", closed: false, close() { tab.closed = true; } }; tabs.push(tab); return tab; },
  };
  return w;
}
const sample = (shape: string) => SAMPLES.find(([s]) => s === shape)![1];
const act = (n: Need, label: string) => actionsOf(n).find((a: { label: string }) => a.label === label)!;
const acting = (n: object, store: InstanceType<typeof NeedStore>) => markup(html`<${NeedCard} need=${n} now=${NOW} store=${store} s=${store.of((n as Need).id)} />`);
/** The words of a card's buttons and links, in order; a disabled one in round brackets. */
const pressable = (page: string) => [...page.matchAll(/<(button|a)\b([^>]*)>([^<]*)<\/\1>/g)].filter((m) => !/need-more|need-link/.test(m[2])).map((m) => (/ disabled=""/.test(m[2]) ? `(${m[3]})` : m[3]));

test("buttons as drawn: each look's, in the glossary's words; what cannot be done here says why and where; a card that only tells and has nothing to press has no row of buttons", () => {
  const store = new NeedStore(win());
  const drawn = Object.fromEntries(SAMPLES.map(([shape, n]) => [shape, pressable(acting(n, store))]));
  assert.deepEqual(drawn, {
    "plan": ["核准", "退回", "換關卡", "不用關卡", "略過"],
    "stuck": ["重跑關卡", "取消計畫", "用自己的話"],
    "question": ["CSV", "JSON", "用自己的話"],
    "waiting-choice": ["Yes", "No", "看 Kai 的對話", "到舊畫面開終端機"],
    "waiting-terminal": ["看 Kai 的對話", "到舊畫面開終端機"],
    "referral": ["同意轉交", "不轉交"],
    "doc": ["打開文件", "看過了"],
    "setup": ["去設定這間辦公室"],
    "held": ["知道了", "去設定"],
    "stuck-manager": ["取消計畫", "用自己的話"],
    "land-empty": ["知道了"],
    "land-resolving": [], "branch-resolving": [], "branch-fixing": [], "branch-judging": [], "branch-verifying": ["照樣合併", "知道了"],
    "land-ready": ["合併", "改開 PR", "略過"], "land-outdated": ["重跑關卡", "略過"], "land-clash": ["解衝突", "略過"], "pr-ready": ["在 GitHub 合併", "略過"], "pr-stuck": ["略過"], "refused": ["放行", "自己寫規則", "略過"],
    "branch-ready": ["合併", "請團隊判斷", "略過"], "branch-failed": ["退回", "照樣合併", "重新驗收", "請團隊判斷", "略過"], "branch-clash": ["解衝突", "請團隊判斷", "刪除分支", "略過"],
  });
  for (const shape of ["land-resolving", "branch-resolving", "branch-fixing", "branch-judging"]) assert.doesNotMatch(acting(sample(shape), store), /need-acts|<button/, shape);
  // (A branch being verified has 照樣合併 here; without gates it has nothing to press, as before.)
  withoutGates(() => assert.doesNotMatch(acting(sample("branch-verifying"), store), /need-acts|<button/));
  // Options are one to a line; the office's own answers in a row. Where each link leads.
  assert.match(acting(sample("question"), store), /<div class="need-acts col" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">CSV<\/button>/);
  assert.match(acting(sample("plan"), store), /<div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">核准<\/button><button type="button" class="btn" aria-expanded="false">退回<\/button><button type="button" class="btn" aria-expanded="false">換關卡<\/button><button type="button" class="btn">不用關卡<\/button><button type="button" class="btn">略過<\/button><\/div><\/article>$/);
  assert.match(acting(sample("stuck"), store), /<button type="button" class="btn danger">取消計畫<\/button><button type="button" class="btn" aria-expanded="false">用自己的話<\/button>/);
  assert.match(acting(sample("waiting-terminal"), store), /<p class="need-note" role="note">要在 Kai 的終端機裡回答。<\/p><div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">看 Kai 的對話<\/button><a class="btn" href="\/app1#board">到舊畫面開終端機<\/a><\/div><\/article>$/);
  // With their terminal on this page ("person" in MOVED, and the page's way to it given): 開終端機 is a button that opens it, and the old page is not named.
  // Without "person", or without the way to it: to the letter as above.
  const given = (n: object) => markup(html`<${NeedCard} need=${n} now=${NOW} store=${store} s=${store.of((n as Need).id)} on=${{ person() {}, terminal() {} }} />`);
  assert.ok(MOVED.includes("person"));
  assert.match(given(sample("waiting-terminal")), /<p class="need-note" role="note">要在 Kai 的終端機裡回答。<\/p><div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">看 Kai 的對話<\/button><button type="button" class="btn">開終端機<\/button><\/div><\/article>$/);
  assert.deepEqual(pressable(given(sample("waiting-choice"))), ["Yes", "No", "看 Kai 的對話", "開終端機"]);
  assert.doesNotMatch(given(sample("waiting-terminal")) + given(sample("waiting-choice")), /舊畫面/);
  for (const shape of ["plan", "stuck", "question", "referral", "doc", "setup", "held"]) assert.equal(given(sample(shape)), acting(sample(shape), store), `${shape}: no other card changes`);
  const at = MOVED.indexOf("person");
  MOVED.splice(at, 1);
  try { for (const [shape, n] of SAMPLES) assert.equal(given(n), acting(n, store), `${shape}: without "person", as it was`); } finally { MOVED.splice(at, 0, "person"); }
  assert.match(acting(sample("setup"), store), /<a class="btn" href="\/app1#set">去設定這間辦公室<\/a><\/div><\/article>$/);
  assert.match(acting(sample("held"), store), /<button type="button" class="btn">知道了<\/button><a class="btn" href="\/app1#set">去設定<\/a><\/div><\/article>$/);
  assert.deepEqual([waiterOf(sample("waiting-terminal")), waiterOf(sample("waiting-choice")).name, waiterOf(need("waiting:e-1:5", "waiting", { title: "別的" })), waiterOf(sample("plan"))],
    [{ name: "Kai", id: "e-kai" }, "Kai", { name: "", id: "e-1" }, { name: "", id: "" }]);
  // Nobody named: the note and the button still read as a sentence.
  assert.match(acting(need("waiting:e-1:5", "waiting", { title: "別的" }), store), /要在 對方 的終端機裡回答。.*看 對方 的對話/);
});

test("a press: an answer goes to /api/needs/answer once, with the card's id; while it is on its way nothing else is taken; taken, the list is read again and the card can be pressed again only if it is still there", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w), n = sample("plan");
  let reread = 0;
  store.reread = () => { reread++; };
  assert.equal(store.of(n.id), UNTOUCHED);
  const going = store.press(n, act(n, "核准"));
  assert.deepEqual([store.of(n.id).sending, w.sent], ["核准", [{ path: "/api/needs/answer", body: { id: n.id, text: "approve" } }]]);
  // On its way: every button is off and keeps its word; pressed again (this one or another), nothing more is sent.
  assert.deepEqual(pressable(acting(n, store)), ["(核准)", "(退回)", "(換關卡)", "(不用關卡)", "(略過)"]);
  assert.match(acting(n, store), /<button type="button" class="btn" disabled="" aria-busy="true">核准<\/button>.*<div class="need-say" role="status">送出中…<\/div>/);
  for (const label of ["核准", "退回", "換關卡", "不用關卡", "略過"]) assert.equal(store.press(n, act(n, label)), undefined);
  assert.equal(w.sent.length, 1);
  release(); await going;
  assert.deepEqual([store.of(n.id).sending, store.of(n.id).sent, store.of(n.id).locked, reread, w.sent.length], [null, "核准", true, 1, 1]);
  assert.match(acting(n, store), /<div class="need-say" role="status">已送出「核准」<\/div>/);
  assert.equal(store.press(n, act(n, "核准")), undefined, "not again before the list is read");
  // The list read again without the card: nothing is kept of it. With it still there (a stuck plan after its gate is run again): pressable again, and said so.
  store.seen([]);
  assert.equal(store.of(n.id), UNTOUCHED);
  const stuck = sample("stuck"), s2 = new NeedStore(win());
  await s2.press(stuck, act(stuck, "重跑關卡"));
  s2.seen([stuck.id]);
  assert.deepEqual([s2.of(stuck.id).locked, s2.of(stuck.id).sent], [false, "重跑關卡"]);
  assert.deepEqual(pressable(acting(stuck, s2)), ["重跑關卡", "取消計畫", "用自己的話"]);
  assert.match(acting(stuck, s2), /已送出「重跑關卡」，辦公室收下了。/);
  // Each plain answer sends the office's own word.
  for (const [shape, label, text] of [["referral", "同意轉交", "approve"], ["doc", "看過了", "seen"], ["question", "JSON", "JSON"], ["waiting-choice", "No", "No"]] as const) {
    const w3 = win(), s3 = new NeedStore(w3), c = sample(shape);
    await s3.press(c, act(c, label));
    assert.deepEqual(w3.sent, [{ path: "/api/needs/answer", body: { id: c.id, text } }], shape);
  }
});

test("a reason: 退回 and 不轉交 open a box and say 要寫原因 until something is written, then send it after \"reject: \"; in one's own words: the box, then what was written as it is", async () => {
  for (const [shape, label] of [["plan", "退回"], ["referral", "不轉交"]] as const) {
    const w = win(), store = new NeedStore(w), n = sample(shape), a = act(n, label);
    assert.equal(store.press(n, a), undefined);
    assert.deepEqual([store.of(n.id).open, store.of(n.id).note, w.sent.length], [{ kind: "reason", label }, "要寫原因", 0]);
    assert.match(acting(n, store), new RegExp(`<textarea class="need-box" rows="2" aria-label="${label}的原因" placeholder="寫原因…"></textarea><div class="need-say bad" role="alert">要寫原因</div>`));
    assert.ok(pressable(acting(n, store)).includes("取消"));
    // Pressed again with nothing written, or only spaces: still not sent.
    store.keepDraft(n.id, "   ");
    assert.equal(store.press(n, a), undefined);
    assert.deepEqual([store.of(n.id).note, w.sent.length], ["要寫原因", 0]);
    store.keepDraft(n.id, " 好 ");
    assert.equal(store.of(n.id).note, null, "the note goes once there are words");
    await store.press(n, a);
    // "好" alone would be read as a yes by the office: after "reject: " it is the reason.
    assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "reject: 好" } }]);
    assert.deepEqual([store.draft(n.id), store.of(n.id).open], ["", null]);
  }
  const w = win(), store = new NeedStore(w), q = sample("question"), own = act(q, "用自己的話");
  store.press(q, own);
  assert.deepEqual([store.of(q.id).open, store.of(q.id).note], [{ kind: "own", label: "用自己的話" }, null]);
  assert.match(acting(q, store), /<textarea class="need-box" rows="2" aria-label="用自己的話回答" placeholder="寫你的回答…"><\/textarea>.*<button type="button" class="btn primary" aria-expanded="true">送出<\/button><button type="button" class="btn">取消<\/button>/);
  store.press(q, own);
  assert.deepEqual([store.of(q.id).note, w.sent.length], ["還沒有寫字", 0]);
  store.keepDraft(q.id, "兩種都要\n先 CSV");
  // Closed and opened again, on this box or after another button: what was written is still there, and is not sent by the press that opens it.
  store.cancel(q.id);
  assert.deepEqual([store.of(q.id).open, store.draft(q.id)], [null, "兩種都要\n先 CSV"]);
  store.press(q, own);
  assert.equal(w.sent.length, 0);
  await store.press(q, own);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: q.id, text: "兩種都要\n先 CSV" } }]);
  // Too long: said, kept, not sent.
  const w2 = win(), s2 = new NeedStore(w2);
  s2.press(q, own); s2.keepDraft(q.id, "x".repeat(ANSWER_MAX + 1)); s2.press(q, own);
  assert.deepEqual([s2.of(q.id).note, w2.sent.length, s2.draft(q.id).length], ["太長了：最多 20,000 字，現在有 20,001 字。", 0, ANSWER_MAX + 1]);
});

test("a second press: 取消計畫 becomes 確定取消計畫？ and is sent on the next; 略過 asks once and goes to /api/needs/dismiss; 知道了 puts aside at once", async () => {
  const w = win(), store = new NeedStore(w), stuck = sample("stuck"), cancel = act(stuck, "取消計畫");
  assert.equal(store.press(stuck, cancel), undefined);
  assert.deepEqual([store.of(stuck.id).ask, w.sent.length], ["取消計畫", 0]);
  assert.deepEqual(pressable(acting(stuck, store)), ["重跑關卡", "確定取消計畫？", "用自己的話", "先不要"]);
  assert.match(acting(stuck, store), /<button type="button" class="btn danger primary">確定取消計畫？<\/button>/);
  store.cancel(stuck.id);
  assert.deepEqual([store.of(stuck.id).ask, pressable(acting(stuck, store))], [null, ["重跑關卡", "取消計畫", "用自己的話"]]);
  store.press(stuck, cancel);
  await store.press(stuck, cancel);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: stuck.id, text: "cancel plan" } }]);

  const w2 = win(), s2 = new NeedStore(w2), plan = sample("plan"), skip = act(plan, "略過");
  assert.equal(s2.press(plan, skip), undefined);
  assert.deepEqual([s2.of(plan.id).ask, w2.sent.length], ["skip", 0]);
  assert.match(acting(plan, s2), /<div class="need-acts" role="group" aria-label="確認略過"><button type="button" class="btn primary">先不處理，這張卡收起來<\/button><button type="button" class="btn">取消<\/button><\/div>/);
  assert.deepEqual(pressable(acting(plan, s2)), ["先不處理，這張卡收起來", "取消"]);
  s2.cancel(plan.id);
  assert.deepEqual(pressable(acting(plan, s2)), ["核准", "退回", "換關卡", "不用關卡", "略過"]);
  s2.press(plan, skip);
  await s2.press(plan, skip);
  assert.deepEqual(w2.sent, [{ path: "/api/needs/dismiss", body: { id: plan.id } }]);
  // What only tells is put aside at the first press.
  for (const shape of ["held", "land-empty"]) {
    const w3 = win(), s3 = new NeedStore(w3), n = sample(shape);
    await s3.press(n, act(n, "知道了"));
    assert.deepEqual(w3.sent, [{ path: "/api/needs/dismiss", body: { id: n.id } }], shape);
  }
});

test("not taken: why stays on the card with what was written; a card dealt with elsewhere says so, has no button and is not sent again; no answer in time is not said to have failed", async () => {
  const q = sample("question"), own = act(q, "用自己的話");
  // The office's own words for a card that no longer waits (measured against a real hub in test/e2e-todo.test.ts): 400 and this sentence.
  assert.deepEqual([isGone(400, "that no longer waits for an answer"), isGone(400, "answer \"merge\" to merge the pull request"), isGone(500, "that no longer waits for an answer")], [true, false, false]);
  const gone = win(() => ({ status: 400, body: { error: "that no longer waits for an answer" } })), s1 = new NeedStore(gone);
  let reread = 0;
  s1.reread = () => { reread++; };
  await s1.press(q, act(q, "CSV"));
  assert.deepEqual([s1.of(q.id).gone, s1.of(q.id).why, reread], [true, null, 1]);
  assert.match(acting(q, s1), /<div class="need-say bad" role="alert">這張卡已經在別處處理掉了<\/div><\/article>$/);
  assert.equal(GONE, "這張卡已經在別處處理掉了");
  assert.deepEqual(pressable(acting(q, s1)), []);
  assert.equal(s1.press(q, act(q, "CSV")), undefined);
  assert.equal(gone.sent.length, 1);
  s1.seen([]);
  assert.equal(s1.of(q.id), UNTOUCHED);

  // Refused for another reason: said in Chinese with the office's words quoted, the box and its words as they were, and it can be pressed again.
  let status = 400;
  const no = win(() => (status === 200 ? { status } : { status, body: { error: "answer it in the agent's own terminal" } })), s2 = new NeedStore(no);
  s2.press(q, own); s2.keepDraft(q.id, "用 CSV");
  await s2.press(q, own);
  assert.deepEqual([s2.of(q.id).why, s2.of(q.id).open, s2.draft(q.id), s2.of(q.id).sending], ["辦公室沒有收下（answer it in the agent's own terminal）。可以再按一次。", { kind: "own", label: "用自己的話" }, "用 CSV", null]);
  assert.match(acting(q, s2), /<div class="need-say bad" role="alert">辦公室沒有收下（answer it in the agent&#x27;s own terminal）。可以再按一次。<\/div>/);
  status = 200;
  await s2.press(q, own);
  assert.deepEqual([no.sent.length, s2.of(q.id).why, s2.of(q.id).sent], [2, null, "用自己的話"]);
  assert.deepEqual([whyNotTaken(401, "sign in"), whyNotTaken(413, ""), whyNotTaken(500, ""), whyNotTaken(400, "x".repeat(900)).length],
    ["這個瀏覽器還沒有登入，所以沒有送出。到舊畫面登入後再按一次。", "太長了，辦公室沒有收下。寫短一點再送。", "辦公室沒有收下（回了 500）。可以再按一次。", 300 + "辦公室沒有收下（）。可以再按一次。".length]);

  // The hub not reached: said, nothing kept as sent. No answer in 20 s: it may have been taken, so the list is read again and nothing is sent by itself.
  const down = { fetch: async () => { throw new TypeError("fetch failed"); } }, s3 = new NeedStore(down);
  await s3.press(q, act(q, "CSV"));
  assert.deepEqual([s3.of(q.id).why, s3.of(q.id).sending, s3.of(q.id).sent], ["連不到 Atrium，沒有送出。連上後再按一次。", null, null]);
  const slow = { fetch: async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); } }, s4 = new NeedStore(slow);
  let again = 0;
  s4.reread = () => { again++; };
  await s4.press(q, act(q, "CSV"));
  assert.deepEqual([s4.of(q.id).why, again], ["Atrium 20 秒沒有回應，不確定有沒有收下。等清單更新：這張卡還在的話再按一次。", 1]);
});

test("a document: 打開文件 asks the office for its address and opens it in a tab of its own; not found, or no tab allowed, is said on the card", async () => {
  const doc = sample("doc");
  const w = win((path) => ({ status: 200, body: { url: "/doc/k1/atrium/glossary.html", comments: [] } })), store = new NeedStore(w);
  let reread = 0;
  store.reread = () => { reread++; };
  await store.openDoc(doc);
  assert.deepEqual([w.sent, w.tabs.map((t) => [t.location, t.closed]), reread, store.of(doc.id).why], [[{ path: "/api/docs/open?root=%2Fdocs&path=atrium%2Fglossary.html", body: undefined }], [["/doc/k1/atrium/glossary.html", false]], 1, null]);
  const lost = win(() => ({ status: 404, body: { error: "no such document: look again" } })), s2 = new NeedStore(lost);
  await s2.openDoc(doc);
  assert.deepEqual([s2.of(doc.id).why, lost.tabs.map((t) => t.closed), s2.of(doc.id).sending], ["辦公室找不到這份文件：可能被搬走或刪掉了。", [true], null]);
  // An address that is not a document's is not gone to.
  const odd = win(() => ({ status: 200, body: { url: "https://elsewhere.example/" } })), s3 = new NeedStore(odd);
  await s3.openDoc(doc);
  assert.deepEqual([odd.tabs.map((t) => [t.location, t.closed]), /^辦公室沒有收下/.test(s3.of(doc.id).why)], [[["about:blank", true]], true]);
  const blocked = win(); blocked.popups = false;
  const s4 = new NeedStore(blocked);
  await s4.openDoc(doc);
  assert.deepEqual([s4.of(doc.id).why, blocked.sent.length], ["瀏覽器沒有讓這一頁開新分頁。允許這個網站開新視窗後再按一次。", 0]);
});

test("the page has one store, and what is kept outlives the list: drawn again from another list, a card has its box, its words and its second press as they were", () => {
  const a = {}, b = {};
  assert.equal(storeOf(a), storeOf(a));
  assert.notEqual(storeOf(a), storeOf(b));
  const store = new NeedStore(win()), plan = sample("plan"), q = sample("question"), stuck = sample("stuck");
  store.press(plan, act(plan, "退回")); store.keepDraft(plan.id, "拆成兩個");
  store.press(stuck, act(stuck, "取消計畫"));
  const draw = (needs: object[]) => markup(html`<${Needs} office=${read(needs)} now=${NOW} store=${store} />`);
  const first = draw([plan, q, stuck]);
  // Another card changed, one was added, the order is another, and the clock moved: the two that were touched are as they were.
  const next = markup(html`<${Needs} office=${read([{ ...q, text: "換了一個問題？", options: ["A"] }, stuck, sample("held"), plan])} now=${NOW + 61_000} store=${store} />`);
  for (const page of [first, next]) {
    assert.match(page, /aria-label="退回的原因" placeholder="寫原因…"><\/textarea>/);
    assert.match(page, /確定取消計畫？/);
  }
  assert.deepEqual([store.draft(plan.id), store.of(plan.id).open, store.of(stuck.id).ask], ["拆成兩個", { kind: "reason", label: "退回" }, "取消計畫"]);
  // Read again without the plan: what was kept of it goes; the stuck plan's second press still waits.
  store.seen([q.id, stuck.id]);
  assert.deepEqual([store.draft(plan.id), store.of(plan.id), store.of(stuck.id).ask], ["", UNTOUCHED, "取消計畫"]);
  assert.match(draw([q, stuck]), /確定取消計畫？/);
});

// ---- what is half written outlives the page (sessionStorage) ----------------------------------

/** A browser's sessionStorage, of the test's own: what is kept, in a Map that outlives the window (a page loaded again has it). `room`: how many characters it takes in all. */
function kept(room = Infinity) {
  const map = new Map<string, string>();
  const size = (but?: string) => [...map].reduce((n, [k, v]) => n + (k === but ? 0 : k.length + v.length), 0);
  return {
    map,
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (size(k) + k.length + v.length > room) throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" }); map.set(k, v); },
    removeItem: (k: string) => void map.delete(k),
  };
}
/** A page: a window with that storage, and its store. Made again with the same storage, it is the page loaded again. */
const page = (storage: object, answer?: Parameters<typeof win>[0]) => { const w = Object.assign(win(answer), { sessionStorage: storage }); return { w, store: new NeedStore(w) }; };

test("what is half written on a card outlives the page: the words and the box they are in are there on a page loaded again, each card's its own (an id with a new line and slashes too); nothing else of a card is", () => {
  const storage = kept(), q = sample("question"), plan = sample("plan"), referral = sample("referral"), doc = sample("doc"), stuck = sample("stuck");
  assert.match(doc.id, /\n/); assert.match(doc.id, /\//);
  const a = page(storage).store;
  a.press(q, act(q, "用自己的話")); a.keepDraft(q.id, "兩種都要\n先 CSV");
  a.press(plan, act(plan, "退回")); a.keepDraft(plan.id, "拆成兩個");
  a.press(referral, act(referral, "不轉交")); a.keepDraft(referral.id, "鑰匙不外借");
  // (A card whose id holds a new line and slashes has no box of its own today: its words are kept by that id all the same.)
  a.keepDraft(doc.id, "第二節 <b>要改</b>");
  // A second press that waits is not kept: a page loaded again does not stand one press from cancelling a plan.
  a.press(stuck, act(stuck, "取消計畫"));
  assert.deepEqual([...storage.map.keys()].sort(), [q.id, plan.id, referral.id, doc.id].map((id) => `${DRAFT_KEY}${id}`).sort());
  assert.equal(DRAFT_KEY, "atrium.need.");
  // Loaded again: nothing was pressed on this page.
  const b = page(storage).store;
  assert.deepEqual([b.draft(q.id), b.of(q.id).open], ["兩種都要\n先 CSV", { kind: "own", label: "用自己的話", back: true }]);
  assert.deepEqual([b.draft(plan.id), b.of(plan.id).open], ["拆成兩個", { kind: "reason", label: "退回", back: true }]);
  assert.deepEqual([b.draft(referral.id), b.of(referral.id).open], ["鑰匙不外借", { kind: "reason", label: "不轉交", back: true }]);
  assert.deepEqual([b.draft(doc.id), b.of(doc.id)], ["第二節 <b>要改</b>", UNTOUCHED]);
  assert.deepEqual(b.of(stuck.id), UNTOUCHED);
  // Drawn: the box is open on each, as it was; the words are put in it when it appears (need-card.js Write), from draft().
  assert.match(acting(q, b), /<textarea class="need-box" rows="2" aria-label="用自己的話回答"/);
  assert.match(acting(plan, b), /aria-label="退回的原因" placeholder="寫原因…">/);
  assert.match(acting(referral, b), /aria-label="不轉交的原因" placeholder="寫原因…">/);
  assert.doesNotMatch(acting(stuck, b), /確定取消計畫？/);
  // The box closed with its words kept: on the page after, the words are there and the box is closed. Emptied and closed: nothing is left.
  b.cancel(plan.id);
  b.keepDraft(referral.id, ""); b.cancel(referral.id);
  const c = page(storage).store;
  assert.deepEqual([c.draft(plan.id), c.of(plan.id).open, c.draft(referral.id), c.of(referral.id)], ["拆成兩個", null, "", UNTOUCHED]);
  assert.equal(storage.map.has(`${DRAFT_KEY}${referral.id}`), false);
  // One card's words gone, the others' are as they were.
  c.keepDraft(q.id, "");
  c.cancel(q.id);
  assert.deepEqual([c.draft(q.id), c.draft(plan.id), c.draft(doc.id)], ["", "拆成兩個", "第二節 <b>要改</b>"]);
  assert.deepEqual([...storage.map.keys()].sort(), [plan.id, doc.id].map((id) => `${DRAFT_KEY}${id}`).sort());
  // What is under a conversation's box (say-store.js) and anything else kept there is not this store's: neither read nor taken away.
  storage.map.set("atrium.say.sora", "給 Sora 的話"); storage.map.set("other", "{}");
  const d = page(storage).store;
  d.seen([]);
  assert.deepEqual([storage.map.get("atrium.say.sora"), storage.map.get("other"), d.draft("sora")], ["給 Sora 的話", "{}", ""]);
});

test("what was kept goes with its card: once the office took the answer, and once a list that was read no longer has the card; a page loaded again has nothing of it. Before a list is read nothing is gone", async () => {
  const storage = kept(), q = sample("question"), plan = sample("plan"), referral = sample("referral");
  const a = page(storage);
  for (const [n, label, words] of [[q, "用自己的話", "兩種都要"], [plan, "退回", "拆成兩個"], [referral, "不轉交", "鑰匙不外借"]] as const) { a.store.press(n, act(n, label)); a.store.keepDraft(n.id, words); }
  // Sent and taken: the question's is gone, the two others are there.
  await a.store.press(q, act(q, "用自己的話"));
  assert.deepEqual(a.w.sent, [{ path: "/api/needs/answer", body: { id: q.id, text: "兩種都要" } }]);
  assert.deepEqual([...storage.map.keys()].sort(), [plan.id, referral.id].map((id) => `${DRAFT_KEY}${id}`).sort());
  // The page loaded again, the list not read yet: nothing is taken for gone. (needs.js tells the store what the list has only once the office answered.)
  const b = page(storage);
  assert.equal(markup(html`<${Needs} office=${{ ...read([]), lastOk: 0 }} now=${NOW} store=${b.store} />`), "");
  assert.deepEqual([b.store.draft(plan.id), b.store.draft(referral.id), b.store.draft(q.id)], ["拆成兩個", "鑰匙不外借", ""]);
  // Read: the plan was dealt with elsewhere, the hand-over still waits.
  b.store.seen([referral.id]);
  assert.deepEqual([b.store.draft(plan.id), b.store.of(plan.id), b.store.draft(referral.id)], ["", UNTOUCHED, "鑰匙不外借"]);
  assert.deepEqual([...storage.map.keys()], [`${DRAFT_KEY}${referral.id}`]);
  const c = page(storage);
  assert.deepEqual([c.store.draft(plan.id), c.store.of(plan.id), c.store.draft(q.id), c.store.of(q.id)], ["", UNTOUCHED, "", UNTOUCHED]);
  // Not taken by the office: the words and the box stay, here and on a page loaded again.
  const no = page(storage, () => ({ status: 500, body: { error: "boom" } }));
  await no.store.press(referral, act(referral, "不轉交"));
  assert.equal(no.w.sent.length, 1);
  assert.match(no.store.of(referral.id).why!, /辦公室沒有收下/);
  assert.deepEqual([page(storage).store.draft(referral.id), page(storage).store.of(referral.id).open], ["鑰匙不外借", { kind: "reason", label: "不轉交", back: true }]);
  // Dealt with elsewhere at the press: said on the card; gone from what is kept once the list is read without it.
  const gone = page(storage, () => ({ status: 400, body: { error: "that no longer waits for an answer" } }));
  await gone.store.press(referral, act(referral, "不轉交"));
  assert.equal(gone.store.of(referral.id).gone, true);
  gone.store.seen([]);
  assert.equal(storage.map.size, 0);
});

test("a browser that keeps nothing, has no room, or kept something that cannot be read: nothing is thrown, the words stay on this page; a megabyte with no space in it is kept and read back well within a second", async () => {
  const q = sample("question"), plan = sample("plan"), own = act(q, "用自己的話");
  // No storage at all, and one that throws at everything.
  const no = () => { throw new Error("denied"); };
  for (const storage of [undefined, { get length(): number { return no(); }, key: no, getItem: no, setItem: no, removeItem: no }]) {
    const { store, w } = page(storage as object);
    store.press(q, own); store.keepDraft(q.id, "還是留得住");
    assert.deepEqual([store.draft(q.id), store.of(q.id).open], ["還是留得住", { kind: "own", label: "用自己的話" }]);
    await store.press(q, own);
    assert.deepEqual([w.sent.length, store.draft(q.id)], [1, ""]);
    store.seen([]);
  }
  // No room for the words: they stay here, and what was kept of the card before does not come back as if it were the last.
  const small = kept(200), a = page(small).store;
  a.press(q, own); a.keepDraft(q.id, "短的");
  assert.equal(JSON.parse(small.map.get(`${DRAFT_KEY}${q.id}`)!).text, "短的");
  a.keepDraft(q.id, "長".repeat(500));
  assert.deepEqual([a.draft(q.id).length, small.map.has(`${DRAFT_KEY}${q.id}`)], [500, false]);
  assert.deepEqual(page(small).store.of(q.id), UNTOUCHED);
  // Kept by something else under this name, or broken: read as nothing.
  const odd = kept();
  for (const [id, value] of [["a", "not json"], ["b", "null"], ["c", "[1,2]"], ["d", JSON.stringify({ text: 5, open: { kind: "own", label: 7 } })], ["e", JSON.stringify({ text: "有字", open: { kind: "script", label: "x" } })], ["f", JSON.stringify({ text: "", open: { kind: "own", label: "x".repeat(41) } })]]) odd.map.set(`${DRAFT_KEY}${id}`, value);
  const o = page(odd).store;
  assert.deepEqual(["a", "b", "c", "d", "e", "f"].map((id) => [o.draft(id), o.of(id).open]), [["", null], ["", null], ["", null], ["", null], ["有字", null], ["", null]]);
  // A megabyte with no space in it: every letter kept, another card answered meanwhile, read back on the page after; too long to send, and said so.
  const storage = kept(), big = "x".repeat(1 << 20), first = page(storage);
  let at = performance.now();
  first.store.press(q, own);
  for (let i = 0; i < 20; i++) first.store.keepDraft(q.id, big.slice(0, big.length - 19 + i));
  await first.store.press(plan, act(plan, "核准"));
  assert.ok(performance.now() - at < 1000, `${Math.round(performance.now() - at)} ms to keep a megabyte twenty times`);
  assert.deepEqual(first.w.sent, [{ path: "/api/needs/answer", body: { id: plan.id, text: "approve" } }]);
  at = performance.now();
  const again = page(storage).store;
  assert.ok(again.draft(q.id) === big && performance.now() - at < 1000, `${Math.round(performance.now() - at)} ms to read it back`);
  again.press(q, own);
  assert.match(again.of(q.id).note!, /^太長了：最多 20,000 字，現在有 1,048,576 字。$/);
  assert.equal(again.draft(q.id).length, 1 << 20, "nothing of the user's words is cut where they are kept");
});

// ---- a card's own address, and a person's cards from their panel ------------------------------

test("a card's address: #needs/ and its id, there and back for every look (a new line and slashes in a branch's and a document's); what names no card, and what cannot be read", () => {
  for (const [shape, n] of SAMPLES) {
    const link = linkOf(n.id)!;
    assert.match(link, /^#needs\/[^\s/#?]+$/, `${shape}: one piece, nothing of it read as a path`);
    assert.equal(link, `#needs/${encodeURIComponent(n.id)}`, shape);
    // As the browser gives it back: with # (location.hash) and without (what the page hands on).
    assert.deepEqual([idOf(link), idOf(link.slice(1)), namesCard(link), namesCard(link.slice(1))], [n.id, n.id, true, true], shape);
    assert.equal(idOf(new URL(`http://x/app2${link}`).hash), n.id, `${shape}: through an address`);
  }
  assert.equal(linkOf(BRANCH), "#needs/branch%3A%2Fwork%2Fshop%0Aatrium%2Fdesk-sora-11112222");
  assert.equal(linkOf(sample("doc").id), "#needs/doc%3A%2Fdocs%0Aatrium%2Fglossary.html");
  // The tab alone names no card; something after it does, readable or not.
  for (const h of ["", "#", "needs", "#needs", "#needs/", "needs/", "#board", "#plan/needs/1", "needsx/1"]) assert.deepEqual([namesCard(h), idOf(h)], [false, null], JSON.stringify(h));
  for (const h of ["#needs/%", "needs/%E0%A4%A", "#needs/%C3%28"]) assert.deepEqual([namesCard(h), idOf(h)], [true, null], h);
  const big = "#needs/" + "%".repeat(1 << 20), began = performance.now();
  assert.deepEqual([namesCard(big), idOf(big), namesCard("needs/" + "x".repeat(1 << 20))], [true, null, true]);
  assert.ok(performance.now() - began < 200, "a megabyte is read at once");
});

test("drawn: the card the address names is marked (aria-current) with all its words shown, and no other; one that is not in the list is said so above it, with the way to all of them, only once the list was read", () => {
  const cards = SAMPLES.map(([, n]) => n), at = (hash: string, needs: object[] = cards, more: object = {}) => markup(html`<${Needs} office=${read(needs, more)} now=${NOW} hash=${hash} />`);
  const gone = `<div class="needs-gone" role="status"><span>${NOT_HERE}</span><a class="btn" href="#needs">${ALL}</a></div>`;
  assert.deepEqual([NOT_HERE, ALL], ["這張卡已經不在待辦裡：處理過了，或事情已經往下走了。", "看全部待辦"]);
  for (const [shape, n] of SAMPLES) {
    // (Several looks of the samples are one card at different moments, with one id: the list has each id once, as the office's does.)
    const page = at(linkOf(n.id)!.slice(1), [...cards.filter((c) => c.id !== n.id), n]);
    assert.equal(page.match(/aria-current="true"/g)?.length, 1, shape);
    assert.ok(page.includes(`<article class="need ${decides(n) ? "n-decide" : "n-tell"} current" aria-label="${esc(titleOf(n, NOW))}" aria-current="true">`), shape);
    assert.ok(!page.includes("needs-gone"), shape);
  }
  // Its words whole: a long one is folded everywhere else, and open (with 收起) where the address names it.
  const long = need("question:long", "question", { title: "Kai 提問", text: Array.from({ length: 9 }, (_, i) => `第 ${i + 1} 行`).join("\n") });
  assert.match(at("needs", [long]), /aria-expanded="false"[^>]*>看全部</);
  assert.doesNotMatch(at("needs", [long]), /第 9 行|aria-current|needs-gone/);
  assert.match(at("needs/question%3Along", [long]), /第 9 行<\/div><button type="button" class="btn sm need-more" aria-expanded="true">收起</);
  // Not in the list: dealt with, never there, an address that cannot be read, a megabyte of one. The list is still all there under it.
  for (const hash of ["needs/question%3Agone", "needs/nothing", "needs/%", "needs/%E0%A4%A", "needs/" + "%41".repeat(350_000)]) {
    const page = at(hash);
    assert.ok(page.startsWith(`<div class="needs">${gone}<section class="needs-sec" aria-label="要你決定">`), hash.slice(0, 30));
    assert.deepEqual([page.match(/<article /g)?.length, page.match(/aria-current/g)], [25, null], hash.slice(0, 30));
  }
  // Nothing waits at all: said, and that nothing does. Before the office has answered: nothing is said, as without an address.
  assert.equal(at("needs/question%3Agone", []), `${gone}<div class="empty needs-none"><b>沒有要你決定的事</b></div>`);
  assert.equal(at("needs/question%3Agone", [], { lastOk: 0 }), "");
  assert.doesNotMatch(at("needs/question%3Agone", cards, { lastOk: 0 }), /needs-gone/);
  for (const hash of ["", "needs", "needs/", "board", "plan/1"]) assert.ok(!at(hash).includes("needs-gone"), hash);
});

test("in the frame: the address reaches 待辦 where it is at that width (the right column, wide; its tab on a phone)", () => {
  const two = { page: "old", why: null, asking: false, busy: null, cannot: null }, on = {}, n = sample("doc"), hash = linkOf(n.id)!.slice(1);
  const shell = (props: object) => markup(html`<${Shell} tab="needs" at=${hash} office=${read(SAMPLES.map(([, x]) => x))} now=${NOW} two=${two} on=${on} views=${VIEWS} ...${props} />`);
  for (const [what, page] of [["wide", shell({ wide: true, phone: false })], ["a phone", shell({ wide: false, phone: true })]]) {
    assert.equal(page.match(/aria-current="true"/g)?.filter(Boolean).length && page.match(/class="need n-decide current" aria-label="Iris 請你看文件：glossary.html" aria-current="true"/g)?.length, 1, what);
  }
  assert.match(shell({ wide: true, phone: false, at: "needs/nothing" }), /這張卡已經不在待辦裡/);
});

test("a person's cards: who waits in their terminal, whose work is held back, who asked; drawn above their conversation as a row of links to the cards, and not at all for someone with none", () => {
  const kai = { id: "e-kai", name: "Kai", platform: "claude" }, sora = { id: "e-sora", name: "Sora", platform: "claude" }, iris = { id: "e-iris", name: "Iris", platform: "claude" };
  const cards = SAMPLES.map(([, n]) => n), questions = [{ id: "c4a81f06", employeeId: "e-kai", text: "清單要用哪一種格式？" }, { id: "other", employeeId: "e-sora", text: "不在待辦裡的" }];
  const ids = (who: string, qs: unknown = questions) => needsOf(who, cards, qs).map((n: Need) => n.id);
  // Kai: both waiting cards and the question he asked. Sora: the work held back (not the branch that is hers by name only). Iris: none (a document she shared is no card of hers).
  assert.deepEqual(ids("e-kai"), [sample("question").id, sample("waiting-choice").id, sample("waiting-terminal").id]);
  assert.deepEqual(ids("e-sora"), [sample("held").id]);
  assert.deepEqual([ids("e-iris"), ids(""), ids("e"), ids("kai")], [[], [], [], []]);
  // Without the office's state the question is nobody's: not guessed from the name in its title.
  assert.deepEqual([ids("e-kai", null).length, ids("e-kai", "x").length, ids("e-kai", [null, 5, {}]).length], [2, 2, 2]);
  assert.deepEqual([needsOf("e-kai", null, questions), needsOf("e-kai", [null, 5, "x", { id: 7, kind: "waiting" }], questions)], [[], []]);

  const office = read(cards, { state: { questions } }), draw = (person: object, waits: object[]) => markup(html`<${TalkView} person=${person} talk=${{ ...NO_TALK, source: "claude", items: [] }} waits=${waits} />`);
  const rows = waitsOf(kai, office, NOW);
  assert.deepEqual(rows.map((w: { title: string; href: string }) => [w.title, w.href]), [
    ["Offy 問你：清單要用哪一種格式？", "#needs/question%3Ac4a81f06"],
    [titleOf(sample("waiting-choice"), NOW), linkOf(sample("waiting-choice").id)],
    ["Kai 在終端機等你 5 分鐘了", linkOf(sample("waiting-terminal").id)],
  ]);
  const page = draw(kai, rows);
  assert.ok(page.startsWith(`<nav class="talk-needs" aria-label="Kai 有 3 件事等你"><b>Kai 有 3 件事等你</b><a href="#needs/question%3Ac4a81f06">Offy 問你：清單要用哪一種格式？</a>`), page.slice(0, 300));
  assert.equal(page.match(/<a href="#needs\//g)?.length, 3);
  // The cards themselves are not drawn again in the panel.
  assert.doesNotMatch(page, /<article class="need|need-acts/);
  assert.match(draw(sora, waitsOf(sora, office, NOW)), /^<nav class="talk-needs" aria-label="Sora 有 1 件事等你"><b>Sora 有 1 件事等你<\/b><a href="#needs\/held%3Ae-sora%3At1%3Aoffice">Sora 的工作還沒開始：同時最多 6 位在工作<\/a><\/nav><div class="talk-box">/);
  assert.deepEqual([waitsOf(iris, office, NOW), waitsOf(kai, null, NOW), waitsOf(null, office, NOW)], [[], [], []]);
  assert.match(draw(iris, waitsOf(iris, office, NOW)), /^<div class="talk-box">/);
});

// ---- a plan to approve: another gate, no gate, and every item before it is approved -----------

/** A plan of `n` items as the hub writes its card (planCard), in Chinese or English: each item with whom it is for, what is accepted and the command run on it. */
const planOf = (n: number, zh = true, more: object = {}) => {
  const items = Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, title: `第 ${i + 1} 件：盤點 <b>貨架</b>`, to: i % 2 ? "Bo" : "Ada", kind: i === n - 1 ? "check" : "work", status: "pending", dependsOn: i ? [`t${i}`] : [], accept: [`第 ${i + 1} 件做完了`], verify: `test -f shelf-${i + 1}.txt` }));
  const plan = { ...PLAN, id: "p12", title: "十二件事", status: "proposed", gate: "npm test", items, ...more } as unknown as Plan;
  return need("plan:9c3a1feb-aaaa-4bbb-8ccc-0123456789ab", "plan", { title: `${zh ? "核准計畫：" : "Approve plan: "}十二件事`, text: planCard(plan, (to) => to, zh), options: ["approve", "reject"] });
};

test("a plan's items are counted in its words, as the hub writes them: 12 of 12, in either language, a check among them; not when the hub cut the words short, nor when there is nothing to count", () => {
  for (const zh of [true, false]) {
    for (const n of [1, 2, 12]) assert.equal(itemsOf(planOf(n, zh)), n, `${n} ${zh}`);
    assert.equal(planCut(planOf(12, zh)), false);
  }
  // A line of an item's own that looks like the beginning of an item is not one: what is accepted and the command are set in from the margin.
  assert.equal(itemsOf(planOf(3, true, { items: [{ id: "a", title: "x", to: "Ada", kind: "work", status: "pending", dependsOn: [], accept: ["• b → Bo: 假的"], verify: "echo '• c → d: 假的'" }] })), 1);
  // Cut short by the hub (its cards are at most 3,900 characters): not counted, and said to be cut.
  const long = planOf(80);
  assert.ok(long.text!.endsWith("\n… (cut)"), long.text!.slice(-30));
  assert.deepEqual([planCut(long), itemsOf(long)], [true, null]);
  // Nothing to count, another kind, nothing at all.
  for (const n of [need("plan:p1", "plan", { text: "沒有項目的字" }), need("plan:p1", "plan", {}), { ...planOf(3), kind: "land" }, null, undefined, 7, {}]) assert.equal(itemsOf(n as never), null);
  assert.equal(planPageOf(planOf(1)), "/review/9c3a1feb-aaaa-4bbb-8ccc-0123456789ab");
  for (const id of ["plan:", "plan:a/b", "plan:a\nb", "land:p1", "plan:<x>", `plan:${"a".repeat(200)}`, "", 7]) assert.equal(planPageOf({ kind: "plan", id } as never), null, String(id));
  // A megabyte of words: counted at once.
  const from = performance.now();
  assert.equal(itemsOf(need("plan:p1", "plan", { text: "• a → b: x\n".repeat(1 << 17) })), 1 << 17);
  assert.ok(performance.now() - from < 500);
});

test("a plan of 12 items: unfolded, every item is in the card's words with whom it is for, what is accepted and its command, and the gate as it is now; beside 核准 it says 共 12 個項目; one the hub cut short says so and where it is read whole, and has no number", () => {
  const n = planOf(12), store = new NeedStore(win());
  const open = markup(html`<${NeedCard} need=${n} now=${NOW} store=${store} s=${store.of(n.id)} current=${true} />`), folded = acting(n, store);
  // Folded: its beginning and 看全部. Unfolded: all of it, as text.
  assert.match(folded, /aria-expanded="false">看全部<\/button>/);
  const words = /<div class="need-text">([\s\S]*?)<\/div>/.exec(open)![1];
  for (let i = 1; i <= 12; i++) {
    assert.ok(words.includes(esc(`• t${i}${i === 12 ? " [驗收]" : ""} → ${i % 2 ? "Ada" : "Bo"}: 第 ${i} 件：盤點 <b>貨架</b>`)), `item ${i}`);
    assert.ok(words.includes(esc(`    ✓ 第 ${i} 件做完了\n    $ test -f shelf-${i}.txt`)), `item ${i}: what is accepted and its command`);
  }
  assert.ok(words.endsWith("關卡（辦公室用你的權限對整體結果執行）：npm test"), words.slice(-80));
  assert.doesNotMatch(words, /<b>|回答 "approve"/);
  // The number, right above the row that begins with 核准, folded or not.
  for (const page of [open, folded]) assert.match(page, /<p class="need-how need-count">共 12 個項目<\/p><div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">核准<\/button>/);
  assert.match(acting(planOf(1), store), /共 1 個項目/);
  // No gate: said in the words; the number all the same.
  const none = markup(html`<${NeedCard} need=${planOf(2, true, { gate: undefined })} now=${NOW} store=${store} current=${true} />`);
  assert.match(none, /沒有關卡指令：結果只憑同事自己的回報和上面的指令。<\/div>/);
  // Cut short by the hub: no number that would be wrong; said, with the plan's own page, in a tab of its own.
  const cut = acting(planOf(80), store);
  assert.doesNotMatch(cut, /need-count|個項目<\/p>/);
  assert.match(cut, /<p class="need-how" role="note">這份計畫太長，卡上放不下全部的項目和關卡。核准前先看完整的計畫。<a href="\/review\/9c3a1feb-aaaa-4bbb-8ccc-0123456789ab" target="_blank" rel="noopener">看完整的計畫<\/a><\/p><div class="need-acts"/);
  // Only read (no store): no number and no button, as before.
  assert.doesNotMatch(markup(html`<${NeedCard} need=${n} now=${NOW} />`), /need-count|need-acts/);
});

test("a plan whose card comes with the number of its items and its gate (the office's own, beside the words): 80 items cut short say 共 80 個項目 and the gate, with where it is read whole; 12 are as they were; without the two the card is as before", () => {
  const store = new NeedStore(win());
  const with_ = (n: number, more: object = {}) => ({ ...planOf(n), items: n, gate: "npm test", ...more });
  // 80, cut: the number and the gate are on the card, and the page of the whole plan is still linked. The note no longer says the gate is missing.
  const long = with_(80);
  assert.deepEqual([planCut(long), planCounted(long), itemsOf(long), planGateOf(long)], [true, true, 80, "npm test"]);
  assert.match(acting(long, store), /<p class="need-how" role="note">這份計畫太長，卡上放不下全部的項目。核准前先看完整的計畫。<a href="\/review\/9c3a1feb-aaaa-4bbb-8ccc-0123456789ab" target="_blank" rel="noopener">看完整的計畫<\/a><\/p><p class="need-how need-count">共 80 個項目<\/p><p class="need-how need-gate">關卡：npm test<\/p><div class="need-acts"/);
  // 80, cut, no gate: said so (the office gives the number always, the gate when there is one).
  assert.match(acting(with_(80, { gate: undefined }), store), /<p class="need-how need-count">共 80 個項目<\/p><p class="need-how need-gate">沒有關卡指令<\/p><div class="need-acts"/);
  // A gate of many lines, or with markup in it: one line, as text, at most 300 characters.
  assert.match(acting(with_(80, { gate: "npm test &&\n  <b>make</b> check" }), store), /<p class="need-how need-gate">關卡：npm test &amp;&amp; &lt;b&gt;make&lt;\/b&gt; check<\/p>/);
  assert.equal(planGateOf(with_(80, { gate: "x".repeat(5000) }))!.length, 300);
  // 12, not cut: exactly the card of before (the gate is the last line of its words; it is not said twice).
  assert.equal(acting(with_(12), store), acting(planOf(12), store));
  assert.doesNotMatch(acting(with_(12), store), /need-gate|卡上放不下/);
  // The office's number is the one shown, also where the words could be counted.
  assert.equal(itemsOf({ ...planOf(12), items: 13 }), 13);
  // Without the two (an office not started again yet): as before, for the long one and the short one.
  assert.deepEqual([planCounted(planOf(80)), itemsOf(planOf(80)), planGateOf(planOf(80)), itemsOf(planOf(12))], [false, null, null, 12]);
  assert.match(acting(planOf(80), store), /這份計畫太長，卡上放不下全部的項目和關卡。核准前先看完整的計畫。/);
  assert.doesNotMatch(acting(planOf(80), store), /need-count|need-gate/);
  // A number or a gate that is none: not taken (the words are counted, or nothing is said). Another kind of card has neither.
  for (const items of [0, -1, 1.5, "80", null, NaN, Infinity, {}]) assert.deepEqual([planCounted({ ...planOf(80), items } as never), itemsOf({ ...planOf(80), items } as never)], [false, null], String(items));
  for (const gate of ["", "  ", 7, null, {}, ["npm test"]]) assert.equal(planGateOf({ ...planOf(80), items: 80, gate } as never), null, String(gate));
  assert.deepEqual([planCounted({ ...long, kind: "land" }), planGateOf({ ...long, kind: "land" })], [false, null]);
});

test("換關卡: opens a box named 核准後要跑的關卡指令, with what sending does said beside it; nothing is sent empty; what is sent is gate: and the command as written (quotes, angle brackets, new lines), once, and the hub reads it as approved with that gate; one too long is said to be; none is not taken for a command", async () => {
  const w = win(), store = new NeedStore(w), n = planOf(12), gate = () => act(n, "換關卡");
  assert.deepEqual(gate(), { label: "換關卡", send: "gate: ", dismiss: false, danger: false, reason: false, own: false, twice: false, gate: true });
  assert.equal(store.press(n, gate()), undefined);
  assert.deepEqual([store.of(n.id).open, store.of(n.id).note, w.sent.length], [{ kind: "gate", label: "換關卡" }, null, 0]);
  const opened = acting(n, store);
  assert.match(opened, /<textarea class="need-box" rows="2" aria-label="核准後要跑的關卡指令" placeholder="例如 npm test"><\/textarea><p class="need-how" role="note">送出就是核准這份計畫，並改用這個關卡。<\/p><div class="need-acts" role="group" aria-label="這張卡可以做的事">/);
  assert.deepEqual(pressable(opened), ["核准", "退回", "送出", "不用關卡", "略過", "取消"]);
  assert.match(opened, /<button type="button" class="btn primary" aria-expanded="true">送出<\/button>/);
  // Empty, or only spaces: not sent, and said.
  for (const text of ["", "   \n\t "]) {
    store.keepDraft(n.id, text, "gate");
    assert.equal(store.press(n, gate()), undefined);
    assert.deepEqual([store.of(n.id).note, w.sent.length], ["還沒有寫指令", 0]);
  }
  assert.match(acting(n, store), /<div class="need-say bad" role="alert">還沒有寫指令<\/div>/);
  // What the hub would read as no gate at all is not sent as a command: that has a button of its own, asked once more.
  for (const text of ["none", " NONE ", "無", "不要"]) {
    store.keepDraft(n.id, text, "gate");
    assert.equal(store.press(n, gate()), undefined);
    assert.deepEqual([store.of(n.id).note, w.sent.length], ["這樣寫辦公室會當成不要關卡。不要關卡請按「不用關卡」。", 0], text);
    assert.deepEqual(readPlanAnswer(`gate: ${text}`), { approved: true, gate: "" }, "which is how the hub reads it");
  }
  // Too long (a megabyte): said, at once, nothing sent.
  const from = performance.now();
  store.keepDraft(n.id, "x".repeat(1 << 20), "gate");
  assert.equal(store.press(n, gate()), undefined);
  assert.deepEqual([store.of(n.id).note, w.sent.length], ["太長了：最多 20,000 字，現在有 1,048,576 字。", 0]);
  assert.ok(performance.now() - from < 500);
  // As written: quotes, angle brackets, new lines. Sent once, whatever is pressed while it is on its way.
  const ODD = `npm test -- --grep "it's <b>all</b>" &&\n  echo '完成' > /dev/null`;
  store.keepDraft(n.id, `  ${ODD}\n`, "gate");
  const going = store.press(n, gate());
  for (const label of ["換關卡", "核准", "不用關卡", "略過"]) assert.equal(store.press(n, act(n, label)), undefined);
  await going;
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: `gate: ${ODD}` } }]);
  assert.deepEqual(readPlanAnswer(w.sent[0].body.text), { approved: true, gate: ODD }, "the hub: approved, with this gate, to the letter");
  assert.deepEqual([store.draft(n.id, "gate"), store.of(n.id).open, store.of(n.id).sent], ["", null, "換關卡"]);
  // A reason half written is never sent as a command, nor a command as a reason: each box has its own words.
  const w2 = win(), s2 = new NeedStore(w2);
  s2.press(n, act(n, "退回")); s2.keepDraft(n.id, "拆成兩份", "reason");
  s2.press(n, gate());
  assert.deepEqual([s2.draft(n.id, "gate"), s2.draft(n.id), s2.of(n.id).open], ["", "拆成兩份", { kind: "gate", label: "換關卡" }]);
  assert.equal(s2.press(n, gate()), undefined);
  assert.deepEqual([s2.of(n.id).note, w2.sent.length], ["還沒有寫指令", 0]);
  s2.keepDraft(n.id, "npm test", "gate");
  s2.press(n, act(n, "退回"));
  await s2.press(n, act(n, "退回"));
  assert.deepEqual(w2.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "reject: 拆成兩份" } }]);
  // What the office does not take stays said, and the command stays written.
  const w3 = win(() => ({ status: 400, body: { error: "gate too long" } })), s3 = new NeedStore(w3);
  s3.press(n, gate()); s3.keepDraft(n.id, "npm test", "gate");
  await s3.press(n, gate());
  assert.deepEqual([s3.draft(n.id, "gate"), s3.of(n.id).open, !!s3.of(n.id).why], ["npm test", { kind: "gate", label: "換關卡" }, true]);
});

test("不用關卡: the first press asks 確定核准而且不跑關卡？; taken back, nothing is sent; the second press sends gate: none, once, which the hub reads as approved with no gate", async () => {
  const w = win(), store = new NeedStore(w), n = planOf(2), none = () => act(n, "不用關卡");
  assert.deepEqual(none(), { label: "不用關卡", send: "gate: none", dismiss: false, danger: false, reason: false, own: false, twice: true, sure: "確定核准而且不跑關卡？" });
  assert.equal(store.press(n, none()), undefined);
  assert.deepEqual([store.of(n.id).ask, w.sent.length], ["不用關卡", 0]);
  assert.deepEqual(pressable(acting(n, store)), ["核准", "退回", "換關卡", "確定核准而且不跑關卡？", "略過", "先不要"]);
  store.cancel(n.id);
  assert.deepEqual([pressable(acting(n, store)), w.sent.length], [["核准", "退回", "換關卡", "不用關卡", "略過"], 0]);
  // With the command's box open and a command half written: asked all the same, and the command is not what is sent.
  store.press(n, act(n, "換關卡")); store.keepDraft(n.id, "npm test", "gate");
  assert.equal(store.press(n, none()), undefined);
  assert.equal(w.sent.length, 0);
  const going = store.press(n, none());
  assert.equal(store.press(n, none()), undefined);
  await going;
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "gate: none" } }]);
  assert.deepEqual(readPlanAnswer("gate: none"), { approved: true, gate: "" });
});

test("a gate command half written outlives the page: it is there on a page loaded again, in its own box and open, beside a reason half written on the same card; sent or the card gone, nothing is left", async () => {
  const storage = kept(), n = planOf(2), other = sample("plan");
  const a = page(storage).store;
  a.press(n, act(n, "退回")); a.keepDraft(n.id, "拆成兩份", "reason");
  a.press(n, act(n, "換關卡")); a.keepDraft(n.id, `npm test -- "<b>"\n&& echo ok`, "gate");
  a.press(other, act(other, "換關卡")); a.keepDraft(other.id, "make check", "gate"); a.cancel(other.id);
  assert.deepEqual(JSON.parse(storage.map.get(`${DRAFT_KEY}${n.id}`)!), { text: "拆成兩份", open: { kind: "gate", label: "換關卡" }, gate: `npm test -- "<b>"\n&& echo ok` });
  assert.deepEqual(JSON.parse(storage.map.get(`${DRAFT_KEY}${other.id}`)!), { text: "", open: null, gate: "make check" });
  // Loaded again.
  const b = page(storage);
  assert.deepEqual([b.store.draft(n.id, "gate"), b.store.draft(n.id), b.store.of(n.id).open], [`npm test -- "<b>"\n&& echo ok`, "拆成兩份", { kind: "gate", label: "換關卡", back: true }]);
  assert.deepEqual([b.store.draft(other.id, "gate"), b.store.of(other.id)], ["make check", UNTOUCHED]);
  assert.match(acting(n, b.store), /aria-label="核准後要跑的關卡指令" placeholder="例如 npm test"><\/textarea><p class="need-how" role="note">送出就是核准這份計畫，並改用這個關卡。<\/p>/);
  // Sent and taken: nothing of the card is left. A card that is no longer in the list: nothing of it either.
  await b.store.press(n, act(n, "換關卡"));
  assert.deepEqual(b.w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: `gate: npm test -- "<b>"\n&& echo ok` } }]);
  assert.equal(storage.map.has(`${DRAFT_KEY}${n.id}`), false);
  b.store.seen([]);
  assert.deepEqual([...storage.map.keys()], []);
  // What is kept there by something else under a card's name is nothing: no box of a kind a card has not.
  storage.map.set(`${DRAFT_KEY}${n.id}`, JSON.stringify({ text: 7, gate: { a: 1 }, open: { kind: "gate", label: "x".repeat(41) } }));
  const c = page(storage).store;
  assert.deepEqual([c.draft(n.id, "gate"), c.draft(n.id), c.of(n.id)], ["", "", UNTOUCHED]);
});
