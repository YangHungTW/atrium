// 待辦 on the page written again (/app2 only): answering a card, putting one aside, and what happens around a press, in a
// real browser against a real hub (fake agents, throwaway data: test/e2e.ts). What the hub then holds is looked at in the
// hub itself, which runs in this process: an answer reached who asked, a plan began, a plan went back with its reason, what
// one office asked of another was passed on or not, a stuck plan was cancelled only at the second press, and what was put
// aside is as it was. Then the things that go wrong quietly: words half written and a selection while the list is read
// again, a card dealt with elsewhere before the press, and a phone.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
//
// Only /app2 has this 待辦: with ATRIUM_E2E_PAGE naming another page every test here is skipped and says so (the old page's
// 待辦 is test/e2e-needs.test.ts), and so it is while "needs" is not among what is written again (place.js's MOVED).
//
// The cards a real hub makes here: a question, a plan to approve, a stuck plan, a plan done with nothing to land, a branch
// left outside a plan, refused commands, an office with no project, a document to look at, a hand-over between offices.
// Not made here, and tested only as samples drawn in node (test/web-needs.test.ts): someone waiting in their terminal
// (waiting: it takes a live terminal), work held back by a limit (held), a pull request (pr: it takes GitHub), and the other
// looks of a branch's card (ready to land, a clash, being resolved or judged, failed). A finished plan's card with something to
// land (ready, gate outdated, a clash, being resolved) is test/e2e-gates.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, signIn, go, hasRead, until, soon, frames, passes, readsAgain, noSideways, floorOf, rightOf, tabBar, answerOf } from "./e2e.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { focusOf, toTalk } from "./e2e.ts";
import { linkOf } from "../src/hub/web/need-model.js";
import { PAGE } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";

type O = Awaited<ReturnType<typeof office>>;
const NEW = "/app2";
/** Whether these tests are for the page under test; when not, the test is skipped and says why. (No page named: they run, on /app2.) */
function here(t: any) {
  if (process.env.ATRIUM_E2E_PAGE && PAGE !== NEW) { t.skip(`只有新畫面（${NEW}）有這個待辦；ATRIUM_E2E_PAGE 是 ${PAGE}，舊畫面的待辦在 test/e2e-needs.test.ts`); return false; }
  if (!MOVED.includes("needs")) { t.skip("待辦還沒搬到新畫面（place.js 的 MOVED 沒有 needs）"); return false; }
  return true;
}
const ITEMS = (title: string) => [{ id: "t1", to: "Kai", title, body: `${title}.`, accept: ["做完了"] }];

/** A page of its own, signed in, that keeps what goes wrong in it. `clock`: its timers are moved on by the test (passes), not waited for. */
async function open(b: any, o: O, width: number, height: number, opts: { phone?: boolean; clock?: boolean } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: !!opts.phone, isMobile: !!opts.phone, colorScheme: "dark" });
  const page = await ctx.newPage(), errors: string[] = [];
  if (opts.clock) await page.clock.install();
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  // A refusal of the hub's is an answer, not an error of the page's: the browser's own line about it is left out, anything the page itself logs is kept.
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "") && !/Failed to load resource/.test(m.text())) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  await signIn(page, o);
  return { ctx, page, errors };
}
/** Shop with its lead Nadia and Kai, and Mona who leads Main (another office, which Shop does not take work from without the user). */
async function team(opts: Parameters<typeof office>[0] = {}) {
  const o = await office({ noKai: true, ...opts });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const nadia = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: shop.id, cwd: o.shop });
  const kai = await o.hub.hire({ platform: "claude", role: "worker", name: "Kai", office: shop.id, cwd: o.shop });
  const mona = await o.hub.hire({ platform: "claude", role: "manager", name: "Mona" });
  // What each of them is told is kept, as their terminal would have it: the three agents in the order hired.
  const heard: string[][] = o.adapters.map(() => []);
  for (const [i, agent] of o.adapters.entries()) {
    const prompt = agent.prompt.bind(agent) as (text?: string) => Promise<void>;
    (agent as any).prompt = async (text: string) => { heard[i].push(String(text)); return prompt(text); };
  }
  /** What Nadia (0), Kai (1) or Mona (2) was told: what reached their terminal, and the tasks given to them. Someone at work hears at the end of their turn: it is ended. */
  const told = async (who: 0 | 1 | 2, what: RegExp) => {
    const id = [nadia, kai, mona][who].id, all = () => `${heard[who].join("\n---\n")}\n---\n${toldTo(o, id)}`;
    if (!what.test(all())) o.adapters[who].finish();
    await until(() => what.test(all()), () => `${["Nadia", "Kai", "Mona"][who]} is told ${what}: ${all().slice(-600)}`);
  };
  /** Nadia asks the user: the question's card id. */
  const ask = (text: string, options?: string[]) => { o.hub.askManager(nadia.id, text, options); return `question:${o.hub.snapshot().questions.find((q) => q.text === text)!.id}`; };
  /** Nadia submits a plan: the plan. */
  const plan = (title: string, more: object = {}) => { o.hub.submitPlan(nadia.id, title, ITEMS(title).map((i) => ({ ...i, ...more }))); return o.hub.snapshot().plans.find((p) => p.title === title)!; };
  /** Mona asks Shop for something: the referral. */
  const refer = (text: string) => { o.hub.askOffice(mona.id, "Shop", text); return o.hub.referrals.find((r) => r.text === text)!; };
  return { o, shop, nadia, kai, mona, ask, plan, refer, told, heard };
}
/** 待辦 where it is at this width: the right column, wide; its tab on a phone. */
const todo = (page: any, phone = false) => (phone ? floorOf(page) : rightOf(page));
/** A card by the beginning of its title. */
const card = (page: any, title: string | RegExp, phone = false) => todo(page, phone).getByRole("article", { name: title });
const waits = (o: O) => needs(o.hub).map((n) => n.id);
/** What the hub was sent for the cards, from now on: each press that reached it. */
function presses(page: any) {
  const seen: { path: string; body: any; status?: number; said?: any }[] = [];
  page.on("response", async (r: any) => {
    const path = new URL(r.url()).pathname;
    if (r.request().method() !== "POST" || !path.startsWith("/api/needs/")) return;
    const row = { path, body: r.request().postDataJSON(), status: r.status(), said: undefined as any };
    seen.push(row);
    row.said = await r.json().catch(() => undefined);
  });
  return seen;
}
/** What was told to someone since, as the hub keeps it: the tasks given to them, their words. */
const toldTo = (o: O, id: string) => o.hub.snapshot().tasks.filter((t) => t.assigneeId === id).map((t) => `${t.title}\n${t.body}`).join("\n---\n");

