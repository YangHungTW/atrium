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
import { office, browser, go, signIn, until, soon, hasRead, readsAgain, floorOf, focusOf, rightOf, noSideways, toTalk, answerOf } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";
import { needs } from "../src/hub/needs.ts";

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
      await soon(async () => (await saidIn(page)).length === 1 && (await talk.getByRole("article", { name: "你剛說的" }).count()) === 0, "the thing said is in the conversation once");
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
      await soon(async () => (await talkOf(page).getByRole("article", { name: "你剛說的" }).count()) === 0, "nothing still on its way");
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
    await toTalk(page);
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
      await page.route(/\/api\/state(\?|$)/, async (route: any) => { const r = await answerOf(route), j = await r.json(); j.hub.uploads.maxFileBytes = 100; await route.fulfill({ response: r, json: j }); });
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

// ---- where the conversation rests, and 最新 ----
// Every place is measured by how far the list is from its end, and by a row's edges against the list's: not by how far it is scrolled.
const look = (page: any) => page.evaluate(() => {
  const list = document.querySelector(".front-scroll") as HTMLElement, box = (el: Element | null | undefined) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10]; };
  const said = [...list.querySelectorAll(".fi.me")];
  return { list: box(list)!, said: box(said.at(-1)), before: box(said.at(-2)), latest: box(document.querySelector(".front-latest")), fromEnd: Math.round((list.scrollHeight - list.scrollTop - list.clientHeight) * 10) / 10, words: (said.at(-1)?.querySelector(".tx") as HTMLElement | null)?.textContent!.slice(0, 40) ?? "" };
});
type Seen = Awaited<ReturnType<typeof look>>;
/** The conversation as it is once `so` holds of it and it has held still for two frames. */
async function settled(page: any, so: (m: Seen) => unknown, what: string): Promise<Seen> {
  let m!: Seen;
  await soon(async () => { m = await look(page); if (!so(m)) return false; await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))); const then = await look(page); return JSON.stringify(then) === JSON.stringify(m); }, () => `${what}: ${JSON.stringify(m)}`);
  return m;
}
const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
/** How far under the list's top what the user said last begins. */
const under = (m: Seen) => m.said![0] - m.list[0];
const atSaid = (m: Seen, words: string) => m.words.startsWith(words.slice(0, 12)) && under(m) >= 0 && under(m) <= 16;

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: where the conversation rests. A short answer: at its end, no 最新. A long one and three things given out: at what the user said last, the page open or loaded again, 最新 to the end. Two things said one after the other. A reader who went up is not moved; what they say themselves is brought into view. Marked words stay marked. Eight lines, and 2,000 characters with no space, as what was said last`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, desk, answers } = await start();
    try {
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
      await o.hub.hire({ platform: "claude", role: "worker", name: "Iris", office: shop.id, cwd: o.shop });
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const latest = page.getByRole("button", { name: "↓ 最新", exact: true });
      const say = async (text: string) => { await type(boxOf(page), text, phone); await press(page, phone); };
      const numbers: Record<string, unknown> = {};

      // 1. A short answer (three lines): at its end, and no 最新.
      await say("第一件事");
      await answers("第一行\n\n第二行\n\n第三行");
      await talkOf(page).getByText("第三行", { exact: true }).waitFor();
      let m = await settled(page, (x) => x.fromEnd <= 1, "a short answer: at its end");
      assert.equal(m.latest, null, "no 最新");
      numbers.short = m.fromEnd;
      // 6. Another tab and back (a phone has tabs): as far from its end as it was.
      if (phone) {
        await page.getByRole("navigation").getByRole("button", { name: /^待辦/ }).tap();
        await page.locator(".front-scroll").waitFor({ state: "detached" });
        await page.getByRole("navigation").getByRole("button", { name: /^前台/ }).tap();
        const back = await settled(page, (x) => x.fromEnd <= 1, "back at the front desk: at its end as before");
        assert.equal(back.fromEnd, m.fromEnd);
        assert.equal(back.latest, null);
        numbers.backShort = back.fromEnd;
      }

      // 2. A 40-line answer and three things given out: at what the user said last (its top within 16px under the list's), 最新 there.
      await say("第二件事：請團隊照做");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：請照做");
      await answers(lines(40, "長回答"));
      for (const title of ["把文件整理好", "清理截圖", "定稿修正"]) assert.match(o.hub.assignTask(rin.id, "Iris", title, "做"), /^Assigned to Iris/);
      await talkOf(page).getByText("Iris · 處理中…　另有 2 件排隊").waitFor({ state: "attached" });
      await talkOf(page).getByText("長回答第 40 行", { exact: true }).waitFor({ state: "attached" });
      m = await settled(page, (x) => atSaid(x, "第二件事"), "rests at what was said");
      assert.ok(m.fromEnd > m.list[1] - m.list[0], `more than a view from its end: ${JSON.stringify(m)}`);
      assert.ok(m.latest && m.latest[1] - m.latest[0] >= 44 && m.latest[1] <= m.list[1] && m.latest[0] >= m.list[0], `最新 is there, a finger high, over the list: ${JSON.stringify(m)}`);
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e9-rest-${width}-${colorScheme}.png`) }); }
      // Loaded again: the same numbers (2px).
      await page.reload(); await hasRead(page);
      const again = await settled(page, (x) => atSaid(x, "第二件事") && !!x.latest, "loaded again: rests at what was said");
      assert.ok(Math.abs(again.fromEnd - m.fromEnd) <= 2 && Math.abs(under(again) - under(m)) <= 2, `the same, open or loaded again: ${JSON.stringify([m, again])}`);
      numbers.long = { open: [under(m), m.fromEnd], reloaded: [under(again), again.fromEnd] };
      if (phone) {
        // Another tab and back, further than a view from the end: the same again.
        await page.getByRole("navigation").getByRole("button", { name: /^待辦/ }).tap();
        await page.locator(".front-scroll").waitFor({ state: "detached" });
        await page.getByRole("navigation").getByRole("button", { name: /^前台/ }).tap();
        const back = await settled(page, (x) => atSaid(x, "第二件事"), "back at the front desk: at what was said as before");
        assert.ok(Math.abs(back.fromEnd - again.fromEnd) <= 2, JSON.stringify([again, back]));
        numbers.backLong = back.fromEnd;
      }
      // 最新: to the end, and gone there. What comes then is followed.
      if (phone) await latest.tap(); else await latest.click();
      m = await settled(page, (x) => x.fromEnd <= 1 && x.latest === null, "最新: at its end, the button gone");
      numbers.latest = m.fromEnd;

      // 3. Two things said one after the other, a long answer after the second: at the second, 8px under the list's top.
      await say("緊鄰的第一句");
      await talkOf(page).locator("[data-asked]").filter({ hasText: "緊鄰的第一句" }).waitFor();
      await say("緊鄰的第二句");
      await soon(async () => (await saidIn(page)).at(-1) === "緊鄰的第二句", "both are in the conversation");
      await answers("好");
      // (The first one's answer is on the page, in sight, before the second's comes: come together with it, it would be above the view and so be 較早的要求有新回答.)
      await soon(async () => (await talkOf(page).locator("article[data-piece] .md").allInnerTexts()).at(-1) === "好", "the first one's answer is on the page");
      await answers(lines(40, "第二句的長回答"));
      await talkOf(page).getByText("第二句的長回答第 40 行", { exact: true }).waitFor({ state: "attached" });
      m = await settled(page, (x) => atSaid(x, "緊鄰的第二句"), "rests at the second");
      assert.ok(Math.abs(under(m) - 8) <= 1, `8px under the top: ${JSON.stringify(m)}`);
      // The two are close: only the first one's one-line answer stands between them, not a view of talk. The first is over the list's top (cut by it, or out of sight), nowhere in the view under the second.
      // (With "reply" in MOVED that answer has 回覆 under it, a finger high: 44px and the 4px before it more than the 120 it was within.)
      assert.ok(m.said![0] - m.before![1] < (MOVED.includes("reply") ? 168 : 120), `the two are close: ${JSON.stringify(m)}`);
      assert.ok(m.before![1] <= m.said![0] && m.before![0] < m.list[0], `the first is over the top: ${JSON.stringify(m)}`);
      assert.ok(m.latest, "最新 is there");
      numbers.two = [under(m), m.fromEnd];

      // 4. Gone up 300px, then an answer comes: where the reader is has not moved (the row they see is where it was).
      if (phone) await latest.tap(); else await latest.click();
      await settled(page, (x) => x.fromEnd <= 1, "at its end");
      await page.locator(".front-scroll").evaluate((el: HTMLElement) => el.scrollBy(0, -300));
      const up = await settled(page, (x) => Math.abs(x.fromEnd - 300) <= 1, "300px up");
      await readsAgain(page, () => o.hub.instruct("別處交辦的一件"));
      await answers("別處那件的回答，有三行\n\n第二行\n\n第三行");
      await talkOf(page).getByText("別處那件的回答，有三行", { exact: true }).waitFor({ state: "attached" });
      const stayed = await settled(page, (x) => x.fromEnd > 300, "more came under it");
      const marker = (which: Seen) => which.before ?? which.said;
      // (What was said last is another row now: the row that was the last is the one before it.)
      assert.ok(Math.abs(stayed.before![0] - up.said![0]) <= 1, `not moved: ${JSON.stringify([up, stayed])}`);
      assert.ok(stayed.latest, "最新 says there is more");
      numbers.up = { before: up.said![0], after: marker(stayed)![0] };
      // 5. Said by the user from up there: brought into view, its top and its bottom inside the list.
      await say("捲在上面時自己送的一句");
      m = await settled(page, (x) => x.words.startsWith("捲在上面時自己送的一句") && x.said![0] >= x.list[0] && x.said![1] <= x.list[1], "what was just said is whole in the view");
      await soon(async () => (await saidIn(page)).at(-1) === "捲在上面時自己送的一句", "it is in the conversation");
      m = await settled(page, (x) => x.said![0] >= x.list[0] && x.said![1] <= x.list[1], "and still whole in the view once the office has it");
      numbers.own = [m.said![0] - m.list[0], m.list[1] - m.said![1]];

      // 7. Words of an answer marked; the office is read twice (once with something new): the same words are marked.
      const marked = await page.evaluate(() => {
        const p = [...document.querySelectorAll(".front-scroll article .md p")].filter((el) => { const r = el.getBoundingClientRect(), l = document.querySelector(".front-scroll")!.getBoundingClientRect(); return r.top >= l.top && r.bottom <= l.bottom && el.firstChild?.nodeType === 3 && el.firstChild.textContent!.length >= 8; }).at(-1)!;
        const range = document.createRange(); range.setStart(p.firstChild!, 1); range.setEnd(p.firstChild!, p.firstChild!.textContent!.length - 1);
        const sel = getSelection()!; sel.removeAllRanges(); sel.addRange(range);
        return sel.toString();
      });
      assert.ok(marked.length >= 2, marked);
      await readsAgain(page, () => answers("第一次更新：新的回答"));
      await talkOf(page).getByText("第一次更新：新的回答", { exact: true }).waitFor({ state: "attached" });
      await readsAgain(page, () => o.hub.instruct("第二次更新"));
      await talkOf(page).getByText("第二次更新", { exact: true }).waitFor({ state: "attached" });
      assert.equal(await page.evaluate(() => getSelection()!.toString()), marked, "the same words are marked");
      await page.evaluate(() => getSelection()!.removeAllRanges());
      await answers("好");
      numbers.marked = marked;

      // 8. Eight lines, then 2,000 characters with no space, each what was said last with a long answer after it: at those words, and nothing wider than the page.
      for (const [name, words] of [["eightLines", LINES], ["twoThousand", LONG]] as const) {
        await say(words);
        await soon(async () => (await saidIn(page)).at(-1) === words, `${name} is in the conversation`);
        await answers(lines(40, `${name} 的長回答`));
        await talkOf(page).getByText(`${name} 的長回答第 40 行`, { exact: true }).waitFor({ state: "attached" });
        m = await settled(page, (x) => atSaid(x, words) && Math.abs(under(x) - 8) <= 1, `${name}: rests at what was said, 8px under the top`);
        assert.ok(m.latest, `${name}: 最新 is there`);
        assert.ok(await noSideways(page), `${name}: nothing wider than the page`);
        await page.reload(); await hasRead(page);
        const then = await settled(page, (x) => atSaid(x, words) && !!x.latest, `${name}, loaded again: the same`);
        assert.ok(Math.abs(then.fromEnd - m.fromEnd) <= 2 && Math.abs(under(then) - under(m)) <= 2, `${name}: ${JSON.stringify([m, then])}`);
        numbers[name] = { open: [under(m), m.fromEnd], reloaded: [under(then), then.fromEnd] };
      }
      t.diagnostic(`${width}×${height}: ${JSON.stringify(numbers)}`);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

