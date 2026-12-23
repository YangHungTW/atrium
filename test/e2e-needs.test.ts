// 待辦: its cards' text stays selected while the page draws, and a refused command's card.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, moved, office, browser, go, signIn, frames, passes, readsAgain, tabBar, floorOf, rightOf, needCards } from "./e2e.ts";

test("待辦 text stays selectable and copyable across 3s heartbeat, unrelated SSE, and deferred real updates (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "needs", "reports")) return;
  const o = await office();
  let deskCtx: any;
  let mobCtx: any;
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      await page.clock.install(); // the page's timers are moved on by the test (passes), not waited for
      await signIn(page, o);
      const errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { ctx, page, errors };
    };

    // 1. Desktop 1440×900: drag-select text in a card of 待辦 (the right column), survive 3.5s heartbeat + unrelated SSE, defer real 待辦 update until selection clears.
    const desk = await at(1440, 900);
    deskCtx = desk.ctx;
    await go(desk.page, `${o.url}${PAGE}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const kaiCard = rightOf(desk.page).getByRole("article").filter({ hasText: "Kai" }).first();
    await kaiCard.waitFor({ timeout: 30_000 });

    const bodyBox = await kaiCard.getByText(/^Kai 在計畫之外做的工作/).boundingBox();
    assert.ok(bodyBox, "need card body has bounding box");
    await desk.page.mouse.move(bodyBox!.x + 4, bodyBox!.y + 8);
    await desk.page.mouse.down();
    await desk.page.mouse.move(bodyBox!.x + Math.min(200, bodyBox!.width - 4), bodyBox!.y + 8, { steps: 6 });
    await desk.page.mouse.up();
    // The card as it is now: the same element later means it was not drawn again.
    const kaiNode = await kaiCard.elementHandle(), firstCard = rightOf(desk.page).getByRole("article").first();
    const selected = (page: any) => page.evaluate(() => window.getSelection()?.toString() ?? "");
    const initialSel = await selected(desk.page);
    assert.ok(initialSel.length >= 4, `mouse drag selected text (${JSON.stringify(initialSel)})`);

    // Cross the 3000ms beat() heartbeat AND an unrelated SSE update (settings change).
    await readsAgain(desk.page, () => o.hub.updateSettings({ language: "zh-TW" }));
    await passes(desk.page, 3600);
    await frames(desk.page);
    const afterBeat = {
      sel: await selected(desk.page),
      connected: await kaiNode.evaluate((n: Element) => n.isConnected),
      same: await firstCard.evaluate((n: Element, was: Element) => n === was, kaiNode),
    };
    assert.equal(afterBeat.sel, initialSel, "selection survives 3.5s heartbeat + unrelated SSE");
    assert.equal(afterBeat.connected, true, "the card's own element stayed on the page");
    assert.equal(afterBeat.same, true, "the card's own element was not replaced");

    // Now push a REAL new 待辦 (lead asks the user a question): while selection is active, DOM stays untouched; once selection clears, it flushes automatically.
    await readsAgain(desk.page, () => o.hub.askManager(lead.id, "請確認部署順序"), "needs");
    const asked = rightOf(desk.page).getByRole("article").filter({ hasText: "請確認部署順序" });
    // The new page draws only the cards that changed, so the new one comes at once and the marked words are not touched by it:
    // it is waited for there, and the card that holds the selection must be the very node it was. The old page draws the whole
    // list again, so it holds the new card back until nothing is marked.
    if (PAGE === "/app2") await asked.waitFor({ timeout: 15_000 });
    const duringSel = { sel: await selected(desk.page), connected: await kaiNode.evaluate((n: Element) => n.isConnected), hasNewNeed: await asked.count() > 0 };
    assert.equal(duringSel.sel, initialSel, "selection stays intact even when a real new 待辦 arrives");
    assert.equal(duringSel.connected, true, "card DOM stays intact during selection");
    if (PAGE === "/app2") {
      assert.equal(duringSel.hasNewNeed, true, "the new card is there while the words are still marked");
      assert.equal(await kaiCard.evaluate((n: Element, was: Element) => n === was, kaiNode), true, "the card that holds the selection was not replaced by the new card's coming");
    } else
    assert.equal(duringSel.hasNewNeed, false, "redraw deferred while user is selecting text");

    // Clear selection: selectionchange automatically flushes pendingRedraw and renders the new 待辦.
    await desk.page.evaluate(() => { window.getSelection()?.removeAllRanges(); });
    await asked.waitFor({ timeout: 15_000 });

    // Report row relative time ticks in-place without rebuilding DOM; live employee face state updates via reportsKey.
    // A report is a button in the right column; how long ago it came is the short "1m" in it. The page's clock is
    // put four minutes on (the report is about one old), its timers left running: the row says 5m within a second.
    const row = rightOf(desk.page).getByRole("button").filter({ hasText: "房東問續約" }).first(), ago = row.getByText(/^\d+[mhd]$/);
    const rowNode = await row.elementHandle(), before = await ago.textContent();
    await desk.page.clock.setFixedTime(Date.now() + 4 * 60_000);
    await passes(desk.page, 1200);
    await row.getByText("5m", { exact: true }).waitFor({ timeout: 5_000 }).catch(() => {}); // not there: the check below says what is
    const agoCheck = { before, after: await ago.textContent(), sameRow: await row.evaluate((n: Element, was: Element) => n === was, rowNode), connected: await rowNode.evaluate((n: Element) => n.isConnected) };
    assert.equal(agoCheck.after, "5m", `report relative time ticked in-place (before=${agoCheck.before})`);
    assert.equal(agoCheck.sameRow, true, "report row DOM node was not replaced by relative time tick");
    assert.equal(agoCheck.connected, true);

    // Run a real routine by Nadia so her report appears among the reports, then switch Nadia from idle -> working (with no new report) and verify her face says so (its state is its name).
    const rt = o.hub.saveRoutine({ name: "巡檢", text: "巡檢系統", at: "09:00", office: shop.id });
    o.hub.runRoutines(new Date(), rt.id);
    o.hub.answerUser(lead.id, "系統正常", false, { summary: "系統正常" });
    o.adapters[0].finish();
    const nadiaRow = rightOf(desk.page).getByRole("button").filter({ hasText: "系統正常" });
    await nadiaRow.waitFor({ timeout: 15_000 });
    await nadiaRow.getByRole("img", { name: "待命", exact: true }).waitFor({ timeout: 10_000 });
    o.adapters[0].events.emit({ type: "status", status: "working" });
    await nadiaRow.getByRole("img", { name: "工作中", exact: true }).waitFor({ timeout: 15_000 });
    o.adapters[0].events.emit({ type: "status", status: "idle" });

    assert.deepEqual(desk.errors, []);
    await desk.ctx.close();
    deskCtx = undefined;

    // 2. Phone 390×844: /app#needs keeps text selection across unrelated SSE, buttons >= 44px, no horizontal overflow.
    const mob = await at(390, 844, true);
    mobCtx = mob.ctx;
    await go(mob.page, `${o.url}${PAGE}#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCard = floorOf(mob.page).getByRole("article").filter({ hasText: "Kai" }).first();
    await mobCard.waitFor({ timeout: 30_000 });
    const mobNode = await mobCard.elementHandle();

    // The card's title, all of it, marked.
    const mobBefore = await mobCard.getByText("合併 Kai 的工作：Kai's old idea", { exact: true }).evaluate((title: Element) => {
      const r = document.createRange();
      r.selectNodeContents(title);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
      return s.toString();
    });
    assert.ok(mobBefore.includes("Kai"), `phone selected text (${JSON.stringify(mobBefore)})`);

    await readsAgain(mob.page, () => o.hub.updateSettings({ language: "zh-TW" }));
    // The card's answers (its buttons; 看全部, 忽略 and 用自己的話 are links in words, not answers).
    const btnHeights: number[] = [];
    for (const name of ["合併", "請團隊判斷", "刪除分支"]) btnHeights.push((await mobCard.getByRole("button", { name, exact: true }).boundingBox())!.height);
    const mobAfter = { sel: await selected(mob.page), connected: await mobNode.evaluate((n: Element) => n.isConnected), scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth), btnHeights };
    assert.equal(mobAfter.sel, mobBefore, "phone 待辦 selection survives unrelated SSE");
    assert.equal(mobAfter.connected, true, "phone 待辦 DOM node stays connected");
    assert.ok(mobAfter.scroll <= 390, `phone scrollWidth=${mobAfter.scroll}`);
    assert.ok(mobAfter.btnHeights.length > 0 && mobAfter.btnHeights.every((h) => h >= 44), `phone buttons >= 44px (${JSON.stringify(mobAfter.btnHeights)})`);
    assert.deepEqual(mob.errors, []);
    await mob.ctx.close();
    mobCtx = undefined;
  } finally {
    await mobCtx?.close().catch(() => {});
    await deskCtx?.close().catch(() => {});
    await o.close();
  }
});