test("/app2 待辦, answering on the card (1440×900): an answer reaches who asked, a plan begins, a plan goes back with its reason, a hand-over is passed on or not with a reason, a stuck plan is cancelled at the second press; loaded again, none of them is there", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, kai, ask, plan, refer, told, heard } = await team();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const picked = ask("清單要用哪一種格式？", ["CSV", "JSON"]), worded = ask("連假前要不要上線？");
    const begun = plan("每週盤點"), back = plan("改結帳頁");
    const passed = refer("請幫忙匯出上個月的訂單。"), kept = refer("請把倉庫鑰匙交給我們。");
    // A plan that is stuck: approved, and its item's own command fails twice.
    const broken = plan("修測試", { verify: "echo two tests failed; exit 3" });
    o.hub.resolvePlan(broken.id, true);
    const kaiAgent = o.adapters[1]; // hired second: Nadia, Kai, Mona
    o.hub.reportDone(kai.id, "fixed"); kaiAgent.finish();
    await until(() => o.hub.snapshot().plans.find((p) => p.id === broken.id)!.items[0].verifyRun?.status === "failed" || o.hub.snapshot().plans.find((p) => p.id === broken.id)!.status === "blocked", "the command ran once");
    await until(() => o.hub.snapshot().employees.find((e) => e.id === kai.id)!.status === "working" || o.hub.snapshot().plans.find((p) => p.id === broken.id)!.status === "blocked", "Kai is asked to fix it");
    if (o.hub.snapshot().plans.find((p) => p.id === broken.id)!.status !== "blocked") { o.hub.reportDone(kai.id, "fixed, really"); kaiAgent.finish(); }
    await until(() => o.hub.snapshot().plans.find((p) => p.id === broken.id)!.status === "blocked", "the plan is stuck");
    const stuck = () => waits(o).find((id) => id.startsWith(`stuck:${broken.id}:`));
    assert.ok(stuck(), `a stuck card waits: ${waits(o).join(", ")}`);

    const sent = presses(page);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const part = rightOf(page).getByRole("region", { name: "要你決定" });
    await part.waitFor();
    await soon(async () => (await part.getByRole("article").count()) === 7, "seven cards are the user's to decide");
    assert.equal(await page.getByRole("region", { name: "主欄" }).getByText("7 等你").count(), 1);

    // 1. A question with options: one to a line; pressed, the hub takes it once, who asked is told, the card goes.
    const q = card(page, "Nadia 問你：清單要用哪一種格式？");
    assert.deepEqual(await q.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["CSV", "JSON", "用自己的話"]);
    const [first, second] = await Promise.all(["CSV", "JSON"].map((x) => q.getByRole("button", { name: x, exact: true }).boundingBox()));
    assert.ok(second!.y >= first!.y + first!.height, "an option to a line");
    await q.getByRole("button", { name: "JSON", exact: true }).click();
    await q.waitFor({ state: "detached" });
    assert.deepEqual(sent.map((s) => [s.path, s.body, s.status]), [["/api/needs/answer", { id: picked, text: "JSON" }, 200]]);
    assert.ok(!waits(o).includes(picked));
    await told(0, /Answer from the user to your question "清單要用哪一種格式？":\nJSON/);

    // 2. In one's own words: the box opens, nothing is sent while nothing is written, Shift+Enter is a new line, Enter sends.
    const w = card(page, "Nadia 問你：連假前要不要上線？");
    await w.getByRole("button", { name: "用自己的話" }).click();
    const box = w.getByRole("textbox", { name: "用自己的話回答" });
    await box.waitFor();
    assert.ok(await box.evaluate((e: Element) => e === document.activeElement), "the box is where the typing goes");
    await w.getByRole("button", { name: "送出" }).click();
    assert.equal(await w.getByRole("alert").innerText(), "還沒有寫字");
    await box.pressSequentially("先不要");
    assert.equal(await w.getByRole("alert").count(), 0, "the note goes once there are words");
    await box.press("Shift+Enter");
    await box.pressSequentially("等測試過了再說");
    assert.equal(await box.inputValue(), "先不要\n等測試過了再說");
    assert.equal(sent.length, 1, "nothing was sent yet");
    await box.press("Enter");
    await w.waitFor({ state: "detached" });
    assert.deepEqual([sent[1].body, sent[1].status], [{ id: worded, text: "先不要\n等測試過了再說" }, 200]);
    await told(0, /連假前要不要上線？":\n先不要\n等測試過了再說/);

    // 3. A plan approved: it begins (Kai has its item), and its card goes.
    const a = card(page, "核准計畫：每週盤點");
    assert.deepEqual(await a.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["核准", "退回", "換關卡", "不用關卡", "略過"]);
    // Another gate is asked for on the card itself: nothing leads to the old page for it. (What 換關卡 and 不用關卡 do: the tests of their own below.)
    assert.deepEqual([await a.getByText(/要換關卡請到舊畫面/).count(), await a.getByRole("link", { name: "到舊畫面的待辦" }).count()], [0, 0]);
    await a.getByRole("button", { name: "核准" }).click();
    await a.waitFor({ state: "detached" });
    assert.equal(o.hub.snapshot().plans.find((p) => p.id === begun.id)!.status, "running");
    await told(1, /每週盤點/);

    // 4. A plan sent back: without a reason nothing is sent and the card says so; with one ("好", which alone would read as a yes) it goes back with it.
    const r = card(page, "核准計畫：改結帳頁");
    await r.getByRole("button", { name: "退回" }).click();
    const reason = r.getByRole("textbox", { name: "退回的原因" });
    await reason.waitFor();
    assert.equal(await r.getByRole("alert").innerText(), "要寫原因");
    await r.getByRole("button", { name: "退回" }).click();
    assert.equal(await r.getByRole("alert").innerText(), "要寫原因");
    assert.equal(sent.length, 3, "nothing was sent without a reason");
    assert.equal(o.hub.snapshot().plans.find((p) => p.id === back.id)!.status, "proposed");
    await reason.fill("好");
    await r.getByRole("button", { name: "退回" }).click();
    await r.waitFor({ state: "detached" });
    assert.deepEqual(sent[3].body, { id: `plan:${back.id}`, text: "reject: 好" });
    assert.equal(o.hub.snapshot().plans.some((p) => p.id === back.id && p.status !== "rejected"), false, "the plan did not begin");
    await told(0, /Reason: 好/);

    // 5. What Main asks of Shop: passed on, Shop's lead has it; not passed on needs a reason, and Mona hears it.
    const p = card(page, "Main 想轉交給 Shop：請幫忙匯出上個月的訂單。");
    assert.deepEqual(await p.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["同意轉交", "不轉交"]);
    await p.getByRole("button", { name: "同意轉交" }).click();
    await p.waitFor({ state: "detached" });
    assert.ok(!o.hub.referrals.some((x) => x.id === passed.id));
    await told(0, /請幫忙匯出上個月的訂單。/);
    const k = card(page, "Main 想轉交給 Shop：請把倉庫鑰匙交給我們。");
    await k.getByRole("button", { name: "不轉交" }).click();
    assert.equal(await k.getByRole("alert").innerText(), "要寫原因");
    await k.getByRole("textbox", { name: "不轉交的原因" }).fill("鑰匙不外借");
    await k.getByRole("button", { name: "不轉交" }).click();
    await k.waitFor({ state: "detached" });
    assert.deepEqual(sent.at(-1)!.body, { id: `referral:${kept.id}`, text: "reject: 鑰匙不外借" });
    assert.ok(!o.hub.referrals.some((x) => x.id === kept.id));
    await told(2, /鑰匙不外借/);
    assert.doesNotMatch(`${heard[0].join("\n")}\n${toldTo(o, o.hub.snapshot().employees.find((e) => e.name === "Nadia")!.id)}`, /倉庫鑰匙/, "Shop never got it");

    // 6. A stuck plan: the first press only asks, and can be taken back; the second cancels it.
    const s = card(page, "計畫卡住，等負責人處理：修測試");
    assert.deepEqual(await s.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["取消計畫", "用自己的話"]);
    const before = sent.length;
    await s.getByRole("button", { name: "取消計畫" }).click();
    await s.getByRole("button", { name: "確定取消計畫？" }).waitFor();
    assert.equal(o.hub.snapshot().plans.find((x) => x.id === broken.id)!.status, "blocked");
    await s.getByRole("button", { name: "先不要" }).click();
    await s.getByRole("button", { name: "取消計畫", exact: true }).click();
    assert.equal(sent.length, before, "asked twice, sent nothing");
    await s.getByRole("button", { name: "確定取消計畫？" }).click();
    await s.waitFor({ state: "detached" });
    assert.deepEqual(sent.at(-1)!.body, { id: stuck() ?? sent.at(-1)!.body.id, text: "cancel plan" });
    assert.equal(o.hub.snapshot().plans.find((x) => x.id === broken.id)!.status, "cancelled");

    // Everything went through the two addresses a card has, each once.
    assert.deepEqual([...new Set(sent.map((x) => x.path))], ["/api/needs/answer"]);
    assert.equal(sent.length, 7);
    assert.ok(sent.every((x) => x.status === 200));
    await rightOf(page).getByText("沒有要你決定的事").waitFor();
    // Loaded again: none of them comes back.
    await page.reload();
    await hasRead(page);
    await rightOf(page).getByText("沒有要你決定的事").waitFor();
    assert.equal(await rightOf(page).getByRole("article").count(), 0);
    assert.deepEqual(waits(o), []);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, putting a card aside (1440×900): 略過 asks once, and then the question still waits for its answer and the plan to be approved; the cards do not come back", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask, plan } = await team();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const q = ask("要不要換供應商？", ["要", "不要"]), p = plan("換供應商");
    const sent = presses(page);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const a = card(page, "核准計畫：換供應商");
    await a.getByRole("button", { name: "略過" }).click();
    const sure = a.getByRole("group", { name: "確認略過" });
    assert.deepEqual(await sure.getByRole("button").allInnerTexts(), ["先不處理，這張卡收起來", "取消"]);
    // Taken back: the card's own buttons again, nothing sent.
    await sure.getByRole("button", { name: "取消" }).click();
    assert.deepEqual(await a.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["核准", "退回", "換關卡", "不用關卡", "略過"]);
    assert.equal(sent.length, 0);
    await a.getByRole("button", { name: "略過" }).click();
    await a.getByRole("button", { name: "先不處理，這張卡收起來" }).click();
    await a.waitFor({ state: "detached" });
    assert.deepEqual(sent.map((s) => [s.path, s.body, s.status]), [["/api/needs/dismiss", { id: `plan:${p.id}` }, 200]]);
    assert.equal(o.hub.snapshot().plans.find((x) => x.id === p.id)!.status, "proposed", "the plan still waits to be approved");
    // A question has no 略過 of its own (its buttons are its answers): it is answered, or left.
    assert.deepEqual(await card(page, "Nadia 問你：要不要換供應商？").getByRole("button").allInnerTexts(), ["要", "不要", "用自己的話"]);
    assert.ok(o.hub.snapshot().questions.some((x) => `question:${x.id}` === q), "the question still waits for its answer");
    assert.deepEqual(waits(o), [q]);
    await page.reload();
    await hasRead(page);
    await card(page, "Nadia 問你：要不要換供應商？").waitFor();
    assert.equal(await rightOf(page).getByRole("article").count(), 1, "the plan's card does not come back");
    assert.equal(o.hub.snapshot().plans.find((x) => x.id === p.id)!.status, "proposed");
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, while the list is read again (1440×900): words half written, the box they are in, a selection and where the column is scrolled to are as they were after another card changed, after the list was read, and after the page's own beat", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, nadia, ask, plan } = await team();
  const { ctx, page, errors } = await open(b, o, 1440, 900, { clock: true });
  try {
    ask("要不要換供應商？\n第二行\n第三行\n第四行");
    for (const title of ["換供應商", "搬倉庫", "改結帳頁", "每週盤點"]) plan(title);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const q = card(page, "Nadia 問你：要不要換供應商？"), p = card(page, "核准計畫：搬倉庫");
    await p.getByRole("button", { name: "退回" }).click();
    const box = p.getByRole("textbox", { name: "退回的原因" });
    await box.pressSequentially("太趕了，先");
    // A selection in another card's words, made as a person does: dragged.
    const words = card(page, "核准計畫：換供應商").locator(".need-text"), at = (await words.boundingBox())!;
    await page.mouse.move(at.x + 2, at.y + 8);
    await page.mouse.down();
    await page.mouse.move(at.x + Math.min(160, at.width - 4), at.y + 8, { steps: 6 });
    await page.mouse.up();
    const selected = () => page.evaluate(() => getSelection()?.toString() ?? "");
    const picked = await selected();
    assert.ok(picked.length >= 4, `text was selected: ${JSON.stringify(picked)}`);
    // The box again, without the mouse (a press elsewhere would end the selection): the typing goes on in it.
    await box.focus();
    await page.keyboard.type("等");
    const column = rightOf(page).locator(".col-body");
    await column.evaluate((e: Element) => { e.scrollTop = 120; });
    const nodes = { box: await box.elementHandle(), card: await p.elementHandle(), words: await words.elementHandle() };
    const state = async () => ({
      value: await box.inputValue(), focused: await nodes.box.evaluate((e: Element) => e === document.activeElement), selected: await selected(),
      same: [await box.evaluate((e: Element, was: Element) => e === was, nodes.box), await p.evaluate((e: Element, was: Element) => e === was, nodes.card), await words.evaluate((e: Element, was: Element) => e === was, nodes.words)],
      scroll: await column.evaluate((e: Element) => e.scrollTop),
    });
    const was = await state();
    assert.deepEqual([was.value, was.focused, was.same, was.scroll], ["太趕了，先等", true, [true, true, true], 120]);

    // 1. Another card changes: the question is answered elsewhere and another is asked; the list is read and drawn again.
    await readsAgain(page, async () => { await answerNeed(o.hub, needs(o.hub).find((n) => n.kind === "question")!.id, "要"); o.hub.askManager(nadia.id, "那什麼時候換？"); }, "needs");
    await q.waitFor({ state: "detached" });
    await card(page, "Nadia 問你：那什麼時候換？").waitFor();
    assert.deepEqual(await state(), was, "after another card changed");
    // 2. The list is read again with nothing changed in it (the hub says something else changed).
    await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
    await readsAgain(page, () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), "needs");
    assert.deepEqual(await state(), was, "after the list was read again");
    // 3. The page's own beat (its clocks tick every second, its asking every few): seven seconds of it.
    await passes(page, 7000);
    await frames(page);
    assert.deepEqual(await state(), was, "after seven seconds of the page's own beat");
    // And the typing goes on where it was; sent, it is the reason whole.
    await page.keyboard.type("下週");
    assert.equal(await box.inputValue(), "太趕了，先等下週");
    const sent = presses(page);
    await p.getByRole("button", { name: "退回" }).click();
    await p.waitFor({ state: "detached" });
    assert.deepEqual(sent.map((s) => s.body.text), ["reject: 太趕了，先等下週"]);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦, a card dealt with elsewhere before the press (1440×900): the card says 這張卡已經在別處處理掉了, has no button, nothing is sent again and nothing is logged as an error; read again, it is gone", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask } = await team();
  const { ctx, page, errors } = await open(b, o, 1440, 900);
  try {
    const id = ask("要不要換供應商？", ["要", "不要"]);
    await go(page, `${o.url}${NEW}`);
    await hasRead(page);
    const q = card(page, "Nadia 問你：要不要換供應商？");
    await q.waitFor();
    // From now on the page is not told the list changed: what it asks of the list is held until let go.
    let letGo!: () => void;
    const held = new Promise<void>((r) => { letGo = r; });
    await page.route(/\/api\/needs(\?|$)/, async (route: any) => { await held; await route.continue(); });
    await answerNeed(o.hub, id, "不要");
    assert.deepEqual(waits(o), []);
    const sent = presses(page);
    await q.getByRole("button", { name: "要", exact: true }).click();
    const gone = q.getByRole("alert");
    await gone.waitFor();
    assert.equal(await gone.innerText(), "這張卡已經在別處處理掉了");
    assert.equal(await q.getByRole("button").count(), 0, "nothing left to press");
    await until(() => sent.length === 1 && sent[0].said !== undefined, "the hub's answer was read");
    // What the hub answers a card that no longer waits: the page tells it by exactly this.
    assert.deepEqual(sent.map((s) => [s.path, s.body, s.status, s.said]), [["/api/needs/answer", { id, text: "要" }, 400, { error: "that no longer waits for an answer" }]]);
    letGo();
    await q.waitFor({ state: "detached" });
    await rightOf(page).getByText("沒有要你決定的事").waitFor();
    assert.equal(sent.length, 1, "sent once");
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

test("/app2 待辦 on a phone (390×844): every button is a finger's height, nothing scrolls sideways, Enter is a new line and the button sends; where nothing can be done here, why and where is said beside it", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask, plan, told } = await team({ refused: true });
  const { ctx, page, errors } = await open(b, o, 390, 844, { phone: true });
  try {
    const q = ask("連假前要不要上線？這一題的字很長很長很長很長很長很長很長很長很長很長很長很長", ["要，而且這個選項的字也很長很長很長很長很長很長很長很長很長很長很長很長很長很長", "不要"]);
    plan("每週盤點_沒有空白的很長標題_" + "x".repeat(60));
    await go(page, `${o.url}${NEW}#needs`);
    await hasRead(page);
    const part = floorOf(page).getByRole("region", { name: "要你決定" });
    await part.waitFor();
    await soon(async () => (await part.getByRole("article").count()) === 5, "the question, the plan and three refused commands");
    assert.equal(await tabBar(page).getByRole("button", { name: /^待辦/ }).innerText().then((x: string) => x.replace(/\s+/g, "")), "待辦5");
    // Open every box and every second press there is, then measure all that can be pressed.
    const a = card(page, /^核准計畫：每週盤點/, true), c = card(page, /^Nadia 問你：連假前要不要上線/, true);
    await a.getByRole("button", { name: "退回" }).click();
    await c.getByRole("button", { name: "用自己的話" }).click();
    const tall = async () => {
      const all = await part.locator("button, a.btn, textarea").evaluateAll((els: Element[]) => els.map((e) => { const r = e.getBoundingClientRect(); return { what: (e.textContent || e.getAttribute("aria-label") || "").slice(0, 16), h: Math.round(r.height), right: Math.round(r.right), left: Math.round(r.left) }; }));
      assert.ok(all.length >= 12, `${all.length} things to press`);
      for (const x of all) assert.ok(x.h >= 44 && x.left >= 0 && x.right <= 390, `${JSON.stringify(x)}: a finger's height, inside the screen`);
    };
    await tall();
    assert.ok(await noSideways(page));
    assert.ok(await part.evaluate((e: Element) => e.scrollWidth <= e.clientWidth), "the list itself does not scroll sideways");
    // Another gate is asked for on the card: its two buttons are there, and nothing sends to the old page for it.
    assert.deepEqual([await a.getByRole("button", { name: "換關卡" }).isVisible(), await a.getByRole("button", { name: "不用關卡" }).isVisible(), await a.getByRole("note").count(), await a.getByText(/到舊畫面/).count()], [true, true, 0, 0]);
    // A refused command with no rule to offer is decided here now: why it cannot be allowed as it is and what to do instead are in sight, with the box to write a rule in; no 放行 to press.
    const refused = card(page, "市場 被擋下：shell", true);
    assert.match(await refused.getByRole("note").innerText(), /^這張不能直接放行\s*它讀的資料夾範圍太大（根目錄、家目錄或更上層，或這個崗位資料夾的上層），辦公室不建議開放這麼大的範圍。\s*要讓它通過：在下面寫一條規則/);
    assert.ok(await refused.getByRole("note").isVisible() && await refused.getByRole("textbox", { name: "自己寫規則，一行一條" }).isVisible());
    assert.deepEqual([await refused.getByRole("button", { name: "放行", exact: true }).count(), await refused.getByRole("link", { name: "到舊畫面處理" }).count()], [0, 0]);
    // A phone's keyboard has no Shift: Enter is a new line there, and the button sends.
    const sent = presses(page), box = c.getByRole("textbox", { name: "用自己的話回答" });
    await box.pressSequentially("先不要");
    await box.press("Enter");
    await box.pressSequentially("下週再說");
    assert.equal(await box.inputValue(), "先不要\n下週再說");
    assert.equal(sent.length, 0);
    await tall();
    await c.getByRole("button", { name: "送出" }).click();
    await c.waitFor({ state: "detached" });
    assert.deepEqual(sent.map((s) => [s.body, s.status]), [[{ id: q, text: "先不要\n下週再說" }, 200]]);
    await told(0, /先不要\n下週再說/);
    // The plan's reason, half written, was not touched by the list being read again for the answer.
    assert.equal(await a.getByRole("textbox", { name: "退回的原因" }).count(), 1);
    assert.ok(await noSideways(page));
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await o.close(); }
});