// ---- 較早的要求有新回答: an answer that came to an earlier request and is not in sight ----
// (A question someone asks is no such news: it has its card in 待辦, and nothing here says otherwise.)
const newsLook = (page: any, text: string) => page.evaluate((text: string) => {
  const list = document.querySelector(".front-scroll") as HTMLElement, box = (el: Element | null | undefined) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10]; };
  const said = [...list.querySelectorAll(".fi.me")].at(-1), note = document.querySelector(".front-news") as HTMLElement | null, l = list.getBoundingClientRect();
  const fromEnd = Math.round((list.scrollHeight - list.scrollTop - list.clientHeight) * 10) / 10;
  const row = text ? [...list.querySelectorAll("article[data-piece]")].filter((el) => (el as HTMLElement).innerText.includes(text)).at(-1) : null;
  return { list: box(list)!, said: box(said), note: box(note), says: note?.innerText ?? null, fromEnd, row: box(row),
    // How far what was said last is from the end of the conversation: what its place is measured by, whatever comes above.
    saidFromEnd: said ? Math.round((fromEnd + l.bottom - said.getBoundingClientRect().top) * 10) / 10 : null, kept: sessionStorage.getItem("atrium.front.news") };
}, text);
type News = Awaited<ReturnType<typeof newsLook>>;
async function newsSettled(page: any, so: (m: News) => unknown, what: string, text = ""): Promise<News> {
  let m!: News;
  await soon(async () => { m = await newsLook(page, text); if (!so(m)) return false; await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))); return JSON.stringify(await newsLook(page, text)) === JSON.stringify(m); }, () => `${what}: ${JSON.stringify(m)}`);
  return m;
}
const ONE = "較早的要求有新回答", TWO = "較早的要求有 2 則新回答";

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: 較早的要求有新回答. An answer to an earlier request, out of sight: the row is there and stays, nothing moves, the button under the newest answer is whole and can be pressed; still there on a page loaded again; pressed, the answer is in sight and the row is gone, for good. Two of them: 2 則, until both were seen. The earlier request right above the last: no row. What the tab kept is broken: no error`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, desk, answers } = await start();
    try {
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      /** Something asked that the desk gives to Shop's team: it is still being done there. */
      const toTeam = async (name: string) => { o.hub.instruct(`${name}：請 Shop 做${name}這件事`); await until(() => busy(desk.id), "the desk has it"); await o.hub.giveToTeam(desk.id, "shop", `使用者說：做${name}這件事`); await answers(`${name} 已轉給 Shop 的團隊。`); };
      /** Shop's lead answers what it is on (the earliest still open), and the desk puts that to the user. */
      const teamAnswers = async (text: string) => {
        await until(() => busy(rin.id), "the lead is on something");
        const was = busy(rin.id);
        o.hub.answerUser(rin.id, text); rinAgent.finish();
        await until(() => busy(rin.id) !== was, "the lead is done with it");
        await answers(`Shop 回報：${text}`);
      };
      const talk = async (name: string) => { o.hub.instruct(`${name}：隨便問一件`); await answers(lines(14, `${name}的回答`)); };
      // 遠一, 遠二, 遠三: each a view or more above what comes after. 近: right above what is said last.
      for (const name of ["遠一", "遠二", "遠三"]) { await toTeam(name); await talk(`${name}之後`); }
      await toTeam("近");

      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const note = page.getByRole("button", { name: /^較早的要求有/ }), latest = page.getByRole("button", { name: "↓ 最新", exact: true });
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      // What is said last, answered in three lines with a document under the answer: the page is at its end, and nothing is news.
      await type(boxOf(page), "末：最後說的這一句", phone); await press(page, phone);
      await soon(async () => (await saidIn(page)).at(-1) === "末：最後說的這一句", "it is in the conversation");
      mkdirSync(join(o.dir, "docs", "Shop"), { recursive: true });
      writeFileSync(join(o.dir, "docs", "Shop", "末的文件.html"), "<title>末</title><p>內文</p>");
      o.hub.shareDoc(desk.id, join(o.dir, "docs", "Shop", "末的文件.html"));
      await answers("末的回答第一行\n\n第二行\n\n第三行");
      const card = talkOf(page).getByRole("button", { name: "打開文件 末的文件.html", exact: true });
      await card.waitFor();
      const before = await newsSettled(page, (m) => m.fromEnd <= 1, "at its end");
      assert.equal(before.note, null, "no row: nothing came to an earlier request");
      assert.equal(before.kept, null);

      // 1. 遠一 is answered, far above: the row is there, and stays. Nothing moved: as far from the end as before, and what was said last where it was.
      await teamAnswers("遠一做好了");
      await note.waitFor();
      let m = await newsSettled(page, (x) => x.says === ONE, "the row says so");
      await page.waitForTimeout(600);
      m = await newsSettled(page, (x) => x.says === ONE, "and is still there");
      const shown = m;
      assert.equal(m.fromEnd, before.fromEnd, `as far from its end as before: ${JSON.stringify([before, m])}`);
      // (To the pixel: where a list is scrolled to is a fraction of one.)
      assert.ok(Math.abs(m.saidFromEnd! - before.saidFromEnd!) <= 1, `what was said last is as far from the end as before: ${JSON.stringify([before, m])}`);
      assert.ok(Math.abs(m.said![0] - before.said![0]) <= 1 && Math.abs(m.said![1] - before.said![1]) <= 1, `and where it was in the view: ${JSON.stringify([before, m])}`);
      // The row: a finger high, over the conversation's top, taking none of its height.
      assert.ok(m.note![1] - m.note![0] >= 44 && m.note![0] >= m.list[0] && m.note![1] < m.said![0], `over the top, not over the words: ${JSON.stringify(m)}`);
      assert.deepEqual(m.list, before.list, "the conversation is as high as it was");
      assert.equal(await latest.count(), 0, "no 最新: the page is at its end");
      // 5. The button under the newest answer is whole in the view, not under the row, and is what a press there meets.
      const pressed = await card.evaluate((el: Element) => { const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { box: [r.top, r.bottom], met: !!at && el.contains(at) }; });
      assert.ok(pressed.met && pressed.box[0] >= m.note![1] && pressed.box[1] <= m.list[1], `whole and can be pressed: ${JSON.stringify([pressed, m])}`);
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e10-news-${width}-${colorScheme}.png`) }); }
      // 4. Loaded again: still there.
      await page.reload(); await hasRead(page);
      await note.waitFor();
      m = await newsSettled(page, (x) => x.says === ONE && x.fromEnd <= 1, "loaded again: the row is there, the page at its end");
      assert.ok(Math.abs(m.saidFromEnd! - before.saidFromEnd!) <= 1, JSON.stringify([before, m]));
      // Pressed: the answer is whole in the view, under where the row was; the row is gone.
      await tapOn(note);
      m = await newsSettled(page, (x) => x.note === null && !!x.row, "pressed: the row is gone", "Shop 回報：遠一做好了");
      assert.ok(m.row![0] >= m.list[0] && m.row![1] <= m.list[1], `the answer's top and bottom are in the view: ${JSON.stringify(m)}`);
      assert.equal(m.kept, null, "nothing is kept as not seen");
      const numbers: Record<string, unknown> = { said: [before.saidFromEnd, shown.saidFromEnd], answer: [m.row![0] - m.list[0], m.list[1] - m.row![1]] };
      // Seen, and loaded again: no row.
      await page.reload(); await hasRead(page);
      await newsSettled(page, (x) => x.fromEnd <= 1, "loaded again, at its end");
      await page.waitForTimeout(300);
      assert.equal(await note.count(), 0, "seen: not said again");

      // 3. 遠二 and 遠三 are answered: 2 則. One seen: the row stays, for the other. Both seen: gone.
      await teamAnswers("遠二做好了");
      await newsSettled(page, (x) => x.says === ONE, "one");
      await teamAnswers("遠三做好了");
      m = await newsSettled(page, (x) => x.says === TWO, "two");
      assert.equal(m.fromEnd, 0, "still at its end");
      await page.reload(); await hasRead(page);
      await newsSettled(page, (x) => x.says === TWO, "loaded again: two still");
      await tapOn(note);
      m = await newsSettled(page, (x) => x.says === ONE && !!x.row, "one seen: the row is there for the other", "Shop 回報：遠二做好了");
      assert.ok(m.row![0] >= m.note![1] && m.row![1] <= m.list[1], `the first is in sight under the row: ${JSON.stringify(m)}`);
      await page.waitForTimeout(400);
      assert.equal((await newsLook(page, "")).says, ONE, "and stays");
      await tapOn(note);
      m = await newsSettled(page, (x) => x.note === null && !!x.row, "both seen: gone", "Shop 回報：遠三做好了");
      assert.ok(m.row![0] >= m.list[0] && m.row![1] <= m.list[1], JSON.stringify(m));
      numbers.two = "2 則 → 1 則 → 沒有";

      // 2. 近 is right above what was said last, in the view already: its answer is no news. (The page at its end again first.)
      await tapOn(latest);
      const end = await newsSettled(page, (x) => x.fromEnd <= 1, "at its end");
      await teamAnswers("近做好了");
      await talkOf(page).getByText("Shop 回報：近做好了", { exact: true }).waitFor();
      await page.waitForTimeout(600);
      m = await newsSettled(page, (x) => x.fromEnd <= 1, "still at its end", "Shop 回報：近做好了");
      assert.equal(m.note, null, "no row: the answer is in sight");
      assert.ok(m.row![1] > m.list[0] && m.row![0] < m.list[1], `it is in the view: ${JSON.stringify(m)}`);
      assert.ok(Math.abs(m.saidFromEnd! - end.saidFromEnd!) <= 1, JSON.stringify([end, m]));
      assert.equal(m.kept, null);
      numbers.near = [m.row![0] - m.list[0], m.fromEnd];

      // 6. What the tab kept is broken, in three ways: nothing is said, and nothing goes wrong.
      for (const bad of ["{壞掉的", "\"不是清單\"", "[1,{},null]", "{\"a\":1}"]) {
        await page.evaluate((v: string) => sessionStorage.setItem("atrium.front.news", v), bad);
        await page.reload(); await hasRead(page);
        await newsSettled(page, (x) => x.fromEnd <= 1, "loaded with a broken value");
        assert.equal(await note.count(), 0, bad);
      }
      t.diagnostic(`${width}×${height}: ${JSON.stringify(numbers)}`);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

