// The front desk's conversation and its box on /app2 ("chat" in MOVED of src/hub/web/place.js), in a real
// browser against a real hub (fake agents, throwaway data: test/e2e.ts): a thing said is a row of the
// conversation and is still there once the page is loaded again; words that are hard to keep are shown as
// written and make nothing of the page; what is half written is not touched while the page reads the
// office again and an answer comes in; a person's panel over the conversation gives the box back as it was.
// What the two pages share (Enter, an input method, a phone's keys) is test/e2e-desk.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { office, browser, go, signIn, until, soon, hasRead, readsAgain, floorOf, focusOf, noSideways } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";

const AT = "/app2";
/** Where pictures of the page are put, when asked for (a folder that is there): nothing is written otherwise. */
const SHOTS = process.env.ATRIUM_E2E_SHOTS;
const WIDTHS = [[1440, 900, false], [390, 844, true]] as const;
/** The words that are hard to keep: several lines with an empty one and no line end, brackets of both kinds, and a long run with no space. */
const LINES = "第一行\n第二行\n\n第四行\n第五行\n第六行\n第七行\n第八行沒有換行";
const SQUARE = "[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]";
const ANGLE = "<b>粗體</b> 和 <img src=x>，還有 a < b > c";
const LONG = "長".repeat(2000);
const SAMPLES = [LINES, SQUARE, ANGLE, LONG];