// ---- a card's own address ---------------------------------------------------------------------

const GONE_CARD = "這張卡已經不在待辦裡：處理過了，或事情已經往下走了。";
/** The one card the address names, as the page marks it. */
const current = (page: any, phone = false) => todo(page, phone).locator('[aria-current="true"]');
/** Whether all of an element's first line is inside what can be seen of the screen (and of the column it scrolls in). */
const inSight = (el: any) => el.evaluate((e: Element) => {
  const r = e.getBoundingClientRect(), box = e.closest(".col-body")?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  return r.top >= Math.max(0, box.top) - 1 && r.top + 40 <= Math.min(innerHeight, box.bottom) && r.left >= 0 && r.right <= innerWidth;
});

test("/app2 待辦, a card's own address (1440×900 and 390×844): opened directly, that card is in sight, marked and with all its words; the same after loading again; a document's card, whose id has a new line and slashes, there and back", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, nadia, ask, plan } = await team();
  try {
    // Enough cards that the one named is far below what is seen at first, and long enough to be folded where it is not named.
    for (const title of ["換供應商", "搬倉庫", "改結帳頁", "每週盤點", "整理庫存", "寫週報"]) plan(title);
    const q = ask(Array.from({ length: 12 }, (_, i) => `要不要換供應商？第 ${i + 1} 行`).join("\n"));
    // The office's own folder for Shop's documents (made when Nadia was hired, by the office's name).
    mkdirSync(join(o.dir, "docs", "Shop", "flows"), { recursive: true });
    writeFileSync(join(o.dir, "docs", "Shop", "flows", "checkout.html"), "<title>結帳流程</title><p>草稿</p>");
    assert.match(o.hub.shareDoc(nadia.id, join(o.dir, "docs", "Shop", "flows", "checkout.html"), { review: true }), /waits for the user/);
    const doc = needs(o.hub).find((n) => n.kind === "doc")!;
    assert.ok(doc.id.includes("\n") && doc.id.includes("/"), `a document's id has a new line and a slash: ${JSON.stringify(doc.id)}`);
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        for (const [id, title] of [[q, /^Nadia 問你：要不要換供應商/], [doc.id, /checkout\.html/]] as const) {
          await go(page, `${o.url}${NEW}${linkOf(id)}`);
          for (const again of [false, true]) {
            if (again) await page.reload();
            await hasRead(page);
            const it = current(page, phone);
            await it.waitFor();
            assert.equal(await it.count(), 1, "one card is marked");
            assert.match((await it.getAttribute("aria-label"))!, title);
            await soon(() => inSight(it), `${width}: the card named is in sight${again ? " after loading again" : ""}`);
            assert.equal(await it.evaluate((e: Element) => getComputedStyle(e).outlineStyle), "solid", "set apart to the eye too");
            // Its own link is that address, as the browser has it now.
            assert.equal(await it.getByRole("link", { name: "這張卡的網址" }).getAttribute("href"), linkOf(id));
            assert.equal(await page.evaluate(() => location.hash), linkOf(id));
            if (id === q) {
              assert.equal(await it.getByRole("button", { name: "收起" }).getAttribute("aria-expanded"), "true");
              assert.ok(await it.getByText("第 12 行").isVisible(), "all its words are shown");
            }
            assert.equal(await todo(page, phone).getByText(GONE_CARD).count(), 0);
            assert.ok(await noSideways(page));
          }
        }
        // From one card to another by its own link: the mark moves, the first is no longer it.
        const other = card(page, "核准計畫：換供應商", phone);
        await other.getByRole("link", { name: "這張卡的網址" }).click();
        await soon(async () => (await current(page, phone).getAttribute("aria-label")) === "核准計畫：換供應商", "the mark moved");
        assert.equal(await current(page, phone).count(), 1);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

test("/app2 待辦, an address that names no card (1440×900 and 390×844): an id that is not there, one dealt with, a broken encoding and a megabyte after # say so within a second, with the way to all cards; nothing breaks", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask, plan } = await team();
  try {
    const q = ask("要不要換供應商？", ["要", "不要"]);
    plan("換供應商");
    await answerNeed(o.hub, q, "要");
    const addresses: [string, string][] = [["an id that is not there", "#needs/plan%3Anothing-like-it"], ["a card dealt with", linkOf(q)!], ["a broken encoding", "#needs/%E0%A4%A"], ["a lone %", "#needs/%"], ["a megabyte", "#needs/" + "x".repeat(1 << 20)], ["a megabyte that cannot be read", "#needs/" + "%".repeat(1 << 20)]];
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        for (const [what, hash] of addresses) {
          await go(page, `${o.url}${NEW}`);
          await hasRead(page);
          // The page is there and has read the office: from the address changing to the words being on the screen is the page's own time.
          const took = await page.evaluate(async ([to, words]: string[]) => {
            const began = performance.now();
            location.hash = to;
            while (!document.body.innerText.includes(words)) { if (performance.now() - began > 5000) return -1; await new Promise((r) => requestAnimationFrame(r)); }
            return performance.now() - began;
          }, [hash, GONE_CARD]);
          assert.ok(took >= 0 && took < 1000, `${width}, ${what}: said in ${Math.round(took)} ms`);
          const note = todo(page, phone).getByRole("status").filter({ hasText: GONE_CARD });
          assert.ok(await note.isVisible(), what);
          assert.equal(await current(page, phone).count(), 0, what);
          assert.equal(await card(page, "核准計畫：換供應商", phone).count(), 1, `${what}: the list is still there`);
          assert.ok(await noSideways(page), what);
          // Opened at that address from nothing (not for the megabytes: an address that long is the browser's to refuse, not the page's).
          if (hash.length < 2000) {
            await go(page, `${o.url}/app2?fresh=${encodeURIComponent(what)}${hash}`);
            await hasRead(page);
            await todo(page, phone).getByText(GONE_CARD).waitFor();
          }
          // 看全部待辦: the plain list, and the note goes.
          const all = todo(page, phone).getByRole("link", { name: "看全部待辦" });
          assert.ok((await all.boundingBox())!.height >= 44);
          await all.click();
          await todo(page, phone).getByText(GONE_CARD).waitFor({ state: "detached" });
          assert.equal(await page.evaluate(() => location.hash), "#needs");
          assert.equal(await card(page, "核准計畫：換供應商", phone).count(), 1);
        }
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

test("/app2, a person's panel (1440×900 and 390×844): above their conversation a row says how many things of theirs wait, each a link to its card; pressed, that card is the one marked; someone with none has no such row", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask, plan } = await team();
  try {
    for (const title of ["換供應商", "搬倉庫", "改結帳頁", "每週盤點"]) plan(title);
    const first = ask("清單要用哪一種格式？", ["CSV", "JSON"]);
    let second = ask("連假前要不要上線？");
    const panel = async (page: any, name: string) => {
      const unfold = floorOf(page).getByRole("button", { name: /展開/ });
      if (await unfold.count()) await unfold.first().click();
      await floorOf(page).getByRole("button", { name: new RegExp(name) }).first().click();
      await toTalk(page);
      await focusOf(page).getByRole("log", { name: `${name} 的對話` }).waitFor();
    };
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        await go(page, `${o.url}${NEW}#board`);
        await hasRead(page);
        // Kai asked nothing and waits for nothing (the plans are Nadia's, and a plan is nobody's card): no row.
        await panel(page, "Kai");
        assert.equal(await focusOf(page).getByRole("navigation").count(), 0, "Kai has no such row");
        if (phone) { await page.goBack().catch(() => {}); await go(page, `${o.url}${NEW}#board`); await hasRead(page); }
        await panel(page, "Nadia");
        const row = focusOf(page).getByRole("navigation", { name: "Nadia 有 2 件事等你" });
        await row.waitFor();
        assert.equal(await row.getByText("Nadia 有 2 件事等你", { exact: true }).count(), 1);
        const links = row.getByRole("link");
        assert.deepEqual(await links.allInnerTexts(), ["Nadia 問你：清單要用哪一種格式？", "Nadia 問你：連假前要不要上線？"]);
        assert.deepEqual(await links.evaluateAll((all: Element[]) => all.map((a) => a.getAttribute("href"))), [linkOf(first), linkOf(second)]);
        for (const box of await links.evaluateAll((all: Element[]) => all.map((a) => { const r = a.getBoundingClientRect(); return { h: r.height, left: r.left, right: r.right }; }))) assert.ok(box.h >= 44 && box.left >= 0 && box.right <= width, JSON.stringify(box));
        // The row stays above the conversation: the cards are not drawn again in the panel.
        assert.equal(await focusOf(page).getByRole("article", { name: /^Nadia 問你/ }).count(), 0);
        assert.ok(await noSideways(page));
        await links.nth(1).click();
        const it = current(page, phone);
        await it.waitFor();
        assert.equal(await it.getAttribute("aria-label"), "Nadia 問你：連假前要不要上線？");
        assert.equal(await page.evaluate(() => location.hash), linkOf(second));
        await soon(() => inSight(it), `${width}: the card is in sight`);
        // Wide, 待辦 is beside the panel, which stays; on a phone it is a tab of its own, and the panel is out of its way.
        if (phone) await soon(async () => !(await focusOf(page).getByRole("log").isVisible().catch(() => false)), "the panel closed");
        else assert.ok(await row.isVisible(), "the panel is still there");
        // Answered there: the row counts one less (wide: seen at once in the panel that stayed).
        await it.getByRole("button", { name: "用自己的話" }).click();
        await it.getByRole("textbox", { name: "用自己的話回答" }).fill("先不要");
        await it.getByRole("button", { name: "送出" }).click();
        await card(page, "Nadia 問你：連假前要不要上線？", phone).waitFor({ state: "detached" });
        await todo(page, phone).getByText(GONE_CARD).waitFor();
        if (!phone) {
          await focusOf(page).getByRole("navigation", { name: "Nadia 有 1 件事等你" }).waitFor();
          assert.deepEqual(await focusOf(page).getByRole("navigation").getByRole("link").allInnerTexts(), ["Nadia 問你：清單要用哪一種格式？"]);
        }
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
      // For the next width: the question answered is asked again.
      second = ask("連假前要不要上線？");
    }
  } finally { await o.close(); }
});