// ---- what became of a thing said: being sent, waiting its turn, being done, not sent ----
const tailOf = (page: any) => talkOf(page).getByRole("article", { name: "你剛說的", exact: true });
/** Counts, every 100 ms from now on, how many rows of what the user said have exactly `text`; `stop()` gives every count taken. */
async function counting(page: any, text: string) {
  await page.evaluate((text: string) => {
    const w = window as any;
    w.__counts = [];
    const count = () => w.__counts.push([...document.querySelectorAll(".front-scroll .fi.me .tx")].filter((el) => el.textContent === text).length);
    count();
    w.__counting = setInterval(count, 100);
  }, text);
  return async (): Promise<number[]> => page.evaluate(() => { const w = window as any; clearInterval(w.__counting); return w.__counts; });
}
/** The office's answer to what is asked of it is held back until `letGo()`: what is being sent can be looked at meanwhile. */
async function holding(page: any) {
  let letGo!: () => void;
  const held = new Promise<void>((f) => { letGo = f; });
  // (Every request held is let through before the holding ends: one let through after it would be answered twice.)
  const going: Promise<void>[] = [];
  await page.route(/\/api\/instruct$/, (route: any) => { const done = held.then(() => route.continue()); going.push(done); return done; });
  return async () => { letGo(); await Promise.all(going); await page.unroute(/\/api\/instruct$/); };
}
/** What the user said, in the conversation and after it, first to last: [words, where, its state]. */
const saidRows = (page: any) => page.evaluate(() => [...document.querySelectorAll(".front-scroll .fi.me")].map((el) => [el.querySelector(".tx")?.textContent ?? "", el.matches(".pending") ? "tail" : "talk", (el.querySelector(".pending .chip, .state") as HTMLElement | null)?.innerText ?? ""]));

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: what became of a thing said. The desk busy: 送出中…, then a row of the conversation marked 排隊中 with why and the way to the desk's own conversation, then no mark and 處理中… under it; the words are on the page once at most throughout. Not sent: why, 放回輸入框, 重送 once. Two said one after the other: in the order said, each with its state. The samples as written, at the end and in the conversation`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, desk, answers } = await start();
    try {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      const say = async (text: string) => { await type(boxOf(page), text, phone); await press(page, phone); };
      const tasksOf = (text: string) => o.hub.snapshot().tasks.filter((x) => x.body.endsWith(text));

      // 1. The desk is on something. What is said then: being sent, then in the conversation and waiting its turn, then being done.
      await readsAgain(page, () => o.hub.instruct("前台先做這一件"));
      await talkOf(page).getByText("Dana · 處理中…").waitFor();
      const WORDS = "前台正在忙的時候說的這一句";
      let letGo = await holding(page);
      const stop = await counting(page, WORDS);
      await say(WORDS);
      await tailOf(page).getByRole("status").getByText("送出中…", { exact: true }).waitFor();
      assert.deepEqual(await saidRows(page), [["前台先做這一件", "talk", ""], [WORDS, "tail", "送出中…"]]);
      await letGo();
      const mine = talkOf(page).locator("[data-asked]").filter({ hasText: WORDS });
      await mine.getByRole("status").getByText("排隊中", { exact: true }).waitFor();
      await soon(async () => (await tailOf(page).count()) === 0, "the row at the end left: the conversation has it");
      assert.equal(await mine.locator(".state-why").evaluate((el: HTMLElement) => el.firstChild!.textContent), "Dana 正在忙，輪到這一則才會讀");
      // By the office's id for it: the row of the conversation is the request the office made of what was sent.
      assert.equal(await mine.getAttribute("data-asked"), tasksOf(WORDS)[0].id);
      assert.equal(tasksOf(WORDS)[0].status, "queued");
      const see = mine.getByRole("button", { name: "看 Dana 的對話", exact: true });
      assert.ok((await see.boundingBox())!.height >= 44);
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e11-queued-${width}-${colorScheme}.png`) }); }
      // The desk's turn ends: the mark is gone, and under the words the desk is at work on them.
      await answers("第一件好了");
      await soon(async () => (await mine.locator(".state, .state-why").count()) === 0, "no mark on it any more");
      await soon(async () => tasksOf(WORDS)[0].status === "running", "the office is on it");
      await soon(() => mine.evaluate((el: Element) => (el.nextElementSibling as HTMLElement | null)?.innerText.includes("Dana · 處理中…") ?? false), "處理中… stands under it");
      await page.waitForTimeout(300);
      const counts = await stop();
      assert.ok(counts.length >= 5 && Math.max(...counts) === 1, `on the page once at most, counted every 100 ms: ${JSON.stringify(counts)}`);
      assert.ok(counts.lastIndexOf(0) < counts.indexOf(1), `and never gone once it was there: ${JSON.stringify(counts)}`);
      const numbers: Record<string, unknown> = { counts: counts.join("") };
      await answers("這一句也做完了");

      // 2. The office cannot be reached as it is sent: 沒送出 and why. 放回輸入框: the words are in the box again and the row is gone.
      await page.route(/\/api\/instruct$/, (route: any) => route.abort("connectionrefused"));
      const LOST = "辦公室關掉時說的一句";
      const before = sent.length;
      await say(LOST);
      const lost = tailOf(page).filter({ hasText: LOST });
      await lost.getByRole("status").getByText("沒送出", { exact: true }).waitFor();
      assert.equal(await lost.getByRole("alert").innerText(), "連不到 Atrium，沒有送出。連上後按「重送」。");
      assert.equal(await page.locator(".fbox-why").filter({ hasText: "有 1 則沒送出，在對話最下面" }).getByRole("button", { name: "去看", exact: true }).count(), 1);
      for (const name of ["重送", "放回輸入框"]) assert.ok((await lost.getByRole("button", { name, exact: true }).boundingBox())!.height >= 44, name);
      assert.ok(await noSideways(page));
      if (SHOTS) for (const colorScheme of ["dark", "light"] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: join(SHOTS, `e11-failed-${width}-${colorScheme}.png`) }); }
      await tapOn(lost.getByRole("button", { name: "放回輸入框", exact: true }));
      await soon(async () => (await tailOf(page).count()) === 0, "the row is gone");
      assert.equal(await boxOf(page).inputValue(), LOST, "the words are in the box again");
      assert.equal(await page.locator(".fbox-why").count(), 0);
      // Sent from the box again, the office still away: not sent. It is back: 重送 sends it, once.
      await press(page, phone);
      await lost.getByRole("status").getByText("沒送出", { exact: true }).waitFor();
      assert.equal(await boxOf(page).inputValue(), "");
      assert.equal(tasksOf(LOST).length, 0, "the office never had it");
      await page.unroute(/\/api\/instruct$/);
      const tries = sent.length;
      await tapOn(lost.getByRole("button", { name: "重送", exact: true }));
      await talkOf(page).locator("[data-asked]").filter({ hasText: LOST }).waitFor();
      await soon(async () => (await tailOf(page).count()) === 0, "the row at the end left");
      await page.waitForTimeout(300);
      assert.equal(sent.length - tries, 1, "asked of the office once");
      assert.equal(tasksOf(LOST).length, 1, "and the office has it once");
      assert.deepEqual((await saidIn(page)).filter((x: string) => x === LOST), [LOST], "on the page once");
      numbers.lost = { asked: sent.length - before, taken: tasksOf(LOST).length };
      await answers("收到了");

      // 3. Two said one after the other: both at the end, in the order said; then both in the conversation in that order, each with its own state.
      letGo = await holding(page);
      await say("緊鄰說的第一句"); await say("緊鄰說的第二句");
      await soon(async () => (await tailOf(page).count()) === 2, "both are at the end");
      assert.deepEqual((await saidRows(page)).slice(-2), [["緊鄰說的第一句", "tail", "送出中…"], ["緊鄰說的第二句", "tail", "送出中…"]]);
      await letGo();
      await soon(async () => (await tailOf(page).count()) === 0, "both are in the conversation");
      await soon(async () => JSON.stringify((await saidRows(page)).slice(-2)) === JSON.stringify([["緊鄰說的第一句", "talk", ""], ["緊鄰說的第二句", "talk", "排隊中"]]), "in the order said: the first being done, the second waiting");
      assert.deepEqual([tasksOf("緊鄰說的第一句")[0].status, tasksOf("緊鄰說的第二句")[0].status], ["running", "queued"]);
      // Next to each other: nothing but who is at work on the first stands between them.
      assert.equal(await page.evaluate(() => { const all = [...document.querySelectorAll(".front-scroll [data-asked]")], a = all.at(-2)!, b = all.at(-1)!; let n = 0; for (let el = a.nextElementSibling; el && el !== b; el = el.nextElementSibling) n++; return n; }), 1);
      // The way to the desk's own conversation, from the one that waits: there the words are seen to have got to it. Closed, the talk is as it was.
      if (!phone) {
        await talkOf(page).locator("[data-asked]").filter({ hasText: "緊鄰說的第二句" }).getByRole("button", { name: "看 Dana 的對話", exact: true }).click();
        await focusOf(page).getByRole("log", { name: "Dana 的對話" }).waitFor();
        await focusOf(page).getByRole("button", { name: "關閉", exact: true }).click();
        await soon(async () => JSON.stringify((await saidRows(page)).slice(-2)) === JSON.stringify([["緊鄰說的第一句", "talk", ""], ["緊鄰說的第二句", "talk", "排隊中"]]), "back at the talk, as it was");
      }
      await answers("第一句好了"); await answers("第二句好了");
      numbers.two = "先後順序相同；第一句處理中、第二句排隊中";

      // 4. The samples: as written at the end of the conversation while they are sent, and in it once they are taken.
      for (const [i, words] of SAMPLES.entries()) {
        letGo = await holding(page);
        await say(words);
        await tailOf(page).getByRole("status").getByText("送出中…", { exact: true }).waitFor();
        assert.equal(await tailOf(page).locator(".tx").evaluate((el: HTMLElement) => el.textContent), words, `sample ${i + 1} at the end, to the character`);
        assert.equal(await tailOf(page).locator("b, a, script, img").count(), 0);
        assert.ok(await noSideways(page), `sample ${i + 1}: nothing wider than the page`);
        await letGo();
        await soon(async () => (await tailOf(page).count()) === 0 && (await saidIn(page)).at(-1) === words, `sample ${i + 1} in the conversation, to the character`);
        assert.equal(sent.at(-1).text, words);
        await answers(`樣本 ${i + 1} 收到`);
      }
      assert.ok(await noSideways(page));
      t.diagnostic(`${width}×${height}: ${JSON.stringify(numbers)}`);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

// ---- the rest of what the front desk's conversation does, a test each (390 and 1440 in every one) ----
const rightTab = async (page: any, name: string) => page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${name}`) }).tap();

