// A finished plan on the page written again (/app2 only): landed in the user's project folder, sent out as a pull request,
// its gate run again, its conflicts given to its team; and, further down, a branch of its own outside a plan: landed,
// deleted, sent back, landed although it did not pass, judged, resolved. Each from its card in 待辦, in a real browser against a real hub
// (fake agents, throwaway data and a throwaway git repository: test/e2e.ts). What came of a press is looked at where it
// is: the project folder's own main, the plan as the hub holds it, what the plan's lead was given.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
//
// GitHub is not there: the project's origin is a bare repository beside it, and gh answers as it does when nobody is
// signed in. So the branch is pushed and the pull request is not opened, which the card has to say.
//
// What is where: a finished plan, a branch of its own and a pull request are this file's; a refused command's card
// (放行, 自己寫規則, 略過, allowed elsewhere, a phone, without gates) is test/e2e-todo.test.ts's, beside the other cards that are
// answered in words, and here it is only what is written in while the list is read again. A plan's own gate (換關卡, 不用關卡)
// is there too.
//
// What a real hub cannot be brought to here, and how it is had all the same:
//  - a pull request that can be merged: gh is stood in for (it "opens" the request and says it merges cleanly); the card is
//    the hub's own, and 在 GitHub 合併 is the hub's mergePr against that gh.
//  - a pull request that is stuck: the hub writes that after sending work back three times for it; here its own note of why
//    (pr.stuck) is set on the plan it holds, and the card is the hub's own from there.
//  - every other look is the hub's own doing: a plan to land, one whose gate is run again, one that clashes, one being
//    resolved; a branch to land, one that did not pass, one being verified, one that clashes, one being resolved, one being judged.
//  - where the keyboard is while a button waits for its second press (the last test): every button that asks stands on one page,
//    so the cards are samples in the hub's own shape, put in the place of what the hub's list holds, and what is pressed is
//    answered by the test and counted. What each of those presses does at a real hub is the tests' above.
//
// Only /app2 has these buttons: with ATRIUM_E2E_PAGE naming another page every test here is skipped and says so (the old
// page's are test/e2e-needs.test.ts and test/e2e-plan.test.ts), and so it is while "needs" or "gates" is not among what is
// written again (place.js's MOVED).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commitAll, git, headOf, tryGit } from "../src/hub/git.ts";
import { MOVED } from "../src/hub/web/place.js";
import { PAGE, office, browser, signIn, go, hasRead, until, soon, noSideways, floorOf, rightOf, readsAgain, frames, passes, answerOf } from "./e2e.ts";
import { tmp } from "./repo.ts";

type O = Awaited<ReturnType<typeof office>>;
const NEW = "/app2";
/** Whether these tests are for the page under test; when not, the test is skipped and says why. (No page named: they run, on /app2.) */
function here(t: any) {
  if (process.env.ATRIUM_E2E_PAGE && PAGE !== NEW) { t.skip(`只有新畫面（${NEW}）的卡上有合併的按鈕；ATRIUM_E2E_PAGE 是 ${PAGE}，舊畫面的在 test/e2e-needs.test.ts 和 test/e2e-plan.test.ts`); return false; }
  for (const part of ["needs", "gates"]) if (!MOVED.includes(part)) { t.skip(`放行和合併還沒搬到新畫面（place.js 的 MOVED 沒有 ${part}）`); return false; }
  return true;
}
const NO_GH = "gh: To get started with GitHub CLI, please run: gh auth login";
const D1 = "合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。";
const ME = ["-c", "user.name=t", "-c", "user.email=t@t"];
// A file name with no place to break it, in Chinese: the card writes it as it is, not as git quotes it ("\345\276\210…").
const LONG = "很長的檔名沒有空白" + "長".repeat(60) + ".txt";

/** A page of its own, signed in, that keeps what goes wrong in it. */
async function open(b: any, o: O, width: number, height: number, opts: { phone?: boolean; ctx?: any; scheme?: string; clock?: boolean } = {}) {
  const ctx = opts.ctx ?? await b.newContext({ viewport: { width, height }, hasTouch: !!opts.phone, isMobile: !!opts.phone, colorScheme: opts.scheme ?? "dark" });
  const page = await ctx.newPage(), errors: string[] = [];
  if (opts.clock) await page.clock.install();
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  // A refusal of the hub's is an answer, not an error of the page's: the browser's own line about it is left out, anything the page itself logs is kept.
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "") && !/Failed to load resource/.test(m.text())) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  if (!opts.ctx) await signIn(page, o);
  return { ctx, page, errors };
}
/**
 * Shop (a git repository whose origin is a bare one beside it, and no GitHub) with its lead Nadia and Kai. `done` has Kai do a plan
 * of one item that writes one file, and waits until the plan is finished: its work is then on the plan's branch, not in the folder.
 */
async function shop(gh: (args: string[], cwd: string) => { ok: boolean; out: string; err: string } = () => ({ ok: false, out: "", err: NO_GH }), more: Parameters<typeof office>[0] = {}) {
  const o = await office({ noKai: true, gh, ...more });
  o.hub.updateSettings({ independentChecks: false, language: "zh-TW" });
  const origin = join(tmp("atrium-e2e-origin-"), "shop.git");
  mkdirSync(origin, { recursive: true });
  git(origin, ["init", "-q", "--bare"]);
  git(o.shop, ["remote", "add", "origin", origin]);
  const at = o.hub.offices.find((x) => x.name === "Shop")!;
  const nadia = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: at.id, cwd: o.shop });
  const kai = await o.hub.hire({ platform: "claude", name: "Kai", office: at.id, cwd: o.shop });
  const plan = (title: string) => o.hub.snapshot().plans.find((p) => p.title === title)!;
  const done = async (title: string, file: string, text: string, gate?: string) => {
    o.hub.submitPlan(nadia.id, title, [{ id: "t1", to: "Kai", title, body: `${title}.`, accept: ["做完了"] }], gate);
    const p = plan(title);
    o.hub.resolvePlan(p.id, true);
    writeFileSync(join(kai.worktree!, file), text);
    o.hub.reportDone(kai.id, `${title}：做完了`);
    o.adapters[1].finish();
    await until(() => plan(title).status === "done", () => `plan ${title} is done (it is ${plan(title).status})`, 60_000);
    while (nadia.currentTaskId) o.adapters[0].finish();
    return plan(title);
  };
  /** One more commit on a finished plan's branch: a gate that passed, passed on what is now an older state of it. */
  const later = (p: { branch?: string }) => {
    const wt = join(tmp("atrium-e2e-later-"), "w");
    git(o.shop, ["worktree", "add", "-q", wt, p.branch!]);
    writeFileSync(join(wt, "late.txt"), "after the gate\n");
    commitAll(wt, "after the gate");
    git(o.shop, ["worktree", "remove", "--force", wt]);
  };
  /** The user commits in their own project folder. */
  const mine = (file: string, text: string) => { writeFileSync(join(o.shop, file), text); git(o.shop, [...ME, "add", "-A"]); git(o.shop, [...ME, "commit", "-qm", `mine: ${file}`]); };
  const inMain = (file: string) => tryGit(o.shop, ["show", `main:${file}`]);
  return { o, nadia, kai, plan, done, later, mine, inMain, origin };
}
/** 待辦 where it is at this width: the right column, wide; its tab on a phone. */
const todo = (page: any, phone = false) => (phone ? floorOf(page) : rightOf(page));
/** A card by its title. */
const card = (page: any, title: string | RegExp, phone = false) => todo(page, phone).getByRole("article", { name: title });
/** What can be pressed on a card, in order, links among them; the fold of its words apart. */
const acts = async (c: any) => (await c.locator("button, a.btn").allInnerTexts()).map((x: string) => x.trim()).filter((x: string) => !/^(看全部|收起)$/.test(x));
/** What the hub was sent for the cards, from now on: each press that reached it. (`said` is waited for only where the hub refuses: what it says to a press it takes is not always read before the page moves on.) */
function presses(page: any) {
  const seen: { path: string; body: any; status: number; said: any }[] = [];
  page.on("response", async (r: any) => {
    const path = new URL(r.url()).pathname;
    if (r.request().method() !== "POST" || !path.startsWith("/api/needs/")) return;
    const row = { path, body: r.request().postDataJSON(), status: r.status(), said: undefined as any };
    seen.push(row);
    row.said = await r.json().catch(() => null);
  });
  return seen;
}
const press = (c: any, name: string) => c.getByRole("button", { name, exact: true });