// ---- the whole list: its two parts, and every card a real hub makes ---------------------------

test("/app2 待辦, the list whole (1440×900 and 390×844): 要你決定 and 讓你知道 with how many each, the number beside the page's name counting the first only; each card a real hub makes with its kind and what can be pressed; one decided on the old page has a line saying so and no button that answers; 知道了 and 看過了 put a card away for good", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, nadia, kai, ask, plan } = await team({ noKai: false, refused: true });
  try {
    // A plan done with nothing to land (it only tells), then one that is stuck, one to approve, a question, a document, an office that lost its project.
    const empty = plan("看一下庫存");
    o.hub.resolvePlan(empty.id, true);
    o.hub.reportDone(kai.id, "看過了，不用改"); o.adapters[1].finish();
    await until(() => o.hub.snapshot().plans.find((p) => p.id === empty.id)!.status === "done", "the plan is done");
    const broken = plan("修測試", { verify: "echo two tests failed; exit 3" }), stuckNow = () => o.hub.snapshot().plans.find((p) => p.id === broken.id)!.status === "blocked";
    o.hub.resolvePlan(broken.id, true);
    o.hub.reportDone(kai.id, "fixed"); o.adapters[1].finish();
    await until(() => stuckNow() || o.hub.snapshot().employees.find((e) => e.id === kai.id)!.status === "working", "Kai is asked to fix it");
    if (!stuckNow()) { o.hub.reportDone(kai.id, "fixed, really"); o.adapters[1].finish(); }
    await until(stuckNow, "the plan is stuck");
    plan("每週盤點");
    ask("清單要用哪一種格式？", ["CSV", "JSON"]);
    mkdirSync(join(o.dir, "docs", "Shop"), { recursive: true });
    writeFileSync(join(o.dir, "docs", "Shop", "checkout.html"), "<title>結帳流程</title><p>草稿</p>");
    assert.match(o.hub.shareDoc(nadia.id, join(o.dir, "docs", "Shop", "checkout.html"), { review: true }), /waits for the user/);
    mkdirSync(join(o.dir, "p", "depot"), { recursive: true });
    const depot = o.hub.saveOffice({ name: "倉庫", projects: ["depot"] });
    await o.hub.hire({ platform: "claude", role: "manager", name: "Mo", office: depot.id });
    o.hub.saveOffice({ id: depot.id, projects: [] });
    const kinds = () => needs(o.hub).map((n) => n.kind).sort().join(" ");
    assert.equal(kinds(), "branch doc land plan question refused refused refused setup stuck", "what the hub has to show");

    // What each card is: its kind's chip, the beginning of its title, and what can be pressed on it (看全部 and the card's own address apart).
    const CARDS: [string, RegExp, string[]][] = [
      ["提問", /^Nadia 問你：清單要用哪一種格式？/, ["CSV", "JSON", "用自己的話"]],
      ["計畫", /^核准計畫：每週盤點/, ["核准", "退回", "換關卡", "不用關卡", "略過"]],
      ["卡住", /^計畫卡住，等你決定：修測試/, ["取消計畫", "用自己的話"]],
      ["分支", /^合併 Kai 的工作：/, ["合併", "請團隊判斷", "刪除分支", "略過"]],
      ["被擋下", /^市場 被擋下：shell/, ["送出", "略過"]],
      ["被擋下", /^市場 被擋下：curl, jq/, ["放行", "自己寫規則", "略過"]],
      ["被擋下", /^市場 被擋下：讀取 reports/, ["放行", "自己寫規則", "略過"]],
      ["設定", /^倉庫 還沒有專案/, ["去設定這間辦公室"]],
      ["文件", /^Nadia 請你看文件：checkout\.html/, ["打開文件", "看過了"]],
    ];
    const TELLS: [string, RegExp, string[]][] = [["合併", /沒有改動要合併：看一下庫存/, ["知道了"]]];
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        await go(page, `${o.url}${NEW}${phone ? "#needs" : ""}`);
        await hasRead(page);
        const decide = todo(page, phone).getByRole("region", { name: "要你決定" }), tell = todo(page, phone).getByRole("region", { name: "讓你知道" });
        await decide.waitFor();
        const head = (part: any) => part.innerText().then((x: string) => x.replace(/\s+/g, " ").trim().split(" ").slice(0, 2).join(" "));
        await soon(async () => (await head(decide)) === "要你決定 9", () => `nine are the user's to decide`);
        assert.deepEqual([await head(decide), await head(tell), await decide.getByRole("article").count(), await tell.getByRole("article").count()], ["要你決定 9", "讓你知道 1", 9, 1]);
        // 要你決定 is above 讓你知道, and the number beside the page's name (and on the phone's tab) counts the first only.
        assert.ok((await decide.boundingBox())!.y < (await tell.boundingBox())!.y);
        if (phone) assert.equal(await tabBar(page).getByRole("button", { name: /^待辦/ }).innerText().then((x: string) => x.replace(/\s+/g, "")), "待辦9");
        else assert.equal(await floorOf(page).getByText("9 等你").count(), 1);
        for (const [part, cards] of [[decide, CARDS], [tell, TELLS]] as const) {
          for (const [kind, title, pressed] of cards) {
            const it = part.getByRole("article", { name: title });
            assert.equal(await it.count(), 1, String(title));
            assert.equal(await it.getByText(kind, { exact: true }).first().innerText(), kind, `${title}: its kind`);
            const can = await it.locator("button, a").filter({ hasNotText: /^(看全部|收起|#)$/ }).allInnerTexts();
            assert.deepEqual(can.map((x: string) => x.trim()), pressed, String(title));
            assert.equal(await it.getByRole("link", { name: "這張卡的網址" }).count(), 1, `${title}: its own address`);
          }
        }
        // Decided on the old page: a line says so, the way there is a link, and no button answers (看全部 only unfolds).
        // (A refused command is decided here now: what its card says and does is test/e2e-needs.test.ts's and the gates test's.)
        for (const title of [/^市場 被擋下：shell/, /^市場 被擋下：curl, jq/, /^市場 被擋下：讀取 reports/]) {
          const it = decide.getByRole("article", { name: title });
          assert.doesNotMatch(await it.getByRole("note").innerText(), /還沒搬到新畫面/);
          assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).count(), 0);
        }
        // (So is a branch of its own: no line about the old page, no way there, nothing to write in. What its buttons do is test/e2e-gates.test.ts's;
        // the line and the way to the old page, to the letter, are there too, with gates taken out of MOVED. A real hub here makes no card that is still decided on the old page: a pull request's takes GitHub.)
        for (const title of [/^合併 Kai 的工作：/]) {
          const it = decide.getByRole("article", { name: title });
          assert.equal(await it.getByRole("note").count(), 0);
          assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).count(), 0);
          assert.deepEqual((await it.getByRole("button").allInnerTexts()).map((x: string) => x.trim()).filter((x: string) => !/^(看全部|收起)$/.test(x)), ["合併", "請團隊判斷", "刪除分支", "略過"]);
          assert.equal(await it.getByRole("textbox").count(), 0);
        }
        assert.equal(await decide.getByRole("article", { name: /^倉庫 還沒有專案/ }).getByRole("link", { name: "去設定這間辦公室" }).getAttribute("href"), "/app1#set");
        // Every button a finger's height at this width, nothing sideways.
        for (const box of await todo(page, phone).locator("button, a.btn").evaluateAll((all: Element[]) => all.map((e) => ({ what: e.textContent, h: Math.round(e.getBoundingClientRect().height) })))) assert.ok(box.h >= 44, JSON.stringify(box));
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }

    // 知道了 (what only tells: at once, no second press), 打開文件 and 看過了; loaded again, they are gone for good.
    const { ctx, page, errors } = await open(b, o, 1440, 900);
    try {
      const sent = presses(page);
      await go(page, `${o.url}${NEW}`);
      await hasRead(page);
      const told = card(page, /沒有改動要合併：看一下庫存/);
      await told.getByRole("button", { name: "知道了" }).click();
      await told.waitFor({ state: "detached" });
      assert.deepEqual(sent.map((x) => [x.path, x.body, x.status]), [["/api/needs/dismiss", { id: `land:${empty.id}` }, 200]]);
      assert.equal(await rightOf(page).getByRole("region", { name: "讓你知道" }).count(), 0, "a part with nothing in it is not drawn");
      assert.equal(o.hub.snapshot().plans.find((p) => p.id === empty.id)!.status, "done", "the plan is as it was");
      // The document opens in a tab of its own, at the address the office gave.
      const doc = card(page, /^Nadia 請你看文件：checkout\.html/), docId = needs(o.hub).find((n) => n.kind === "doc")!.id;
      const [tab] = await Promise.all([page.waitForEvent("popup"), doc.getByRole("button", { name: "打開文件" }).click()]);
      await tab.waitForURL(/\/doc\/.+checkout\.html/);
      assert.match(await tab.title(), /結帳流程/);
      await tab.close();
      // Opened, the office counts it as looked at: the card goes by itself when the list is read again (the page asks for that at once).
      await doc.waitFor({ state: "detached" });
      assert.ok(!waits(o).includes(docId), "the office no longer waits for it");
      assert.equal(sent.length, 1, "opening it answered nothing");
      // 看過了 on another document, not opened.
      writeFileSync(join(o.dir, "docs", "Shop", "returns.html"), "<title>退貨流程</title>");
      await readsAgain(page, () => { assert.match(o.hub.shareDoc(nadia.id, join(o.dir, "docs", "Shop", "returns.html"), { review: true }), /waits for the user/); }, "needs");
      const other = card(page, /^Nadia 請你看文件：returns\.html/), otherId = needs(o.hub).find((n) => n.kind === "doc")!.id;
      await other.getByRole("button", { name: "看過了" }).click();
      await other.waitFor({ state: "detached" });
      assert.deepEqual([sent[1].path, sent[1].body, sent[1].status], ["/api/needs/answer", { id: otherId, text: "seen" }, 200]);
      await page.reload();
      await hasRead(page);
      await card(page, /^核准計畫：每週盤點/).waitFor();
      assert.equal(await rightOf(page).getByRole("article", { name: /沒有改動要合併|請你看文件/ }).count(), 0);
      assert.equal(kinds(), "branch plan question refused refused refused setup stuck");
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  } finally { await o.close(); }
});

