// Replying to one answer of the front desk's conversation on /app2 ("reply" in MOVED of src/hub/web/place.js), in a
// real browser against a real hub (fake agents, throwaway data: test/e2e.ts): 回覆 under an answer, the line over the
// box that says which answer is being replied to and to whom, what the office is sent and whom it gives it to, × that
// ends it, a page loaded again half way, and the page without the switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, go, signIn, until, soon, hasRead, noSideways, readsAgain, answerOf as hubAnswer } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";
import { answerNeed } from "../src/hub/needs.ts";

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
        const r = await hubAnswer(route), text = await r.text();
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

// ---- one matter (src/hub/web/things.js): the mark over a row, and the row at the top that shows one matter alone ----

/** How far apart two colours are, as WCAG counts it (4.5 and over is read with ease). Each is what the browser computed: rgb(...) or color(srgb ...). */
function contrast(a: string, b: string) {
  const parts = (c: string) => { const n = (c.match(/-?[0-9.]+(e-?[0-9]+)?/g) ?? []).map(Number); return c.startsWith("color(") ? n.slice(0, 3) : n.slice(0, 3).map((x) => x / 255); };
  const lum = (c: string) => { const [r, g, bl] = parts(c).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: two matters taken up in turn. Where one is taken up again a mark says which, by number and name; its tab shows that matter's rows alone and what is written replies to it, × ends that, 全部 shows all again; the row goes sideways and the page does not; read again, no row is drawn again`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const busy = () => o.hub.snapshot().employees.find((e) => e.id === desk.id)?.currentTaskId;
      const tasks = () => o.hub.snapshot().tasks;
      const answers = async (text: string) => {
        await until(busy, "there is something to answer");
        const id = busy()!;
        o.hub.answerUser(desk.id, text); deskAgent.finish();
        await until(() => tasks().find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      // 甲 (its first words are hard to keep, and longer than a name) and 乙, each answered; then each taken up again, in turn:
      // a reply to 甲's answer (answered), one to 乙's (being done), and one more to 甲 (waiting behind it).
      const A_WORDS = "甲：<b>粗體</b> [x](y) [[雙層]] a < b 的事要做很久很久", A_NAME = `${[...A_WORDS].slice(0, 20).join("")}…`;
      assert.equal(A_NAME, "甲：<b>粗體</b> [x](y) […", "its first 20 characters, as written, and …");
      o.hub.instruct(`${A_WORDS}\n第二行`);
      const a = await answers("甲收到了");
      o.hub.instruct("乙：另一件");
      const bId = await answers("乙收到了");
      await o.hub.instructReply("甲的後續", { task: a });
      const a2 = await answers("甲後續好了");
      await o.hub.instructReply("乙的後續", { task: bId });
      await until(busy, "the desk is on it");
      await o.hub.instructReply("甲再一句", { task: a2 });

      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page);
      const talk = talkOf(page), box = boxOf(page), line = lineOf(page);
      await talk.getByText("甲再一句", { exact: true }).waitFor();
      const press = (l: any) => (phone ? l.tap() : l.click());
      const tabs = page.getByRole("tablist", { name: "只看一件事", exact: true }), tab = (name: string | RegExp) => tabs.getByRole("tab", { name, exact: true });
      /** The marks, and what the user said, as the conversation has them from top to bottom: ["mark", text] and ["said", words]. */
      const order = () => talk.evaluate((el: Element) => [...el.querySelectorAll(":scope > .thing-tag, :scope > [data-asked]")].map((x) => (x.classList.contains("thing-tag") ? ["mark", x.textContent] : ["said", x.querySelector(".tx")!.textContent])));
      const said = () => talk.locator("[data-asked] .tx").allInnerTexts();

      await t.test("the marks: over the reply that takes a matter up again after another, its number and its name as written, 20 characters at most; not over the words a matter began with; no element of the name's", async () => {
        assert.deepEqual(await order(), [
          ["said", `${A_WORDS}\n第二行`], ["said", "乙：另一件"],
          ["mark", `1${A_NAME}`], ["said", "甲的後續"],
          ["mark", "2乙：另一件"], ["said", "乙的後續"],
          ["mark", `1${A_NAME}`], ["said", "甲再一句"],
        ]);
        assert.equal(await page.evaluate(() => document.querySelectorAll(".thing-tag b, .thing-tag img, .thing-tag a, .front-things b, .front-things img, .front-things a").length), 0);
        // Two matters are told apart by the words of the mark, and by its ground too.
        const marks = await talk.locator(".thing-tag").evaluateAll((all: HTMLElement[]) => all.map((x) => [x.textContent, getComputedStyle(x).backgroundColor]));
        assert.notEqual(marks[0][0], marks[1][0]);
        assert.notEqual(marks[0][1], marks[1][1]);
        assert.equal(marks[0][1], marks[2][1], "the same matter, the same ground");
        assert.ok(await noSideways(page));
      });

      await t.test("the six grounds, dark and light: the words on each are read with ease (4.5 to 1 and over), in a mark and in a tab", async () => {
        for (const colorScheme of ["dark", "light"] as const) {
          await page.emulateMedia({ colorScheme });
          const got = await page.evaluate(() => {
            const out: string[][] = [], at = document.querySelector('[aria-label="和前台的對話"]')!;
            for (const cls of ["thing-tag", "thing-tab"]) for (let i = 0; i < 6; i++) {
              const el = document.createElement("div");
              el.className = `${cls} c${i}`; el.textContent = "字";
              at.append(el);
              const s = getComputedStyle(el);
              out.push([`${cls} c${i}`, s.color, s.backgroundColor]);
              el.remove();
            }
            return out;
          });
          assert.equal(new Set(got.map((x) => x[2])).size, 12, `twelve grounds, each its own (${colorScheme})`);
          for (const [what, ink, ground] of got) assert.ok(contrast(ink, ground) >= 4.5, `${colorScheme} ${what}: ${ink} on ${ground} is ${contrast(ink, ground).toFixed(2)}`);
        }
        await page.emulateMedia({ colorScheme: "dark" });
      });

      await t.test("the row: 全部 and a tab for each matter under way, the first chosen; it stands at the top of the conversation; on a phone it goes sideways by itself and the page does not", async () => {
        assert.deepEqual(await tabs.getByRole("tab").allInnerTexts(), ["全部", `1・${A_NAME}`, "2・乙：另一件"]);
        assert.deepEqual(await tabs.getByRole("tab").evaluateAll((all: Element[]) => all.map((x) => x.getAttribute("aria-selected"))), ["true", "false", "false"]);
        const size = await tabs.evaluate((el: HTMLElement) => ({ scroll: el.scrollWidth, client: el.clientWidth, wraps: new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().top))).size, tall: Math.min(...[...el.children].map((c) => c.getBoundingClientRect().height)) }));
        assert.equal(size.wraps, 1, "one line");
        assert.ok(size.tall >= 44, `a finger high (${size.tall})`);
        if (phone) {
          assert.ok(size.scroll > size.client, `wider than its room (${JSON.stringify(size)})`);
          assert.ok((await tabs.evaluate((el: HTMLElement) => { el.scrollLeft = 1000; return el.scrollLeft; })) > 0, "it goes sideways");
          await tabs.evaluate((el: HTMLElement) => { el.scrollLeft = 0; });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390), "the page does not");
        }
        assert.ok(await noSideways(page));
      });

      await t.test("read again: no row and no mark is drawn again, what was marked stays marked, and the conversation is where it was", async () => {
        const scroller = page.locator(".front-scroll");
        await talk.evaluate((el: Element) => { (window as any).__rows = [...el.children]; const r = document.createRange(); r.selectNodeContents(el.querySelector("[data-asked] .tx")!); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
        const marked = await page.evaluate(() => getSelection()!.toString()), at = await scroller.evaluate((el: HTMLElement) => el.scrollTop);
        assert.ok(marked.includes("甲："));
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
        await readsAgain(page, () => o.hub.updateSettings({ language: "en" }));
        assert.ok(await talk.evaluate((el: Element) => { const was = (window as any).__rows as Element[]; return was.length === el.children.length && was.every((x, i) => x === el.children[i]); }), "the very same nodes");
        assert.equal(await page.evaluate(() => getSelection()!.toString()), marked);
        assert.equal(await scroller.evaluate((el: HTMLElement) => el.scrollTop), at);
        await page.evaluate(() => getSelection()!.removeAllRanges());
      });

      await t.test("乙's tab pressed: only 乙's rows are in the conversation, the box says it replies to 乙 and to whom; what is sent replies to 乙's newest answer; an answer to an earlier request of the other matter that comes meanwhile is kept as not seen", async () => {
        await press(tab("2・乙：另一件"));
        await soon(async () => (await said()).length === 2, "two things said are left");
        assert.deepEqual(await said(), ["乙：另一件", "乙的後續"]);
        assert.equal(await talk.getByText("甲", { exact: false }).count(), 0, "nothing of the other matter");
        assert.equal(await talk.locator(".thing-tag").count(), 0, "one matter alone needs no mark");
        assert.equal(await tab("2・乙：另一件").getAttribute("aria-selected"), "true");
        assert.equal(await tab("全部").getAttribute("aria-selected"), "false");
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：乙：另一件・給 Dana");
        // 乙的後續 is answered: 乙's rows have the answer.
        await answers("乙後續好了");
        await talk.getByText("乙後續好了", { exact: true }).waitFor();
        sent.length = 0;
        await press(box); await box.pressSequentially("只看乙的時候說的");
        if (phone) await page.getByRole("button", { name: "交辦", exact: true }).tap(); else await box.press("Enter");
        await until(() => sent.length === 1, "it was sent");
        const b2 = tasks().find((x) => x.body === "# Request from the user\n乙的後續")!.id;
        assert.deepEqual(sent[0], { text: "只看乙的時候說的", replyTo: { task: b2 } });
        await talk.locator("[data-asked]").filter({ hasText: "只看乙的時候說的" }).waitFor();
        assert.deepEqual(await said(), ["乙：另一件", "乙的後續", "只看乙的時候說的"], "what was said is of 乙, and is shown");
        // Still 乙 alone, and still replying to it.
        assert.equal(await line.innerText(), "正在回：乙：另一件・給 Dana");
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-r2-${width}-one.png` });
        // An answer to an earlier request of the other matter (甲再一句, no longer what was said last) comes while its row is not drawn:
        // it is kept as not seen, and not said over rows it is not among (with 全部 again, below, it is said, or it is in sight and so was seen).
        const a3 = tasks().find((x) => x.body === "# Request from the user\n甲再一句")!.id;
        assert.equal(await answers("甲再一句好了"), a3);
        const note = page.getByRole("button", { name: /^較早的要求有/ }), kept = () => page.evaluate(() => sessionStorage.getItem("atrium.front.news"));
        await soon(async () => (await kept())?.includes(`answer:${a3}`), "kept as not seen while its row is not drawn");
        assert.equal(await note.count(), 0, "not said over rows it is not among");
        assert.equal(await talk.getByText("甲再一句好了", { exact: true }).count(), 0);
      });

      await t.test("× pressed while one matter is shown: the line goes and what is sent replies to nothing; 全部 pressed: every row again, with the marks", async () => {
        await press(partOf(page).getByRole("button", { name: "取消回覆對象", exact: true }));
        await soon(async () => (await line.count()) === 0, "the line is gone");
        assert.equal(await tab("2・乙：另一件").getAttribute("aria-selected"), "true", "the matter is still the one shown");
        sent.length = 0;
        await box.pressSequentially("按了叉之後說的");
        if (phone) await page.getByRole("button", { name: "交辦", exact: true }).tap(); else await box.press("Enter");
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "按了叉之後說的" });
        const kept = () => page.evaluate(() => sessionStorage.getItem("atrium.front.news")), note = page.getByRole("button", { name: /^較早的要求有/ });
        assert.match(await kept() ?? "", /answer:/, "the answer that came while its row was not drawn is still kept as not seen");
        await press(tab("全部"));
        await talk.getByText("甲再一句", { exact: true }).waitFor();
        await soon(async () => (await said()).includes("按了叉之後說的"), "the new matter is in the conversation");
        // Its row is drawn now: said over the conversation, or in sight and so seen. Not dropped unseen.
        await talk.getByText("甲再一句好了", { exact: true }).waitFor({ state: "attached" });
        await soon(async () => (await note.count()) === 1 || (await kept()) === null, "said now, or seen now");
        const all = await order();
        assert.deepEqual(all.filter((x) => x[0] === "said").map((x) => x[1]), [`${A_WORDS}\n第二行`, "乙：另一件", "甲的後續", "乙的後續", "甲再一句", "只看乙的時候說的", "按了叉之後說的"]);
        assert.deepEqual(all.filter((x) => x[0] === "mark").map((x) => x[1]), [`1${A_NAME}`, "2乙：另一件", `1${A_NAME}`, "2乙：另一件"], "a mark where a matter is taken up again; none over the words a new one begins with");
        assert.equal(await line.count(), 0);
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-r2-${width}-all.png` });
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- with nothing chosen to reply to: a new matter when nothing waits, the one thing that waits taken for the one meant, and asked which when two or more could be ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: nothing chosen. Nothing waits: 新的一件事, sent replying to nothing. One question waits: it is replied to before a word is typed, × makes it a new matter. Two wait: 交辦 sends nothing and asks which; an answer sends it once; 都不是 sends it as new; 新的一件事 pressed first, nothing is asked`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
      await o.hub.hire({ platform: "claude", role: "worker", name: "Wim", office: shop.id, cwd: o.shop });
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page);
      // The office this test is given has a report that wants an answer: marked answered (as the page's own button does), and the
      // page opened again, so that nothing waits at first.
      await page.evaluate(async () => {
        const { reports } = await (await fetch("/api/reports?limit=30")).json();
        for (const r of reports) if (r.owed) await fetch("/api/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [`did:${r.id}`, ...(r.marks ?? [])] }) });
      });
      await page.reload(); await hasRead(page);
      const box = boxOf(page), part = partOf(page), line = lineOf(page);
      const fresh = part.getByRole("status").filter({ hasText: /^新的一件事$/ }), unchosen = part.getByRole("status").filter({ hasText: /^還沒選對象/ });
      const which = page.getByRole("dialog", { name: "這句話是回哪一件？", exact: true });
      const press = (l: any) => (phone ? l.tap() : l.click());
      const send = () => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : box.press("Enter"));
      const say = async (text: string) => { await press(box); await box.pressSequentially(text); await send(); };
      const questionOf = (words: string) => o.hub.snapshot().questions.find((q) => q.text.startsWith(words))!.id;

      await t.test("nothing waits: 新的一件事 stands on the box's upper edge and takes no room; what is sent replies to nothing", async () => {
        await fresh.waitFor();
        assert.equal(await unchosen.count(), 0);
        assert.equal(await line.count(), 0);
        const at = await fresh.boundingBox(), row = await box.boundingBox(), group = await part.boundingBox();
        assert.ok(at.y < row.y && at.y + at.height <= row.y + 1, "over the box");
        assert.ok(Math.abs(row.y - group.y) < 16, `the box is where it is without it (${row.y - group.y})`);
        await say("零件在等的時候說的");
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "零件在等的時候說的" });
      });

      await t.test("one question waits: before a word is typed the line says it replies to it, the only thing waiting; sent, it carries the question. Another one, and × pressed: a new matter, sent replying to nothing", async () => {
        o.hub.askManager(lead.id, "優惠碼要不要區分大小寫？\n（第二行）");
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Lead 問你：優惠碼要不要區分大小寫？（只有這一件在等你）");
        assert.equal(await box.inputValue(), "", "nothing typed yet");
        assert.equal(await fresh.count(), 0);
        const q1 = questionOf("優惠碼");
        sent.length = 0;
        await say("不用區分");
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent[0], { text: "不用區分", replyTo: { question: q1 } });
        await until(() => !o.hub.snapshot().questions.some((q) => q.id === q1), "the question is answered");
        await fresh.waitFor();
        // Another question; × says what is written is a new matter.
        o.hub.askManager(lead.id, "要不要寄確認信？");
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Lead 問你：要不要寄確認信？（只有這一件在等你）");
        await press(part.getByRole("button", { name: "取消回覆對象", exact: true }));
        await fresh.waitFor();
        assert.equal(await line.count(), 0);
        sent.length = 0;
        await say("這是另一件新的事");
        await until(() => sent.length === 1, "it was sent");
        assert.equal(sent[0].replyTo, undefined);
        assert.deepEqual(sent[0], { text: "這是另一件新的事", fresh: true });
        // Sent: the one question waits still, and is taken for the one meant again.
        await line.waitFor();
      });

      const HARD_Q = "<b>粗體</b> [x](y) [[雙層]] 要選哪一個？";
      await t.test("two questions wait, and a plan that follows from nothing said here: none is chosen; 交辦 sends nothing, asks which, and the words stay; the answers are a line each, a finger high, the first line as written; the plan is not among them and is counted under them", async () => {
        o.hub.askManager(lead.id, `${HARD_Q}\n第二行 <img src=x>\n\n第四行`);
        o.hub.submitPlan(lead.id, "結帳頁改版", [{ id: "t1", to: "Wim", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }]);
        await unchosen.waitFor();
        await soon(async () => (await unchosen.innerText()) === "還沒選對象・3 件在等你", "three wait");
        assert.equal(await line.count(), 0);
        assert.equal(await part.getByRole("button", { name: "新的一件事", exact: true }).count(), 1);
        sent.length = 0;
        await say("這句話是回哪一件呢");
        await which.waitFor();
        assert.equal(sent.length, 0, "nothing was sent");
        assert.equal(await box.inputValue(), "這句話是回哪一件呢");
        const answers = which.getByRole("button");
        assert.deepEqual(await answers.allInnerTexts().then((all: string[]) => all.map((x) => x.replace(/\s+/g, " "))), ["Lead 問你 要不要寄確認信？", `Lead 問你 ${HARD_Q}`, "都不是，是新的一件事"]);
        assert.equal(await which.getByText("結帳頁改版").count(), 0, "the plan cannot be replied to from here: not offered");
        const rest = which.getByRole("link", { name: "另有 1 件在待辦，這裡回不到，請到待辦處理", exact: true });
        assert.equal(await rest.count(), 1);
        assert.equal(await rest.getAttribute("href"), "#needs");
        for (const h of await answers.evaluateAll((all: HTMLElement[]) => all.map((x) => x.getBoundingClientRect().height))) assert.ok(h >= 44, `a finger high (${h})`);
        assert.equal(await which.evaluate((el: Element) => el.querySelectorAll("img, a:not(.fbox-which-rest), b b").length), 0, "no element of the question's");
        assert.equal(await which.getByText("第四行").count(), 0, "the first line alone");
        assert.ok(await noSideways(page), "nothing sideways");
        if (phone) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-r3-${width}-which.png` });
      });

      await t.test("while it is asked, more comes: it stays open, where it was, with the same answers in the same order. Esc, and a press outside, end it: nothing is sent and the words are still there", async () => {
        const answers = which.getByRole("button"), was = await answers.allInnerTexts(), at = await which.boundingBox();
        await readsAgain(page, () => o.hub.askManager(lead.id, "又一個新的提問？"), "needs");
        await talkOf(page).getByText("又一個新的提問？").first().waitFor({ state: "attached" });
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
        assert.equal(await which.count(), 1, "still open");
        assert.deepEqual(await answers.allInnerTexts(), was);
        assert.deepEqual(await which.boundingBox(), at);
        await page.keyboard.press("Escape");
        await soon(async () => (await which.count()) === 0, "Esc closes it");
        assert.equal(sent.length, 0);
        assert.equal(await box.inputValue(), "這句話是回哪一件呢");
        // Asked again: the answers as they are now. A press outside ends it too.
        await send();
        await which.waitFor();
        assert.equal(await answers.count(), 4, "three questions now, and 都不是");
        const outside = page.getByRole("group", { name: "和前台的對話", exact: true }), corner = { position: { x: 4, y: 4 } };
        await (phone ? outside.tap(corner) : outside.click(corner));
        await soon(async () => (await which.count()) === 0, "a press outside closes it");
        assert.equal(sent.length, 0);
        assert.equal(await box.inputValue(), "這句話是回哪一件呢");
      });

      await t.test("the first answer pressed: sent once, replying to that question; the box is empty and nothing is asked any more. 都不是 pressed: sent as a new matter. 新的一件事 pressed first: nothing is asked", async () => {
        const q2 = questionOf("要不要寄確認信");
        await send();
        await which.waitFor();
        await press(which.getByRole("button").first());
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent, [{ text: "這句話是回哪一件呢", replyTo: { question: q2 } }]);
        await soon(async () => (await which.count()) === 0, "the answers are gone");
        assert.equal(await box.inputValue(), "");
        await until(() => !o.hub.snapshot().questions.some((q) => q.id === q2), "that question is answered");
        // Two questions and the plan wait still: asked again, and 都不是.
        await soon(async () => (await unchosen.innerText().catch(() => "")) === "還沒選對象・3 件在等你", "three wait");
        sent.length = 0;
        await say("都不是的那一句");
        await which.waitFor();
        assert.equal(sent.length, 0);
        await press(which.getByRole("button", { name: "都不是，是新的一件事", exact: true }));
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent, [{ text: "都不是的那一句", fresh: true }]);
        await soon(async () => (await which.count()) === 0, "the answers are gone");
        // 新的一件事 first: the line says so, and what is sent is not asked about.
        await unchosen.waitFor();
        await press(part.getByRole("button", { name: "新的一件事", exact: true }));
        await fresh.waitFor();
        assert.equal(await unchosen.count(), 0);
        sent.length = 0;
        await say("先按了新的一件事");
        await until(() => sent.length === 1, "it was sent");
        assert.equal(await which.count(), 0, "nothing was asked");
        assert.deepEqual(sent, [{ text: "先按了新的一件事", fresh: true }]);
        // And after it, none is chosen again.
        await unchosen.waitFor();
        assert.ok(await noSideways(page));
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- an answer written before what the user said next of the same matter: marked in words, paler, and still there ----