test("/app2 待辦, a finished plan (1440×900): 重跑關卡 is sent once and the card has no 合併 until it passes; 改開 PR asks first and, with no GitHub, the card says why in Chinese; 合併 asks first, a double press sends nothing, the second press lands it in the project folder's main and the card is gone; the plan it now clashes with names its files in sight, and 解衝突 gives them to its team; loaded again, what was landed is not back", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, nadia, done, later, plan, inMain, origin } = await shop();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const a = await done("每週盤點", "a.txt", "from plan A\n"), other = await done("改結帳頁", "a.txt", "from plan B\n", "true"), gated = await done("補說明", "c.txt", "說明\n", "true");
    later(gated);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const ready = card(page, "可以合併：每週盤點"), outdated = card(page, "要重跑關卡才能合併：補說明");
    await ready.waitFor();
    await outdated.waitFor();
    const sent = presses(page);
    assert.deepEqual([await acts(ready), await acts(card(page, "可以合併：改結帳頁")), await acts(outdated)], [["合併", "改開 PR", "看證明和改動", "略過"], ["合併", "改開 PR", "看證明和改動", "略過"], ["重跑關卡", "看證明和改動", "略過"]]);

    // The gate passed on an older state of the branch: the card says so in sight, has no 合併, and 重跑關卡 pressed twice in a row is one request.
    assert.equal(await outdated.getByRole("note").innerText(), "關卡是在分支比較舊的樣子上通過的，現在還不能合併。按「重跑關卡」，通過後這張卡會換成可以合併。");
    assert.equal(await press(outdated, "合併").count(), 0);
    await press(outdated, "重跑關卡").dblclick();
    await until(() => sent.length === 1, "the hub answered");
    assert.deepEqual([sent[0].path, sent[0].body, sent[0].status], ["/api/needs/answer", { id: `land:${gated.id}`, text: "rerun gate" }, 200]);
    // It passes (the gate is `true`), and the card is one that can be landed.
    const passed = card(page, "可以合併：補說明");
    await passed.waitFor({ timeout: 60_000 });
    assert.deepEqual([await acts(passed), sent.length, plan("補說明").gateRun?.status], [["合併", "改開 PR", "看證明和改動", "略過"], 1, "passed"]);

    // Where the proof and the changes are read: the hub's page for this plan, in a tab of its own, and it opens.
    const link = ready.getByRole("link", { name: "看證明和改動" });
    assert.deepEqual([await link.getAttribute("href"), await link.getAttribute("target")], [`/review/${a.id}`, "_blank"]);
    const [review] = await Promise.all([ctx.waitForEvent("page"), link.click()]);
    await review.waitForLoadState("domcontentloaded");
    // (The hub sends that address on to the page that shows plans, /app#plan/<id>, which opens that plan.)
    assert.match(review.url(), /\/app#plan(\/|$)/);
    await review.getByText("每週盤點").first().waitFor({ timeout: 30_000 });
    const asIs = await page.request.get(`${o.url}/review/${a.id}`, { maxRedirects: 0 });
    assert.deepEqual([asIs.status(), asIs.headers().location], [302, `/app#plan/${a.id}`]);
    const proof = await page.request.get(`${o.url}/api/review/${a.id}`);
    assert.equal(proof.status(), 200);
    await review.close();
    assert.equal(sent.length, 1, "reading it sends nothing");

    // 改開 PR: asked first. Pressed again, the branch is pushed and there is no GitHub to open it on: the card says so, in Chinese, and can still be pressed.
    await press(ready, "改開 PR").click();
    assert.deepEqual([await acts(ready), sent.length], [["先不要", "確定推送分支並開 PR？"], 1]);
    assert.equal(tryGit(origin, ["rev-parse", "--verify", "-q", `refs/heads/${a.branch}`]).ok, false, "nothing pushed at the first press");
    await press(ready, "確定推送分支並開 PR？").click();
    const why = ready.getByRole("alert");
    await why.waitFor();
    assert.equal(await why.innerText(), `分支已經推送了，但 PR 沒有開成（${NO_GH}）。確認這台電腦的 gh 已經登入 GitHub，再按一次。`);
    await until(() => sent.length === 2 && sent[1].said !== undefined, "the hub answered");
    assert.deepEqual([sent[1].path, sent[1].body, sent[1].status, sent[1].said], ["/api/needs/answer", { id: `land:${a.id}`, text: "open pr" }, 400, { error: `the branch is pushed, but the pull request could not be opened: ${NO_GH}` }]);
    await soon(async () => (await acts(ready)).join() === "合併,改開 PR,看證明和改動,略過", "the buttons are back");
    assert.deepEqual([plan("每週盤點").pr ?? null, plan("每週盤點").landed?.at ?? 0, inMain("a.txt").out], [null, 0, "1"]);

    // 合併, pressed twice in a row: the first asks, the second lands on 先不要 (why the pull request was not opened stays above, so nothing moved). Nothing is sent, nothing landed.
    await press(ready, "合併").dblclick();
    await soon(async () => (await acts(ready)).join() === "合併,改開 PR,看證明和改動,略過", "as it was");
    assert.deepEqual([sent.length, inMain("a.txt").out], [2, "1"]);
    assert.equal(await why.count(), 1, "the reason is still on the card");
    // One press: asked, in the words of what it does; nothing sent yet.
    await press(ready, "合併").click();
    assert.deepEqual([await acts(ready), sent.length, inMain("a.txt").out], [["先不要", "確定合併進你的專案資料夾？"], 2, "1"]);
    const before = headOf(o.shop);
    // The press that sends, twice in a row: one request, the card is gone, and the project folder's main has the plan's work.
    await press(ready, "確定合併進你的專案資料夾？").dblclick();
    await ready.waitFor({ state: "detached" });
    await until(() => sent.length === 3, "the hub answered");
    assert.deepEqual([sent[2].path, sent[2].body, sent[2].status], ["/api/needs/answer", { id: `land:${a.id}`, text: "land" }, 200]);
    const landed = plan("每週盤點").landed!;
    assert.ok(landed.at > 0 && landed.commits[o.shop], "the hub has it as landed");
    assert.deepEqual([inMain("a.txt").out, headOf(o.shop), git(o.shop, ["rev-parse", "--abbrev-ref", "HEAD"]), headOf(o.shop) !== before], ["from plan A", landed.commits[o.shop], "main", true]);

    // The other plan changed the same file: its card is now one that cannot be landed, the file named in sight without unfolding anything.
    const clash = card(page, "合併不了，和你的專案資料夾衝突：改結帳頁");
    await clash.waitFor({ timeout: 60_000 });
    assert.deepEqual(await acts(clash), ["解衝突", "看證明和改動", "略過"]);
    const words = clash.getByText(/衝突的檔案：/);
    assert.match(await words.innerText(), /衝突的檔案：\n• .*a\.txt/);
    assert.ok(await words.evaluate((e: Element) => e.scrollHeight <= e.clientHeight + 1 && e.getBoundingClientRect().height > 0), "all of its words are shown");
    assert.equal(await clash.getByRole("button", { name: "收起" }).getAttribute("aria-expanded"), "true");
    assert.equal(await clash.getByRole("button", { name: "看全部" }).count(), 0);
    // 解衝突, twice in a row: one request; the plan's lead is given the work, and the card says the team has it.
    await press(clash, "解衝突").dblclick();
    const resolving = card(page, "團隊正在解衝突：改結帳頁");
    await resolving.waitFor({ timeout: 60_000 });
    await until(() => sent.length === 4, "the hub answered");
    assert.deepEqual([sent[3].path, sent[3].body, sent[3].status], ["/api/needs/answer", { id: `land:${other.id}`, text: "resolve" }, 200]);
    assert.equal(o.hub.resolvingPlanOf(other.id)?.by, "Nadia");
    const given = o.hub.snapshot().tasks.filter((x) => x.assigneeId === nadia.id).map((x) => `${x.title}\n${x.body}`).join("\n---\n");
    assert.match(given, /改結帳頁[\s\S]*a\.txt|a\.txt[\s\S]*改結帳頁/, given.slice(-600));
    assert.deepEqual(await acts(resolving), ["看證明和改動"].filter(() => false), "nothing to press while the team has it");
    assert.equal(inMain("a.txt").out, "from plan A", "the folder is as the landing left it");

    // Loaded again: what was landed is not back; the other two are as the office has them.
    await page.reload();
    await hasRead(page);
    await card(page, "團隊正在解衝突：改結帳頁").waitFor();
    // (The third plan's gate passed before the folder got the landing: it is to be run again, and the card has no 合併.)
    const again = card(page, "要重跑關卡才能合併：補說明");
    await again.waitFor();
    assert.deepEqual(await acts(again), ["重跑關卡", "看證明和改動", "略過"]);
    assert.equal(await rightOf(page).getByRole("article", { name: /每週盤點/ }).count(), 0);
    assert.equal(sent.length, 4);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, the same plan open in two tabs (1440×900): landed in one, then pressed in the other, that card says 這張卡已經在別處處理掉了 and has nothing left to press; it is landed once", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, done, plan, inMain } = await shop();
  const one = await open(b, o, 1440, 900), two = await open(b, o, 1440, 900, { ctx: one.ctx });
  try {
    const a = await done("每週盤點", "a.txt", "from plan A\n");
    for (const p of [one.page, two.page]) { await go(p, `${o.url}${NEW}`); await hasRead(p); await card(p, "可以合併：每週盤點").waitFor(); }
    const first = card(one.page, "可以合併：每週盤點"), second = card(two.page, "可以合併：每週盤點");
    // The second tab is not told (what it asks of the list is held) and already asks whether to land.
    let letGo!: () => void;
    const held = new Promise<void>((r) => { letGo = r; });
    await two.page.route(/\/api\/needs(\?|$)/, async (route: any) => { await held; await route.continue().catch(() => {}); });
    const sent1 = presses(one.page), sent2 = presses(two.page);
    await press(second, "合併").click();
    await press(second, "確定合併進你的專案資料夾？").waitFor();
    // Landed in the first.
    await press(first, "合併").click();
    await press(first, "確定合併進你的專案資料夾？").click();
    await first.waitFor({ state: "detached" });
    await until(() => sent1.length === 1, "the hub answered the first tab");
    assert.equal(sent1[0].status, 200);
    const at = headOf(o.shop), landed = plan("每週盤點").landed!.at, commits = git(o.shop, ["rev-list", "--count", "main"]);
    assert.ok(landed > 0 && inMain("a.txt").out === "from plan A");
    // Pressed in the second.
    await press(second, "確定合併進你的專案資料夾？").click();
    const gone = second.getByRole("alert");
    await gone.waitFor();
    assert.equal(await gone.innerText(), "這張卡已經在別處處理掉了");
    assert.deepEqual(await acts(second), ["看證明和改動"].filter(() => false), "nothing left to press");
    await until(() => sent2.length === 1 && sent2[0].said !== undefined, "the hub answered the second tab");
    assert.deepEqual([sent2[0].path, sent2[0].body, sent2[0].status, sent2[0].said], ["/api/needs/answer", { id: `land:${a.id}`, text: "land" }, 400, { error: "that no longer waits for an answer" }]);
    assert.deepEqual([headOf(o.shop), plan("每週盤點").landed!.at, git(o.shop, ["rev-list", "--count", "main"])], [at, landed, commits], "landed once");
    letGo();
    await second.waitFor({ state: "detached" });
    assert.deepEqual([sent1.length, sent2.length], [1, 1]);
    assert.deepEqual([one.errors, two.errors], [[], []]);
  } finally { await one.ctx.close(); await o.close(); }
});