// ---- what is half written outlives the page ---------------------------------------------------

test("/app2 待辦, what is half written on a card (1440×900 and 390×844): after loading again the words are there and the box is open, on a question, a plan's reason and a hand-over's; the same with 待辦 taken off the page and put back, and after the old page and back; sent or dealt with elsewhere, it is gone for good; a megabyte holds nothing up", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, ask, plan, refer } = await team();
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      // Each width its own cards, told apart by the width in their words: what the one before sent is gone.
      const Q = `Nadia 問你：${width} 的清單要用哪一種格式？`, P = `核准計畫：每週盤點 ${width}`, R = new RegExp(`請把 ${width} 號倉庫的鑰匙交給我們`);
      const KEPT = [[Q, "用自己的話回答", "兩種都要，\n先 CSV"], [P, "退回的原因", "拆成兩個 <b>項目</b>"], [R, "不轉交的原因", "鑰匙不外借"]] as const;
      const question = ask(`${width} 的清單要用哪一種格式？`, ["CSV", "JSON"]), other = ask(`另一個問題 ${width}？`, ["好", "不好"]), thePlan = plan(`每週盤點 ${width}`), referral = refer(`請把 ${width} 號倉庫的鑰匙交給我們。`);
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      const at = `${o.url}${NEW}${phone ? "#needs" : ""}`;
      const load = async (how: "go" | "reload" = "reload") => { if (how === "go") await go(page, at); else await page.reload(); await hasRead(page); await card(page, Q, phone).waitFor(); };
      /** Every box on the page with what is in it, by its name. */
      const boxes = async () => Object.fromEntries(await todo(page, phone).getByRole("textbox").evaluateAll((all: Element[]) => all.map((e) => [e.getAttribute("aria-label"), (e as HTMLTextAreaElement).value])));
      const asKept = Object.fromEntries(KEPT.map(([, name, words]) => [name, words]));
      try {
        await load("go");
        await card(page, Q, phone).getByRole("button", { name: "用自己的話" }).click();
        await card(page, Q, phone).getByRole("textbox", { name: "用自己的話回答" }).fill(KEPT[0][2]);
        await card(page, P, phone).getByRole("button", { name: "退回" }).click();
        await card(page, P, phone).getByRole("textbox", { name: "退回的原因" }).pressSequentially(KEPT[1][2]);
        await card(page, R, phone).getByRole("button", { name: "不轉交" }).click();
        await card(page, R, phone).getByRole("textbox", { name: "不轉交的原因" }).pressSequentially(KEPT[2][2]);
        assert.deepEqual(await boxes(), asKept);

        // Loaded again: each box is open with its words, on its own card; nothing was sent, and no box took the reader's place.
        const sent = presses(page);
        await load();
        assert.deepEqual(await boxes(), asKept);
        for (const [title, name, words] of KEPT) assert.equal(await card(page, title, phone).getByRole("textbox", { name }).inputValue(), words, name);
        assert.equal(await page.evaluate(() => document.activeElement?.tagName), "BODY", "nothing is focused by itself");
        // The words are text: nothing of them became markup.
        assert.equal(await todo(page, phone).locator("b", { hasText: "項目" }).count(), 0);

        // 待辦 taken off the page (the list of what is written again without it: place.js as the page gets it, the file untouched) and put back.
        const place = /\/web\/place\.js(\?|$)/;
        // (The file is asked for anew at each loading while this stands, so the same one serves for putting it back: `without` says which.)
        let without = true;
        await page.route(place, async (route: any) => { if (!without) return route.continue(); const r = await answerOf(route), text = await r.text(); const MOVED_NOW = 'export const MOVED = ["board", "talk", "say", "cards", "links", "needs", "states", "gates"];'; assert.ok(text.includes(MOVED_NOW), "the list as place.js has it"); await route.fulfill({ response: r, body: text.replace(MOVED_NOW, MOVED_NOW.replace('"needs", ', "")) }); });
        await page.reload();
        await hasRead(page);
        await todo(page, phone).getByRole("group", { name: "待辦還沒搬到新畫面" }).waitFor();
        assert.equal(await todo(page, phone).getByRole("textbox").count(), 0);
        without = false;
        await load();
        assert.deepEqual(await boxes(), asKept, "put back: the words are there");

        // The old page and back.
        await page.getByRole("region", { name: "新舊畫面" }).getByRole("link", { name: "回舊畫面", exact: true }).click();
        await page.waitForURL((u: URL) => u.pathname === "/app1");
        await hasRead(page);
        await load("go");
        assert.deepEqual(await boxes(), asKept, "back from the old page: the words are there");
        assert.deepEqual(sent, [], "nothing was sent by any of it");

        // Sent and taken: that card's words are gone, the two others' are as they were; loaded again, the same.
        const q = card(page, Q, phone);
        await q.getByRole("button", { name: "送出" }).click();
        await q.waitFor({ state: "detached" });
        assert.deepEqual(sent.map((x) => [x.path, x.body, x.status]), [["/api/needs/answer", { id: question, text: KEPT[0][2] }, 200]]);
        const two = Object.fromEntries(KEPT.slice(1).map(([, name, words]) => [name, words]));
        assert.deepEqual(await boxes(), two);
        // Dealt with elsewhere (the plan approved by another page): once the list is read without it, its words are gone too.
        await readsAgain(page, () => { o.hub.resolvePlan(thePlan.id, true); }, "needs");
        await card(page, P, phone).waitFor({ state: "detached" });
        assert.deepEqual(await boxes(), { [KEPT[2][1]]: KEPT[2][2] });
        await page.reload();
        await hasRead(page);
        await card(page, R, phone).waitFor();
        assert.deepEqual(await boxes(), { [KEPT[2][1]]: KEPT[2][2] });
        assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("atrium.need.")).length), 1, "what is kept is the one card's that still waits");

        // A megabyte with no space in it in that box: a letter more is taken at once, another card is answered meanwhile, and it is there after loading again.
        const box = card(page, R, phone).getByRole("textbox", { name: "不轉交的原因" }), big = "x".repeat(1 << 20);
        await box.fill(big);
        const typed = await box.evaluate((e: HTMLTextAreaElement) => { const at = performance.now(); e.value += "y"; e.dispatchEvent(new Event("input", { bubbles: true })); return performance.now() - at; });
        assert.ok(typed < 1000, `a letter after a megabyte: ${Math.round(typed)} ms`);
        const o2 = card(page, new RegExp(`另一個問題 ${width}`), phone);
        await o2.getByRole("button", { name: "好", exact: true }).click();
        await o2.waitFor({ state: "detached" });
        assert.deepEqual([sent.at(-1)!.body, sent.at(-1)!.status], [{ id: other, text: "好" }, 200]);
        await page.reload();
        await hasRead(page);
        await card(page, R, phone).waitFor();
        const back = card(page, R, phone).getByRole("textbox", { name: "不轉交的原因" });
        await back.waitFor();
        assert.equal(await back.evaluate((e: HTMLTextAreaElement) => e.value.length), (1 << 20) + 1);
        const read = await page.evaluate(() => { const at = performance.now(); for (const k of Object.keys(sessionStorage)) if (k.startsWith("atrium.need.")) JSON.parse(sessionStorage.getItem(k)!); return performance.now() - at; });
        assert.ok(read < 1000, `read back: ${Math.round(read)} ms`);
        // Too long to send: said, not sent; shortened, it goes with its reason, and nothing of the card is kept after.
        const n = sent.length;
        await card(page, R, phone).getByRole("button", { name: "不轉交" }).click();
        await card(page, R, phone).getByText(/^太長了：最多 20,000 字/).waitFor();
        assert.equal(sent.length, n);
        await back.fill("鑰匙不外借");
        await card(page, R, phone).getByRole("button", { name: "不轉交" }).click();
        await card(page, R, phone).waitFor({ state: "detached" });
        assert.deepEqual([sent.at(-1)!.body, sent.at(-1)!.status], [{ id: `referral:${referral.id}`, text: "reject: 鑰匙不外借" }, 200]);
        assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("atrium.need.")).length), 0);
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});