test(`${AT}: words of an answer that are marked stay marked while the office is read again twice, once with a new answer (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, answers } = await start();
  try {
    o.hub.instruct("幫我看首頁");
    await answers("首頁看過了，沒有問題，可以放心");
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const p = talkOf(page).locator("article .md p").filter({ hasText: "首頁看過了" }).first();
      await p.waitFor();
      const marked = await p.evaluate((el: HTMLElement) => { const range = document.createRange(); range.setStart(el.firstChild!, 2); range.setEnd(el.firstChild!, 9); const sel = getSelection()!; sel.removeAllRanges(); sel.addRange(range); (el as any).__same = true; return sel.toString(); });
      assert.equal(marked, "看過了，沒有問");
      await readsAgain(page, () => o.hub.instruct(`再一件（${width}）`));
      await readsAgain(page, () => answers(`那一件也好了（${width}）`));
      await talkOf(page).getByText(`那一件也好了（${width}）`, { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => getSelection()!.toString()), marked, "the same words are marked");
      assert.equal(await p.evaluate((el: any) => el.__same === true), true, "and the paragraph is the node it was");
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: 更早的對話 shows 30 requests more at each press, and is gone when all are shown (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, answers } = await start();
  try {
    for (let i = 1; i <= 65; i++) { o.hub.instruct(`第 ${i} 件`); await answers(`第 ${i} 件好了`); }
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const shown = () => talkOf(page).locator("[data-asked]").count(), earlier = talkOf(page).getByRole("button", { name: "更早的對話", exact: true });
      await soon(async () => (await shown()) === 30, "30 requests at first");
      assert.deepEqual([(await saidIn(page))[0], (await saidIn(page)).at(-1)], ["第 36 件", "第 65 件"]);
      await (phone ? earlier.tap() : earlier.click());
      await soon(async () => (await shown()) === 60, "30 more");
      await page.waitForTimeout(300);
      assert.equal(await page.getByRole("button", { name: /^較早的要求有/ }).count(), 0, "what the reader asked to see more of is not 較早的要求有新回答");
      assert.equal((await saidIn(page))[0], "第 6 件");
      await (phone ? earlier.tap() : earlier.click());
      await soon(async () => (await shown()) === 65, "the rest");
      assert.equal(await earlier.count(), 0, "nothing earlier is left");
      assert.equal((await saidIn(page))[0], "第 1 件");
      assert.ok(await noSideways(page));
      // The tab keeps how many are shown: loaded again, all 65 are there. What it kept is broken: 30, and nothing goes wrong.
      await page.reload(); await hasRead(page);
      await soon(async () => (await shown()) === 65, "loaded again: as many as were shown");
      assert.equal(await page.evaluate(() => sessionStorage.getItem("atrium.front.shown")), "90");
      assert.equal(await page.getByRole("button", { name: /^較早的要求有/ }).count(), 0, "what the reader asked to see is no news");
      for (const bad of ["壞掉的", "29", "40.5", "1e9"]) {
        await page.evaluate((v: string) => sessionStorage.setItem("atrium.front.shown", v), bad);
        await page.reload(); await hasRead(page);
        await soon(async () => (await shown()) === 30, `${bad}: 30`);
      }
      await page.evaluate(() => sessionStorage.removeItem("atrium.front.shown"));
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: a line of 現況 pressed shows that office's conversation alone, and says so over it; 看全部 shows all again (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, desk, answers } = await start();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
    o.hub.instruct("只給前台的一件");
    await answers("前台做好了");
    // Said to Shop by name: its lead has it, and is at work on it.
    o.hub.instruct("請 Shop 做的一件", "Shop");
    assert.ok(desk.id);
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      await talkOf(page).getByText("請 Shop 做的一件", { exact: true }).waitFor();
      const line = page.locator("details.front-now").getByRole("button", { name: /^Shop/ });
      assert.ok((await line.boundingBox())!.height >= 44);
      await tapOn(line);
      const only = page.getByRole("status").filter({ hasText: "只看 Shop 的對話，其他的沒有顯示" });
      await only.waitFor();
      assert.equal(await line.getAttribute("aria-pressed"), "true");
      assert.deepEqual(await saidIn(page), ["請 Shop 做的一件"], "Shop's alone");
      assert.equal(await talkOf(page).getByText("前台做好了", { exact: true }).count(), 0);
      const all = only.getByRole("button", { name: "看全部", exact: true });
      assert.ok((await all.boundingBox())!.height >= 44);
      await tapOn(all);
      await soon(async () => (await saidIn(page)).length === 2, "all of it again");
      assert.deepEqual(await saidIn(page), ["只給前台的一件", "請 Shop 做的一件"]);
      assert.equal(await only.count(), 0);
      assert.ok(await noSideways(page));
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: a question answered in the conversation is gone from 待辦 too, and one answered on its card in 待辦 is gone from the conversation (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o } = await start();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    /** How many questions the office still has for the user: its own cards of 待辦. */
    const waiting = () => needs(o.hub).filter((n: any) => n.kind === "question").length;
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      const inTalk = (text: string) => talkOf(page).getByRole("article", { name: "Lead 問你", exact: true }).filter({ hasText: text });
      // (Its card of 待辦: in the column beside the conversation on a wide page, in the page's one column on a phone. A row of the conversation is none.)
      const inTodo = (text: string) => (phone ? floorOf(page) : rightOf(page)).locator("article:not(.fi)").filter({ hasText: text });
      const took: any[] = [];
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/needs/answer")) took.push(JSON.parse(q.postData() || "{}")); });
      // Answered in the conversation: its card of 待辦 goes.
      const A = `優惠碼要不要區分大小寫？（${width}）`;
      await readsAgain(page, () => { o.hub.askManager(lead.id, A, ["要", "不要"]); });
      await inTalk(A).waitFor();
      if (phone) { await rightTab(page, "待辦"); await inTodo(A).waitFor(); await rightTab(page, "前台"); await inTalk(A).waitFor(); } else await inTodo(A).waitFor();
      const had = waiting();
      await tapOn(inTalk(A).getByRole("button", { name: "不要", exact: true }));
      await soon(async () => (await inTalk(A).count()) === 0, "gone from the conversation");
      if (phone) await rightTab(page, "待辦");
      await soon(async () => (await inTodo(A).count()) === 0, "and from 待辦");
      assert.deepEqual(took.map((x) => x.answer ?? x.text ?? x.option), ["不要"], `the office was given the answer, once: ${JSON.stringify(took)}`);
      assert.equal(waiting(), had - 1, "and has one question fewer to be answered");
      // The other way: answered on its card, the row of the conversation goes.
      const B = `要不要寄通知信？（${width}）`;
      await readsAgain(page, () => { o.hub.askManager(lead.id, B, ["寄", "不寄"]); }, phone ? "needs" : undefined);
      await inTodo(B).waitFor();
      await tapOn(inTodo(B).getByRole("button", { name: "寄", exact: true }));
      await soon(async () => (await inTodo(B).count()) === 0, "gone from 待辦");
      if (phone) await rightTab(page, "前台");
      await soon(async () => (await inTalk(B).count()) === 0, "and from the conversation");
      await talkOf(page).waitFor();
      assert.equal(took.length, 2, JSON.stringify(took));
      assert.ok(JSON.stringify(took[1]).includes("寄"), JSON.stringify(took[1]));
      assert.equal(waiting(), had - 1);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: a choice someone's terminal waits on is a row of the conversation with the choices as buttons and no box of its own words; pressed, that choice is sent for that card (390 and 1440; the card is put into what the page reads of 待辦, a live terminal being more than a test has)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o, desk } = await start();
  try {
    for (const [width, height, phone] of WIDTHS) {
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone }), page = await ctx.newPage(), errors: string[] = [], answered: any[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      const id = `waiting:${desk.id}:7`;
      await page.route(/\/api\/needs(\?|$)/, async (route: any) => { const r = await answerOf(route), j = await r.json(); j.needs = [...(j.needs ?? []), { id, kind: "waiting", office: "Main", title: "Dana 在等你選", text: "要套用這個修改嗎？\n1. Yes\n2. No, <b>先不要</b>", options: ["Yes", "No, <b>先不要</b>"], since: Date.now() }]; await route.fulfill({ response: r, json: j }); });
      await page.route(/\/api\/needs\/answer$/, async (route: any) => { answered.push(JSON.parse(route.request().postData() || "{}")); await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }); });
      await signIn(page, o);
      await go(page, `${o.url}${AT}${phone ? "#chat" : ""}`);
      await hasRead(page);
      const card = talkOf(page).getByRole("article", { name: "Dana 在終端機裡等你選", exact: true });
      await card.waitFor();
      assert.deepEqual(await card.getByRole("group", { name: "可以選的回答" }).getByRole("button").allInnerTexts(), ["Yes", "No, <b>先不要</b>"]);
      assert.equal(await card.getByRole("textbox").count(), 0, "a terminal takes one of its choices, not words");
      assert.equal(await card.locator("b").count(), 0, "as written");
      assert.match(await card.locator(".tx").innerText(), /^要套用這個修改嗎？/);
      for (const el of await card.getByRole("button").all()) assert.ok((await el.boundingBox())!.height >= 44);
      assert.ok(await noSideways(page));
      const yes = card.getByRole("button", { name: "Yes", exact: true });
      await (phone ? yes.tap() : yes.click());
      await soon(async () => answered.length === 1, "the choice is sent");
      assert.equal(answered[0].id, id);
      assert.ok(JSON.stringify(answered[0]).includes("Yes"), JSON.stringify(answered[0]));
      await page.waitForTimeout(200);
      assert.equal(answered.length, 1, "once");
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: 處理中… under what was said is a button to who is at work on it: pressed, their own conversation opens (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o } = await start();
  try {
    o.hub.instruct("請前台看一下");
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const going = talkOf(page).getByRole("button", { name: /^Dana · 處理中…/ });
      await going.waitFor();
      assert.ok((await going.boundingBox())!.height >= 44);
      await (phone ? going.tap() : going.click());
      await page.getByRole("log", { name: "Dana 的對話" }).waitFor();
      assert.ok(await page.getByRole("log", { name: "Dana 的對話" }).isVisible());
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: no front desk and one lead: what is said goes to that lead, and the row says to whom (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const words = `沒有前台時說的一句（${width}）`;
      await type(boxOf(page), words, phone); await press(page, phone);
      await talkOf(page).locator("[data-asked]").filter({ hasText: words }).getByText("你 → Rin ·").waitFor();
      assert.deepEqual(sent.at(-1), { text: words }, "no office named: the office itself gives it to the one lead");
      const task = o.hub.snapshot().tasks.find((x) => x.body.endsWith(words))!;
      assert.equal(task.assigneeId, rin.id);
      assert.equal(await tailOf(page).count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: several offices, no front desk and no one chosen: not sent, and why is said in Chinese; put back and given to one of them, it is sent (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
    // A second office, with a project of its own (a folder git keeps) and a lead.
    mkdirSync(join(o.shop, "..", "lab", ".git"), { recursive: true });
    o.hub.saveOffice({ name: "Lab", projects: ["lab"] });
    const lab = o.hub.offices.find((x) => x.name === "Lab")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Lena", office: lab.id });
    for (const [width, height, phone] of WIDTHS) {
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      const words = `沒選交給誰的一句（${width}）`;
      await type(boxOf(page), words, phone); await press(page, phone);
      const row = tailOf(page).filter({ hasText: words });
      await row.getByRole("status").getByText("沒送出", { exact: true }).waitFor();
      const why = await row.getByRole("alert").innerText();
      assert.equal(why, "有好幾間辦公室，要先選交給誰，沒有送出。按「放回輸入框」，在「交給」選一間再交辦。");
      assert.doesNotMatch(why, /[A-Za-z]{3,}/, "no English of the office's in it");
      assert.equal(o.hub.snapshot().tasks.filter((x) => x.body.endsWith(words)).length, 0);
      await tapOn(row.getByRole("button", { name: "放回輸入框", exact: true }));
      assert.equal(await boxOf(page).inputValue(), words);
      await page.getByRole("combobox", { name: "交給" }).selectOption("Shop");
      await press(page, phone);
      await talkOf(page).locator("[data-asked]").filter({ hasText: words }).getByText("你 → Rin ·").waitFor();
      assert.deepEqual(sent.at(-1), { text: words, office: "Shop" });
      assert.equal(o.hub.snapshot().tasks.find((x) => x.body.endsWith(words))!.assigneeId, rin.id);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { await o.close(); }
});

test(`${AT}: 較早的要求有新回答 outlives one office shown alone: the answer not seen is not among that office's rows, and with 看全部 the row over the conversation is there again, on a page loaded again too, until the answer has been in sight (390 and 1440)`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  for (const [width, height, phone] of WIDTHS) {
    const { o, desk, answers } = await start();
    try {
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      // An earlier request, given to Shop's team and still being done there; then two long answers under it.
      o.hub.instruct("早先：請 Shop 做這件事"); await until(() => busy(desk.id), "the desk has it");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：做這件事"); await answers("已轉給 Shop 的團隊。");
      for (const name of ["之後一", "之後二"]) { o.hub.instruct(`${name}：隨便問一件`); await answers(lines(14, `${name}的回答`)); }
      // Another office, Lab, with a project and a lead of its own, at work on something said to it by name: a line of 現況 the answer is not of.
      mkdirSync(join(o.shop, "..", "lab", ".git"), { recursive: true });
      o.hub.saveOffice({ name: "Lab", projects: ["lab"] });
      await o.hub.hire({ platform: "claude", role: "manager", name: "Lena", office: o.hub.offices.find((x) => x.name === "Lab")!.id });
      o.hub.instruct("請 Lab 看一件事", "Lab");
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const tapOn = (l: any) => (phone ? l.tap() : l.click());
      const note = page.getByRole("button", { name: /^較早的要求有/ }), kept = () => page.evaluate(() => sessionStorage.getItem("atrium.front.news"));
      const answer = talkOf(page).getByText("Shop 回報：早先那件做好了", { exact: true });
      await talkOf(page).getByText("請 Lab 看一件事", { exact: true }).waitFor();
      await until(() => busy(rin.id), "the lead is on it");
      const was = busy(rin.id);
      o.hub.answerUser(rin.id, "早先那件做好了"); rinAgent.finish();
      await until(() => busy(rin.id) !== was, "the lead is done with it");
      await answers("Shop 回報：早先那件做好了");
      await note.waitFor();
      assert.equal(await note.innerText(), "較早的要求有新回答");
      const before = await kept();
      assert.equal(JSON.parse(before!).length, 1);
      // An office whose rows the answer is not among, shown alone: nothing of it is news, and what the tab keeps stays.
      const lab = page.locator("details.front-now").getByRole("button", { name: /^Lab/ });
      await tapOn(lab);
      await page.getByRole("status").filter({ hasText: "只看 Lab 的對話，其他的沒有顯示" }).waitFor();
      assert.deepEqual(await saidIn(page), ["請 Lab 看一件事"]);
      assert.equal(await answer.count(), 0);
      assert.equal(await note.count(), 0, "the answer is not among the rows shown, so nothing says it is");
      assert.equal(await kept(), before, "and the tab keeps it as not seen");
      // All again: it is said again, and the answer has still not been in sight.
      await tapOn(page.getByRole("button", { name: "看全部", exact: true }));
      await note.waitFor();
      assert.equal(await note.innerText(), "較早的要求有新回答");
      assert.equal(await kept(), before);
      // Alone and all once more, then a page loaded again: still there.
      await tapOn(lab);
      await soon(async () => (await answer.count()) === 0, "alone again");
      await page.reload(); await hasRead(page);
      await note.waitFor();
      assert.equal(await kept(), before, "loaded again while one office was shown alone: kept");
      // Pressed: the answer is in sight, and that is the end of it.
      await tapOn(note);
      await soon(async () => (await note.count()) === 0, "seen");
      assert.ok(await answer.isVisible());
      assert.equal(await kept(), null);
      await page.reload(); await hasRead(page);
      await talkOf(page).getByText("請 Lab 看一件事", { exact: true }).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await note.count(), 0, "for good");
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  }
});