const here = (t: any) => {
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`前台對話的這些測試只看新畫面（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 有自己的`);
  if (!MOVED.includes("chat")) return void t.skip("前台還沒搬到新畫面（src/hub/web/place.js 的 MOVED 沒有 chat）");
  return true;
};
const talkOf = (page: any) => page.getByRole("group", { name: "和前台的對話", exact: true });
const boxOf = (page: any) => page.getByRole("textbox", { name: "交辦", exact: true });
/** What the user said, as the conversation has it: the words of each row, in order. */
const saidIn = (page: any) => talkOf(page).locator("[data-asked] .tx").evaluateAll((all: HTMLElement[]) => all.map((e) => e.textContent));
/** Typed as a person types: a line end in the box is Shift+Enter (Enter sends), on a phone Enter itself. */
async function type(box: any, text: string, phone: boolean) {
  const lines = text.split("\n");
  for (const [i, l] of lines.entries()) { if (l) await box.pressSequentially(l); if (i < lines.length - 1) await box.press(phone ? "Enter" : "Shift+Enter"); }
}
async function start(noKai = true) {
  const o = await office({ noKai });
  const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), agent = o.adapters.at(-1)! as any;
  const doing = () => o.hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId;
  /** The desk answers what it is at work on, and that turn ends (the next thing asked of it, if one waits, begins). */
  const answers = async (text: string) => {
    await until(doing, "the desk has something to answer");
    const id = doing();
    o.hub.answerUser(desk.id, text); agent.finish();
    await until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", "the desk's turn is over");
  };
  return { o, desk, answers };
}
async function open(b: any, o: { url: string }, width: number, height: number, phone: boolean, colorScheme: "dark" | "light" = "dark") {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme });
  const page = await ctx.newPage(), errors: string[] = [], sent: any[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}")); });
  await signIn(page, o);
  await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`);
  await hasRead(page);
  return { ctx, page, errors, sent };
}

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: a thing said is a row 你 → Dana of the conversation, and is there once the page is loaded again; the samples are shown as written and make no element; nothing sideways`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, answers } = await start();
    try {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const box = boxOf(page), talk = talkOf(page);
      await talk.getByText("還沒有對話", { exact: true }).waitFor();
      await box.click(); await type(box, "幫我看一下 blog 專案", phone);
      if (phone) await page.getByRole("button", { name: "交辦", exact: true }).tap(); else await box.press("Enter");
      const row = talk.getByRole("article", { name: "你說的", exact: true });
      await row.first().waitFor();
      assert.match(await row.first().innerText(), /^你 → Dana ·\s\d+\/\d+ \d\d:\d\d\n幫我看一下 blog 專案$/);
      assert.equal(await box.inputValue(), "");
      assert.deepEqual(sent, [{ text: "幫我看一下 blog 專案" }]);
      // Who is at work on it stands under it; answered, the answer does, drawn as it was written.
      await talk.getByRole("button", { name: /^Dana · 處理中…/ }).waitFor();
      await answers("看過了：\n\n- **首頁** 正常\n- 文章頁有 `404`");
      const answer = talk.getByRole("article", { name: "Dana 的回答", exact: true });
      await answer.getByText("首頁", { exact: true }).waitFor();
      assert.equal(await answer.locator("li").count(), 2);
      assert.equal(await answer.locator("strong").innerText(), "首頁");
      // Once the conversation has it, the row that said it was on its way is gone: said once, shown once.
      await soon(async () => (await saidIn(page)).length === 1 && (await talk.getByRole("article", { name: "你剛交辦的" }).count()) === 0, "the thing said is in the conversation once");
      // Loaded again: still there.
      await page.reload(); await hasRead(page);
      await talkOf(page).getByRole("article", { name: "你說的", exact: true }).first().waitFor();
      assert.deepEqual(await saidIn(page), ["幫我看一下 blog 專案"]);
      assert.equal(await talkOf(page).getByRole("article", { name: "Dana 的回答", exact: true }).count(), 1);

      // The samples, one at a time (the long one is put in the box whole: typed key by key it is the same box).
      for (const [i, text] of SAMPLES.entries()) {
        const box = boxOf(page);
        if (phone) await box.tap(); else await box.click();
        if (text === LONG) await box.fill(text); else await type(box, text, phone);
        assert.equal(await box.inputValue(), text);
        if (phone) await page.getByRole("button", { name: "交辦", exact: true }).tap(); else await box.press("Enter");
        await soon(async () => (await saidIn(page)).length === i + 2, `sample ${i + 1} is in the conversation`);
        await answers(`收到第 ${i + 1} 個`);
      }
      assert.deepEqual(sent.slice(1).map((s) => s.text), SAMPLES, "sent as written, to the character");
      await soon(async () => (await talkOf(page).getByRole("article", { name: "你剛交辦的" }).count()) === 0, "nothing still on its way");
      assert.deepEqual((await saidIn(page)).slice(1), SAMPLES, "shown as written, to the character");
      // Nothing written became an element: no b and no script in the conversation, and no picture but the faces the page itself draws (a blob: of its own, in .av).
      const made = () => talkOf(page).evaluate((el: Element) => ({ b: el.querySelectorAll("b").length, script: el.querySelectorAll("script").length, img: [...el.querySelectorAll("img")].filter((i) => !(i.closest(".av") && (i as HTMLImageElement).src.startsWith("blob:"))).length, a: el.querySelectorAll("a").length }));
      assert.deepEqual(await made(), { b: 0, script: 0, img: 0, a: 0 });
      // The eight lines are eight lines high, and the long run breaks inside the row: nothing is wider than the page.
      const sizes = await talkOf(page).locator("[data-asked] .tx").evaluateAll((all: HTMLElement[]) => all.map((e) => ({ h: e.getBoundingClientRect().height, line: parseFloat(getComputedStyle(e).lineHeight), right: e.getBoundingClientRect().right, wide: e.scrollWidth > e.clientWidth })));
      assert.ok(Math.round(sizes[1].h / sizes[1].line) === 8, `eight lines: ${JSON.stringify(sizes[1])}`);
      assert.ok(sizes.every((s) => s.right <= width && !s.wide), JSON.stringify(sizes));
      assert.ok(await noSideways(page), "no sideways scroll");
      assert.ok(await talkOf(page).evaluate((el: Element) => { const s = el.parentElement!; return s.scrollWidth <= s.clientWidth; }), "nor in the conversation itself");
      // Loaded again: the same, and still no element of theirs.
      await page.reload(); await hasRead(page);
      await talkOf(page).getByRole("article", { name: "你說的", exact: true }).first().waitFor();
      assert.deepEqual((await saidIn(page)).slice(1), SAMPLES);
      assert.deepEqual(await made(), { b: 0, script: 0, img: 0, a: 0 });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

test(`${AT}: what is half written is not touched while the page reads the office again and an answer comes in: the words, the caret and the box itself stay, and typing goes on where it was (1440 and 390)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, answers } = await start();
  try {
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const box = boxOf(page);
      // Something being done, so that an answer can come in while the next thing is written.
      const task = o.hub.instruct(`先做這件（${width}）`);
      await talkOf(page).getByText(`先做這件（${width}）`, { exact: true }).waitFor();
      if (phone) await box.tap(); else await box.click();
      await box.pressSequentially("打到一半");
      // The caret is put inside the words, and the box marked, to find it again.
      await box.evaluate((a: HTMLTextAreaElement) => { a.setSelectionRange(2, 2); (a as any).mine = true; });
      // The office says something changed, twice: the page reads it again and draws; the second time an answer comes in.
      await readsAgain(page, () => o.hub.instruct(`再一件（${width}）`));
      await readsAgain(page, () => answers(`第一件好了（${width}）`));
      await talkOf(page).getByText(`第一件好了（${width}）`, { exact: true }).waitFor();
      await talkOf(page).getByText(`再一件（${width}）`, { exact: true }).waitFor();
      assert.deepEqual(await box.evaluate((a: HTMLTextAreaElement) => ({ value: a.value, at: [a.selectionStart, a.selectionEnd], mine: (a as any).mine === true, focus: document.activeElement === a })), { value: "打到一半", at: [2, 2], mine: true, focus: true });
      // Typing goes on at the caret; then at the end: one run of words, nothing lost and nothing twice.
      await box.pressSequentially("字");
      assert.equal(await box.inputValue(), "打到字一半");
      await box.evaluate((a: HTMLTextAreaElement) => a.setSelectionRange(a.value.length, a.value.length)); await box.pressSequentially("接著打");
      assert.equal(await box.inputValue(), "打到字一半接著打");
      assert.equal(sent.length, 0, "nothing was sent meanwhile");
      // Loaded again with the words still in the box: they are put back.
      await page.reload(); await hasRead(page);
      await boxOf(page).waitFor();
      assert.equal(await boxOf(page).inputValue(), "打到字一半接著打");
      await boxOf(page).fill("");
      assert.ok(task.id);
      assert.deepEqual(errors, []);
      await ctx.close();
      await answers("第二件也好了");
    }
  } finally { await o.close(); }
});

test(`${AT} 1440×900: a person's panel takes the front desk's place in the middle and gives it back: what was half written is still in the box, and whom it was for; 現況 shows one office alone and all again`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o } = await start();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    const { ctx, page, errors } = await open(b, o, 1440, 900, false);
    const box = boxOf(page);
    await box.click(); await box.pressSequentially("寫到一半的話");
    await page.getByRole("combobox", { name: "交給" }).selectOption("Shop");
    // A person pressed on the floor: the middle is theirs, and the front desk's box is not on the page.
    const unfold = floorOf(page).getByRole("button", { name: /展開/ });
    for (let k = await unfold.count(); k > 0; k--) await unfold.first().click();
    await floorOf(page).getByRole("button").filter({ has: page.getByText("Dana", { exact: true }) }).click();
    await focusOf(page).getByRole("log", { name: "Dana 的對話" }).waitFor();
    assert.equal(await boxOf(page).count(), 0);
    await focusOf(page).getByRole("button", { name: "關閉", exact: true }).click();
    await boxOf(page).waitFor();
    assert.equal(await boxOf(page).inputValue(), "寫到一半的話");
    assert.equal(await page.getByRole("combobox", { name: "交給" }).inputValue(), "Shop");
    assert.equal(await focusOf(page).getByText("你和前台、各負責人").count(), 1);
    // Said to the office by name: the lead is given it, and the row says to whom.
    await boxOf(page).press("Enter");
    await talkOf(page).getByRole("article", { name: "你說的", exact: true }).getByText("你 → Lead ·").waitFor();
    // 現況: the office at work is a line; pressed, its conversation alone is shown and a line over it says so; 看全部 shows all again.
    o.hub.instruct("給前台的另一件");
    await talkOf(page).getByText("給前台的另一件", { exact: true }).waitFor();
    const now = focusOf(page).locator("details.front-now");
    await now.getByText(/^現況 · \d+ 個地方有事$/).waitFor();
    const line = now.getByRole("button", { name: /^Shop/ });
    assert.ok((await line.boundingBox())!.height >= 44);
    await line.click();
    const only = focusOf(page).getByRole("status").filter({ hasText: "只看 Shop 的對話，其他的沒有顯示" });
    await only.waitFor();
    assert.equal(await line.getAttribute("aria-pressed"), "true");
    assert.equal(await talkOf(page).getByText("給前台的另一件", { exact: true }).count(), 0);
    assert.equal(await talkOf(page).getByText("寫到一半的話", { exact: true }).count(), 1);
    const all = only.getByRole("button", { name: "看全部", exact: true });
    assert.ok((await all.boundingBox())!.height >= 44);
    await all.click();
    await talkOf(page).getByText("給前台的另一件", { exact: true }).waitFor();
    assert.equal(await only.count(), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally { await o.close(); }
});

test(`${AT}: the front desk's conversation with a question in it, at 1440 and 390, dark and light: nothing sideways, the box in sight under the conversation`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, desk, answers } = await start(false);
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    o.hub.instruct("幫我看一下 blog 專案的首頁");
    await answers("看過了：\n\n- **首頁** 正常\n- 文章頁有 `404`，要不要我請 Shop 的團隊修？");
    o.hub.instruct("好，請他們修，修完跟我說");
    o.hub.askManager(lead.id, "優惠碼要不要區分大小寫？", ["要", "不要"]);
    assert.ok(desk.id);
    for (const [width, height, phone] of WIDTHS) {
      for (const colorScheme of ["dark", "light"] as const) {
        const { ctx, page, errors } = await open(b, o, width, height, phone, colorScheme);
        await talkOf(page).getByRole("article", { name: "Lead 問你", exact: true }).waitFor();
        await talkOf(page).getByRole("button", { name: /^Dana · 處理中…/ }).waitFor();
        const box = (await boxOf(page).boundingBox())!, talk = (await talkOf(page).locator("xpath=..").boundingBox())!;
        assert.ok(box.y >= talk.y + talk.height - 1 && box.y + box.height <= height, `the box is under the conversation, in sight: ${JSON.stringify({ box, talk })}`);
        assert.ok(await noSideways(page));
        assert.equal(await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches), colorScheme === "dark");
        if (SHOTS) await page.screenshot({ path: join(SHOTS, `e6-front-${width}-${colorScheme}.png`) });
        assert.deepEqual(errors, []);
        await ctx.close();
      }
    }
  } finally { await o.close(); }
});