test("a refused command's card: 放行 on the card when there is a rule to offer, and it is gone; with none, why and what to do in sight without unfolding; an answer the hub does not take is said in Chinese on the card, kept with what was typed (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "needs")) return;
  for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
    await t.test(`${width}×${height}`, async () => {
      const o = await office({ noKai: true, refused: true });
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      try {
        const page = await ctx.newPage();
        await page.clock.install(); // the page's timers are moved on by the test (passes), not waited for
        await signIn(page, o);
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        const open = async () => { await go(page, `${o.url}${PAGE}${phone ? "#needs" : ""}`); await page.waitForLoadState("networkidle"); await needCards(page).first().waitFor(); };
        // (The new page's title says 被擋下 where the old one's says 被擋: either, and nothing else around it.)
        const card = (title: string) => page.getByRole("article", { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("被擋：", "被擋下?：")}$`) }).filter({ visible: true });
        /** On the new page what allows is asked once more before it is sent: that second press. The old page sends at the first. */
        const sure = async (c: any) => { if (PAGE === "/app2") await c.getByRole("button", { name: /^確定照.+放行？$/ }).click(); };
        /** In sight once brought to the middle: inside the page's width, and above the phone's tab bar. */
        const inSight = async (l: any) => {
          await l.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
          const box = await l.boundingBox(), bar = phone ? await tabBar(page).boundingBox() : null;
          assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= (bar ? bar.y : height), `${JSON.stringify(box)} above ${JSON.stringify(bar)}`);
        };
        const post = () => o.hub.offices.find((x) => x.id === "p1")!;
        await open();

        // No rule to offer: said on the card itself, folded text or not, with the box to write a rule in open.
        // What allowing a card opens, or why it cannot be allowed, is a note on the card; what the hub did not take, an alert.
        const none = card("市場 被擋：shell"), told = none.getByRole("note");
        assert.equal(await none.getByRole("button", { name: "看全部", exact: true }).count(), 1, "its text is still folded");
        assert.match(await told.innerText(), /這張不能直接放行[\s\S]*範圍太大（根目錄、家目錄或更上層[\s\S]*要讓它通過：在下面寫一條規則（例如 Read\(\/\/Users\/你\/資料夾\/\*\*\)[\s\S]*「不用問就能用」[\s\S]*按「(忽略|略過)」/);
        await inSight(told);
        assert.equal(await none.getByRole("button", { name: /^(放行|allow)$/ }).count(), 0, "no button that could only be refused");
        const box = none.getByRole("textbox"), send = none.getByRole("button", { name: "送出", exact: true });
        assert.equal(await box.getAttribute("placeholder"), "寫一條規則，例如 Read(//資料夾/**)");
        await inSight(box);

        // What is no rule: why, in Chinese, on the card beside its buttons; it stays, and so does what was typed.
        await box.fill("Retry");
        await send.click();
        await sure(none);
        const fail = none.getByRole("alert");
        await fail.waitFor();
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。");
        // Past a toast's 2.2 s, and through the page's next reading of the hub.
        await passes(page, 3500);
        await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }), "state");
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。", "still there");
        assert.equal(await box.inputValue(), "Retry", "what was typed is still there to mend");
        await inSight(fail);
        // The toast is a status line of the page's own, which keeps its last words once it is gone: this was never among them.
        assert.equal(await page.getByRole("status").filter({ hasText: /不是規則的寫法|送出了/ }).count(), 0, "not said in a toast that goes away");
        assert.deepEqual(post().allow, ["WebSearch"], "nothing was allowed");
        // "allow" where there is none to allow: its own words, not the hub's English.
        await box.fill("放行");
        await send.click();
        await sure(none);
        await fail.filter({ hasText: /^這張卡沒有可以直接放行的規則/ }).waitFor();
        assert.equal(await fail.innerText(), "這張卡沒有可以直接放行的規則。請寫一條規則再送出，例如 Read(//Users/你/資料夾/**)。");
        assert.doesNotMatch(await none.innerText(), /no rule to allow|not a tool name/);
        assert.equal(await box.inputValue(), "放行");

        // Rules that are not enough: the button is there, and the card says so.
        const short = card("市場 被擋：curl, jq");
        assert.match(await short.getByRole("note").innerText(), /Bash\(curl \*\)[\s\S]*Bash\(jq \*\)[\s\S]*只放行上面的還不夠：它的路徑裡有規則會當成萬用字元的符號/);

        // A folder to read: which one is said on the card, 放行 is a button, and pressed the card is gone for good.
        const read = card("市場 被擋：讀取 reports");
        assert.match(await read.getByRole("note").innerText(), /放行只開放它的指令讀取這個資料夾（不能寫入）：\s*\/Users\/u\/shared\/reports/);
        const allow = read.getByRole("button", { name: "放行", exact: true });
        await inSight(allow);
        if (phone) assert.ok((await allow.boundingBox())!.height >= 44, "a finger high");
        await allow.click();
        await sure(read);
        await page.getByRole("article", { name: /讀取 reports/ }).first().waitFor({ state: "detached" });
        assert.deepEqual(post().allow, ["WebSearch", "Read(//Users/u/shared/reports/**)"]);
        await open();
        assert.equal(await card("市場 被擋：讀取 reports").count(), 0, "still gone after the page is loaded again");
        assert.equal(await card("市場 被擋：shell").count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, "nothing slides sideways");
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close().catch(() => {});
        await o.close();
      }
    });
  }
});