test(`${AT} 1440×900: one question's box in the conversation and its box in 待辦, both in sight: what is written in one is in the other at every letter, and what is sent is what the box Enter was pressed in shows`, async (t) => {
  const b = await browser(t);
  if (!b || !here(t)) return;
  const { o } = await start();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    const { ctx, page, errors } = await open(b, o, 1440, 900, false);
    const took: any[] = [];
    page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/needs/answer")) took.push(JSON.parse(q.postData() || "{}")); });
    const ask = async (text: string) => {
      await readsAgain(page, () => { o.hub.askManager(lead.id, text, []); });
      const inTalk = talkOf(page).getByRole("article", { name: "Lead 問你", exact: true }).filter({ hasText: text }), inTodo = rightOf(page).locator("article:not(.fi)").filter({ hasText: text });
      await inTalk.waitFor(); await inTodo.waitFor();
      await inTodo.getByRole("button", { name: "用自己的話", exact: true }).click();
      const here = inTalk.getByRole("textbox", { name: "用自己的話回答" }), there = inTodo.getByRole("textbox", { name: "用自己的話回答" });
      await there.waitFor();
      return { inTalk, inTodo, here, there };
    };
    // Written in turn in the two boxes, different words each time: each has what the other has, letter by letter.
    const one = await ask("第一個問題：要叫什麼名字？");
    await one.there.click(); await page.keyboard.type("在待辦那張打的");
    assert.equal(await one.here.inputValue(), "在待辦那張打的");
    await one.here.click(); await one.here.press("ControlOrMeta+a"); await page.keyboard.type("在前台那張打的");
    assert.equal(await one.there.inputValue(), "在前台那張打的");
    await one.there.click(); await one.there.press("ControlOrMeta+a"); await page.keyboard.type("又在待辦那張打的");
    assert.equal(await one.here.inputValue(), "又在待辦那張打的");
    for (const ch of "，再加幾個字") { await page.keyboard.type(ch); assert.equal(await one.here.inputValue(), await one.there.inputValue(), "at every letter"); }
    // Enter in the conversation's box, which was not the one written in last: what is sent is what it shows.
    const shown = await one.here.inputValue();
    assert.equal(shown, "又在待辦那張打的，再加幾個字");
    await one.here.focus();
    assert.equal(await one.here.inputValue(), shown, "coming to it changes nothing");
    await one.here.press("Enter");
    await soon(async () => took.length === 1, "sent");
    assert.equal(took[0].text, shown);
    await soon(async () => (await one.inTalk.count()) === 0 && (await one.inTodo.count()) === 0, "answered: gone from both");
    // The other way: written in the conversation's box, sent with 送出 of the card in 待辦.
    const two = await ask("第二個問題：什麼時候要？");
    assert.equal(await two.here.inputValue(), "", "another question's words are its own");
    await two.here.click(); await page.keyboard.type(SQUARE);
    assert.equal(await two.there.inputValue(), SQUARE);
    await two.inTodo.getByRole("button", { name: "送出", exact: true }).click();
    await soon(async () => took.length === 2, "sent");
    assert.equal(took[1].text, SQUARE);
    await page.waitForTimeout(200);
    assert.equal(took.length, 2, "once each");
    assert.equal(needs(o.hub).filter((n: any) => n.kind === "question").length, 0, "the office has both answers");
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally { await o.close(); }
});

