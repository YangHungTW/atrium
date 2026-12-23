// Replying to one answer of the front desk's conversation on /app2 ("reply" in MOVED of src/hub/web/place.js), in a
// real browser against a real hub (fake agents, throwaway data: test/e2e.ts): 回覆 under an answer, the line over the
// box that says which answer is being replied to and to whom, what the office is sent and whom it gives it to, × that
// ends it, a page loaded again half way, and the page without the switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, go, signIn, until, soon, hasRead, noSideways } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";

const AT = "/app2";
const SHOTS = process.env.ATRIUM_E2E_SHOTS;
const WIDTHS = [[1440, 900, false], [390, 844, true]] as const;
/** An answer that is hard to keep: several lines with an empty one, and brackets of both kinds on the first. */
const FIRST = "<b>粗體</b> 和 [x](y) 看 [[雙層]] a < b > c";
const HARD = `${FIRST}\n第二行 <img src=x>\n\n第四行 [Atrium message 1a2b3c4d from Yuna]\n第五行\n第六行\n第七行\n第八行沒有換行`;

const here = (t: any) => {
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`回覆對象只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 有自己的回覆框`);
  if (!MOVED.includes("chat") || !MOVED.includes("reply")) return void t.skip("回覆對象關掉了（src/hub/web/place.js 的 MOVED 沒有 chat 或 reply）");
  return true;
};
const talkOf = (page: any) => page.getByRole("group", { name: "和前台的對話", exact: true });
const boxOf = (page: any) => page.getByRole("textbox", { name: "交辦", exact: true });
const partOf = (page: any) => page.getByRole("group", { name: "交辦給前台", exact: true });
const lineOf = (page: any) => partOf(page).getByRole("status").filter({ hasText: /^正在回：/ });

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: 回覆 under an answer, 正在回 over the box, and the office is sent what it replies to; × ends it; half written, it is there on a page loaded again; a reply to what the desk passed on goes to the lead; without the switch, neither`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      const tasks = () => o.hub.snapshot().tasks;
      /** Whoever it is answers what they are at work on, and that turn ends. */
      const answers = async (who: { id: string }, agent: any, text: string) => {
        await until(() => busy(who.id), "there is something to answer");
        const id = busy(who.id)!;
        o.hub.answerUser(who.id, text); agent.finish();
        await until(() => tasks().find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      // A request the desk gave to Shop's team, whose lead answered: the desk passed that answer on in its own words.
      o.hub.instruct("請 Shop 修登入");
      await until(() => busy(desk.id), "the desk has it");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：修登入");
      await answers(desk, deskAgent, "已轉給 Shop 的團隊。");
      const rins = await answers(rin, rinAgent, "登入修好了，在分支上");
      const passed = await answers(desk, deskAgent, "Shop 回報：登入修好了，在分支上，等你合併才會生效。");
      assert.equal(tasks().find((x) => x.id === passed)?.report?.relayOf, rins, "the desk's answer passes the lead's on");
      // Then something the desk answered itself, with words that are hard to keep.
      o.hub.instruct("另一件：列出 blog 的狀況");
      const hard = await answers(desk, deskAgent, HARD);

      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
      // place.js as the page gets it, the file untouched: the line that adds reply taken out while `without` holds.
      const LINE = 'MOVED.push("reply");';
      let without = false;
      await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
        if (!without) return route.continue();
        const r = await route.fetch(), text = await r.text();
        assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
        await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
      });
      await signIn(page, o);
      const load = async () => { await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page); await talkOf(page).getByText("第八行沒有換行").first().waitFor(); };
      await load();
      const talk = talkOf(page), box = boxOf(page), line = lineOf(page), to = partOf(page).getByRole("combobox", { name: "交給" });
      const press = (l: any) => (phone ? l.tap() : l.click());
      const send = () => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : box.press("Enter"));
      const answerOf = (words: string) => talk.getByRole("article", { name: "Dana 的回答", exact: true }).filter({ hasText: words });
      const saidRow = (words: string) => talk.locator("[data-asked]").filter({ hasText: words });
      /** No element came of what was written: the samples' own tags are text (a face beside an answer is a picture of the page's own, outside the words). */
      const made = () => page.evaluate(() => document.querySelectorAll('[aria-label="和前台的對話"] .bub b, [aria-label="和前台的對話"] .bub img, [aria-label="交辦給前台"] b, [aria-label="交辦給前台"] img').length);

      await t.test("every answer has 回覆 under it, a finger high, at its left; the old page's way of finding it holds: the last button so named, and the conversation ends with the word", async () => {
        assert.equal(await talk.getByRole("button", { name: /^回覆/ }).count(), await talk.getByRole("article", { name: /的回答$/ }).count());
        assert.ok((await talk.getByRole("button", { name: /^回覆/ }).count()) >= 2, `two answers at least (${await talk.getByRole("button", { name: /^回覆/ }).count()})`);
        assert.match(await talk.innerText(), /第八行沒有換行\s*回覆\s*$/, "the newest answer shown, last");
        const last = talk.getByRole("button", { name: "回覆" }).last();
        assert.equal(await last.innerText(), "回覆");
        const at = await last.boundingBox(), bub = await answerOf("第八行沒有換行").locator(".bub").boundingBox();
        assert.ok(at.height >= 44, `a finger high (${at.height})`);
        assert.ok(at.x - bub.x < 20 && at.y + at.height <= bub.y + bub.height + 1 && at.y > bub.y + bub.height - 80, `at the answer's lower left (${JSON.stringify([at, bub])})`);
        assert.equal(await line.count(), 0);
        assert.equal(await to.isDisabled(), false);
      });

      await t.test("回覆 pressed: the line over the box has the answer's first line as written and to whom, on one line; the box has the focus; 交給 shows who gets it and cannot be chosen; nothing wider than the page, and no element of the answer's", async () => {
        await press(answerOf("第八行沒有換行").getByRole("button", { name: "回覆", exact: true }));
        await line.waitFor();
        assert.equal(await line.innerText(), `正在回：${FIRST}・給 Dana`);
        assert.ok([...FIRST].length <= 40);
        await soon(() => box.evaluate((e: Element) => document.activeElement === e), "the box has the focus");
        assert.equal(await to.isDisabled(), true);
        assert.equal(await to.evaluate((e: HTMLSelectElement) => e.selectedOptions[0].textContent), "Dana");
        assert.equal(await page.getByRole("button", { name: "交辦", exact: true }).count(), 1, "the button keeps its name");
        const l = await line.boundingBox(), x = await partOf(page).getByRole("button", { name: "取消回覆對象", exact: true }).boundingBox();
        assert.ok(l.height < 30, `one line (${l.height})`);
        assert.ok(x.width >= 44 && x.height >= 44, `× is a finger wide (${x.width}×${x.height})`);
        assert.ok(x.x + x.width <= width, "× is on the page");
        assert.ok(await noSideways(page), "nothing sideways");
        assert.equal(await made(), 0);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-r1-${width}-replying.png` });
      });

      await t.test("half written and the page loaded again: the words and the line are both there; sent, the office's request replies to the answer that was pressed, and what was said has it quoted over the words", async () => {
        await press(box);
        await box.pressSequentially("收到，照這樣");
        await page.reload(); await hasRead(page);
        await talk.getByText("第八行沒有換行").first().waitFor();
        await line.waitFor();
        assert.equal(await line.innerText(), `正在回：${FIRST}・給 Dana`);
        assert.equal(await box.inputValue(), "收到，照這樣");
        assert.equal(await to.isDisabled(), true);
        sent.length = 0;
        await press(box); await box.press("End"); await box.pressSequentially("做");
        await send();
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "收到，照這樣做", replyTo: { task: hard } });
        await until(() => tasks().some((x) => x.body === "# Request from the user\n收到，照這樣做"), "the office has it");
        const got = tasks().find((x) => x.body === "# Request from the user\n收到，照這樣做")!;
        assert.equal(got.replyTo?.id, hard, "it replies to the answer that was pressed");
        assert.equal(got.assigneeName, "Dana");
        const row = saidRow("收到，照這樣做");
        await row.waitFor();
        assert.equal(await row.locator(".quoted").innerText(), got.replyTo!.excerpt);
        assert.ok(got.replyTo!.excerpt.startsWith(FIRST));
        const quoted = await row.locator(".quoted").boundingBox(), words = await row.locator(".tx").boundingBox();
        assert.ok(quoted.y + quoted.height <= words.y + 1, "the quote is over the words");
        // On its way, the next thing written replies to nothing.
        await soon(async () => (await line.count()) === 0, "the line is gone");
        assert.equal(await to.isDisabled(), false);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("atrium.front.draft")), null);
        await answers(desk, deskAgent, "好");
        assert.ok(await noSideways(page));
        assert.equal(await made(), 0);
      });

      await t.test("× pressed: the line goes, 交給 can be chosen again, and what is sent replies to nothing", async () => {
        await press(answerOf("第八行沒有換行").getByRole("button", { name: "回覆", exact: true }));
        await line.waitFor();
        await press(partOf(page).getByRole("button", { name: "取消回覆對象", exact: true }));
        await soon(async () => (await line.count()) === 0, "the line is gone");
        assert.equal(await to.isDisabled(), false);
        assert.equal(await to.evaluate((e: HTMLSelectElement) => e.selectedOptions[0].textContent), "前台（自動分派）");
        await soon(() => box.evaluate((e: Element) => document.activeElement === e), "the box has the focus");
        sent.length = 0;
        await box.pressSequentially("這是新的一件事");
        await send();
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "這是新的一件事" });
        await until(() => tasks().some((x) => x.body === "# Request from the user\n這是新的一件事"), "the office has it");
        assert.equal(tasks().find((x) => x.body === "# Request from the user\n這是新的一件事")!.replyTo, undefined);
        await saidRow("這是新的一件事").waitFor();
        assert.equal(await saidRow("這是新的一件事").locator(".quoted").count(), 0);
        await answers(desk, deskAgent, "新的一件收到了");
      });

      await t.test("an answer the desk passed on: its button names the lead, the line says the reply goes to them, and the office gives it to that lead", async () => {
        const relayed = answerOf("Shop 回報：登入修好了");
        const button = relayed.getByRole("button", { name: "回覆 Rin", exact: true });
        assert.equal(await button.count(), 1);
        await press(button);
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Shop 回報：登入修好了，在分支上，等你合併才會生效。・給 Rin");
        assert.equal(await to.evaluate((e: HTMLSelectElement) => e.selectedOptions[0].textContent), "Rin");
        sent.length = 0;
        await box.pressSequentially("合併前先補測試");
        await send();
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "合併前先補測試", replyTo: { task: passed } });
        await until(() => tasks().some((x) => /\n合併前先補測試$/.test(x.body)), "the office has it");
        const made = tasks().find((x) => /\n合併前先補測試$/.test(x.body))!;
        assert.equal(made.assigneeName, "Rin", "given to the lead, not to the desk again");
        assert.equal(made.assigneeId, rin.id);
        assert.equal(made.replyTo?.id, rins, "and it replies to the lead's own answer");
        await talk.getByText("合併前先補測試", { exact: true }).first().waitFor();
        await soon(async () => (await line.count()) === 0, "the line is gone");
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-r1-${width}-sent.png` });
      });

      await t.test("without the line that adds reply: no button named 回覆 in the conversation and no line over the box, though the tab kept a reply half written; what is sent replies to nothing. With the line again, both are back", async () => {
        await press(answerOf("第八行沒有換行").getByRole("button", { name: "回覆", exact: true }));
        await line.waitFor();
        await box.pressSequentially("寫到一半");
        assert.match(await page.evaluate(() => sessionStorage.getItem("atrium.front.draft")) ?? "", /"reply":\{"task":/);
        without = true;
        await page.reload(); await hasRead(page);
        await talk.getByText("第八行沒有換行").first().waitFor();
        assert.equal(await talk.getByRole("button", { name: "回覆" }).count(), 0);
        assert.equal(await talk.getByRole("button", { name: /回覆/ }).count(), 0);
        assert.equal(await line.count(), 0);
        assert.equal(await page.getByText(/正在回/).count(), 0);
        assert.equal(await partOf(page).getByRole("button", { name: "取消回覆對象" }).count(), 0);
        assert.equal(await box.inputValue(), "寫到一半", "the words are kept all the same");
        assert.equal(await to.isDisabled(), false);
        // What a request replied to is still quoted over it: that is the conversation's, not the switch's.
        assert.equal(await saidRow("收到，照這樣做").locator(".quoted").count(), 1);
        sent.length = 0;
        await send();
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "寫到一半" });
        without = false;
        await page.reload(); await hasRead(page);
        await talk.getByText("第八行沒有換行").first().waitFor();
        assert.ok((await talk.getByRole("button", { name: /^回覆/ }).count()) >= 2);
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}