// ---- a refused command, decided on its card ---------------------------------------------------

test("/app2 待辦, a refused command (1440×900): 放行 asks first and a double press sends nothing; the second press sends allow once, whatever is pressed after; rules of the user's own are sent as written; 略過 leaves it refused; allowed elsewhere before the press, the card says so; without gates the cards are, to the letter, D1's; a megabyte of rule is text", async (t) => {
  if (!here(t)) return;
  if (!MOVED.includes("gates")) return void t.skip("放行和合併還沒搬到新畫面");
  const b = await browser(t);
  if (!b) return;
  const READS = "refused:aaaa1111", SHELL = "refused:bbbb2222", CURL = "refused:cccc3333", READ_RULE = "Read(//Users/u/shared/reports/**)";
  const acts = async (c: any) => (await c.getByRole("button").allInnerTexts()).map((x: string) => x.trim()).filter((x: string) => !/^(看全部|收起)$/.test(x));
  {
    const { o } = await team({ refused: true });
    const post = () => o.hub.offices.find((x) => x.id === "p1")!;
    const { ctx, page, errors } = await open(b, o, 1440, 900);
    try {
      await go(page, `${o.url}${NEW}`);
      await hasRead(page);
      const shell = card(page, "市場 被擋下：shell"), reports = card(page, "市場 被擋下：讀取 reports"), curl = card(page, "市場 被擋下：curl, jq");
      await reports.waitFor();
      const sent = presses(page);
      assert.deepEqual([await acts(shell), await acts(curl), await acts(reports)], [["送出", "略過"], ["放行", "自己寫規則", "略過"], ["放行", "自己寫規則", "略過"]]);

      // A double press on 放行: the first asks, the second lands on 先不要. Nothing is sent, nothing allowed.
      await reports.getByRole("button", { name: "放行", exact: true }).dblclick();
      await soon(async () => (await acts(reports)).join() === "放行,自己寫規則,略過", "as it was");
      assert.deepEqual([sent.length, post().allow], [0, ["WebSearch"]]);
      // One press: asked, with what it opens still in sight above; nothing sent yet.
      await reports.getByRole("button", { name: "放行", exact: true }).click();
      assert.deepEqual(await acts(reports), ["先不要", "確定照上面的規則放行？"]);
      assert.match(await reports.getByRole("note").innerText(), /放行只開放它的指令讀取這個資料夾（不能寫入）：\s*\/Users\/u\/shared\/reports/);
      assert.equal(sent.length, 0);
      // The press that sends, twice in a row: one request, and the card is gone with what it allowed in the post's own list.
      await reports.getByRole("button", { name: "確定照上面的規則放行？" }).dblclick();
      await reports.waitFor({ state: "detached" });
      await until(() => sent.length === 1, "the hub answered");
      assert.deepEqual(sent.map((s) => [s.path, s.body, s.status]), [["/api/needs/answer", { id: READS, text: "allow" }, 200]]);
      assert.deepEqual(post().allow, ["WebSearch", READ_RULE]);

      // Rules of the user's own, narrower than what the card offers: sent as written, a line each, after being asked once more.
      await curl.getByRole("button", { name: "自己寫規則", exact: true }).click();
      const box = curl.getByRole("textbox", { name: "自己寫規則，一行一條" }), own = "Bash(curl -s https://a.example/*)\nWebFetch";
      assert.equal(await box.getAttribute("placeholder"), "寫一條規則，例如 Read(//資料夾/**)");
      await box.fill(own);
      await curl.getByRole("button", { name: "送出", exact: true }).click();
      assert.deepEqual([await acts(curl), sent.length, await box.inputValue()], [["先不要", "確定照你寫的規則放行？"], 1, own]);
      await curl.getByRole("button", { name: "確定照你寫的規則放行？" }).click();
      await curl.waitFor({ state: "detached" });
      await until(() => sent.length === 2, "the hub answered");
      assert.deepEqual([sent[1].path, sent[1].body, sent[1].status], ["/api/needs/answer", { id: CURL, text: own }, 200]);
      assert.deepEqual(post().allow, ["WebSearch", READ_RULE, "Bash(curl -s https://a.example/*)", "WebFetch"], "what was written, not what the card offered");

      // 略過: asked with what it means; the card goes, the command stays refused and nothing more is allowed.
      await shell.getByRole("button", { name: "略過", exact: true }).click();
      assert.deepEqual([await acts(shell), sent.length], [["取消", "維持不放行，這張卡收起來"], 2]);
      await shell.getByRole("button", { name: "維持不放行，這張卡收起來" }).click();
      await shell.waitFor({ state: "detached" });
      await until(() => sent.length === 3, "the hub answered");
      assert.deepEqual([sent[2].path, sent[2].body, sent[2].status], ["/api/needs/dismiss", { id: SHELL }, 200]);
      assert.deepEqual([post().allow.length, o.hub.refusals.map((r) => r.id)], [4, ["bbbb2222"]], "still refused, as the hub has it");
      // Loaded again: none of the three is back.
      await page.reload();
      await hasRead(page);
      await rightOf(page).getByText("沒有要你決定的事").waitFor();
      assert.equal(await rightOf(page).getByRole("article").count(), 0);
      assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("atrium.need.")).length), 0, "nothing half written is left of them");
      assert.equal(sent.length, 3);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); await o.close(); }
  }
  {
    const { o } = await team({ refused: true });
    const { ctx, page, errors } = await open(b, o, 1440, 900);
    try {
      await go(page, `${o.url}${NEW}`);
      await hasRead(page);
      const reports = card(page, "市場 被擋下：讀取 reports");
      await reports.waitFor();
      // Allowed elsewhere while this page is not told (what it asks of the list is held): the press finds it gone.
      let letGo!: () => void;
      const held = new Promise<void>((r) => { letGo = r; });
      await page.route(/\/api\/needs(\?|$)/, async (route: any) => { await held; await route.continue(); });
      o.hub.allowRefused("aaaa1111");
      const sent = presses(page);
      await reports.getByRole("button", { name: "放行", exact: true }).click();
      await reports.getByRole("button", { name: "確定照上面的規則放行？" }).click();
      const gone = reports.getByRole("alert");
      await gone.waitFor();
      assert.equal(await gone.innerText(), "這張卡已經在別處處理掉了");
      assert.deepEqual(await acts(reports), [], "nothing left to press");
      assert.equal(await reports.getByRole("textbox").count(), 0);
      await until(() => sent.length === 1 && sent[0].said !== undefined, "the hub's answer was read");
      assert.deepEqual(sent.map((s) => [s.path, s.body, s.status, s.said]), [["/api/needs/answer", { id: READS, text: "allow" }, 400, { error: "that no longer waits for an answer" }]]);
      letGo();
      await reports.waitFor({ state: "detached" });
      assert.equal(sent.length, 1, "sent once");
      await page.unroute(/\/api\/needs(\?|$)/);

      // A rule and a command with a megabyte and with what would be markup: one more card, as the hub would give it. Drawn as written, within a second of the list arriving.
      const big = "x".repeat(1 << 20), odd = 'Bash(echo "<b id=hit>x</b>" [a-z]* \n&& <img src=x onerror="window.hit=1">)';
      let arrived = 0;
      await page.route(/\/api\/needs(\?|$)/, async (route: any) => {
        const r = await answerOf(route), j = await r.json();
        j.needs.push({ id: "refused:big", kind: "refused", title: "市場 被擋：big", text: `<i id=hit2>${big}</i>`, options: ["allow"], rules: [`Bash(${big})`, odd], office: "市場", since: Date.now() });
        arrived = Date.now();
        await route.fulfill({ response: r, json: j });
      });
      await page.reload();
      const huge = card(page, "市場 被擋下：big");
      await huge.waitFor();
      const took = Date.now() - arrived;
      assert.ok(arrived > 0 && took < 1000, `${took} ms from the list to the card`);
      const rules = await huge.getByRole("note").locator("code").evaluateAll((all: Element[]) => all.map((e) => e.textContent ?? ""));
      assert.deepEqual([rules.length, rules[0].length, rules[1]], [2, big.length + 6, odd]);
      assert.deepEqual([await page.locator("#hit, #hit2").count(), await page.evaluate(() => (window as any).hit ?? null)], [0, null], "nothing of it became markup");
      assert.ok(await noSideways(page));
      const typed = await huge.evaluate(() => new Promise<number>((r) => { const at = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now() - at))); }));
      assert.ok(typed < 1000, `the page still draws: ${Math.round(typed)} ms`);
      // (The page asks for the list every few seconds: one that is being answered here is let finish first, so that nothing answers it twice.)
      await page.unrouteAll({ behavior: "wait" });

      // Without "gates" (place.js as the page gets it, the file untouched): the two that are left are D1's cards, to the letter.
      await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
        const r = await answerOf(route), text = await r.text(), now = '"states", "gates"];';
        assert.ok(text.includes(now), "the list as place.js has it");
        await route.fulfill({ response: r, body: text.replace(now, '"states"];') });
      });
      await page.reload();
      await hasRead(page);
      for (const title of ["市場 被擋下：shell", "市場 被擋下：curl, jq"]) {
        const it = card(page, title);
        await it.waitFor();
        assert.equal(await it.getByRole("note").innerText(), "合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。");
        assert.equal(await it.getByRole("link", { name: "到舊畫面處理" }).getAttribute("href"), "/app1#needs");
        assert.deepEqual([await acts(it), await it.getByRole("textbox").count()], [[], 0]);
      }
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); await o.close(); }
  }
});