test("/app2 待辦, a finished plan on a phone (390×844) and without gates (1440×900): every button and the link are a finger's height and nothing scrolls sideways, for a plan to land, one whose gate is run again and one that clashes; the question and 先不要 are on the screen; with gates taken out of MOVED the three cards are, to the letter, D1's", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, done, later, mine, inMain } = await shop();
  try {
    await done("每週盤點_沒有空白的很長標題_" + "x".repeat(60), "a.txt", "from plan A\n");
    await done("改結帳頁", LONG, "from plan B\n");
    later(await done("補說明", "c.txt", "說明\n", "true"));
    // The user's own commit of the same new file: the second plan cannot be landed as it is.
    mine(LONG, "mine\n");
    const TITLES = [/^可以合併：每週盤點/, "合併不了，和你的專案資料夾衝突：改結帳頁", "要重跑關卡才能合併：補說明"] as const;
    {
      const { ctx, page, errors } = await open(b, o, 390, 844, { phone: true });
      try {
        await go(page, `${o.url}${NEW}#needs`);
        await hasRead(page);
        const [ready, clash, outdated] = TITLES.map((x) => card(page, x, true));
        for (const c of [ready, clash, outdated]) await c.waitFor({ timeout: 60_000 });
        const sent = presses(page);
        assert.deepEqual([await acts(ready), await acts(clash), await acts(outdated)], [["合併", "改開 PR", "看證明和改動", "略過"], ["解衝突", "看證明和改動", "略過"], ["重跑關卡", "看證明和改動", "略過"]]);
        /** Everything that can be pressed on the three cards: how high, and whether it is within the width. */
        const measured = async () => (await Promise.all([ready, clash, outdated].map((c) => c.locator("button, a.btn").evaluateAll((els: Element[]) => els.map((e) => { const r = e.getBoundingClientRect(); return { what: (e.textContent ?? "").trim().slice(0, 14), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; }))))).flat();
        const fits = async (n: number) => {
          const all = await measured();
          assert.equal(all.length, n, JSON.stringify(all.map((x) => x.what)));
          for (const x of all) assert.ok(x.h >= 44 && x.left >= 0 && x.right <= 390, JSON.stringify(x));
          assert.ok(await noSideways(page));
        };
        // Ten buttons and links, and the fold of each card's words (the clash's shown whole: 收起).
        await fits(13);
        assert.deepEqual([await ready.getByRole("button", { name: "看全部" }).count(), await clash.getByRole("button", { name: "收起" }).count(), await outdated.getByRole("button", { name: "看全部" }).count()], [1, 1, 1]);
        assert.match(await clash.getByText(/衝突的檔案：/).innerText(), /shop：很長的檔名沒有空白長{60}\.txt/);
        /** Whether all of it is on the screen as it stands. */
        const onScreen = (l: any) => l.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight; });
        for (const [label, name, no, sure] of [["合併", "確認合併", "先不要", "確定合併進你的專案資料夾？"], ["改開 PR", "確認改開 PR", "先不要", "確定推送分支並開 PR？"], ["略過", "確認略過", "取消", "留在分支上，這張卡收起來"]]) {
          await press(ready, label).scrollIntoViewIfNeeded();
          await press(ready, label).tap();
          const asked = ready.getByRole("group", { name });
          await asked.waitFor();
          assert.deepEqual(await acts(ready), [no, sure]);
          assert.deepEqual([await onScreen(press(asked, sure)), await onScreen(press(asked, no))], [true, true], `${sure} and ${no} are on the screen`);
          await fits(11);
          await press(asked, no).tap();
          await press(ready, label).waitFor();
        }
        assert.deepEqual([sent.length, inMain("a.txt").out], [0, "1"], "asking sends nothing");
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
    {
      // Without "gates" (place.js as the page gets it, the file untouched): the three are D1's cards, to the letter.
      const { ctx, page, errors } = await open(b, o, 1440, 900);
      try {
        await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
          const r = await answerOf(route), text = await r.text(), now = '"states", "gates"];';
          assert.ok(text.includes(now), "the list as place.js has it");
          await route.fulfill({ response: r, body: text.replace(now, '"states"];') });
        });
        await go(page, `${o.url}${NEW}`);
        await hasRead(page);
        for (const title of TITLES) {
          const it = card(page, title);
          await it.waitFor({ timeout: 60_000 });
          assert.equal(await it.getByRole("note").innerText(), D1);
          assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).getAttribute("href"), "/app1#needs");
          assert.deepEqual([await acts(it), await it.getByRole("link").count() - await it.getByRole("link", { name: "這張卡的網址" }).count()], [["到舊畫面處理"], 1]);
        }
        // The clash's words are folded again, as every card's were.
        assert.equal(await card(page, TITLES[1]).getByRole("button", { name: "收起" }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

// ---- a branch of its own, outside a plan ---------------------------------------------------
// office() comes with one: atrium/desk-kai-11112222, one commit ("Kai's old idea", b.txt) by someone who has left.

const KAI = "atrium/desk-kai-11112222";
/** Shop as office() makes it (Kai's branch waiting) with Nadia leading it; `branch` makes one more like Kai's, `mine` is the user's own commit in the folder. */
async function desk(opts: Parameters<typeof office>[0] = {}) {
  const o = await office(opts);
  const at = o.hub.offices.find((x) => x.name === "Shop")!;
  const nadia = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: at.id, cwd: o.shop });
  const g = (...args: string[]) => git(o.shop, [...ME, ...args]);
  const branch = (name: string, file: string, text: string, subject: string) => { g("checkout", "-qb", name, "main"); writeFileSync(join(o.shop, file), text); g("add", "-A"); g("commit", "-qm", subject); g("checkout", "-q", "main"); return name; };
  const mine = (file: string, text: string) => { writeFileSync(join(o.shop, file), text); g("add", "-A"); g("commit", "-qm", `mine: ${file}`); };
  const inMain = (file: string) => tryGit(o.shop, ["show", `main:${file}`]);
  const exists = (name: string) => tryGit(o.shop, ["rev-parse", "--verify", "-q", `refs/heads/${name}`]).ok;
  /** What Nadia was given since: the tasks, their words. */
  const given = () => o.hub.snapshot().tasks.filter((x) => x.assigneeId === nadia.id).map((x) => `${x.title}\n${x.body}`).join("\n---\n");
  /** The hub looks at the branches again now (it keeps what it found for some seconds). */
  const look = () => { o.hub.recheckBranch(o.shop, "atrium/none"); };
  const id = (name: string) => `branch:${o.shop}\n${name}`;
  return { o, nadia, branch, mine, inMain, exists, given, look, id };
}
const B_BUTTONS = ["合併", "請團隊判斷", "刪除分支", "略過"];

