// 待辦 on the page written again (/app2 only): answering a card, putting one aside, and what happens around a press, in a
// real browser against a real hub (fake agents, throwaway data: test/e2e.ts). What the hub then holds is looked at in the
// hub itself, which runs in this process: an answer reached who asked, a plan began, a plan went back with its reason, what
// one office asked of another was passed on or not, a stuck plan was cancelled only at the second press, and what was put
// aside is as it was. Then the things that go wrong quietly: words half written and a selection while the list is read
// again, a card dealt with elsewhere before the press, and a phone.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, signIn, go, hasRead, until, soon, frames, passes, readsAgain, noSideways, floorOf, rightOf, tabBar } from "./e2e.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { focusOf } from "./e2e.ts";
import { linkOf } from "../src/hub/web/need-model.js";

type O = Awaited<ReturnType<typeof office>>;
const NEW = "/app2";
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
    assert.deepEqual(await a.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["核准", "退回", "略過"]);
    assert.equal(await a.getByText("要換關卡請到舊畫面。").count(), 1);
    assert.equal(await a.getByRole("link", { name: "到舊畫面的待辦" }).getAttribute("href"), "/app1#needs");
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
    const s = card(page, "計畫卡住：修測試");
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
    assert.deepEqual(await a.getByRole("group", { name: "這張卡可以做的事" }).getByRole("button").allInnerTexts(), ["核准", "退回", "略過"]);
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
    // Where it cannot be done here: said on the card, in sight without unfolding, with where to go.
    assert.equal(await a.getByRole("note").innerText().then((x: string) => x.replace(/\s+/g, "")), "要換關卡請到舊畫面。到舊畫面的待辦");
    const refused = card(page, "市場 被擋下：shell", true);
    assert.equal(await refused.getByRole("note").innerText(), "合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。");
    assert.ok(await refused.getByRole("link", { name: "到舊畫面處理" }).isVisible());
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
