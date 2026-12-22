// The front desk's conversation and its box on /app2 ("chat" in MOVED of src/hub/web/place.js), in a real
// browser against a real hub (fake agents, throwaway data: test/e2e.ts): a thing said is a row of the
// conversation and is still there once the page is loaded again; words that are hard to keep are shown as
// written and make nothing of the page; what is half written is not touched while the page reads the
// office again and an answer comes in; a person's panel over the conversation gives the box back as it was.
// What the two pages share (Enter, an input method, a phone's keys) is test/e2e-desk.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

// ---- files with what is asked (front-files.js) ----
/** A picture the office takes for one: a PNG of one dot. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const trayOf = (page: any) => page.getByRole("list", { name: "附上的檔案", exact: true });
const chips = (page: any) => trayOf(page).getByRole("listitem");
const chipNames = (page: any) => chips(page).locator(".n").allInnerTexts();
/** Every file of the tray is up: each chip says its size, none a part or a failure. */
const allUp = (page: any, n: number) => soon(async () => { const said = await chips(page).locator("small").allInnerTexts(); return said.length === n && said.every((s: string) => /^[\d.]+ (B|KB|MB)$/.test(s)); }, `${n} files are up`);
const choose = (page: any, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.locator('.fbox input[type="file"]').setInputFiles(files);
/** A file given to the page as a paste into the box, or as a drop on it: the event a browser makes, with the file in it. */
const give = (page: any, how: "paste" | "drop", name: string, type: string, base64: string) => page.evaluate(([how, name, type, base64]: string[]) => {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), data = new DataTransfer();
  data.items.add(new File([bytes], name, { type }));
  if (how === "paste") document.querySelector(".fbox textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  else for (const kind of ["dragenter", "dragover", "drop"]) document.querySelector(".fbox")!.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
}, [how, name, type, base64]);
const ups = (page: any) => { const seen: string[] = []; page.on("request", (q: any) => { if (new URL(q.url()).pathname.startsWith("/api/uploads") && q.method() !== "GET") seen.push(q.method()); }); return seen; };
const press = (page: any, phone: boolean) => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : page.getByRole("button", { name: "交辦", exact: true }).click());

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: a file chosen, a picture pasted and a file dropped are a chip each, their names as written; sent, the office's request has the three; files alone, with no words, are sent too`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o } = await start();
    try {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const attach = page.getByRole("button", { name: "附檔", exact: true }), size = (await attach.boundingBox())!;
      assert.ok(size.width >= 44 && size.height >= 44, JSON.stringify(size));
      assert.equal(await trayOf(page).count(), 0);
      // (No slash can be in a file's name, so a closing tag cannot be part of one.)
      const NAME = "[x](y) [[雙層]] <b>粗體 <img src=x> 筆記.txt";
      await choose(page, { name: NAME, mimeType: "text/plain", buffer: Buffer.from("第一行\n第二行\n") });
      await give(page, "paste", "image.png", "image/png", PNG);
      await give(page, "drop", "拖進來的.txt", "text/plain", Buffer.from("拖進來的").toString("base64"));
      await allUp(page, 3);
      assert.deepEqual(await chipNames(page), [NAME, "image.png", "拖進來的.txt"]);
      // As written: the brackets are characters, and the picture alone is shown small (from the file itself).
      assert.deepEqual(await trayOf(page).evaluate((el: Element) => ({ b: el.querySelectorAll("b, a, script").length, img: [...el.querySelectorAll("img")].map((i) => (i as HTMLImageElement).src.slice(0, 5)) })), { b: 0, img: ["blob:"] });
      assert.equal(await page.getByRole("button", { name: `拿掉 ${NAME}`, exact: true }).count(), 1);
      assert.ok(await noSideways(page));
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e7-files-${width}-${colorScheme}.png`) }); }
      // Sent with words: the office's request carries the three, by the names they were given.
      const box = boxOf(page);
      if (phone) await box.tap(); else await box.click();
      await box.pressSequentially("看這三個檔");
      await press(page, phone);
      await until(() => o.hub.snapshot().tasks.some((x) => x.body.endsWith("看這三個檔")), "the office has the request");
      const task = o.hub.snapshot().tasks.find((x) => x.body.endsWith("看這三個檔"))!;
      assert.deepEqual((task.attachments ?? []).map((a: any) => a.name), [NAME, "image.png", "拖進來的.txt"]);
      assert.equal(sent.at(-1).attachmentIds.length, 3);
      await soon(async () => (await trayOf(page).count()) === 0, "the box has no file any more");
      await talkOf(page).getByText("看這三個檔", { exact: true }).waitFor();
      // Files alone.
      await choose(page, { name: "只有檔.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
      await allUp(page, 1);
      await press(page, phone);
      await until(() => o.hub.snapshot().tasks.some((x) => x.attachments?.some((a: any) => a.name === "只有檔.txt")), "the office has the file with no words");
      assert.deepEqual([sent.at(-1).text, sent.at(-1).attachmentIds.length], ["", 1]);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

test(`${AT}: 交辦 pressed while a file is still going up sends nothing and says so; once it is up, it is sent. A file too big is said over the box and never goes up. Up, it is there again on a page loaded again, and is sent (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o } = await start();
  try {
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone), went = ups(page);
      // The office's answer to a file is held back until the test lets it through.
      let letGo!: () => void;
      const held = new Promise<void>((f) => { letGo = f; });
      await page.route(/\/api\/uploads$/, async (route: any) => { await held; await route.continue(); });
      await choose(page, { name: `慢的 ${width}.txt`, mimeType: "text/plain", buffer: Buffer.from("慢慢傳") });
      await chips(page).first().waitFor();
      const box = boxOf(page);
      if (phone) await box.tap(); else await box.click();
      await box.pressSequentially(`帶著慢的檔 ${width}`);
      await press(page, phone);
      const note = page.locator(".fbox").getByRole("alert");
      await note.getByText("檔案還在傳，傳完再送出", { exact: true }).waitFor();
      assert.equal(sent.length, 0, "nothing was asked of the office");
      assert.equal(await box.inputValue(), `帶著慢的檔 ${width}`, "the words stay");
      // Over the box, not under it.
      assert.ok((await note.boundingBox())!.y < (await box.boundingBox())!.y);
      letGo();
      await allUp(page, 1);
      await press(page, phone);
      await until(() => o.hub.snapshot().tasks.some((x) => x.body.endsWith(`帶著慢的檔 ${width}`)), "sent once the file is up");
      assert.deepEqual(o.hub.snapshot().tasks.find((x) => x.body.endsWith(`帶著慢的檔 ${width}`))!.attachments!.map((a: any) => a.name), [`慢的 ${width}.txt`]);
      assert.equal(sent.length, 1);
      assert.equal(await note.count(), 0);
      await page.unroute(/\/api\/uploads$/);
      await soon(async () => (await page.evaluate(() => sessionStorage.getItem("atrium.front.draft"))) === null, "the office took it: nothing of it is kept");

      // Too big for the office (it says how much it takes in what the page reads of it; here it is told 100 B): said at once, nothing goes up.
      await page.route(/\/api\/state(\?|$)/, async (route: any) => { const r = await route.fetch(), j = await r.json(); j.hub.uploads.maxFileBytes = 100; await route.fulfill({ response: r, json: j }); });
      await page.reload(); await hasRead(page);
      const before = went.length;
      await choose(page, { name: "太大的 <檔>.txt", mimeType: "text/plain", buffer: Buffer.alloc(101, "x") });
      const why = page.locator(".fbox").getByRole("alert");
      await why.getByText("太大了，最多 100 B：太大的 <檔>.txt", { exact: true }).waitFor();
      assert.ok((await why.boundingBox())!.y < (await boxOf(page).boundingBox())!.y, "over the box");
      assert.equal(await trayOf(page).count(), 0, "no chip for it");
      assert.equal(went.length, before, "nothing went up");
      // A kind the office does not take: the same.
      await choose(page, { name: "程式.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
      await why.getByText("不能附這種檔案：程式.exe", { exact: true }).waitFor();
      assert.equal(went.length, before);
      await page.unroute(/\/api\/state(\?|$)/);

      // Up, then the page loaded again: the chip is there, by its name and size, and nothing goes up again; sent, the office has it.
      await page.reload(); await hasRead(page);
      const KEPT = `留著的 [檔] ${width}.txt`;
      await choose(page, { name: KEPT, mimeType: "text/plain", buffer: Buffer.from("留著") });
      await allUp(page, 1);
      const n = went.length;
      await page.reload(); await hasRead(page);
      await chips(page).first().waitFor();
      assert.deepEqual(await chipNames(page), [KEPT]);
      assert.match(await chips(page).locator("small").innerText(), /^6 B$/);
      assert.equal(went.length, n, "not put up a second time");
      await press(page, phone);
      await until(() => o.hub.snapshot().tasks.some((x) => x.attachments?.some((a: any) => a.name === KEPT)), "the office has the file that was kept");
      await soon(async () => (await trayOf(page).count()) === 0, "the box has no file any more");
      // Loaded once more after it was taken: nothing is left of it.
      await soon(async () => (await page.evaluate(() => sessionStorage.getItem("atrium.front.draft"))) === null, "nothing is kept once the office took it");
      await page.reload(); await hasRead(page);
      await boxOf(page).waitFor();
      assert.equal(await trayOf(page).count(), 0);
      // Taken off before it is sent: the office is told to throw it away.
      await choose(page, { name: "不要了.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
      await allUp(page, 1);
      const gone = page.waitForResponse((r: any) => r.request().method() === "DELETE" && new URL(r.url()).pathname.startsWith("/api/uploads/"));
      const off = page.getByRole("button", { name: "拿掉 不要了.txt", exact: true });
      assert.ok((await off.boundingBox())!.height >= 44);
      if (phone) await off.tap(); else await off.click();
      assert.equal((await gone).status(), 200);
      assert.equal(await trayOf(page).count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

// ---- under a row: the files a thing said carried, and the documents an answer shared ----
/** A picture large enough to see: 40×30, one colour. */
const sentOf = (page: any) => talkOf(page).locator(".sent-files");
const fetched = (page: any) => { const seen: string[] = []; page.on("request", (q: any) => { const u = new URL(q.url()); if (q.method() === "GET" && u.pathname.startsWith("/api/uploads/")) seen.push(u.pathname); }); return seen; };

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: a picture and a text file sent are under what was said and still there on a page loaded again; the picture opens large and Esc gives the focus back to it; the text file is saved; neither is fetched again when the office is read again; one the office no longer has says so`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, answers } = await start();
    try {
      const { ctx, page, errors } = await open(b, o, width, height, phone), got = fetched(page);
      const TEXT = "[x](y) <b>粗體 筆記.txt";
      await choose(page, { name: "畫面.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") }, { name: TEXT, mimeType: "text/plain", buffer: Buffer.from("第一行\n第二行\n") });
      await allUp(page, 2);
      const box = boxOf(page);
      if (phone) await box.tap(); else await box.click();
      await box.pressSequentially("看這張圖和這個檔");
      await press(page, phone);
      const pic = sentOf(page).getByRole("button", { name: "放大 畫面.png", exact: true }), text = sentOf(page).getByRole("button", { name: `下載 ${TEXT}`, exact: true });
      await pic.waitFor(); await text.waitFor();
      const ids = o.hub.snapshot().tasks.find((x) => x.body.endsWith("看這張圖和這個檔"))!.attachments!.map((a: any) => a.id);
      // Loaded again: both are there, and the picture is shown (fetched once for this page).
      await page.reload(); await hasRead(page);
      await pic.waitFor(); await text.waitFor();
      await soon(() => pic.locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), "the picture is shown");
      assert.equal(await text.locator(".n").innerText(), TEXT, "the name as written");
      assert.equal(await sentOf(page).locator("b, a, script").count(), 0);
      for (const el of [pic, text]) { const r = (await el.boundingBox())!; assert.ok(r.height >= 44 && r.width >= 44, JSON.stringify(r)); }
      assert.ok(await noSideways(page));
      // The office read again, twice (the second time an answer has come): neither file is asked of the office again, and the picture is the same node.
      await pic.locator("img").evaluate((i: any) => { i.dataset.same = "1"; });
      const before = got.length;
      assert.equal(got.filter((p) => p === `/api/uploads/${ids[0]}`).length, 2, "once for each time the page was loaded");
      await readsAgain(page, () => o.hub.instruct("再一件，等一下做"));
      await readsAgain(page, () => answers("兩個都看了"));
      await talkOf(page).getByText("兩個都看了", { exact: true }).waitFor();
      assert.equal(got.length, before, "nothing fetched again");
      assert.equal(await pic.locator("img").getAttribute("data-same"), "1");

      // Large: a dialog over the page with 下載 and 關閉; Esc closes it and the picture that was pressed has the focus again.
      if (phone) await pic.tap(); else await pic.click();
      const look = page.locator("dialog.sent-look");
      await look.waitFor();
      assert.equal(await look.evaluate((d: HTMLDialogElement) => d.open && d.matches(":modal")), true);
      assert.deepEqual(await look.getByRole("button").allInnerTexts(), ["下載", "關閉"]);
      await page.keyboard.press("Escape");
      await soon(async () => (await look.count()) === 0, "Esc closes it");
      assert.equal(await pic.evaluate((el: Element) => document.activeElement === el), true, "the focus is back on the picture");
      // A press beside it closes it too, and so does 關閉; 下載 in it saves the picture.
      await pic.click(); await look.waitFor();
      await page.mouse.click(4, 4);
      await soon(async () => (await look.count()) === 0, "a press beside it closes it");
      await pic.click(); await look.waitFor();
      const [saved] = await Promise.all([page.waitForEvent("download"), look.getByRole("button", { name: "下載", exact: true }).click()]);
      assert.equal(saved.suggestedFilename(), "畫面.png");
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e8-look-${width}-${colorScheme}.png`) }); }
      await look.getByRole("button", { name: "關閉", exact: true }).click();
      await soon(async () => (await look.count()) === 0, "關閉 closes it");
      assert.equal(await pic.evaluate((el: Element) => document.activeElement === el), true);
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e8-sent-${width}-${colorScheme}.png`) }); }

      // The text file: pressed, it is saved by its name, with what was in it.
      const [down] = await Promise.all([page.waitForEvent("download"), phone ? text.tap() : text.click()]);
      assert.equal(down.suggestedFilename(), TEXT.replace(/[<>]/g, "_"), "by its name (the browser writes a file's name without angle brackets)");
      assert.equal(readFileSync(await down.path(), "utf8"), "第一行\n第二行\n");

      // The office no longer has them: the text file says so when it is pressed, the picture when it cannot be shown.
      await page.route(/\/api\/uploads\/[^/]+$/, (route: any) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "attachment not found" }) }));
      if (phone) await text.tap(); else await text.click();
      await sentOf(page).getByText(`${TEXT}（已經不在了）`, { exact: true }).waitFor();
      await page.reload(); await hasRead(page);
      await sentOf(page).getByText("畫面.png（已經不在了）", { exact: true }).waitFor();
      assert.equal(await sentOf(page).locator("img").count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

test(`${AT}: a document an answer shared is a card under it; pressed, it opens in a tab of its own at the address the office gives (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, desk, answers } = await start();
  try {
    // The office's own folder of documents, as the desk writes one while it is at work on what was asked.
    const NAME = "結帳 [流程] 草稿.html";
    o.hub.instruct("寫一份結帳流程");
    await until(() => o.hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId, "the desk is at work");
    mkdirSync(join(o.dir, "docs", "Shop", "flows"), { recursive: true });
    writeFileSync(join(o.dir, "docs", "Shop", "flows", NAME), "<title>結帳流程</title><p>這是草稿的內文</p>");
    const shared = o.hub.shareDoc(desk.id, join(o.dir, "docs", "Shop", "flows", NAME));
    await answers("寫好了，在文件裡");
    const docs = o.hub.snapshot().tasks.find((x) => x.body.endsWith("寫一份結帳流程"))!.report?.docs ?? [];
    assert.equal(docs.length, 1, shared);
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const card = talkOf(page).getByRole("button", { name: `打開文件 ${NAME}`, exact: true });
      await card.waitFor();
      assert.equal(await card.locator(".t").innerText(), NAME);
      assert.ok((await card.locator(".p").innerText()).endsWith(`/${docs[0].path}`), "its path under its name");
      assert.ok((await card.boundingBox())!.height >= 44);
      assert.ok(await noSideways(page));
      if (SHOTS && !phone) await page.screenshot({ path: join(SHOTS, `e8-doc-${width}.png`) });
      const answered = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/docs/open");
      const [tab] = await Promise.all([ctx.waitForEvent("page"), phone ? card.tap() : card.click()]);
      const given = (await (await answered).json()).url;
      assert.match(given, /^\/doc\/[^/]+\/flows\//);
      await tab.waitForURL((u: URL) => u.pathname.startsWith("/doc/"));
      assert.equal(new URL(tab.url()).pathname, given, "the address the office gave");
      assert.equal(new URL(tab.url()).origin, new URL(o.url).origin);
      await tab.getByText("這是草稿的內文", { exact: true }).waitFor();
      assert.equal(ctx.pages().length, 2, "a tab of its own: the conversation stays where it was");
      await card.waitFor();
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});