for (const [width, height, phone] of WIDTHS.filter((w) => w[2])) {
  test(`${AT} ${width}×${height}: a late answer. The front desk is at work on 甲 when the user says more of it; its answer, come after that, says 寫於你 HH:MM 那句話之前 in words that can be read, is paler and whole, and is not counted in 等你 N; on a page loaded again it is still so`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const busy = () => o.hub.snapshot().employees.find((e) => e.id === desk.id)?.currentTaskId;
      const tasks = () => o.hub.snapshot().tasks, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const answers = async (text: string) => {
        await until(busy, "there is something to answer");
        const id = busy()!;
        o.hub.answerUser(desk.id, text); deskAgent.finish();
        await until(() => tasks().find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      // 乙 first, answered in time. Then 甲: while the desk is at it the user says more of 甲; only then does the answer to 甲 come.
      o.hub.instruct("乙：另一件");
      const bId = await answers("乙準時的回答");
      o.hub.instruct("甲：要做的事");
      await until(busy, "the desk is on 甲");
      const a = busy()!;
      await wait(20);
      await o.hub.instructReply("甲補充：改成藍色", { task: a });
      await wait(20);
      assert.equal(await answers("甲的回答\n（沒有看到補充）"), a);
      // Now the desk is on what was said more of 甲, and asks something: 甲 waits on the user. 乙 is taken up again too, so two are under way.
      await until(busy, "the desk is on what was said more");
      const more = busy()!;
      await o.hub.instructReply("乙的後續", { task: bId });
      o.hub.askManager(desk.id, "藍色要深的還是淺的？");
      const saidAt = tasks().find((x) => x.id === more)!.createdAt, d = new Date(saidAt), hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      await signIn(page, o);
      await go(page, `${o.url}${AT}#chat`); await hasRead(page);
      const talk = page.getByRole("group", { name: "和前台的對話", exact: true });
      const late = talk.locator(`[data-piece="answer:${a}"]`), note = talk.getByRole("note");
      const look = async () => {
        await late.waitFor();
        assert.equal(await note.count(), 1, "one answer is late, and only that one says so");
        assert.equal(await late.getByRole("note").innerText(), `寫於你 ${hhmm} 那句話之前`);
        await late.scrollIntoViewIfNeeded();
        assert.ok(await late.getByRole("note").isVisible());
        // Whole: every line of it, and 回覆 under it; the answer that came in time has no note.
        assert.ok((await late.innerText()).includes("甲的回答") && (await late.innerText()).includes("（沒有看到補充）"));
        assert.equal(await late.getByRole("button", { name: "回覆", exact: true }).count(), 1);
        assert.equal(await talk.locator(`[data-piece="answer:${bId}"]`).getByRole("note").count(), 0);
        assert.equal(await talk.getByRole("article").filter({ hasText: "甲的回答" }).count(), 1, "not folded away");
        // Paler than an answer in time, and still read; the note's own words too.
        const shade = (l: any) => l.evaluate((el: Element) => { const own = getComputedStyle(el), bub = getComputedStyle(el.closest(".bub")!); return [own.color, bub.backgroundColor]; });
        const [pale, ground] = await shade(late.locator(".tx, .md, .answer, p").first()), [full] = await shade(talk.locator(`[data-piece="answer:${bId}"]`).locator(".tx, .md, .answer, p").first());
        assert.notEqual(pale, full, "paler");
        assert.ok(contrast(pale, ground) >= 4.5, `the pale words are read (${contrast(pale, ground).toFixed(2)})`);
        assert.ok(contrast(pale, ground) < contrast(full, ground));
        const [noteColour] = await shade(late.getByRole("note"));
        assert.ok(contrast(noteColour, ground) >= 4.5, `the note is read (${contrast(noteColour, ground).toFixed(2)})`);
        // 等你 N: the question of 甲 is the one thing that waits; the late answer is not another.
        const tabs = page.getByRole("tablist", { name: "只看一件事", exact: true });
        await tabs.evaluate((el: Element) => el.scrollIntoView());
        assert.equal(await tabs.getByRole("tab", { name: /^等你/ }).innerText(), "等你 1");
        assert.ok(await noSideways(page));
      };
      await t.test("as it comes", look);
      if (SHOTS) { await late.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/theo-r4-${width}-late.png` }); }
      await t.test("light", async () => {
        await page.emulateMedia({ colorScheme: "light" });
        await look();
        await page.emulateMedia({ colorScheme: "dark" });
      });
      await t.test("on a page loaded again, and read again: still marked, the same node", async () => {
        await page.reload(); await hasRead(page);
        await look();
        const mark = await late.evaluateHandle((el: Element) => el);
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
        assert.ok(await late.evaluate((el: Element, was: Element) => el === was, mark), "not drawn again");
        assert.equal(await note.count(), 1);
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- what the tests above leave out: one matter and one office shown alone at once; a page loaded again while a matter is shown alone;
// a reply whose message the office has no more; and all of it in the light theme (the tests above are in the dark one) ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}, light: one matter and one office alone at once show the rows that are both; loaded again, every row is shown and nothing is replied to; a reply to a message the office has no more is not sent and says why, and × sends it as it is`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      const tasks = () => o.hub.snapshot().tasks;
      const answers = async (who: { id: string }, agent: any, text: string) => {
        await until(() => busy(who.id), "there is something to answer");
        const id = busy(who.id)!;
        o.hub.answerUser(who.id, text); agent.finish();
        await until(() => tasks().find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      // 甲 is the front desk's, 乙 was said to Shop by name: each answered, each taken up again and being done.
      o.hub.instruct("甲：前台的事");
      const a = await answers(desk, deskAgent, "甲收到了");
      o.hub.instruct("乙：請 Shop 做的", "Shop");
      const bId = await answers(rin, rinAgent, "乙收到了");
      await o.hub.instructReply("甲的後續", { task: a });
      await o.hub.instructReply("乙的後續", { task: bId });
      await until(() => busy(desk.id) && busy(rin.id), "both are at work");

      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme: "light" });
      const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page);
      const talk = page.getByRole("group", { name: "和前台的對話", exact: true }), box = boxOf(page), line = lineOf(page);
      const press = (l: any) => (phone ? l.tap() : l.click());
      const send = () => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : box.press("Enter"));
      const said = () => talk.locator("[data-asked] .tx").evaluateAll((all: HTMLElement[]) => all.map((e) => e.textContent));
      const tabs = page.getByRole("tablist", { name: "只看一件事", exact: true }), chosen = () => tabs.getByRole("tab", { selected: true }).allInnerTexts();
      const ALL = ["甲：前台的事", "乙：請 Shop 做的", "甲的後續", "乙的後續"];

      await t.test("乙's tab, then Shop's line of 現況: the rows that are of both, and both say so; 看全部 leaves 乙 alone shown, 全部 shows every row", async () => {
        await soon(async () => (await said()).length === 4, "all four things said");
        assert.deepEqual([...(await said())].sort(), [...ALL].sort());
        await tabs.evaluate((el: Element) => el.scrollIntoView());
        await press(tabs.getByRole("tab", { name: "2・乙：請 Shop 做的", exact: true }));
        await soon(async () => (await said()).length === 2, "乙's alone");
        assert.deepEqual(await said(), ["乙：請 Shop 做的", "乙的後續"]);
        const now = page.locator("details.front-now").getByRole("button", { name: /^Shop/ });
        await press(now);
        const only = page.getByRole("status").filter({ hasText: "只看 Shop 的對話，其他的沒有顯示" });
        await only.waitFor();
        assert.equal(await now.getAttribute("aria-pressed"), "true");
        assert.deepEqual(await said(), ["乙：請 Shop 做的", "乙的後續"], "of 乙 and of Shop");
        assert.equal(await talk.getByText("甲收到了", { exact: true }).count(), 0);
        // (The matters are numbered among what is shown: with Shop alone 乙 is the first of them, and its number is 1 while that holds.)
        assert.deepEqual(await chosen(), ["1・乙：請 Shop 做的"], "the matter is still the one shown");
        assert.equal(await line.innerText(), "正在回：乙：請 Shop 做的・給 Rin");
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-e13-${width}-both.png` });
        await press(only.getByRole("button", { name: "看全部", exact: true }));
        await soon(async () => (await only.count()) === 0, "every office again");
        assert.deepEqual(await said(), ["乙：請 Shop 做的", "乙的後續"], "and 乙 alone still");
        assert.deepEqual(await chosen(), ["2・乙：請 Shop 做的"]);
      });

      await t.test("the page loaded again while 乙 alone is shown: every row is shown, 全部 is the tab chosen, and what is written replies to nothing (which matter is shown is not kept; a reply chosen with 回覆 is, as the test above has it)", async () => {
        await page.reload(); await hasRead(page);
        await soon(async () => (await said()).length === 4, "every row");
        assert.deepEqual(await chosen(), ["全部"]);
        assert.equal(await line.count(), 0);
        assert.equal(await page.getByRole("status").filter({ hasText: "只看 Shop 的對話" }).count(), 0);
      });

      await t.test("a reply to a message the office has no more: not sent, the row says why in Chinese; put back, × pressed and sent again, it goes replying to nothing", async () => {
        await press(talk.getByRole("article", { name: "Dana 的回答" }).filter({ hasText: "甲收到了" }).getByRole("button", { name: "回覆", exact: true }));
        await line.waitFor();
        // The office's own refusal for a message it does not have (instructReply of src/hub/hub.ts), given for this one request.
        await page.route("**/api/instruct", (route: any) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: `no message ${a} to reply to` }) }));
        sent.length = 0;
        const before = tasks().length;
        await box.pressSequentially("回一則已經不在的"); await send();
        const why = page.getByText("那一則已經不在了，沒有送出。按 × 改成新的一件事再送。", { exact: true });
        await why.waitFor();
        assert.deepEqual(sent, [{ text: "回一則已經不在的", replyTo: { task: a } }]);
        assert.equal(tasks().length, before, "the office made nothing of it");
        await page.unroute("**/api/instruct");
        await press(page.getByRole("button", { name: "放回輸入框", exact: true }));
        await soon(async () => (await box.inputValue()) === "回一則已經不在的", "the words are back");
        await line.waitFor();
        await press(partOf(page).getByRole("button", { name: "取消回覆對象", exact: true }));
        await soon(async () => (await line.count()) === 0, "nothing is replied to");
        sent.length = 0;
        await send();
        await until(() => sent.length === 1, "sent");
        assert.equal(sent[0].text, "回一則已經不在的");
        assert.equal(sent[0].replyTo, undefined);
        await until(() => tasks().some((x) => /\n回一則已經不在的$/.test(x.body) && !x.replyTo), "the office has it, replying to nothing");
        assert.equal(await why.count(), 0);
        assert.ok(await noSideways(page));
      });
      assert.deepEqual(errors, [], "nothing of the page broke, in the light theme");
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- 較早的要求有新回答 and the row of tabs, both at the top of the conversation: the tabs stand under the row that says so, and can be pressed ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: 較早的要求有新回答 lies over the top of the conversation while two matters are under way, and the reader goes to the top: the tabs are under that row, none of them behind it, and one pressed shows its matter alone`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      const tasks = () => o.hub.snapshot().tasks;
      const answers = async (who: { id: string }, agent: any, text: string) => {
        await until(() => busy(who.id), "there is something to answer");
        const id = busy(who.id)!;
        o.hub.answerUser(who.id, text); agent.finish();
        await until(() => tasks().find((x) => x.id === id)?.status === "done", "that turn is over");
      };
      const many = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word}第 ${i + 1} 行`).join("\n\n");
      // 甲, answered at length. 乙, which the desk gave to Shop's team: still being done there. Something else, answered at greater length.
      // Then 丙 and 丁, said to Shop by name: they wait for its lead, so two matters are under way whatever becomes of 乙.
      o.hub.instruct("甲：先問的一件");
      await answers(desk, deskAgent, many(30, "甲的回答"));
      o.hub.instruct("乙：請 Shop 做的一件");
      await until(() => busy(desk.id), "the desk has it");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：做乙這件事");
      await answers(desk, deskAgent, "乙 已轉給 Shop 的團隊。");
      o.hub.instruct("之後：隨便問一件");
      await answers(desk, deskAgent, many(40, "之後的回答"));
      o.hub.instruct("丙：給 Shop 的", "Shop");
      o.hub.instruct("丁：也給 Shop 的", "Shop");

      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page);
      const talk = page.getByRole("group", { name: "和前台的對話", exact: true });
      const tabs = page.getByRole("tablist", { name: "只看一件事", exact: true }), note = page.getByRole("button", { name: /^較早的要求有/ });
      await talk.getByText("丁：也給 Shop 的", { exact: true }).waitFor();
      assert.equal(await note.count(), 0, "nothing came to an earlier request yet");
      const plain = await tabs.evaluate((el: Element) => getComputedStyle(el).marginTop);
      // Shop's lead answers 乙 (and begins 丙); the desk puts that to the user: an answer to an earlier request, far above what is in sight.
      await answers(rin, rinAgent, "乙做好了");
      await answers(desk, deskAgent, "Shop 回報：乙做好了");
      await note.waitFor();
      // The reader goes to the top of the conversation, where the tabs are.
      await page.locator(".front-scroll").evaluate((el: HTMLElement) => { el.scrollTop = 0; });
      await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
      assert.equal(await page.locator(".front-scroll").evaluate((el: HTMLElement) => el.scrollTop), 0);
      assert.equal(await note.count(), 1, "the answer is still out of sight: the row says so");
      const n = await note.boundingBox(), row = await tabs.boundingBox();
      assert.ok(row.y >= n.y + n.height, `the tabs are under the row that says so, not behind it: ${JSON.stringify([n, row])}`);
      assert.notEqual(await tabs.evaluate((el: Element) => getComputedStyle(el).marginTop), plain, "it made room for that row");
      for (const tab of await tabs.getByRole("tab").all()) { const at = await tab.boundingBox(); assert.ok(at.y >= n.y + n.height && at.height >= 44, `whole, and a finger high: ${JSON.stringify(at)}`); }
      assert.ok(await noSideways(page));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-e13-${width}-tabs-under-news.png` });
      // One pressed (no waiting for what is over it to go: there is nothing over it).
      const one = tabs.getByRole("tab", { name: /丁：也給 Shop 的$/ });
      await (phone ? one.tap({ timeout: 3000 }) : one.click({ timeout: 3000 }));
      await soon(async () => (await talk.locator("[data-asked] .tx").allInnerTexts()).join("|") === "丁：也給 Shop 的", "丁 alone is shown");
      const all = tabs.getByRole("tab", { name: "全部", exact: true });
      await (phone ? all.tap({ timeout: 3000 }) : all.click({ timeout: 3000 }));
      await soon(async () => (await talk.locator("[data-asked] .tx").count()) === 5, "every row again");
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- × over the one thing waiting holds while that one waits, no longer; 新的一件事 is kept with what is half written ----
for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: × over the one question waiting: a new matter while that question waits; answered elsewhere and another asked, the other is replied to before a word is typed. 新的一件事 said and half a sentence written: both are there on a page loaded again; sent, and loaded again, nothing of it is left`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const o = await office({ noKai: true });
    try {
      await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`); await hasRead(page);
      // (The office this test is given has a report that wants an answer: marked answered, so that nothing waits at first.)
      await page.evaluate(async () => {
        const { reports } = await (await fetch("/api/reports?limit=30")).json();
        for (const r of reports) if (r.owed) await fetch("/api/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [`did:${r.id}`, ...(r.marks ?? [])] }) });
      });
      await page.reload(); await hasRead(page);
      const box = boxOf(page), part = partOf(page), line = lineOf(page);
      const fresh = part.getByRole("status").filter({ hasText: /^新的一件事$/ }), unchosen = part.getByRole("status").filter({ hasText: /^還沒選對象/ });
      const which = page.getByRole("dialog", { name: "這句話是回哪一件？", exact: true });
      const press = (l: any) => (phone ? l.tap() : l.click());
      const send = () => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : box.press("Enter"));
      const kept = () => page.evaluate(() => sessionStorage.getItem("atrium.front.draft"));
      const cross = part.getByRole("button", { name: "取消回覆對象", exact: true });
      const idOf = (words: string) => `question:${o.hub.snapshot().questions.find((q) => q.text.startsWith(words))!.id}`;

      await t.test("× while one question waits: a new matter for as long as that question waits, whatever else the office says; the question answered elsewhere and another asked: that one is replied to, before a word is typed", async () => {
        await fresh.waitFor();
        o.hub.askManager(lead.id, "第一個提問？");
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Lead 問你：第一個提問？（只有這一件在等你）");
        await press(cross);
        await fresh.waitFor();
        assert.equal(await line.count(), 0);
        // The office says something that has nothing to do with it, and the page reads it again: the same question waits, and is not taken up again.
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
        await readsAgain(page, () => o.hub.updateSettings({ language: "en" }), "needs");
        assert.equal(await line.count(), 0, "still a new matter");
        assert.equal(await fresh.count(), 1);
        // Answered elsewhere, and another asked.
        await answerNeed(o.hub, idOf("第一個提問"), "好");
        o.hub.askManager(lead.id, "第二個提問？");
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Lead 問你：第二個提問？（只有這一件在等你）", "the other one is taken for the one meant");
        assert.equal(await fresh.count(), 0);
        assert.equal(await box.inputValue(), "", "before a word is typed");
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x4-${width}-taken.png` });
      });

      await t.test("× and half a sentence, the page loaded again: 新的一件事 and the words are both there, and nothing is replied to; sent as a new matter; loaded again, nothing of it is kept and the question is replied to again", async () => {
        await press(cross);
        await fresh.waitFor();
        await press(box); await box.pressSequentially("寫到一半的");
        await page.reload(); await hasRead(page);
        await fresh.waitFor();
        assert.equal(await box.inputValue(), "寫到一半的");
        assert.equal(await line.count(), 0, "not replying to the question");
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x4-${width}-kept.png` });
        sent.length = 0;
        await press(box); await send();
        await until(() => sent.length === 1, "it was sent");
        assert.deepEqual(sent, [{ text: "寫到一半的", fresh: true }]);
        await line.waitFor();
        await soon(async () => (await kept()) === null, "nothing kept once the office has taken it");
        await page.reload(); await hasRead(page);
        await line.waitFor();
        assert.equal(await line.innerText(), "正在回：Lead 問你：第二個提問？（只有這一件在等你）");
        assert.equal(await box.inputValue(), ""); assert.equal(await fresh.count(), 0);
      });

      await t.test("two wait, 新的一件事 pressed and half a sentence written: loaded again both are there and 交辦 asks nothing; sent, and loaded again: none is chosen, as before it was pressed. Pressed with nothing written, it is not kept", async () => {
        o.hub.askManager(lead.id, "第三個提問？");
        await unchosen.waitFor();
        const said = part.getByRole("button", { name: "新的一件事", exact: true });
        // Nothing written: said for now, and not kept (there is nothing it is said of).
        await press(said);
        await fresh.waitFor();
        assert.equal(await kept(), null);
        await page.reload(); await hasRead(page);
        await unchosen.waitFor();
        assert.equal(await fresh.count(), 0);
        // With half a sentence: kept.
        await press(said);
        await fresh.waitFor();
        await press(box); await box.pressSequentially("兩件在等時寫的");
        await page.reload(); await hasRead(page);
        await fresh.waitFor();
        assert.equal(await unchosen.count(), 0);
        assert.equal(await box.inputValue(), "兩件在等時寫的");
        // Another question comes meanwhile: said by the button, it holds until it is sent.
        o.hub.askManager(lead.id, "第四個提問？");
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }), "needs");
        assert.equal(await fresh.count(), 1); assert.equal(await unchosen.count(), 0);
        sent.length = 0;
        await press(box); await send();
        await until(() => sent.length === 1, "it was sent");
        assert.equal(await which.count(), 0, "nothing was asked");
        assert.deepEqual(sent, [{ text: "兩件在等時寫的", fresh: true }]);
        await unchosen.waitFor();
        await soon(async () => (await kept()) === null, "nothing kept once the office has taken it");
        await page.reload(); await hasRead(page);
        await unchosen.waitFor();
        assert.equal(await fresh.count(), 0); assert.equal(await box.inputValue(), "");
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}