// ---- a plan to approve: another gate, no gate, every item before it is approved ---------------

test("/app2 待辦, a plan's gate (1440×900 and 390×844): 換關卡 opens a box, says what sending does, sends nothing empty, keeps a command half written over a reload, and sends gate: with the command once, after which the plan runs with that gate and its card does not come back; 不用關卡 asks first, a double press sends nothing, and then the plan runs with no gate; a plan of 12 items shows every one of them unfolded and says 共 12 個項目 beside 核准; a command with quotes, angle brackets and new lines is the gate to the letter, and a megabyte is said to be too long", { timeout: 300_000 }, async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, nadia } = await team();
  const submit = (title: string, n = 1, gate: string | undefined = "make check") => {
    o.hub.submitPlan(nadia.id, title, Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, to: "Kai", title: `${title} 第 ${i + 1} 件`, body: "做。", accept: [`第 ${i + 1} 件做完了`], verify: `test -f shelf-${i + 1}.txt`, ...(i ? { depends_on: [`t${i}`] } : {}) })), gate);
    return o.hub.snapshot().plans.find((p) => p.title === title)!;
  };
  const planNow = (id: string) => o.hub.snapshot().plans.find((p) => p.id === id)!;
  const ODD = `npm test -- --grep "it's <b>all</b>" &&\n  echo '完成' > /dev/null`;
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const other = submit(`換一個關卡 ${width}`), none = submit(`不跑關卡 ${width}`), twelve = submit(`十二件事 ${width}`, 12, "npm run all"), odd = submit(`怪指令 ${width}`);
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      const at = `${o.url}${NEW}${phone ? "#needs" : ""}`, row = (c: any) => c.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts();
      const FIVE = ["核准", "退回", "換關卡", "不用關卡", "略過"];
      try {
        await go(page, at);
        await hasRead(page);
        const a = card(page, `核准計畫：換一個關卡 ${width}`, phone);
        await a.waitFor();
        const sent = presses(page);

        // 1. 換關卡: the box, by its name, and what sending does, beside it. Empty: not sent, and said.
        assert.deepEqual(await row(a), FIVE);
        await a.getByRole("button", { name: "換關卡" }).click();
        const box = a.getByRole("textbox", { name: "核准後要跑的關卡指令" });
        await box.waitFor();
        assert.equal(await a.getByRole("note").innerText(), "送出就是核准這份計畫，並改用這個關卡。");
        assert.deepEqual(await row(a), ["核准", "退回", "送出", "不用關卡", "略過", "取消"]);
        await a.getByRole("button", { name: "送出" }).click();
        assert.equal(await a.getByRole("alert").innerText(), "還沒有寫指令");
        await box.fill("   ");
        await a.getByRole("button", { name: "送出" }).click();
        assert.equal(await a.getByRole("alert").innerText(), "還沒有寫指令");
        assert.deepEqual([sent.length, planNow(other.id).status, planNow(other.id).gate], [0, "proposed", "make check"]);
        // Half written, and the page loaded again: the box is open with the words, and nothing was sent.
        await box.fill("");
        await box.pressSequentially("npm te");
        await page.reload();
        await hasRead(page);
        await a.waitFor();
        assert.equal(await box.inputValue(), "npm te");
        assert.equal(await a.getByRole("note").innerText(), "送出就是核准這份計畫，並改用這個關卡。");
        const sentNow = presses(page);
        // Finished and sent (twice in a row: once): the plan runs, its gate is the command; the card goes and does not come back.
        await box.pressSequentially("st");
        await a.getByRole("button", { name: "送出" }).dblclick();
        await a.waitFor({ state: "detached" });
        await until(() => sentNow.length === 1 && sentNow[0].status !== undefined, "the hub answered");
        assert.deepEqual([sentNow[0].path, sentNow[0].body, sentNow[0].status], ["/api/needs/answer", { id: `plan:${other.id}`, text: "gate: npm test" }, 200]);
        assert.deepEqual([planNow(other.id).status, planNow(other.id).gate], ["running", "npm test"]);
        await page.reload();
        await hasRead(page);
        const n = card(page, `核准計畫：不跑關卡 ${width}`, phone);
        await n.waitFor();
        assert.equal(await todo(page, phone).getByRole("article", { name: new RegExp(`換一個關卡 ${width}`) }).count(), 0);
        assert.equal(await page.evaluate((key: string) => sessionStorage.getItem(key), `atrium.need.plan:${other.id}`), null, "nothing of the card is left in the browser");

        // 2. 不用關卡: pressed twice in a row it only asks; taken back, the plan still waits with its gate; pressed again it runs with none.
        const sent2 = presses(page);
        await n.getByRole("button", { name: "不用關卡" }).dblclick();
        await page.waitForTimeout(700);
        assert.deepEqual([await row(n), sent2.length], [["核准", "退回", "換關卡", "確定核准而且不跑關卡？", "略過", "先不要"], 0]);
        await n.getByRole("button", { name: "先不要" }).click();
        assert.deepEqual([await row(n), sent2.length, planNow(none.id).status, planNow(none.id).gate], [FIVE, 0, "proposed", "make check"]);
        await n.getByRole("button", { name: "不用關卡" }).click();
        await page.waitForTimeout(700);
        await n.getByRole("button", { name: "確定核准而且不跑關卡？" }).click();
        await n.waitFor({ state: "detached" });
        await until(() => sent2.length === 1 && sent2[0].status !== undefined, "the hub answered");
        assert.deepEqual([sent2[0].body, sent2[0].status, planNow(none.id).status, planNow(none.id).gate], [{ id: `plan:${none.id}`, text: "gate: none" }, 200, "running", undefined]);

        // 3. Twelve items: beside 核准, how many; unfolded, every one of them with whom it is for, what is accepted and its command, and the gate as it is now, none of it cut or scrolled inside the card.
        const big = card(page, `核准計畫：十二件事 ${width}`, phone);
        assert.equal(await big.getByText("共 12 個項目", { exact: true }).isVisible(), true);
        const count = (await big.getByText("共 12 個項目", { exact: true }).boundingBox())!, approve = (await big.getByRole("button", { name: "核准" }).boundingBox())!;
        assert.ok(approve.y - (count.y + count.height) <= 12 && Math.abs(approve.x - count.x) <= 2, `right above 核准: ${JSON.stringify([count, approve])}`);
        await big.getByRole("button", { name: "看全部" }).click();
        const words: string = await big.locator(".need-text").innerText();
        for (let i = 1; i <= 12; i++) {
          assert.ok(words.includes(`• t${i} → Kai: 十二件事 ${width} 第 ${i} 件`), `item ${i}: ${words.slice(0, 300)}`);
          assert.ok(words.includes(`✓ 第 ${i} 件做完了`) && words.includes(`$ test -f shelf-${i}.txt`), `item ${i}: what is accepted and its command`);
        }
        assert.ok(words.trimEnd().endsWith("關卡（辦公室用你的權限對整體結果執行）：npm run all"), words.slice(-120));
        assert.deepEqual(await big.locator(".need-text").evaluate((e: Element) => [e.scrollHeight <= e.clientHeight + 1, e.scrollWidth <= e.clientWidth + 1, getComputedStyle(e).overflow]), [true, true, "visible"], "nothing of the words is cut or scrolls inside the card");
        // The last item and the gate can be brought into sight, and the buttons are under them.
        await big.getByRole("button", { name: "核准" }).scrollIntoViewIfNeeded();
        assert.ok(await big.getByRole("button", { name: "核准" }).isVisible());
        assert.equal(planNow(twelve.id).status, "proposed");

        // 4. A command with quotes, angle brackets and new lines: the plan's gate, to the letter. A megabyte: said to be too long, nothing sent, and the page still answers.
        const d = card(page, `核准計畫：怪指令 ${width}`, phone);
        const sent4 = presses(page);
        await d.getByRole("button", { name: "換關卡" }).click();
        const dbox = d.getByRole("textbox", { name: "核准後要跑的關卡指令" });
        const from = Date.now();
        await dbox.evaluate((e: HTMLTextAreaElement) => { e.value = "x".repeat(1 << 20); e.dispatchEvent(new Event("input", { bubbles: true })); });
        await d.getByRole("button", { name: "送出" }).click();
        assert.equal(await d.getByRole("alert").innerText(), "太長了：最多 20,000 字，現在有 1,048,576 字。");
        assert.ok(Date.now() - from < 10_000, "the page was not held up");
        assert.deepEqual([sent4.length, planNow(odd.id).status], [0, "proposed"]);
        await dbox.fill(ODD);
        assert.equal(await d.getByRole("alert").count(), 0, "written again, it is no longer said to be too long");
        if (phone) {
          // Everything that can be pressed on the card with its box open: a finger's height, inside the screen.
          for (const x of await d.locator("button, textarea").evaluateAll((els: Element[]) => els.map((e) => { const r = e.getBoundingClientRect(); return { what: (e.textContent || e.getAttribute("aria-label") || "").slice(0, 12), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; }))) assert.ok(x.h >= 44 && x.left >= 0 && x.right <= 390, JSON.stringify(x));
          assert.ok(await noSideways(page));
        }
        await d.getByRole("button", { name: "送出" }).click();
        await d.waitFor({ state: "detached" });
        await until(() => sent4.length === 1 && sent4[0].status !== undefined, "the hub answered");
        assert.deepEqual([sent4[0].body, sent4[0].status], [{ id: `plan:${odd.id}`, text: `gate: ${ODD}` }, 200]);
        assert.deepEqual([planNow(odd.id).status, planNow(odd.id).gate], ["running", ODD]);
        assert.equal(await todo(page, phone).locator("b", { hasText: "all" }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  } finally { await o.close(); }
});
