// How the new page reads one thing that waits on the user (src/hub/web/need-model.js): which of its 23 looks it has,
// whether it is the user's to decide (the same as the hub's own decides(), held together here), its title in the page's
// words, the office's words without the sentences on what to answer where only text goes, its buttons, its address.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { conflictPlanCard, emptyLandCard, heldCard, landCard, needs, outdatedLandCard, planCard, prCard, resolvingPlanCard, stuckCard, type Need } from "../src/hub/needs.ts";
import { decides as hubDecides } from "../src/hub/waiting.ts";
import type { AgentAdapter, AgentEvent, Plan, Platform } from "../src/core/types.ts";
// @ts-ignore a page module, plain JavaScript
import { DECIDE, FIRST_MAX, OPTION_MAX, REJECT, SHAPES, TELL, TITLE_MAX, actionsOf, decides, gated, idOf, line, linkOf, shapeOf, textOf, titleOf } from "../src/hub/web/need-model.js";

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
  ["stuck", need(`stuck:${P}:1797895810000`, "stuck", { title: "卡住：盤點", options: ["rerun gate", "cancel plan"] }), "Stuck: 盤點", "計畫卡住：盤點"],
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
  ["branch-judging", need(BRANCH, "branch", { title: "團隊判斷中：Sora 的工作" }), "Being judged: Sora's work", "團隊正在判斷 Sora 的工作"],
  ["branch-verifying", need(BRANCH, "branch", { title: "驗證中：Sora 的工作：盤點腳本", options: ["land anyway", "judge"] }), "Being verified: Sora's work: 盤點腳本", "辦公室正在驗證 Sora 的工作：盤點腳本"],
  ["held", need("held:e-sora:t1:office", "held", { title: "Sora 的工作沒有開始", text: heldCard("Sora", "claude", "數箱子", { why: "office", limit: 6 } as never, 31, true) }), "Sora's work has not started", "Sora 的工作還沒開始：同時最多 6 位在工作"],
];
/** The same card as an office set to English gives it: its title, and the English words of the kinds whose words a title is read from. */
const inEnglish = ([, n, title]: [string, Need, string, string]): Need => ({
  ...n, title,
  ...(n.kind === "setup" ? { text: "Kai manages Shop, but the office has no projects: …" } : {}),
  ...(n.kind === "doc" ? { text: "Iris asks you to look at this document.\n名詞表" } : {}),
  ...(n.kind === "held" ? { text: heldCard("Sora", "claude", "數箱子", { why: "office", limit: 6 } as never, 31) } : {}),
});

test("23 looks, a sample of each: the look is told, and whether it is the user's to decide is what the hub's own decides() says, card by card", () => {
  assert.equal(SHAPES.length, 23);
  assert.deepEqual([DECIDE.length, TELL.length, new Set(SHAPES).size], [17, 6, 23]);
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
  const is = Object.fromEntries(SAMPLES.map(([shape, n]) => [shape, gated(n)]));
  assert.deepEqual(Object.keys(is).filter((s) => is[s]), ["land-ready", "land-outdated", "land-clash", "pr-ready", "pr-stuck", "refused", "branch-ready", "branch-failed", "branch-clash"]);
  for (const [, n] of SAMPLES) if (gated(n)) assert.deepEqual(actionsOf(n), [], `${n.title}: no button here yet`);
});