// ---- taking back what waits its turn ("queue" in MOVED): 收回 asked once, 改 with the words and what they replied to back in the box, and what is said when it cannot be ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: what waits its turn can be taken back. 收回 asks once and 先不要 leaves it; taken back it is cancelled at the office, stays where it was said and the front desk is never told of it; 改 gives the words and what they replied to back to the box; begun to be read, or an office that does not know how, says so; without the line of place.js, neither button`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    if (!MOVED.includes("queue")) return void t.skip("收回排隊的話關掉了（src/hub/web/place.js 的 MOVED 沒有 queue）");
    const { o, desk, answers } = await start();
    try {
      // What the front desk is told, every time it is given something to read.
      const agent = o.adapters.at(-1)! as any, told: string[] = [], was = agent.prompt.bind(agent);
      agent.prompt = async (...all: unknown[]) => { told.push(JSON.stringify(all)); return was(...all); };
      const tasks = () => o.hub.snapshot().tasks, taskOf = (words: string) => tasks().filter((x) => x.body?.includes(words));
      o.hub.instruct("先前的事");
      await answers("先前的回答");
      o.hub.instruct("忙著的第一句");
      const { ctx, page, errors, sent } = await open(b, o, width, height, phone);
      const backs: any[] = [];
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct/withdraw")) backs.push(JSON.parse(q.postData() || "{}")); });
      // place.js as the page gets it, the file untouched: the line that adds queue taken out while `without` holds.
      const LINE = 'MOVED.push("queue");';
      let without = false;
      await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
        if (!without) return route.continue();
        const r = await answerOf(route), text = await r.text();
        assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
        await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
      });
      const talk = talkOf(page), box = boxOf(page);
      const press = (l: any) => (phone ? l.tap() : l.click());
      const send = () => (phone ? page.getByRole("button", { name: "交辦", exact: true }).tap() : box.press("Enter"));
      const rowOf = (words: string) => talk.locator("[data-asked]").filter({ hasText: words });
      const btn = (row: any, name: string) => row.getByRole("button", { name, exact: true });
      const say = async (text: string) => { await press(box); await type(box, text, phone); await send(); };

      await t.test("收回 pressed once only asks, and nothing is asked of the office; 先不要, which has the focus, leaves it as it was", async () => {
        await say("排隊的一句");
        const row = rowOf("排隊的一句");
        await row.getByRole("status").filter({ hasText: /^排隊中$/ }).waitFor();
        assert.equal(await btn(row, "收回").count(), 1);
        assert.equal(await btn(row, "改").count(), 1);
        for (const l of [btn(row, "收回"), btn(row, "改")]) assert.ok((await l.boundingBox()).height >= 44, "a finger high");
        await press(btn(row, "收回"));
        const ask = row.getByRole("group", { name: "收回", exact: true });
        await ask.waitFor();
        assert.equal((await ask.innerText()).split("\n")[0].trim(), "收回這一則？Dana 還沒讀到。");
        assert.deepEqual(await ask.getByRole("button").allInnerTexts(), ["收回", "先不要"]);
        assert.equal(await btn(row, "改").count(), 0, "only what was asked");
        assert.equal(backs.length, 0, "nothing was asked of the office");
        await soon(() => btn(row, "先不要").evaluate((el: Element) => el === document.activeElement), "先不要 has the focus");
        await press(btn(row, "先不要"));
        await btn(row, "改").waitFor();
        assert.equal(await ask.count(), 0);
        assert.equal(backs.length, 0);
        assert.equal(taskOf("排隊的一句")[0].status, "queued");
        assert.ok(await noSideways(page));
      });

      await t.test("收回 and then 收回: cancelled at the office; the row stays where it was said and says 已收回，沒有送出, on a page loaded again too", async () => {
        const row = rowOf("排隊的一句"), before = await saidIn(page);
        await press(btn(row, "收回"));
        await press(row.getByRole("group", { name: "收回", exact: true }).getByRole("button", { name: "收回", exact: true }));
        await row.getByRole("status").filter({ hasText: /^已收回，沒有送出$/ }).waitFor();
        assert.deepEqual(backs, [{ task: taskOf("排隊的一句")[0].id }]);
        assert.equal(taskOf("排隊的一句")[0].status, "cancelled");
        assert.equal(await row.getByRole("button", { name: /^(收回|改)$/ }).count(), 0);
        assert.deepEqual(await saidIn(page), before, "every row where it was");
        assert.equal(await box.inputValue(), "", "taken back, not put back");
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-q2-${width}-back.png` });
        await page.reload(); await hasRead(page);
        await rowOf("排隊的一句").getByRole("status").filter({ hasText: /^已收回，沒有送出$/ }).waitFor();
        assert.deepEqual(await saidIn(page), before);
      });

      const HARD = `${LINES}\n${SQUARE}\n${ANGLE}`;
      await t.test("改: a reply that waits, of several lines and brackets, is back in the box to the letter with what it replied to; written on and sent, the front desk is told that one alone, and never the two taken back", async () => {
        await press(talk.getByRole("article", { name: "Dana 的回答" }).filter({ hasText: "先前的回答" }).getByRole("button", { name: "回覆", exact: true }));
        const line = page.getByRole("group", { name: "交辦給前台", exact: true }).getByRole("status").filter({ hasText: /^正在回/ });
        await line.waitFor();
        const replying = await line.innerText();
        await type(box, HARD, phone); await send();
        const row = talk.locator("[data-asked]").filter({ hasText: "第八行沒有換行" });
        await row.getByRole("status").filter({ hasText: /^排隊中$/ }).waitFor();
        const first = taskOf("第八行沒有換行")[0];
        assert.equal(await line.count(), 0, "sent: nothing is replied to any more");
        backs.length = 0; sent.length = 0;
        await press(btn(row, "改"));
        await soon(async () => (await box.inputValue()) === HARD, "the words are back in the box, to the letter");
        assert.deepEqual(backs, [{ task: first.id }]);
        assert.equal(tasks().find((x) => x.id === first.id)!.status, "cancelled");
        await line.waitFor();
        assert.equal(await line.innerText(), replying, "and what they replied to");
        await row.getByRole("status").filter({ hasText: /^已收回，沒有送出$/ }).waitFor();
        assert.equal(await row.getByRole("status").filter({ hasText: /^改好再送出會排到最後$/ }).count(), 1);
        assert.equal(await row.getByRole("button", { name: /^(收回|改)$/ }).count(), 0);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-q2-${width}-edit.png` });
        await press(box); await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length)); await box.pressSequentially("，改過了"); await send();
        await until(() => sent.length === 1, "the words written on are sent");
        assert.equal(sent[0].text, `${HARD}，改過了`);
        assert.equal(sent[0].replyTo.task, first.replyTo!.id, "replying to what the first did");
        // The desk's turns: 忙著的第一句 answered, then what waits. Only the words written on are read.
        await answers("第一句的回答");
        await until(() => told.some((x) => x.includes("改過了")), "the desk is told the words written on");
        assert.equal(told.filter((x) => x.includes("第八行沒有換行")).length, 1, "the words taken back were never told as they were");
        assert.equal(told.filter((x) => x.includes("排隊的一句")).length, 0, "nor what was taken back before");
        await answers("改過的回答");
        assert.equal(tasks().filter((x) => x.status === "cancelled").length, 2);
      });

      await t.test("an office that does not know how (404): it says Atrium was not started again, the buttons stay and the request waits as it did", async () => {
        o.hub.instruct("又忙著的一句");
        await say("不認得的一句");
        const row = rowOf("不認得的一句");
        await row.getByRole("status").filter({ hasText: /^排隊中$/ }).waitFor();
        await page.route("**/api/instruct/withdraw", (route: any) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }));
        await press(btn(row, "收回"));
        await press(row.getByRole("group", { name: "收回", exact: true }).getByRole("button", { name: "收回", exact: true }));
        await row.getByRole("alert").waitFor();
        assert.equal(await row.getByRole("alert").innerText(), "Atrium 更新後還沒有重開，現在還不能收回。");
        assert.equal(await btn(row, "收回").count(), 1);
        assert.equal(await btn(row, "改").count(), 1);
        assert.equal(taskOf("不認得的一句")[0].status, "queued");
        // What the office from before this request really answers (it takes it for words said with nothing in them): 400, in these
        // words. The page loaded again, so that nothing is left of the sentence above: it says the same, by 改 too.
        await page.unroute("**/api/instruct/withdraw");
        await page.reload(); await hasRead(page);
        await btn(row, "改").waitFor();
        assert.equal(await row.getByRole("alert").count(), 0);
        await page.route("**/api/instruct/withdraw", (route: any) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "say what you want or attach a file" }) }));
        await press(btn(row, "改"));
        await row.getByRole("alert").waitFor();
        assert.equal(await row.getByRole("alert").innerText(), "Atrium 更新後還沒有重開，現在還不能收回。");
        assert.equal(await btn(row, "收回").count(), 1);
        assert.equal(await btn(row, "改").count(), 1);
        assert.equal(await box.inputValue(), "", "nothing was put in the box");
        assert.equal(taskOf("不認得的一句")[0].status, "queued");
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-q2-${width}-old.png` });
        await page.unroute("**/api/instruct/withdraw");
      });

      await t.test("too late: it began to be read as the button was pressed. The row says it cannot be taken back, nothing is put in the box, and it goes on as any other", async () => {
        const row = rowOf("不認得的一句"), id = taskOf("不認得的一句")[0].id;
        // The desk ends its turn, and so begins to read this one, between the press and the office hearing of it.
        await page.route("**/api/instruct/withdraw", async (route: any) => { await answers("又忙著的回答"); await until(() => tasks().find((x) => x.id === id)?.status === "running", "it is being read"); await route.continue(); });
        await press(btn(row, "改"));
        await soon(async () => (await row.getByRole("alert").innerText().catch(() => "")) === "Dana 已經開始讀了，收不回。要補充就回覆這一則。", "it says it is too late");
        await page.unroute("**/api/instruct/withdraw");
        assert.equal(await box.inputValue(), "");
        await soon(async () => (await row.getByRole("button", { name: /^(收回|改)$/ }).count()) === 0, "being read: neither button");
        assert.equal(await row.getByRole("alert").count(), 1, "what was said of it stays");
        assert.equal(tasks().find((x) => x.id === id)!.status, "running");
        await answers("不認得那一句的回答");
        await talk.getByRole("article", { name: "Dana 的回答" }).filter({ hasText: "不認得那一句的回答" }).waitFor();
        assert.equal(tasks().find((x) => x.id === id)!.status, "done");
      });

      await t.test("without the line of place.js: what waits has neither button, and waits as before; with it again, both", async () => {
        o.hub.instruct("最後忙著的一句");
        o.hub.instruct("沒有開關時排隊的");
        const row = rowOf("沒有開關時排隊的");
        await btn(row, "收回").waitFor();
        without = true;
        await page.reload(); await hasRead(page);
        await row.getByRole("status").filter({ hasText: /^排隊中$/ }).waitFor();
        assert.equal(await talk.getByRole("button", { name: /^(收回|改)$/ }).count(), 0);
        assert.equal(await rowOf("排隊的一句").getByRole("status").innerText(), "已取消，沒有做", "and one taken back is said as the office has it");
        without = false;
        await page.reload(); await hasRead(page);
        await btn(row, "收回").waitFor();
        assert.equal(await btn(row, "改").count(), 1);
      });
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await o.close();
    }
  });
}

// ---- a picture put up and the page loaded again: its chip shows it small still, from the office's own copy ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: a picture and a text file are up, and the page is loaded again: the picture's chip shows it small (the office's copy, a picture that loaded), the text file's shows its kind; nothing goes up again, and sent, the office has both`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o } = await start();
    try {
      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const went: string[] = [];
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/uploads")) went.push(q.url()); });
      const NAME = `留著的圖 ${width}.png`, TEXT = `留著的字 ${width}.txt`;
      await choose(page, { name: NAME, mimeType: "image/png", buffer: Buffer.from(PNG, "base64") }, { name: TEXT, mimeType: "text/plain", buffer: Buffer.from("留著") });
      await allUp(page, 2);
      const pic = () => chips(page).filter({ hasText: NAME }).locator("img"), was = await pic().getAttribute("src");
      assert.match(was, /^blob:/, "as it goes up: the file itself");
      const n = went.length;
      await page.reload(); await hasRead(page);
      await allUp(page, 2);
      assert.deepEqual(await chipNames(page), [NAME, TEXT]);
      assert.match(await pic().getAttribute("src"), /^\/api\/uploads\/[^/]+$/);
      await soon(() => pic().evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), "the small picture loaded");
      const at = await pic().boundingBox();
      assert.ok(at.width > 0 && at.height > 0 && at.width <= 64 && at.height <= 64, `small: ${JSON.stringify(at)}`);
      assert.equal(await chips(page).filter({ hasText: TEXT }).locator("img").count(), 0);
      assert.equal(went.length, n, "nothing went up a second time");
      assert.ok(await noSideways(page));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-e13-${width}-kept-picture.png` });
      await boxOf(page).fill("看這兩個檔");
      await press(page, phone);
      await until(() => o.hub.snapshot().tasks.some((x) => x.attachments?.length === 2 && x.attachments.some((a: any) => a.name === NAME)), "the office has both");
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

// ---- 較早的要求有新回答 while the conversation rests at what the user said last: the row would lie over those words, and the conversation gives way under it ----

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: 較早的要求有新回答 comes while the conversation rests at what the user said last (a long answer under it): those words are not under the row but 8px below it, on a page loaded again too; before it came they were 8px under the top`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    const { o, desk, answers } = await start();
    try {
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      // An earlier request the desk gave to Shop's team, still being done there; something else answered at length after it; then what is said last, answered in forty lines.
      o.hub.instruct("遠：請 Shop 做遠這件事");
      await until(() => busy(desk.id), "the desk has it");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：做遠這件事");
      await answers("遠 已轉給 Shop 的團隊。");
      o.hub.instruct("之後：隨便問一件");
      await answers(lines(14, "之後的回答"));
      o.hub.instruct("末：最後說的這一句");
      await answers(lines(40, "末的回答"));

      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const under = (m: News) => m.said![0] - m.list[0];
      const before = await newsSettled(page, (m) => !!m.said && m.fromEnd > 1 && Math.abs(under(m) - 8) <= 2, "rests at what was said last, 8px under the top");
      assert.equal(before.note, null, "no row yet");
      // Shop's lead answers the earlier request and the desk puts it to the user: far above, out of sight.
      await until(() => busy(rin.id), "the lead is on it");
      const was = busy(rin.id);
      o.hub.answerUser(rin.id, "遠做好了"); rinAgent.finish();
      await until(() => busy(rin.id) !== was, "the lead is done with it");
      await answers("Shop 回報：遠做好了");
      const m = await newsSettled(page, (x) => x.says === ONE && !!x.said && Math.abs(x.said[0] - x.note![1] - 8) <= 2, "the row is there and what was said last is 8px under it");
      assert.ok(m.note![0] >= m.list[0] && m.note![1] <= m.said![0], `the row lies over none of those words: ${JSON.stringify(m)}`);
      assert.ok(under(m) > under(before) + 30, `the conversation gave way by about the row's height: ${JSON.stringify([before, m])}`);
      // (The conversation itself is higher than before: 現況 lost Shop's line when its lead was done. That is no part of this.)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-e13-${width}-gives-way.png` });
      await page.reload(); await hasRead(page);
      const again = await newsSettled(page, (x) => x.says === ONE && !!x.said && Math.abs(x.said[0] - x.note![1] - 8) <= 2, "loaded again: the same");
      assert.ok(Math.abs(under(again) - under(m)) <= 2, `the same place, open or loaded again: ${JSON.stringify([m, again])}`);
      assert.ok(await noSideways(page));
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: one matter shown alone, then an office that has no row of it: a line says so where the conversation is, the matter's tab and the office's line are both still there; 看全部 brings the matter's rows back, 全部 the office's`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    if (!MOVED.includes("reply")) return void t.skip("只看一件事的分頁要 MOVED 裡有 reply");
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      const answers = async (who: { id: string }, agent: any, text: string) => {
        await until(() => busy(who.id), "there is something to answer");
        const id = busy(who.id)!;
        o.hub.answerUser(who.id, text); agent.finish();
        await until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      // 甲 is the front desk's and its name is hard to keep (brackets of both kinds; 20 characters of a name at most); 乙 was said to Shop by name.
      const A = "<b>甲</b> [x](y) a<b", B = "乙：請 Shop 做的";
      o.hub.instruct(`${A}\n第二行`);
      const a = await answers(desk, deskAgent, "甲收到了");
      o.hub.instruct(B, "Shop");
      const bId = await answers(rin, rinAgent, "乙收到了");
      await o.hub.instructReply("甲的後續", { task: a });
      await o.hub.instructReply("乙的後續", { task: bId });
      await until(() => busy(desk.id) && busy(rin.id), "both are at work");

      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const talk = talkOf(page), press = (l: any) => (phone ? l.tap() : l.click());
      const tabs = page.getByRole("tablist", { name: "只看一件事", exact: true }), chosen = () => tabs.getByRole("tab", { selected: true }).allInnerTexts();
      const now = page.locator("details.front-now").getByRole("button", { name: /^Shop/ });
      const only = page.getByRole("status").filter({ hasText: "只看 Shop 的對話，其他的沒有顯示" });
      const none = talk.getByRole("status").filter({ hasText: "沒有「" });
      await soon(async () => (await saidIn(page)).length === 4, "all four things said");
      await tabs.evaluate((el: Element) => el.scrollIntoView());
      await press(tabs.getByRole("tab", { name: `1・${A}`, exact: true }));
      await soon(async () => (await saidIn(page)).length === 2, "甲's alone");
      assert.equal(await none.count(), 0);

      // Shop's line of 現況: Shop has no row of 甲.
      await press(now);
      await none.waitFor();
      assert.equal(await none.innerText(), `Shop 沒有「${A}」的對話`, "the names as written");
      assert.equal(await none.evaluate((el: Element) => el.childElementCount), 0, "words, no element");
      assert.deepEqual(await saidIn(page), [], "no row of the conversation");
      assert.equal(await talk.getByText("乙收到了", { exact: true }).count(), 0, "nor the rows of another matter");
      assert.equal(await only.count(), 1, "the office's line is there");
      assert.equal(await now.getAttribute("aria-pressed"), "true");
      assert.deepEqual(await tabs.getByRole("tab").allInnerTexts(), ["全部", `1・${A}`, `2・${B}`], "the tabs are there");
      assert.deepEqual(await chosen(), [`1・${A}`], "and the matter is still the one chosen");
      assert.equal(await page.getByText("還沒有對話", { exact: true }).count(), 0);
      assert.ok(await noSideways(page), "nothing sideways");
      if (phone) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
      const at = await none.boundingBox(), frame = await page.locator(".front-scroll").boundingBox();
      assert.ok(at && frame && at.y >= frame.y && at.y + at.height <= frame.y + frame.height + 1, "in sight, where the conversation is");
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x2-${width}-none.png` });

      // The office read again (something else changed): as it was.
      await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
      assert.equal(await none.count(), 1); assert.deepEqual(await chosen(), [`1・${A}`]);

      // 看全部: every office again, 甲 alone still: its rows are back.
      await press(only.getByRole("button", { name: "看全部", exact: true }));
      await soon(async () => (await saidIn(page)).length === 2, "甲's rows again");
      assert.deepEqual(await saidIn(page), [`${A}\n第二行`, "甲的後續"]);
      assert.equal(await none.count(), 0); assert.equal(await only.count(), 0);
      assert.deepEqual(await chosen(), [`1・${A}`]);

      // Again, and 全部 of the matters this time: Shop's rows.
      await press(now);
      await none.waitFor();
      await press(tabs.getByRole("tab", { name: "全部", exact: true }));
      await soon(async () => (await saidIn(page)).length === 2, "Shop's rows");
      assert.deepEqual(await saidIn(page), [B, "乙的後續"]);
      assert.equal(await none.count(), 0); assert.equal(await only.count(), 1, "Shop alone still");

      // 乙's tab while the line is said: the rows that are of both (as test/e2e-reply.test.ts has it), no line.
      await press(only.getByRole("button", { name: "看全部", exact: true }));
      await soon(async () => (await saidIn(page)).length === 4, "every row");
      await press(tabs.getByRole("tab", { name: `1・${A}`, exact: true }));
      await press(now);
      await none.waitFor();
      await press(tabs.getByRole("tab", { name: `2・${B}`, exact: true }));
      await soon(async () => (await saidIn(page)).length === 2, "乙's rows in Shop");
      assert.deepEqual(await saidIn(page), [B, "乙的後續"]); assert.equal(await none.count(), 0);

      // Loaded again while the line is said: neither is kept (which matter and which office are shown are the page's, not the tab's): every row.
      await press(only.getByRole("button", { name: "看全部", exact: true }));
      await press(tabs.getByRole("tab", { name: `1・${A}`, exact: true }));
      await press(now);
      await none.waitFor();
      await page.reload(); await hasRead(page);
      await soon(async () => (await saidIn(page)).length === 4, "every row");
      assert.equal(await none.count(), 0); assert.equal(await only.count(), 0); assert.deepEqual(await chosen(), ["全部"]);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally { await o.close(); }
  });
}