test("/app2 待辦, a branch of its own (1440×900): 合併 asks first, a double press sends nothing, the second press lands it in the project folder's main and the card is gone; 刪除分支 only asks, 先不要 leaves the branch, the second press deletes it and the office keeps where it pointed; loaded again, neither is back", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, branch, inMain, exists, id } = await desk();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const MIRA = branch("atrium/desk-mira-22223333", "d.txt", "mira\n", "Mira 的草稿");
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const kai = card(page, /^合併 Kai 的工作：Kai's old idea/), mira = card(page, /^合併 Mira 的工作：Mira 的草稿/);
    await kai.waitFor();
    await mira.waitFor();
    const sent = presses(page);
    // What the office offers, and nothing else: no check was run, so nothing to verify again; nothing to write in.
    assert.deepEqual([await acts(kai), await acts(mira), await kai.getByRole("textbox").count(), await kai.getByRole("note").count()], [B_BUTTONS, B_BUTTONS, 0, 0]);

    // 合併, pressed twice in a row: the first asks, the second lands on 先不要. Nothing is sent, nothing landed.
    await press(kai, "合併").dblclick();
    await soon(async () => (await acts(kai)).join() === B_BUTTONS.join(), "as it was");
    assert.deepEqual([sent.length, inMain("b.txt").ok], [0, false]);
    await press(kai, "合併").click();
    assert.deepEqual([await acts(kai), sent.length, inMain("b.txt").ok], [["先不要", "確定合併進你的專案資料夾？"], 0, false]);
    // The press that sends, twice in a row: one request, the card is gone, and main has Kai's commit.
    await press(kai, "確定合併進你的專案資料夾？").dblclick();
    await kai.waitFor({ state: "detached" });
    await until(() => sent.length === 1, "the hub answered");
    assert.deepEqual([sent[0].path, sent[0].body, sent[0].status], ["/api/needs/answer", { id: id(KAI), text: "land" }, 200]);
    assert.deepEqual([inMain("b.txt").out, git(o.shop, ["rev-parse", "--abbrev-ref", "HEAD"])], ["kai", "main"]);
    assert.match(git(o.shop, ["log", "--format=%s", "main"]), /^Kai's old idea$/m);

    // 刪除分支: the first press only asks, in the look of what cannot be taken back, with what the office keeps said beside it.
    const tip = headOf(o.shop, `refs/heads/${MIRA}`);
    await press(mira, "刪除分支").click();
    assert.deepEqual([await acts(mira), sent.length, exists(MIRA)], [["先不要", "確定刪除這個分支？"], 1, true]);
    assert.equal(await mira.getByRole("note").innerText(), "刪掉之後，辦公室會記著這個分支指到哪裡，要的話還救得回來。");
    // 先不要: as it was, the branch still there, nothing sent.
    await press(mira, "先不要").click();
    assert.deepEqual([await acts(mira), sent.length, exists(MIRA), await mira.getByRole("note").count()], [B_BUTTONS, 1, true, 0]);
    // A double press on 刪除分支 does not delete either, although the question now stands where the button stood: the second press of the two is not taken for the answer.
    await press(mira, "刪除分支").dblclick();
    await page.waitForTimeout(700);
    assert.deepEqual([sent.length, exists(MIRA), await acts(mira)], [1, true, ["先不要", "確定刪除這個分支？"]]);
    // Asked, and pressed (twice in a row): one request, the branch is gone, and where it pointed is kept.
    await press(mira, "確定刪除這個分支？").dblclick();
    await mira.waitFor({ state: "detached" });
    await until(() => sent.length === 2, "the hub answered");
    assert.deepEqual([sent[1].path, sent[1].body, sent[1].status], ["/api/needs/answer", { id: id(MIRA), text: "delete branch" }, 200]);
    assert.equal(exists(MIRA), false);
    const kept = o.store.get<{ root: string; branch: string; tip: string }[]>("deletedBranches") ?? [];
    assert.deepEqual(kept.map((k) => [k.root, k.branch, k.tip]), [[o.shop, MIRA, tip]], "it can be made again from this");
    assert.equal(inMain("d.txt").ok, false, "deleted, not landed");

    // Loaded again: neither is back.
    await page.reload();
    await hasRead(page);
    await rightOf(page).getByText("沒有要你決定的事").waitFor();
    assert.equal(await rightOf(page).getByRole("article", { name: /的工作/ }).count(), 0);
    assert.equal(sent.length, 2);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, a branch that did not pass (1440×900): what the office ran and what came of it is in sight without unfolding; 照樣合併 asks in the words of why and sends nothing until pressed again; 退回 is sent once with nothing to write, and the work goes to its team; one still being verified only tells, and is landed anyway at the second press", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  {
    const { o, branch, inMain, given, id } = await desk({ verifyBranches: true });
    const { ctx, page, errors } = await open(b, o, 1440, 900);
    try {
      const MIRA = branch("atrium/desk-mira-22223333", "d.txt", "mira\n", "Mira 的草稿");
      o.hub.setCheckCommand(o.shop, "echo two tests failed; exit 3");
      await until(() => o.hub.deskBranches.filter((x) => x.check?.status === "failed").length === 2, "the office ran the command on both and it failed", 60_000);
      await go(page, `${o.url}${NEW}`);
      await hasRead(page);
      const kai = card(page, /^沒通過：Kai 的工作：Kai's old idea/), mira = card(page, /^沒通過：Mira 的工作：Mira 的草稿/);
      await kai.waitFor({ timeout: 60_000 });
      await mira.waitFor();
      const sent = presses(page), FAILED = ["退回", "照樣合併", "重新驗收", "請團隊判斷", "刪除分支", "略過"];
      assert.deepEqual([await acts(kai), await acts(mira), await kai.getByRole("textbox").count()], [FAILED, FAILED, 0]);
      // The proof: the command, that it failed and how, and its last lines, all in sight (the words are whole: 收起, not 看全部).
      const words = kai.getByText(/驗證：辦公室在 [0-9a-f]{7} 上跑了/);
      assert.match(await words.innerText(), /驗證：辦公室在 [0-9a-f]{7} 上跑了 `echo two tests failed; exit 3` → ✗ 沒過（exit 3）\n```\ntwo tests failed\n```/);
      assert.ok(await words.evaluate((e: Element) => e.scrollHeight <= e.clientHeight + 1 && e.getBoundingClientRect().height > 0), "all of its words are shown");
      assert.deepEqual([await kai.getByRole("button", { name: "收起" }).getAttribute("aria-expanded"), await kai.getByRole("button", { name: "看全部" }).count()], ["true", 0]);

      // 照樣合併: asked, plainly; a double press sends nothing; then it lands what did not pass.
      await press(kai, "照樣合併").dblclick();
      await page.waitForTimeout(700);
      assert.deepEqual([sent.length, inMain("b.txt").ok], [0, false]);
      assert.deepEqual([await acts(kai), sent.length], [["先不要", "還沒通過，確定照樣合併？"], 0]);
      await press(kai, "先不要").click();
      assert.deepEqual([await acts(kai), sent.length, inMain("b.txt").ok], [FAILED, 0, false]);
      await press(kai, "照樣合併").click();
      await page.waitForTimeout(700); // (the answer is a press of its own, not the second of two in a row)
      await press(kai, "還沒通過，確定照樣合併？").click();
      await kai.waitFor({ state: "detached" });
      await until(() => sent.length === 1, "the hub answered");
      assert.deepEqual([sent[0].path, sent[0].body, sent[0].status, inMain("b.txt").out], ["/api/needs/answer", { id: id(KAI), text: "land anyway" }, 200, "kai"]);

      // 退回, twice in a row: one request, no box. Mira has left, so her branch's team is given what failed, to fix; the card says the team has it.
      await mira.waitFor();
      await press(mira, "退回").dblclick();
      await until(() => sent.length === 2, "the hub answered");
      assert.deepEqual([sent[1].path, sent[1].body, sent[1].status], ["/api/needs/answer", { id: id(MIRA), text: "send back" }, 200]);
      await until(() => /sent back your work on atrium\/desk-mira-22223333/.test(given()), () => `Nadia is given it: ${given().slice(-400)}`);
      assert.match(given(), /The office ran `echo two tests failed; exit 3` on it and it exited 3\.[\s\S]*two tests failed/);
      const fixing = card(page, /^團隊正在修：Mira 的工作/);
      await fixing.waitFor({ timeout: 60_000 });
      assert.match(await fixing.innerText(), /你把分支 atrium\/desk-mira-22223333 退回了，Mira 已經離開，所以 .{1,20} 正在接手修。修好之後會再出現一張卡。/);
      assert.deepEqual([await card(page, /解衝突：Mira 的工作/).count(), await fixing.getByRole("button").count()], [0, 0], "not said to be resolving conflicts, and nothing to press while the team has it");
      // What the office holds of it: given to fix (not to resolve), and the card it writes, which in English begins "Being fixed".
      assert.equal(o.hub.resolvingOf(o.shop, MIRA)?.kind, "fix");
      const { needs: cards } = await import("../src/hub/needs.ts");
      const written = (zh: boolean) => { o.hub.updateSettings({ language: zh ? "zh-TW" : "en" }); try { return cards(o.hub).find((n) => n.id === id(MIRA))!; } finally { o.hub.updateSettings({ language: "zh-TW" }); } };
      assert.deepEqual([written(true).title, written(false).title, written(false).options], ["團隊正在修：Mira 的工作", "Being fixed: Mira's work", []]);
      assert.deepEqual([sent.length, inMain("d.txt").ok, await page.getByRole("textbox", { name: /原因|自己的話/ }).count()], [2, false, 0]);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); await o.close(); }
  }
  {
    // Still being verified (the command waits until this test lets it end): the card only tells, with the one way not to wait.
    const { o, inMain, id } = await desk({ verifyBranches: true });
    const { ctx, page, errors } = await open(b, o, 1440, 900);
    const end = join(o.dir, "end-the-check"), WAITS = `while [ ! -f '${end}' ]; do sleep 0.1; done`;
    const running = () => Object.values(o.store.get<Record<string, { status: string }>>("branchChecks") ?? {}).some((c) => c.status === "running");
    try {
      o.hub.setCheckCommand(o.shop, WAITS);
      await until(() => o.hub.deskBranches.some((x) => x.check?.status === "running"), "the office is running it", 60_000);
      await go(page, `${o.url}${NEW}`);
      await hasRead(page);
      const kai = rightOf(page).getByRole("region", { name: "讓你知道" }).getByRole("article", { name: /^辦公室正在驗證 Kai 的工作：Kai's old idea/ });
      await kai.waitFor({ timeout: 60_000 });
      const sent = presses(page);
      assert.deepEqual(await acts(kai), ["照樣合併", "知道了"]);
      const words = kai.getByText(/驗證：辦公室正在跑/);
      assert.ok((await words.innerText()).includes(`驗證：辦公室正在跑 \`${WAITS}\`…`));
      assert.ok(await words.evaluate((e: Element) => e.scrollHeight <= e.clientHeight + 1), "all of its words are shown");
      await press(kai, "照樣合併").click();
      assert.deepEqual([await acts(kai), sent.length, inMain("b.txt").ok], [["先不要", "還沒驗證完，確定照樣合併？"], 0, false]);
      await page.waitForTimeout(700);
      await press(kai, "還沒驗證完，確定照樣合併？").click();
      await kai.waitFor({ state: "detached" });
      await until(() => sent.length === 1, "the hub answered");
      assert.deepEqual([sent[0].body, sent[0].status, inMain("b.txt").out], [{ id: id(KAI), text: "land anyway" }, 200, "kai"]);
      assert.deepEqual(errors, []);
    } finally {
      // The command is let go and has ended before the office closes: nothing of it is left running.
      writeFileSync(end, "");
      await until(() => !running(), "the check ended", 30_000).catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
      await ctx.close(); await o.close();
    }
  }
});

test("/app2 待辦, a branch that clashes with the folder (1440×900): the files are in sight; 解衝突 gives it to its team and the card says 團隊正在解衝突; 請團隊判斷 on another and it says 團隊正在判斷; landing one the folder came to clash with after the page read it: the office does not take it, the card says which files in Chinese, and nothing was changed", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, branch, mine, inMain, given, look, id } = await desk();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const MIRA = branch("atrium/desk-mira-22223333", "b.txt", "mira\n", "Mira 的草稿"), LATE = branch("atrium/desk-omar-33334444", "late.txt", "omar\n", "Omar 的筆記");
    mine("b.txt", "mine\n");
    look();
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const kai = card(page, /^合併不了 Kai 的工作：Kai's old idea/), mira = card(page, /^合併不了 Mira 的工作：Mira 的草稿/), omar = card(page, /^合併 Omar 的工作：Omar 的筆記/);
    for (const c of [kai, mira, omar]) await c.waitFor({ timeout: 60_000 });
    const sent = presses(page), CLASH = ["解衝突", "請團隊判斷", "刪除分支", "略過"];
    assert.deepEqual([await acts(kai), await acts(mira), await acts(omar)], [CLASH, CLASH, B_BUTTONS]);
    const words = kai.getByText(/衝突的檔案：/);
    assert.match(await words.innerText(), /（分支 atrium\/desk-kai-11112222，1 個提交）和專案 shop 現在的內容衝突，衝突的檔案：b\.txt。/);
    assert.ok(await words.evaluate((e: Element) => e.scrollHeight <= e.clientHeight + 1 && e.getBoundingClientRect().height > 0), "all of its words are shown");

    // 解衝突, twice in a row: one request; its team has it, and the card says so with nothing to press.
    await press(kai, "解衝突").dblclick();
    const resolving = card(page, /^團隊正在解衝突：Kai 的工作/);
    await resolving.waitFor({ timeout: 60_000 });
    await until(() => sent.length === 1, "the hub answered");
    assert.deepEqual([sent[0].path, sent[0].body, sent[0].status, await acts(resolving)], ["/api/needs/answer", { id: id(KAI), text: "resolve" }, 200, []]);
    assert.match(given(), /The user pressed 解衝突[\s\S]*atrium\/desk-kai-11112222[\s\S]*b\.txt/);
    // 請團隊判斷 on the other.
    await press(mira, "請團隊判斷").dblclick();
    const judging = card(page, /^團隊正在判斷 Mira 的工作/);
    await judging.waitFor({ timeout: 60_000 });
    await until(() => sent.length === 2, "the hub answered");
    assert.deepEqual([sent[1].body, sent[1].status, await acts(judging)], [{ id: id(MIRA), text: "judge" }, 200, []]);
    assert.match(given(), /The user asks you to judge work Mira did[\s\S]*atrium\/desk-mira-22223333/);
    assert.equal(inMain("b.txt").out, "mine", "nothing of the folder's was touched");

    // The third could be landed when the page read it. The user then commits the same file in the folder; the page is not told (what it asks of the list is held).
    let letGo!: () => void;
    const held = new Promise<void>((r) => { letGo = r; });
    await page.route(/\/api\/needs(\?|$)/, async (route: any) => { await held; await route.continue().catch(() => {}); });
    mine("late.txt", "mine too\n");
    const before = [headOf(o.shop), git(o.shop, ["status", "--porcelain"]), headOf(o.shop, `refs/heads/${LATE}`)];
    await press(omar, "合併").click();
    await press(omar, "確定合併進你的專案資料夾？").click();
    const why = omar.getByRole("alert");
    await why.waitFor();
    assert.equal(await why.innerText(), "合併不了：它和你的專案資料夾現在的內容衝突（late.txt）。什麼都沒有改。要先解衝突，再合併。");
    await until(() => sent.length === 3 && sent[2].said !== undefined, "the hub's answer was read");
    assert.deepEqual([sent[2].body, sent[2].status], [{ id: id(LATE), text: "land" }, 400]);
    assert.deepEqual([headOf(o.shop), git(o.shop, ["status", "--porcelain"]), headOf(o.shop, `refs/heads/${LATE}`), inMain("late.txt").out], [...before, "mine too"], "nothing was changed");
    // The list read again: the card is the one that offers 解衝突.
    letGo();
    const now = card(page, /^合併不了 Omar 的工作：Omar 的筆記/);
    await now.waitFor({ timeout: 60_000 });
    assert.deepEqual([await acts(now), sent.length], [CLASH, 3]);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, a branch open in two tabs, on a phone (390×844), with a name and a title that would be markup, and without gates (1440×900): landed in one tab, the other says 這張卡已經在別處處理掉了 and it is landed once; every button a finger's height and nothing sideways, the questions on the screen; the name as written and the card's address there and back; with gates taken out of MOVED, to the letter, D1's cards", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, branch, mine, inMain, look, id } = await desk();
  try {
    // A name with angle brackets and a long word with no space in it, and a title the same. (A branch's name cannot hold a new line; its card's id does, between the folder and the name.)
    const ODD = branch(`atrium/desk-<i>zed-${"w".repeat(120)}-44445555`, "odd.txt", "odd\n", `<b id=hit>粗</b><img src=x onerror="window.hit=1">${"長".repeat(90)}_${"q".repeat(120)}`);
    const MIRA = branch("atrium/desk-mira-22223333", "m.txt", "mira\n", "Mira 的草稿");
    {
      // Two tabs.
      const one = await open(b, o, 1440, 900), two = await open(b, o, 1440, 900, { ctx: one.ctx });
      try {
        for (const p of [one.page, two.page]) { await go(p, `${o.url}${NEW}`); await hasRead(p); await card(p, /^合併 Kai 的工作：/).waitFor({ timeout: 60_000 }); }
        const first = card(one.page, /^合併 Kai 的工作：/), second = card(two.page, /^合併 Kai 的工作：/);
        let letGo!: () => void;
        const held = new Promise<void>((r) => { letGo = r; });
        await two.page.route(/\/api\/needs(\?|$)/, async (route: any) => { await held; await route.continue().catch(() => {}); });
        const sent1 = presses(one.page), sent2 = presses(two.page);
        await press(second, "合併").click();
        await press(second, "確定合併進你的專案資料夾？").waitFor();
        await press(first, "合併").click();
        await press(first, "確定合併進你的專案資料夾？").click();
        await first.waitFor({ state: "detached" });
        await until(() => sent1.length === 1, "the hub answered the first tab");
        const at = headOf(o.shop), commits = git(o.shop, ["rev-list", "--count", "main"]);
        assert.deepEqual([sent1[0].status, inMain("b.txt").out], [200, "kai"]);
        await press(second, "確定合併進你的專案資料夾？").click();
        const gone = second.getByRole("alert");
        await gone.waitFor();
        assert.equal(await gone.innerText(), "這張卡已經在別處處理掉了");
        assert.deepEqual(await acts(second), []);
        await until(() => sent2.length === 1 && sent2[0].said !== undefined, "the hub answered the second tab");
        assert.deepEqual([sent2[0].body, sent2[0].status, sent2[0].said], [{ id: id(KAI), text: "land" }, 400, { error: "that no longer waits for an answer" }]);
        assert.deepEqual([headOf(o.shop), git(o.shop, ["rev-list", "--count", "main"])], [at, commits], "landed once");
        letGo();
        await second.waitFor({ state: "detached" });
        assert.deepEqual([sent1.length, sent2.length, one.errors, two.errors], [1, 1, [], []]);
      } finally { await one.ctx.close(); }
    }
    // The user's own commit of Mira's file: hers clashes.
    mine("m.txt", "mine\n");
    look();
    const TITLES = [/^合併 <i>zed-w{120} 的工作：<b id=hit>粗<\/b><img/, /^合併不了 Mira 的工作：Mira 的草稿/] as const;
    {
      const { ctx, page, errors } = await open(b, o, 390, 844, { phone: true });
      try {
        await go(page, `${o.url}${NEW}#needs`);
        await hasRead(page);
        const [odd, clash] = TITLES.map((x) => card(page, x, true));
        for (const c of [odd, clash]) await c.waitFor({ timeout: 60_000 });
        const sent = presses(page);
        assert.deepEqual([await acts(odd), await acts(clash)], [B_BUTTONS, ["解衝突", "請團隊判斷", "刪除分支", "略過"]]);
        // As written: nothing of the name or the title became markup, and the long words break instead of widening the page.
        assert.deepEqual([await page.locator("#hit").count(), await odd.locator("i, b, img").count(), await page.evaluate(() => (window as any).hit ?? null)], [0, 0, null]);
        assert.match(await odd.getByRole("heading").innerText(), /^合併 <i>zed-w{120} 的工作：<b id=hit>粗<\/b><img src=x onerror="window\.hit=1">長+/);
        await odd.getByRole("button", { name: "看全部" }).tap();
        assert.ok((await odd.innerText()).includes(`分支 ${ODD}`), "the branch's name, whole, in its words");
        const fits = async () => {
          const all = (await Promise.all([odd, clash].map((c) => c.locator("button, a.btn").evaluateAll((els: Element[]) => els.map((e) => { const r = e.getBoundingClientRect(); return { what: (e.textContent ?? "").trim().slice(0, 14), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; }))))).flat();
          assert.ok(all.length >= 6, JSON.stringify(all.map((x) => x.what)));
          for (const x of all) assert.ok(x.h >= 44 && x.left >= 0 && x.right <= 390, JSON.stringify(x));
          assert.ok(await noSideways(page));
        };
        await fits();
        const onScreen = (l: any) => l.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight; });
        for (const [c, label, name, no, sure] of [[odd, "合併", "確認合併", "先不要", "確定合併進你的專案資料夾？"], [odd, "刪除分支", "確認刪除分支", "先不要", "確定刪除這個分支？"], [clash, "刪除分支", "確認刪除分支", "先不要", "確定刪除這個分支？"], [clash, "略過", "確認略過", "取消", "留在分支上，這張卡收起來"]] as const) {
          await press(c, label).scrollIntoViewIfNeeded();
          await press(c, label).tap();
          const asked = c.getByRole("group", { name });
          await asked.waitFor();
          assert.deepEqual([await onScreen(press(asked, sure)), await onScreen(press(asked, no))], [true, true], `${sure} and ${no} are on the screen`);
          if (label === "刪除分支") assert.ok(await onScreen(c.getByRole("note")), "what the office keeps is on the screen too");
          await fits();
          await press(asked, no).tap();
          await press(c, label).waitFor();
        }
        assert.equal(sent.length, 0, "asking sends nothing");
        // The card's own address: its id has a new line and the angle brackets. Opened by it, that card is the one marked; the address read back is the id.
        const link = await odd.getByRole("link", { name: "這張卡的網址" }).getAttribute("href");
        assert.equal(decodeURIComponent(link!.slice("#needs/".length)), id(ODD));
        assert.ok(link!.includes("%0A") && link!.includes("%3Ci%3E"), link!);
        await go(page, `${o.url}${NEW}?again=1${link}`);
        await hasRead(page);
        const marked = card(page, TITLES[0], true);
        await marked.waitFor({ timeout: 60_000 });
        assert.equal(await marked.getAttribute("aria-current"), "true");
        assert.equal(await page.evaluate(() => decodeURIComponent(location.hash.slice("#needs/".length))), id(ODD));
        assert.equal(await card(page, TITLES[1], true).getAttribute("aria-current"), null);
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
    {
      // Without "gates" (place.js as the page gets it, the file untouched): D1's cards, to the letter.
      const { ctx, page, errors } = await open(b, o, 1440, 900);
      try {
        await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
          const r = await answerOf(route), text = await r.text(), now = '"states", "gates"];';
          assert.ok(text.includes(now), "the list as place.js has it");
          await route.fulfill({ response: r, body: text.replace(now, '"states"];') });
        });
        await go(page, `${o.url}${NEW}`);
        await hasRead(page);
        for (const title of TITLES) {
          const it = card(page, title);
          await it.waitFor({ timeout: 60_000 });
          assert.equal(await it.getByRole("note").innerText(), D1);
          assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).getAttribute("href"), "/app1#needs");
          assert.deepEqual([await acts(it), await it.getByRole("button", { name: "收起" }).count()], [["到舊畫面處理"], 0]);
        }
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

// ---- a plan out as a pull request ----------------------------------------------------------
// There is no GitHub here. The hub's own cards are had all the same: gh is stood in for (it "opens" the pull request and
// says it merges cleanly, so the hub itself writes the card that can be merged), and for the one that is stuck the hub's
// own note of why (pr.stuck, which it sets after sending work back three times) is set on the plan it holds. What 在 GitHub
// 合併 then does is the hub's mergePr, against a gh that first says nobody is signed in and then merges.

test("/app2 待辦, a pull request (1440×900 and 390×844): 在 GitHub 合併 asks first, a double press sends nothing, and the second press sends merge once; refused, the card says why in Chinese; merged, the card is gone; 開 GitHub leads to the address in the card's words, in a tab of its own; one that is stuck has the two links and 略過, nothing that answers and nothing to write in, in sight on a phone; without gates, to the letter, D1's cards", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const calls: string[][] = [];
  let opened = 6, signedIn = false, merged = false;
  const { o, done, plan } = await shop((args) => {
    calls.push(args);
    if (args[1] === "create") return { ok: true, out: `https://github.com/acme/shop/pull/${++opened}`, err: "" };
    if (args[1] === "view") return { ok: true, out: JSON.stringify({ state: merged && args[2] === "7" ? "MERGED" : "OPEN", mergeable: "MERGEABLE", reviewDecision: "APPROVED", statusCheckRollup: [], mergeCommit: null }), err: "" };
    if (args[1] === "merge") { if (!signedIn) return { ok: false, out: "", err: NO_GH }; merged = true; return { ok: true, out: "", err: "" }; }
    return { ok: false, out: "", err: `not stood in for: ${args.join(" ")}` };
  });
  const merges = () => calls.filter((c) => c[1] === "merge").length;
  try {
    const a = await done("每週盤點", "a.txt", "from plan A\n"), other = await done("改結帳頁", "c.txt", "from plan B\n");
    o.hub.openPr(a.id); o.hub.openPr(other.id);
    o.hub.followPrs(Date.now() + 3_600_000);
    const STUCK = "the office sent work back 3 times for this pull request and it is still not green";
    plan("改結帳頁").pr!.stuck = STUCK;
    const URL_A = "https://github.com/acme/shop/pull/7", URL_B = "https://github.com/acme/shop/pull/8";
    assert.deepEqual([plan("每週盤點").pr?.url, plan("改結帳頁").pr?.url], [URL_A, URL_B]);
    const READY = ["在 GitHub 合併", "開 GitHub", "看證明和改動", "略過"], HELD = ["開 GitHub", "看證明和改動", "略過"];
    {
      const { ctx, page, errors } = await open(b, o, 1440, 900);
      try {
        await go(page, `${o.url}${NEW}`);
        await hasRead(page);
        const ready = card(page, "PR 可以合併：每週盤點"), stuck = card(page, "PR 卡住，要你看：改結帳頁");
        await ready.waitFor({ timeout: 60_000 });
        await stuck.waitFor();
        const sent = presses(page);
        assert.deepEqual([await acts(ready), await acts(stuck)], [READY, HELD]);
        // No card says it is decided on the old page.
        assert.deepEqual([await rightOf(page).getByText(/合併和放行還沒搬到新畫面/).count(), await rightOf(page).getByRole("link", { name: "到舊畫面處理" }).count()], [0, 0]);

        // 開 GitHub: the address that is in the card's words, in a tab of its own that is told nothing of this page. 看證明和改動: the hub's page for the plan.
        for (const [c, url, id] of [[ready, URL_A, a.id], [stuck, URL_B, other.id]] as const) {
          const gh = c.getByRole("link", { name: "開 GitHub" }), review = c.getByRole("link", { name: "看證明和改動" });
          assert.deepEqual([await gh.getAttribute("href"), await gh.getAttribute("target"), await gh.getAttribute("rel")], [url, "_blank", "noopener noreferrer"]);
          assert.ok((await c.innerText()).split("\n").includes(url), "the same address is a line of the card's words");
          assert.deepEqual([await review.getAttribute("href"), await review.getAttribute("target")], [`/review/${id}`, "_blank"]);
        }
        // Stuck: why, whole and in sight; where it is dealt with; nothing that answers, nothing to write in.
        assert.equal(await stuck.getByRole("note").innerText(), "到 GitHub 上看，或從審查頁把項目退回。");
        assert.ok((await stuck.innerText()).includes(STUCK));
        assert.deepEqual([await stuck.getByRole("textbox").count(), (await stuck.getByRole("button").allInnerTexts()).map((x: string) => x.trim()).filter((x: string) => !/^(看全部|收起)$/.test(x))], [0, ["略過"]]);

        // 在 GitHub 合併, pressed twice in a row: asked, and nothing sent; nothing asked of GitHub.
        await press(ready, "在 GitHub 合併").dblclick();
        await page.waitForTimeout(700);
        assert.deepEqual([sent.length, merges()], [0, 0]);
        if ((await acts(ready)).join() === READY.join()) await press(ready, "在 GitHub 合併").click();
        assert.deepEqual([await acts(ready), sent.length], [["先不要", "確定在 GitHub 上合併這個 PR？"], 0]);
        await page.waitForTimeout(700);
        // The press that sends. Nobody is signed in to GitHub: the office does not take it, and the card says why in Chinese; it can be pressed again.
        await press(ready, "確定在 GitHub 上合併這個 PR？").dblclick();
        const why = ready.getByRole("alert");
        await why.waitFor();
        assert.equal(await why.innerText(), `GitHub 沒有合併（${NO_GH}）。確認這台電腦的 gh 已經登入 GitHub，或到 GitHub 上看是什麼擋住，再按一次。`);
        await until(() => sent.length === 1 && sent[0].said !== undefined, "the hub's answer was read");
        assert.deepEqual([sent[0].path, sent[0].body, sent[0].status, sent[0].said, merges()], ["/api/needs/answer", { id: `pr:${a.id}:ready`, text: "merge" }, 400, { error: `GitHub did not merge it: ${NO_GH}` }, 1]);
        await soon(async () => (await acts(ready)).join() === READY.join(), "the buttons are back");
        // Signed in now: asked again, pressed, and it is merged on GitHub, once; the card is gone and does not come back.
        signedIn = true;
        await press(ready, "在 GitHub 合併").click();
        await page.waitForTimeout(700);
        await press(ready, "確定在 GitHub 上合併這個 PR？").dblclick();
        await ready.waitFor({ state: "detached" });
        await until(() => sent.length === 2, "the hub answered");
        assert.deepEqual([sent[1].body, sent[1].status, merges(), plan("每週盤點").pr?.state], [{ id: `pr:${a.id}:ready`, text: "merge" }, 200, 2, "merged"]);
        assert.deepEqual(calls.filter((c) => c[1] === "merge"), [["pr", "merge", "7", "--merge"], ["pr", "merge", "7", "--merge"]]);
        await page.reload();
        await hasRead(page);
        await card(page, "PR 卡住，要你看：改結帳頁").waitFor();
        // Merged on GitHub, and this folder has not pulled it: the card to merge is gone, and one that only tells says so, with 知道了 to put it aside.
        assert.equal(await rightOf(page).getByRole("article", { name: /^PR 可以合併：每週盤點/ }).count(), 0);
        const pull = card(page, "已經在 GitHub 合併，你的專案資料夾還沒拉下來：每週盤點");
        await pull.waitFor();
        assert.match(await pull.innerText(), /「每週盤點」的 PR 已經在 GitHub 合併，你的專案資料夾（shop）還沒拉下來。/);
        assert.deepEqual((await pull.getByRole("button").allInnerTexts()).map((x: string) => x.trim()).filter((x: string) => !/^(看全部|收起)$/.test(x)), ["知道了"]);
        assert.equal(await rightOf(page).getByRole("article", { name: /每週盤點/ }).count(), 1);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
    {
      // A phone: the stuck one's links, its note and 略過 are a finger's height, inside the screen's width, and there without unfolding anything.
      const { ctx, page, errors } = await open(b, o, 390, 844, { phone: true });
      try {
        await go(page, `${o.url}${NEW}#needs`);
        await hasRead(page);
        const stuck = card(page, "PR 卡住，要你看：改結帳頁", true);
        await stuck.waitFor({ timeout: 60_000 });
        assert.deepEqual([await acts(stuck), await stuck.getByRole("button", { name: "看全部" }).count(), await stuck.getByRole("textbox").count()], [HELD, 0, 0]);
        for (const l of [stuck.getByRole("link", { name: "開 GitHub" }), stuck.getByRole("link", { name: "看證明和改動" }), stuck.getByRole("note"), press(stuck, "略過")]) {
          assert.ok(await l.isVisible());
          const box = (await l.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, `on the screen as the page opens: ${JSON.stringify(box)}`);
        }
        for (const x of await stuck.locator("button, a.btn").evaluateAll((els: Element[]) => els.map((e) => ({ what: (e.textContent ?? "").trim(), h: Math.round(e.getBoundingClientRect().height) })))) assert.ok(x.h >= 44, JSON.stringify(x));
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
    {
      // Without "gates" (place.js as the page gets it, the file untouched): D1's card, to the letter. (The one that could be merged is merged; a second is made ready for this.)
      plan("改結帳頁").pr!.stuck = undefined;
      const { ctx, page, errors } = await open(b, o, 1440, 900);
      try {
        await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
          const r = await answerOf(route), text = await r.text(), now = '"states", "gates"];';
          assert.ok(text.includes(now), "the list as place.js has it");
          await route.fulfill({ response: r, body: text.replace(now, '"states"];') });
        });
        await go(page, `${o.url}${NEW}`);
        await hasRead(page);
        const check = async (title: string) => {
          const it = card(page, title);
          await it.waitFor({ timeout: 60_000 });
          assert.equal(await it.getByRole("note").innerText(), D1);
          assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).getAttribute("href"), "/app1#needs");
          assert.deepEqual([await acts(it), await it.getByRole("link", { name: "開 GitHub" }).count(), await it.getByRole("button", { name: "收起" }).count()], [["到舊畫面處理"], 0, 0]);
        };
        await check("PR 可以合併：改結帳頁");
        plan("改結帳頁").pr!.stuck = STUCK;
        await page.reload();
        await hasRead(page);
        await check("PR 卡住，要你看：改結帳頁");
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

// ---- what is left: 重新驗收, 知道了, 略過 on each kind; and the list read again under what is being done ----

test("/app2 待辦, a branch verified again and put aside (1440×900): 重新驗收 is sent once and the office runs its command again, the card telling so while it does and offering 合併 once it passes; 知道了 puts a card that only tells aside at once; 略過 asks first with what it means, a double press sends nothing, and then the card is gone, the branch still there and nothing landed; loaded again, none is back", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, branch, inMain, exists, id } = await desk({ verifyBranches: true });
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  // The command does what this file says: fail, wait, or pass.
  const mode = join(o.dir, "check-mode"), say = (how: "fail" | "wait" | "pass") => writeFileSync(mode, how);
  const CHECK = `while [ "$(cat '${mode}')" = wait ]; do sleep 0.1; done; [ "$(cat '${mode}')" = pass ] || { echo two tests failed; exit 3; }`;
  const checks = () => Object.values(o.store.get<Record<string, { status: string }>>("branchChecks") ?? {});
  try {
    say("fail");
    const MIRA = branch("atrium/desk-mira-22223333", "d.txt", "mira\n", "Mira 的草稿");
    o.hub.setCheckCommand(o.shop, CHECK);
    await until(() => o.hub.deskBranches.filter((x) => x.check?.status === "failed").length === 2, "the office ran the command on both and it failed", 60_000);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const failed = card(page, /^沒通過：Kai 的工作：Kai's old idea/), tells = rightOf(page).getByRole("region", { name: "讓你知道" });
    await failed.waitFor({ timeout: 60_000 });
    await card(page, /^沒通過：Mira 的工作：Mira 的草稿/).waitFor({ timeout: 60_000 });
    const sent = presses(page);

    // 重新驗收, pressed twice in a row: sent once. The office runs its command on the branch again: the card tells so while it does.
    say("wait");
    await press(failed, "重新驗收").dblclick();
    const verifying = tells.getByRole("article", { name: /^辦公室正在驗證 Kai 的工作：Kai's old idea/ });
    await verifying.waitFor({ timeout: 60_000 });
    await until(() => sent.length === 1, "the hub answered");
    assert.deepEqual([sent[0].path, sent[0].body, sent[0].status], ["/api/needs/answer", { id: id(KAI), text: "recheck" }, 200]);
    assert.deepEqual(await acts(verifying), ["照樣合併", "知道了"]);
    // It passes this time: the card is one to land, with nothing said of a check that failed.
    say("pass");
    const ready = card(page, /^合併 Kai 的工作：Kai's old idea/);
    await ready.waitFor({ timeout: 60_000 });
    // (What the office verified can be verified again from its card.)
    const PASSED = ["合併", "重新驗收", "請團隊判斷", "刪除分支", "略過"];
    assert.deepEqual(await acts(ready), PASSED);
    assert.equal(await rightOf(page).getByRole("article", { name: /^沒通過：Kai 的工作/ }).count(), 0);
    assert.equal(sent.length, 1, "nothing more was sent for it");

    // 知道了, on a card that only tells (Mira's, verified again from the hub's side and waiting): put aside at once, nothing asked, nothing landed.
    say("wait");
    await until(() => !checks().some((c) => c.status === "running"), "no check is running", 30_000);
    o.hub.recheckBranch(o.shop, MIRA);
    const mira = tells.getByRole("article", { name: /^辦公室正在驗證 Mira 的工作：Mira 的草稿/ });
    await mira.waitFor({ timeout: 60_000 });
    await press(mira, "知道了").dblclick();
    await mira.waitFor({ state: "detached" });
    await until(() => sent.length === 2, "the hub answered");
    assert.deepEqual([sent[1].path, sent[1].body, sent[1].status, inMain("d.txt").ok, exists(MIRA)], ["/api/needs/dismiss", { id: id(MIRA) }, 200, false, true]);

    // 略過, on a card that is the user's to decide: asked first, with what it means; pressed twice in a row it only asks.
    await press(ready, "略過").dblclick();
    await page.waitForTimeout(700);
    const sure = ready.getByRole("group", { name: "確認略過" });
    if (!(await sure.count())) await press(ready, "略過").click();
    assert.deepEqual([(await sure.getByRole("button").allInnerTexts()).map((x: string) => x.trim()).sort(), sent.length], [["取消", "留在分支上，這張卡收起來"].sort(), 2]);
    await press(ready, "取消").click();
    assert.deepEqual([await acts(ready), sent.length], [PASSED, 2]);
    await press(ready, "略過").click();
    await page.waitForTimeout(700);
    await press(ready, "留在分支上，這張卡收起來").click();
    await ready.waitFor({ state: "detached" });
    await until(() => sent.length === 3, "the hub answered");
    assert.deepEqual([sent[2].path, sent[2].body, sent[2].status, inMain("b.txt").ok, exists(KAI)], ["/api/needs/dismiss", { id: id(KAI) }, 200, false, true]);
    // Loaded again: neither is back.
    await page.reload();
    await hasRead(page);
    await soon(async () => (await rightOf(page).getByRole("article").count()) === 0, "no card is back");
    assert.deepEqual(errors, []);
  } finally {
    // The command is let go and has ended before the office closes: nothing of it is left running.
    say("pass");
    await until(() => !checks().some((c) => c.status === "running"), "the check ended", 30_000).catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    await ctx.close(); await o.close();
  }
});

test("/app2 待辦, while the list is read again (1440×900): a rule half written on a refused command's card, the box it is in, a question that waits for its second press, a selection and where the column is scrolled to are as they were after another card came, after the list was read, and after the page's own beat; then 略過 on a plan to land and on a pull request that is stuck asks first and puts the card aside, nothing landed and nothing merged", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const calls: string[][] = [];
  let opened = 6;
  // (gh stood in for, as for the pull request above: one is opened and does not get there by itself.)
  const { o, nadia, done, plan, inMain } = await shop((args) => {
    calls.push(args);
    if (args[1] === "create") return { ok: true, out: `https://github.com/acme/shop/pull/${++opened}`, err: "" };
    if (args[1] === "view") return { ok: true, out: JSON.stringify({ state: "OPEN", mergeable: "MERGEABLE", reviewDecision: "APPROVED", statusCheckRollup: [], mergeCommit: null }), err: "" };
    return { ok: false, out: "", err: NO_GH };
  }, { refused: true });
  const { ctx, page, errors } = await open(b, o, 1440, 900, { clock: true });
  try {
    const a = await done("每週盤點", "a.txt", "from plan A\n"), other = await done("改結帳頁", "c.txt", "from plan B\n");
    o.hub.openPr(other.id);
    o.hub.followPrs(Date.now() + 3_600_000);
    plan("改結帳頁").pr!.stuck = "the office sent work back 3 times for this pull request and it is still not green";
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const land = card(page, "可以合併：每週盤點"), stuck = card(page, "PR 卡住，要你看：改結帳頁"), curl = card(page, "市場 被擋下：curl, jq");
    await land.waitFor({ timeout: 60_000 });
    await stuck.waitFor();
    await curl.waitFor();
    const sent = presses(page);

    // A question that waits for its second press (合併), a rule being written (自己寫規則), a selection dragged in another card's words, and the column scrolled.
    await press(land, "合併").click();
    const asked = await acts(land);
    assert.deepEqual(asked.slice(0, 2), ["先不要", "確定合併進你的專案資料夾？"]);
    await press(curl, "自己寫規則").click();
    const box = curl.getByRole("textbox");
    await box.pressSequentially("Bash(curl -s https://a.exam");
    const column = rightOf(page).locator(".col-body"), words = stuck.locator(".need-text");
    await words.scrollIntoViewIfNeeded();
    const at = (await words.boundingBox())!;
    await page.mouse.move(at.x + 2, at.y + 8);
    await page.mouse.down();
    await page.mouse.move(at.x + Math.min(160, at.width - 4), at.y + 8, { steps: 6 });
    await page.mouse.up();
    const selected = () => page.evaluate(() => getSelection()?.toString() ?? "");
    assert.ok((await selected()).length >= 4, `text was selected: ${JSON.stringify(await selected())}`);
    await box.focus({ preventScroll: true });
    await page.keyboard.type("ple/");
    await column.evaluate((e: Element) => { e.scrollTop = 90; });
    const nodes = { box: await box.elementHandle(), land: await land.elementHandle(), words: await words.elementHandle() };
    const state = async () => ({
      value: await box.inputValue(), focused: await nodes.box.evaluate((e: Element) => e === document.activeElement), selected: await selected(), asked: await acts(land),
      same: [await box.evaluate((e: Element, was: Element) => e === was, nodes.box), await land.evaluate((e: Element, was: Element) => e === was, nodes.land), await words.evaluate((e: Element, was: Element) => e === was, nodes.words)],
      scroll: await column.evaluate((e: Element) => e.scrollTop),
    });
    const was = await state();
    assert.deepEqual([was.value, was.focused, was.asked, was.same, was.scroll], ["Bash(curl -s https://a.example/", true, asked, [true, true, true], 90]);

    // 1. Another card comes (the lead asks something): the list is read and drawn again.
    await readsAgain(page, () => { o.hub.askManager(nadia.id, "盤點要不要含退貨？"); }, "needs");
    await card(page, /^Nadia 問你：盤點要不要含退貨？/).waitFor();
    assert.deepEqual(await state(), was, "after another card came");
    // 2. The list is read again with nothing changed in it.
    await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
    await readsAgain(page, () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), "needs");
    assert.deepEqual(await state(), was, "after the list was read again");
    // 3. Seven seconds of the page's own beat.
    await passes(page, 7000);
    await frames(page);
    assert.deepEqual(await state(), was, "after seven seconds of the page's own beat");
    // The typing goes on where it was. Nothing was sent by any of it.
    await page.keyboard.type("*)");
    assert.deepEqual([await box.inputValue(), sent.length, inMain("a.txt").out], ["Bash(curl -s https://a.example/*)", 0, "1"]);

    // 略過, on the plan to land: the question of before is taken back first; then asked with what it means, and put aside. Nothing is landed.
    await press(land, "先不要").click();
    await press(land, "略過").dblclick();
    await page.waitForTimeout(700);
    if (!(await land.getByRole("group", { name: "確認略過" }).count())) await press(land, "略過").click();
    assert.deepEqual([(await land.getByRole("group", { name: "確認略過" }).getByRole("button").allInnerTexts()).map((x: string) => x.trim()).sort(), sent.length], [["取消", "留在分支上，這張卡收起來"].sort(), 0]);
    await page.waitForTimeout(700);
    await press(land, "留在分支上，這張卡收起來").click();
    await land.waitFor({ state: "detached" });
    await until(() => sent.length === 1, "the hub answered");
    assert.deepEqual([sent[0].path, sent[0].body, sent[0].status, inMain("a.txt").out, plan("每週盤點").landed], ["/api/needs/dismiss", { id: `land:${a.id}` }, 200, "1", undefined]);
    // 略過, on the pull request that is stuck: the same, in its own words. Nothing is merged.
    await press(stuck, "略過").click();
    assert.deepEqual([(await stuck.getByRole("group", { name: "確認略過" }).getByRole("button").allInnerTexts()).map((x: string) => x.trim()).sort(), sent.length], [["PR 留在 GitHub 上，這張卡收起來", "取消"].sort(), 1]);
    await page.waitForTimeout(700);
    await press(stuck, "PR 留在 GitHub 上，這張卡收起來").click();
    await stuck.waitFor({ state: "detached" });
    await until(() => sent.length === 2, "the hub answered");
    assert.deepEqual([sent[1].path, sent[1].status, calls.filter((c) => c[1] === "merge").length, plan("改結帳頁").pr?.state], ["/api/needs/dismiss", 200, 0, "open"]);
    assert.match(String(sent[1].body.id), new RegExp(`^pr:${other.id}:stuck`));
    // The rule half written is still in its box. Loaded again: the two put aside are not back, and the rule is where it was.
    assert.equal(await box.inputValue(), "Bash(curl -s https://a.example/*)");
    await page.reload();
    await hasRead(page);
    await curl.waitFor();
    assert.deepEqual([await rightOf(page).getByRole("article", { name: /每週盤點|改結帳頁/ }).count(), await curl.getByRole("textbox").inputValue()], [0, "Bash(curl -s https://a.example/*)"]);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

/** Cards in the hub's own shape (src/hub/needs.ts), one of each that has a button asking to be pressed again. */
const SAMPLES = (now: number) => [
  { id: "refused:k1", kind: "refused", title: "Shop 被擋：curl", text: "Atrium：Shop 的 Kai 想執行下面這個。\n\ncurl https://example.com", options: ["allow"], office: "Shop", since: now - 60_000, rules: ["Bash(curl:*)"] },
  { id: "land:pa", kind: "land", title: "合併計畫：甲案", text: "Atrium：計畫「甲案」完成了。", options: ["land", "open pr"], office: "Shop", since: now - 70_000, review: "/review/pa" },
  { id: "land:pd", kind: "land", title: "合併計畫：丁案", text: "Atrium：計畫「丁案」完成了。", options: ["land"], office: "Shop", since: now - 80_000, review: "/review/pd" },
  { id: "branch:/work/shop\natrium/desk-sora-11112222", kind: "branch", title: "沒通過：Sora 的工作：戊案", text: "Sora 在計畫之外做的工作，在分支 atrium/desk-sora-11112222，有 1 個 commit 還不在 /work/shop 裡。", options: ["send back", "land anyway", "recheck", "judge", "delete branch"], office: "Shop", since: now - 90_000, branch: { root: "/work/shop", branch: "atrium/desk-sora-11112222" } },
  { id: "pr:pb:ready", kind: "pr", title: "合併 PR：乙案", text: "Atrium：「乙案」的 PR 準備好了。\nhttps://github.com/acme/shop/pull/7\n檢查：通過。審查：已核准。可以乾淨合併。", options: ["merge"], office: "Shop", since: now - 100_000, review: "/review/pb" },
  { id: "plan:pc", kind: "plan", title: "計畫要你核准：丙案", text: "Atrium：Nadia 提了計畫「丙案」。\n1. 做一件事（給 Kai）\n關卡：npm test", options: ["approve", "reject"], office: "Shop", since: now - 110_000 },
];
const LATER = (now: number) => ({ id: "land:pe", kind: "land", title: "合併計畫：己案", text: "Atrium：計畫「己案」完成了。", options: ["land"], office: "Shop", since: now - 10_000, review: "/review/pe" });

test("/app2 待辦, from the keyboard (1440×900 and 390×844): Enter on a button that asks (放行, 合併, 改開 PR, 照樣合併, 刪除分支, 在 GitHub 合併, 不用關卡, 略過) leaves the keyboard on the way out of the question, not on the page; Enter again sends nothing and the keyboard is back on the button that asked, and so after Escape; only Enter on the answer itself sends, once; a card that comes meanwhile moves nothing", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, look } = await desk();
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        const now = Date.now(), sent: { path: string; body: any }[] = [];
        let more = false;
        await page.route(/\/api\/needs(\?|$)/, async (route: any) => {
          const r = await answerOf(route), all = await r.json();
          await route.fulfill({ response: r, json: { ...all, needs: [...SAMPLES(now), ...(more ? [LATER(now)] : [])] } });
        });
        await page.route(/\/api\/needs\/(answer|dismiss)$/, async (route: any) => {
          sent.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
          await route.fulfill({ json: { ok: true } });
        });
        await go(page, `${o.url}${NEW}${phone ? "#needs" : ""}`);
        await hasRead(page);
        const of = (name: RegExp) => todo(page, phone).getByRole("article", { name });
        /** Where the keyboard is: the words of what has it, or "the page" when nothing has. */
        const at = () => page.evaluate(() => { const e = document.activeElement; return !e || e === document.body ? "the page" : (e.textContent ?? "").trim(); });
        const SKIP_HERE = "留在分支上，這張卡收起來", SKIP_PLAN = "先不處理，這張卡收起來";
        // card, the button that asks, the way out of its question, the answer, and the keys from the way out to the answer.
        const ASKS: [RegExp, string, string, string, string[]][] = [
          [/curl/, "放行", "先不要", "確定照上面的規則放行？", ["Tab"]],
          [/甲案/, "改開 PR", "先不要", "確定推送分支並開 PR？", ["Tab"]],
          [/甲案/, "合併", "先不要", "確定合併進你的專案資料夾？", ["Tab"]],
          [/戊案/, "照樣合併", "先不要", "還沒通過，確定照樣合併？", ["Tab"]],
          [/戊案/, "刪除分支", "先不要", "確定刪除這個分支？", ["Tab"]],
          [/乙案/, "在 GitHub 合併", "先不要", "確定在 GitHub 上合併這個 PR？", ["Tab"]],
          [/丙案/, "略過", "取消", SKIP_PLAN, ["Shift+Tab"]],
          [/丙案/, "不用關卡", "先不要", "確定核准而且不跑關卡？", ["Shift+Tab", "Shift+Tab"]],
          [/丁案/, "略過", "取消", SKIP_HERE, ["Tab"]],
        ];
        const last = new Map(ASKS.map(([c, label]) => [String(c), label]));
        for (const [name, label, out, sure, keys] of ASKS) {
          const c = of(name), was = await acts(c), why = `${label} on ${name} at ${width}`;
          await c.waitFor();
          // Enter on the button: the question, and the keyboard on the way out of it.
          await press(c, label).focus();
          await page.keyboard.press("Enter");
          await press(c, sure).waitFor();
          assert.equal(await at(), out, why);
          // Enter again: as it was, nothing sent, the keyboard on the button that asked.
          await page.keyboard.press("Enter");
          await press(c, label).waitFor();
          await frames(page);
          assert.deepEqual([await acts(c), await at(), sent.length], [was, label, 0], why);
          // Asked again and left by Escape: the same.
          await page.keyboard.press("Enter");
          await press(c, sure).waitFor();
          assert.equal(await at(), out, why);
          if (name.source === "甲案" && label === "合併") {
            // A card that comes while the question waits: the question, and the keyboard, are where they were.
            more = true;
            await readsAgain(page, look, "needs");
            await of(/己案/).waitFor();
            assert.deepEqual([await at(), await press(c, sure).count()], [out, 1], "another card came");
            if (phone) await noSideways(page);
          }
          await page.keyboard.press("Escape");
          await press(c, label).waitFor();
          await frames(page);
          assert.deepEqual([await acts(c), await at(), sent.length], [was, label, 0], `${why}, Escape`);
        }
        // Only Enter on the answer itself sends, and once: for the last button of each card (a card that was answered has nothing more to press).
        let n = 0;
        for (const [name, label, out, sure, keys] of ASKS) {
          if (last.get(String(name)) !== label) continue;
          const c = of(name), why = `${label} on ${name} at ${width}, sent`;
          await press(c, label).focus();
          await page.keyboard.press("Enter");
          await press(c, sure).waitFor();
          assert.equal(await at(), out, why);
          for (const k of keys) await page.keyboard.press(k);
          assert.deepEqual([await at(), sent.length], [sure, n], why);
          await page.keyboard.press("Enter");
          await until(() => sent.length === n + 1, why);
          n += 1;
        }
        await frames(page);
        assert.deepEqual(sent.map((x) => [x.path.split("/").pop(), x.body.id, x.body.text ?? null]), [
          ["answer", "refused:k1", "allow"], ["answer", "land:pa", "land"], ["answer", "branch:/work/shop\natrium/desk-sora-11112222", "delete branch"],
          ["answer", "pr:pb:ready", "merge"], ["answer", "plan:pc", "gate: none"], ["dismiss", "land:pd", null],
        ]);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});