test("titles: each look's title in the page's words, from the office's title in either language; one that is not known stays the office's", () => {
  for (const sample of SAMPLES) {
    const [shape, n, , title] = sample;
    assert.equal(titleOf(n, NOW), title, shape);
    assert.equal(titleOf(inEnglish(sample), NOW), title, `${shape}, from English`);
  }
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
    const stuck = stuckCard(GATED, zh), stuckNoGate = stuckCard(PLAN, zh), ready = prCard(WITH_PR(), true, zh), prStuck = prCard(WITH_PR("CI is red."), false, zh);
    const clash = conflictPlanCard(PLAN, CLASH, zh), outdated = outdatedLandCard(PLAN, zh ? "分支在關卡通過後又動過。" : "the branch moved after its gate passed.", zh);
    const land = landCard(PLAN, false, zh), landPr = landCard(PLAN, true, zh), empty = emptyLandCard(PLAN, zh ? "沒有改動。" : "nothing changed.", zh), resolving = resolvingPlanCard(PLAN, "Ada", CLASH, zh);
    const cards: [string, Need, string][] = [
      // The first line asks what the title asks, the last says what to answer: both go, with the empty line beside each.
      ["plan", need("plan:p1", "plan", { title: titled(["核准計畫：", "Approve plan: "]), text: plan, options: ["approve", "reject"] }), cut(plan, 2, -2)],
      ["plan, no gate", need("plan:p1", "plan", { title: titled(["核准計畫：", "Approve plan: "]), text: noGate, options: ["approve", "reject"] }), cut(noGate, 2, -2)],
      ["stuck, gate failed", need("stuck:p1:1", "stuck", { title: titled(["卡住：", "Stuck: "]), text: stuck, options: ["rerun gate", "cancel plan"] }), cut(stuck, 0, -1)],
      ["stuck, no gate", need("stuck:p1:1", "stuck", { title: titled(["卡住：", "Stuck: "]), text: stuckNoGate, options: ["cancel plan"] }), cut(stuckNoGate, 0, -1)],
      ["pr ready", need("pr:p1:ready", "pr", { title: titled(["合併 PR：", "Merge pull request: "]), text: ready, options: ["merge"] }), cut(ready, 0, -1)],
      ["pr stuck", need("pr:p1:stuck:2", "pr", { title: titled(["PR 需要你：", "Pull request needs you: "]), text: prStuck }), prStuck],
      // The button stays said and the word to answer goes; in English the sentence is all about the answer and goes whole.
      ["land, clash", need("land:p1", "land", { title: titled(["合併不了計畫：", "Cannot land plan: "]), text: clash, options: ["resolve"] }),
        lastIs(clash, zh ? "按「解衝突」派給團隊整合最新 checkout 並解決衝突，完成後會自動接續重跑關卡（若有設定）。在那之前，你的 checkout 沒有任何改變。" : "Until then, nothing in your checkout has changed.")],
      ["land, gate outdated", need("land:p1", "land", { title: titled(["關卡要重跑才能合併：", "Run the gate again to land: "]), text: outdated, options: ["rerun gate"] }),
        lastIs(outdated, zh ? "在那之前，你的 checkout 沒有任何改變。" : "Until then, nothing in your checkout has changed.")],
      ["land", need("land:p1", "land", { title: titled(["合併計畫：", "Land plan: "]), text: land, options: ["land"] }), cut(land, 0, -1)],
      ["land or pr", need("land:p1", "land", { title: titled(["合併計畫：", "Land plan: "]), text: landPr, options: ["land", "open pr"] }), cut(landPr, 0, -1)],
      ["land, nothing", need("land:p1", "land", { title: titled(["沒有東西可以合併：", "Nothing to land: "]), text: empty }), empty],
      ["land, resolving", need("land:p1", "land", { title: titled(["解衝突中：", "Resolving: "]), text: resolving }), resolving],
    ];
    for (const [what, n, shown] of cards) {
      assert.equal(textOf(n), shown, `${lang} ${what}`);
      none(textOf(n), `${lang} ${what}`);
      assert.ok(textOf(n).length > 20, `${lang} ${what}: something is left to read`);
    }
    // What was taken out was there: the office does write these sentences, so the samples are not empty of them.
    assert.equal(cards.filter(([, n]) => FOR_TEXT.some((re) => re.test(n.text))).length, 9, `${lang}: nine of the twelve say what to answer`);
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
    assert.match(after, zh ? /\n回答 "approve" 轉交；/ : /\nAnswer "approve" to pass it on; /);
    assert.deepEqual([shapeOf(referral), titleOf(referral)], ["referral", "Main 想轉交給 Shop：Export the orders."]);
    // The same card from an office that gives no request apart: its one text, with only that line gone.
    const { body, around, ...inOne } = referral;
    assert.equal(textOf(inOne), lines(referral.text).filter((l) => l !== lines(after)[1]).join("\n"));
    assert.equal(lines(textOf(inOne)).length, lines(referral.text).length - 1);

    // A refusal with rules: the sentence goes, what holds from when stays; the command, whatever it says, is not touched.
    assert.equal(textOf(allow), [...lines(allow.text).slice(0, -1), zh ? "從下一位負責人開始生效。" : "It holds from the next holder on."].join("\n"));
    assert.match(textOf(allow), /\nAnswer "allow" is what the command prints\.\n/);
    none(textOf(allow).replace(`Answer "allow" is what the command prints.`, ""), `${language}: refusal`);
    assert.deepEqual([shapeOf(allow), titleOf(allow), gated(allow)], ["refused", "Shop 被擋下：curl", true]);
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
    "plan": [b("核准", "approve"), b("退回", "reject: ", { reason: true }), skip],
    "stuck": [b("重跑關卡", "rerun gate"), b("取消計畫", "cancel plan", { danger: true, twice: true }), own],
    "question": [b("CSV", "CSV"), b("JSON", "JSON"), own],
    "waiting-choice": [b("Yes", "Yes"), b("No", "No")],
    "waiting-terminal": [],
    "referral": [b("同意轉交", "approve"), b("不轉交", "reject: ", { reason: true })],
    "doc": [b("看過了", "seen")],
    "setup": [],
    "held": [gotIt],
    "land-empty": [gotIt], "land-resolving": [], "branch-resolving": [], "branch-judging": [], "branch-verifying": [],
    // Their buttons are on the old page until allowing and landing move here.
    "land-ready": [], "land-outdated": [], "land-clash": [], "pr-ready": [], "pr-stuck": [], "refused": [], "branch-ready": [], "branch-failed": [], "branch-clash": [],
  };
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