for (const [width, height, phone] of WIDTHS) {
  test(`${AT} ${width}×${height}: a long conversation with one matter shown alone: its row of tabs stays at the top of the conversation, read to the middle and to the end, and 全部 can be pressed there; with no matter chosen it goes up with the conversation as before; 只看 Shop 的對話 is over the conversation, not in it; with 較早的要求有新回答 the three do not lie on one another; a phone's keyboard open, none of them takes the conversation's room`, async (t) => {
    const b = await browser(t);
    if (!b || !here(t)) return;
    if (!MOVED.includes("reply")) return void t.skip("只看一件事的分頁要 MOVED 裡有 reply");
    const o = await office({ noKai: true });
    try {
      const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)! as any;
      const shop = o.hub.offices.find((x) => x.name === "Shop")!;
      const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)! as any;
      const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
      const answers = async (who: { id: string }, agent: any, text: string) => {
        await until(() => busy(who.id), "there is something to answer");
        const id = busy(who.id)!;
        o.hub.answerUser(who.id, text); agent.finish();
        await until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", "that turn is over");
        return id;
      };
      const many = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word}第 ${i + 1} 行`).join("\n\n");
      // 甲, answered. 乙, which the desk gave to Shop's team, and which the user says nineteen things more of, each answered: forty rows of 乙.
      // Then 丙, 丁 and 戊, said to Shop by name, 丙 and 丁 at length (more than a screen each): they wait for its lead.
      o.hub.instruct("甲：先問的一件");
      await answers(desk, deskAgent, "甲好了");
      o.hub.instruct("乙：請 Shop 做的一件");
      await until(() => busy(desk.id), "the desk has it");
      await o.hub.giveToTeam(desk.id, "shop", "使用者說：做乙這件事");
      const second = await answers(desk, deskAgent, "乙 已轉給 Shop 的團隊。");
      for (let i = 1; i <= 19; i++) { await o.hub.instructReply(`乙的第 ${i} 句補充`, { task: second }); await answers(desk, deskAgent, many(3, `補充 ${i} 的回答`)); }
      o.hub.instruct(`丙：給 Shop 的\n\n${many(60, "丙的說明")}`, "Shop");
      o.hub.instruct(`丁：也給 Shop 的\n\n${many(60, "丁的說明")}`, "Shop");
      o.hub.instruct("戊：再一件給 Shop", "Shop");
      // (丙 has more said of it already, so it is still under way once its first answer has come.)
      await o.hub.instructReply("丙的後續", { task: o.hub.snapshot().tasks.find((x) => x.title.startsWith("丙：給 Shop 的"))!.id });

      const { ctx, page, errors } = await open(b, o, width, height, phone);
      const talk = talkOf(page), press = (l: any) => (phone ? l.tap() : l.click()), can = (l: any) => (phone ? l.tap({ trial: true, timeout: 3000 }) : l.click({ trial: true, timeout: 3000 }));
      const scroll = page.locator(".front-scroll"), tabs = page.getByRole("tablist", { name: "只看一件事", exact: true }), all = tabs.getByRole("tab", { name: "全部", exact: true });
      const two = () => page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
      const to = async (where: "top" | "middle" | "end") => { await scroll.evaluate((el: HTMLElement, w: string) => { el.scrollTop = w === "top" ? 0 : w === "middle" ? (el.scrollHeight - el.clientHeight) / 2 : el.scrollHeight; }, where); await two(); };
      await talk.getByText("戊：再一件給 Shop", { exact: true }).waitFor();
      const box = async (l: any) => (await l.boundingBox())!;
      const groundOf = (l: any) => l.evaluate((el: Element) => { for (let x: Element | null = el; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c !== "rgba(0, 0, 0, 0)") return c; } return ""; });
      const saidNow = async () => (await saidIn(page)).length;
      await soon(async () => (await saidNow()) === 25, "every row: 甲, 乙 and its nineteen, 丙, 丁, 戊, and what was said more of 丙");

      // 1. No matter chosen: the row goes up with the conversation, as before (it is at its top, and out of sight from the middle on).
      await to("middle");
      { const row = await box(tabs), frame = await box(scroll); assert.ok(row.y + row.height < frame.y, `gone up: ${JSON.stringify([row, frame])}`); }
      assert.equal(await tabs.evaluate((el: Element) => getComputedStyle(el).position), "static");

      // 2. 乙 alone (forty rows): at the top the first row is under the tabs, whole.
      await to("top");
      await press(tabs.getByRole("tab", { name: "2・乙：請 Shop 做的一件", exact: true }));
      await soon(async () => (await saidNow()) === 20, "乙's alone");
      assert.equal(await talk.locator("article").count(), 40, "forty rows");
      await to("top");
      { const row = await box(tabs), first = await box(talk.locator("article").first()); assert.ok(first.y >= row.y + row.height, `the first row is under the tabs: ${JSON.stringify([row, first])}`); }
      const rest = (await box(tabs)).height;
      // Read to the middle, and to the end: the row is at the conversation's top (within 2px), on a ground of its own, and 全部 can be pressed.
      for (const where of ["middle", "end"] as const) {
        await to(where);
        const row = await box(tabs), frame = await box(scroll);
        assert.ok(Math.abs(row.y - frame.y) < 2, `${where}: at the top of the conversation: ${JSON.stringify([row, frame])}`);
        assert.ok(Math.abs(row.x - frame.x) < 1 && Math.abs(row.width - frame.width) < 20, `${where}: as wide as it: ${JSON.stringify([row, frame])}`);
        assert.equal(row.height, rest, "as high as at the top");
        assert.equal(await tabs.evaluate((el: Element) => getComputedStyle(el).backgroundColor), await groundOf(scroll), "the ground under it, not seen through");
        for (const tab of await tabs.getByRole("tab").all()) { const at = await box(tab); assert.ok(at.height >= 44 && at.y >= frame.y, JSON.stringify(at)); }
        await can(all);
        assert.ok(await noSideways(page), "nothing sideways");
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x3-${width}-${where}.png` });
      }
      // Where the reader was is not moved by the row staying: the end is the end.
      assert.ok(await scroll.evaluate((el: HTMLElement) => el.scrollHeight - el.clientHeight - el.scrollTop < 2));

      // 3. Shop alone as well: that line is over the conversation, never in it, and 看全部 can be pressed wherever the reader is.
      const now = page.locator("details.front-now").getByRole("button", { name: /^Shop/ }), only = page.getByRole("status").filter({ hasText: "只看 Shop 的對話，其他的沒有顯示" });
      await press(now);
      await only.waitFor();
      const over = async () => { const line = await box(only), frame = await box(scroll); assert.ok(line.y + line.height <= frame.y + 1, `over the conversation: ${JSON.stringify([line, frame])}`); await can(only.getByRole("button", { name: "看全部", exact: true })); };
      await over();
      await press(all);
      await soon(async () => (await saidNow()) === 4, "Shop's four");
      for (const where of ["middle", "end"] as const) { await to(where); await over(); }

      // 4. An answer comes to an earlier request, far above what is in sight (丙's, over 丁's sixty lines): 較早的要求有新回答.
      //    At the top the three are there at once: the office's line over the conversation, that row at its top, the tabs under it, the first row under them.
      const note = page.getByRole("button", { name: /^較早的要求有/ }), apart = (a: any, b: any) => a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
      assert.equal(await note.count(), 0);
      await answers(rin, rinAgent, "乙做好了");
      await answers(desk, deskAgent, "Shop 回報：乙做好了");
      await answers(rin, rinAgent, "丙好了");
      await note.waitFor();
      await to("top");
      assert.equal(await note.count(), 1, "the answer is under 丙's sixty lines: still out of sight");
      {
        const line = await box(only), n = await box(note), row = await box(tabs), first = await box(talk.locator("article").first()), frame = await box(scroll);
        assert.ok(apart(line, n) && apart(n, row) && apart(line, row), `none on another: ${JSON.stringify([line, n, row])}`);
        assert.ok(line.y + line.height <= frame.y + 1 && n.y >= frame.y && row.y >= n.y + n.height, `in their order: ${JSON.stringify([line, n, row, frame])}`);
        assert.ok(first.y >= row.y + row.height, `the first row is under them all: ${JSON.stringify([row, first])}`);
        for (const tab of await tabs.getByRole("tab").all()) await can(tab);
        await can(note); await can(only.getByRole("button", { name: "看全部", exact: true }));
        assert.ok(await noSideways(page));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x3-${width}-three.png` });
      }
      //    丙 alone, read a little down: the tabs stay under that row, not behind it; the office's line is where it was.
      await press(tabs.getByRole("tab", { name: /丙：給 Shop 的$/ }));
      await soon(async () => (await saidNow()) === 2, "丙 alone");
      await scroll.evaluate((el: HTMLElement) => { el.scrollTop = 300; }); await two();
      assert.equal(await note.count(), 1);
      {
        // (The tabs' ground goes up behind that row, so what is measured is the tabs themselves.)
        const line = await box(only), n = await box(note), row = await box(tabs.getByRole("tab").first()), frame = await box(scroll);
        assert.ok(apart(line, n) && apart(n, row) && apart(line, row), `none on another: ${JSON.stringify([line, n, row])}`);
        assert.ok(row.y >= n.y + n.height && row.y - frame.y < 16 + 44 + 2, `under that row, at the top: ${JSON.stringify([n, row, frame])}`);
        await can(tabs.getByRole("tab", { name: "全部", exact: true })); await can(note);
        // No row of the conversation is seen between that row and the tabs, nor beside it: what is there, at each point over the tabs, is no row.
        const seen = await page.evaluate(([x0, x1, y0, y1]) => { const out: string[] = []; for (let x = x0 + 4; x < x1; x += 24) for (let y = y0 + 1; y < y1; y += 3) { const el = document.elementFromPoint(x, y); if (el?.closest("article")) out.push(`${x},${y}`); } return out; }, [frame.x, frame.x + frame.width, frame.y, row.y]);
        assert.deepEqual(seen, [], "no row over the tabs");
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x3-${width}-three-read.png` });
      }

      // 5. A phone's keyboard open: 現況 and the office's line are not drawn, and the tabs go up with the conversation (as before): its room is the rows'.
      if (phone) {
        await boxOf(page).tap();
        await page.setViewportSize({ width, height: 480 });
        await page.waitForFunction(() => document.documentElement.classList.contains("kb-open"));
        await two();
        assert.equal(await only.isVisible(), false); assert.equal(await page.locator("details.front-now").isVisible(), false);
        assert.equal(await tabs.evaluate((el: Element) => getComputedStyle(el).position), "static");
        await to("end");
        { const row = await box(tabs), frame = await box(scroll); assert.ok(row.y + row.height <= frame.y, `gone up with the conversation: ${JSON.stringify([row, frame])}`); }
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/theo-x3-${width}-keys.png` });
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => !document.documentElement.classList.contains("kb-open"));
      }
      await ctx.close();
      assert.deepEqual(errors, []);
    } finally { await o.close(); }
  });
}
