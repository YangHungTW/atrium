// /app2 in a real browser: the page written again in React, its frame. What is found is found as in the
// other browser tests, by what a person is told (test/e2e.ts): the frame carries the old page's names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { officeTitles } from "./office-titles.ts";
/** How each of the office's English titles begins, the longest first. */
const STARTS = [...new Set(officeTitles().map((x) => x.start))].sort((a, b) => b.length - a.length);
import { office, browser, signIn, go, hasRead, noSideways, sideBar, tabBar, floorOf, focusOf, rightOf, reportsOf, toTalk, withTerminals, answerOf } from "./e2e.ts";

const WIDTHS = [[1440, 900, false], [390, 844, true]] as const;
/** A page of its own, signed in (or not), that keeps what goes wrong on it. */
async function open(b: any, o: { url: string }, width: number, height: number, opts: { phone?: boolean; signedIn?: boolean; colorScheme?: "dark" | "light" } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: !!opts.phone, isMobile: !!opts.phone, colorScheme: opts.colorScheme ?? "dark" });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  if (opts.signedIn !== false) await signIn(page, o);
  return { ctx, page, errors };
}
const twoBar = (page: any) => page.getByRole("region", { name: "新舊畫面" });
const notYet = (l: any, what: string) => l.getByRole("group", { name: `${what}還沒搬到新畫面` });
const pathOf = (page: any) => { const u = new URL(page.url()); return u.pathname + u.hash; };
/** 工作中 as it is drawn: its people and rooms (buttons), or the line that says nobody is there. */
const onFloor = (page: any) => floorOf(page).getByRole("button").or(floorOf(page).getByText("大家都在待命")).first();
const ground = (page: any) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("/app2's frame at 1440 and 390: the ways around, the columns or the tabs, both themes, nothing sideways, no error; a tab not moved yet leads to the same place in the old page", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ desk: true, refused: true });
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          await go(page, `${o.url}/app2`);
          await hasRead(page);
          // The line that said it was being read, and the link for when it fails, are gone: the program took their place.
          assert.equal(await page.getByRole("link", { name: "開舊畫面", exact: true }).count(), 0);
          await twoBar(page).getByText("這是新畫面（改寫中）").waitFor();
          await twoBar(page).getByText("/app 現在開的是：舊畫面").waitFor();
          const bar = phone ? tabBar(page) : sideBar(page), other = phone ? sideBar(page) : tabBar(page);
          assert.ok(await bar.isVisible() && !(await other.isVisible()), "one of the two ways around is shown");
          assert.deepEqual(await bar.getByRole("button").allInnerTexts().then((all: string[]) => all.map((x) => x.replace(/\s*\d+$/, "").trim())), phone ? ["工作中", "待辦", "前台", "回報", "計畫", "文件", "設定"] : ["工作中", "計畫", "文件", "重整", "設定"]);
          assert.equal(await bar.locator('[aria-current="page"]').innerText().then((x: string) => x.trim()), "工作中"); // the tab shown is marked so, not named: found by the mark
          // What waits is counted from the hub's own answers: three refused commands and Kai's branch.
          if (phone) assert.equal(await bar.getByRole("button", { name: /^待辦/ }).innerText().then((x: string) => x.replace(/\s+/g, "")), "待辦4");
          // The columns: wide, the floor, the front desk in the middle, what waits at the right, in that order; a phone, the floor alone.
          const boxes = await Promise.all([floorOf(page), focusOf(page), rightOf(page)].map(async (l) => ((await l.isVisible()) ? l.boundingBox() : null)));
          if (phone) assert.deepEqual(boxes.map((x) => !!x), [true, false, false]);
          else {
            const [floor, focus, right] = boxes as { x: number; width: number }[];
            assert.ok(floor.x < focus.x && focus.x < right.x, JSON.stringify(boxes));
            assert.ok(focus.width > right.width && right.width > floor.width, `the front desk the widest, then 待辦, then 工作中: ${JSON.stringify(boxes.map((x) => x!.width))}`);
            assert.ok(Math.abs(floor.width - 288) <= 2 && Math.abs(right.width - 403) <= 2, "the old page's widths at 1440");
            await focusOf(page).getByText("你和前台、各負責人").waitFor();
            await rightOf(page).getByText("待辦", { exact: true }).waitFor();
            // 回報 is moved (test/e2e-reports.test.ts): its list is under 待辦. Neither says it is not moved yet. (Without reports in MOVED: the test after this one.)
            await reportsOf(rightOf(page)).waitFor();
            assert.equal(await notYet(rightOf(page), "回報").count(), 0);
            assert.equal(await notYet(rightOf(page), "待辦").count(), 0);
          }
          assert.ok(await noSideways(page), "no sideways scroll");

          // 待辦: wide at the right, a phone in its tab. The three refused commands and Kai's branch are the user's to decide, so all four are
          // in 要你決定 and counted; nothing only tells, so that part is not drawn. Allowing and landing are not on this page yet: each card says
          // so in sight, without unfolding, with the way to the old page, and has no button that answers.
          if (phone) await bar.getByRole("button", { name: /^待辦/ }).click();
          const todo = (phone ? floorOf(page) : rightOf(page)).getByRole("region", { name: "要你決定" });
          await todo.waitFor();
          assert.equal(await todo.getByText("要你決定", { exact: true }).locator("..").innerText().then((x: string) => x.replace(/\s+/g, " ")), "要你決定 4");
          assert.equal(await page.getByRole("region", { name: "讓你知道" }).count(), 0);
          const cards = todo.getByRole("article");
          assert.equal(await cards.count(), 4);
          assert.deepEqual((await cards.evaluateAll((all: Element[]) => all.map((a) => a.getAttribute("aria-label")))).sort(), ["合併 Kai 的工作：Kai's old idea", "市場 被擋下：curl, jq", "市場 被擋下：shell", "市場 被擋下：讀取 reports"].sort());
          // A branch is landed here now: its card has the buttons the office offers, no line about the old page and no way there (what they do is test/e2e-gates.test.ts's).
          // A refused command is decided here: its note says what allowing opens or why it cannot be, and it can be put aside; no way to the old page.
          for (let i = 0; i < 4; i++) {
            const card = cards.nth(i), note = card.getByRole("note"), old = card.getByRole("link", { name: "到舊畫面處理" });
            if (/被擋下/.test((await card.getAttribute("aria-label"))!)) {
              assert.ok(await note.isVisible());
              assert.match(await note.innerText(), /^(這張不能直接放行|放行只開放它的指令讀取這個資料夾（不能寫入）：|放行後這個崗位不用問就能用：)/);
              assert.equal(await old.count(), 0);
              const can = (await card.getByRole("button").allInnerTexts()).filter((x: string) => x !== "看全部");
              assert.ok(can.at(-1) === "略過" && can.every((x: string) => ["放行", "自己寫規則", "送出", "略過"].includes(x)), JSON.stringify(can));
              for (const b of await card.getByRole("button").all()) assert.ok((await b.boundingBox())!.height >= 44, "a finger's height");
              continue;
            }
            assert.deepEqual([await note.count(), await old.count()], [0, 0]);
            assert.deepEqual((await card.getByRole("button").allInnerTexts()).filter((x: string) => x !== "看全部"), ["合併", "請團隊判斷", "刪除分支", "略過"]);
            for (const b of await card.getByRole("button").all()) assert.ok((await b.boundingBox())!.height >= 44, "a finger's height");
          }
          // The first card's note is on the screen as the page opens.
          for (const l of [cards.first().getByRole("note")]) {
            const box = (await l.boundingBox())!;
            assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `in sight: ${JSON.stringify(box)}`);
          }
          // Long words are folded: all of them on a press, folded again on another; the note stays outside the fold.
          const long = todo.getByRole("article", { name: "市場 被擋下：shell" }), more = long.getByRole("button", { name: "看全部" }), words = () => long.locator(".need-text").innerText();
          const folded = await words();
          assert.ok(folded.endsWith("…") && folded.split("\n").length <= 4, folded);
          assert.equal(await more.getAttribute("aria-expanded"), "false");
          await more.click();
          await long.getByRole("button", { name: "收起" }).waitFor();
          const whole = await words();
          assert.ok(whole.length > folded.length && whole.includes('grep -rl "半碼" /etc') && !whole.includes('回答 "'), whole);
          await long.getByRole("note").waitFor();
          await long.getByRole("button", { name: "收起" }).click();
          assert.equal(await words(), folded);
          assert.equal(await long.getByRole("button", { name: "看全部" }).getAttribute("aria-expanded"), "false");
          assert.ok(await noSideways(page), "no sideways scroll in 待辦");

          // Another tab: shown at once, marked, in the address; not moved yet, it says so in sight and leads to the old page's same place.
          await bar.getByRole("button", { name: "計畫", exact: true }).click();
          await notYet(floorOf(page), "計畫").waitFor();
          assert.equal(pathOf(page), "/app2#plan");
          assert.equal(await bar.locator('[aria-current="page"]').innerText().then((x: string) => x.trim()), "計畫");
          await floorOf(page).getByText("這一頁還沒搬到新畫面", { exact: true }).waitFor();
          const link = notYet(floorOf(page), "計畫").getByRole("link", { name: "開舊畫面的這一頁" }), box = (await link.boundingBox())!;
          assert.ok(box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, `in sight: ${JSON.stringify(box)}`);
          assert.ok(box.height >= 44, `a finger's height: ${box.height}`);
          assert.ok(await noSideways(page));
          // "Back" goes back a tab; loaded again, the tab is the one in the address.
          await page.goBack();
          await onFloor(page).waitFor();
          await page.goForward();
          await page.reload();
          await notYet(floorOf(page), "計畫").waitFor();

          // Light and dark: the system's, and the one the old page's setting keeps for this device (atrium-theme).
          const dark = await ground(page);
          await page.emulateMedia({ colorScheme: "light" });
          const light = await ground(page);
          assert.notEqual(light, dark, "the system's light theme is another ground");
          await page.evaluate(() => localStorage.setItem("atrium-theme", "dark"));
          await page.reload();
          await notYet(floorOf(page), "計畫").waitFor();
          assert.equal(await ground(page), dark, "the device's own choice holds against the system's");
          await page.evaluate(() => localStorage.removeItem("atrium-theme"));
          await page.emulateMedia({ colorScheme: "dark" });

          // The old page's same place.
          await notYet(floorOf(page), "計畫").getByRole("link", { name: "開舊畫面的這一頁" }).click();
          await page.waitForURL((u: URL) => u.pathname === "/app1");
          assert.equal(pathOf(page), "/app1#plan");
          await hasRead(page);
          assert.equal(await twoBar(page).count(), 0, "the old page");
          assert.equal(await (phone ? tabBar(page) : sideBar(page)).locator('[aria-current="page"]').innerText().then((x: string) => x.trim()), "計畫");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 without reports in MOVED (1440 and 390): 回報 says it is not moved yet and leads to /app1#reports; put back, the list is there again, the hub not started again", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ desk: true });
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          // place.js as the page gets it, the file untouched: the line that adds reports taken out while `without` holds.
          const LINE = 'MOVED.push("reports");';
          let without = true;
          await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
            if (!without) return route.continue();
            const r = await answerOf(route), text = await r.text();
            assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
            await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
          });
          const part = () => (phone ? floorOf(page) : rightOf(page));
          await go(page, `${o.url}/app2${phone ? "#reports" : ""}`);
          await hasRead(page);
          await notYet(part(), "回報").waitFor();
          await part().getByText("這一頁還沒搬到新畫面", { exact: true }).waitFor();
          assert.equal(await notYet(part(), "回報").getByRole("link", { name: "開舊畫面的這一頁" }).getAttribute("href"), "/app1#reports");
          assert.equal(await reportsOf(page).count(), 0);
          // Put back: loaded again, the list. The same hub all along.
          without = false;
          await page.reload();
          await hasRead(page);
          await reportsOf(part()).waitFor();
          await part().getByRole("button").filter({ hasText: "房東問續約" }).waitFor();
          assert.equal(await notYet(page, "回報").count(), 0);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app changed over to the new page is asked in the page; 回舊畫面 makes /app the old page again and goes to its same place; what cannot be done is said beside the buttons (1440 and 390)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        o.hub.updateSettings({ appPage: "old" });
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        let dialogs = 0;
        page.on("dialog", (d: any) => { dialogs++; void d.dismiss(); });
        try {
          await go(page, `${o.url}/app2#docs`);
          await hasRead(page);
          const bar = twoBar(page), change = bar.getByRole("button", { name: "把 /app 換成新畫面" }), ask = bar.getByRole("group", { name: "確認換成新畫面" });
          await bar.getByText("/app 現在開的是：舊畫面").waitFor();
          // Asked first, in the page: what is moved so far, and that the way back stays. 先不要 changes nothing.
          await change.click();
          await ask.waitFor();
          assert.match(await ask.innerText(), /其他分頁會請你開舊畫面的那一頁。換了以後，\/app 開的就是這個新畫面；隨時可以按「回舊畫面」換回來。/);
          const askBox = (await ask.boundingBox())!;
          assert.ok(askBox.x >= 0 && askBox.x + askBox.width <= width && askBox.y >= 0 && askBox.y + askBox.height <= height, `in sight: ${JSON.stringify(askBox)}`);
          assert.equal(o.hub.settings.appPage, undefined, "nothing changed by asking");
          await ask.getByRole("button", { name: "先不要" }).click();
          await ask.waitFor({ state: "detached" });
          assert.equal(o.hub.settings.appPage, undefined);
          await change.click();
          await ask.getByRole("button", { name: "確定換成新畫面" }).click();
          await bar.getByText("/app 現在開的是：新畫面").waitFor();
          assert.equal(o.hub.settings.appPage, "new");
          assert.equal(await change.count(), 0, "nothing left to change over");
          assert.ok(await noSideways(page));
          // /app is this page now, also loaded again.
          await go(page, `${o.url}/app#docs`);
          await hasRead(page);
          await twoBar(page).getByText("/app 現在開的是：新畫面").waitFor();
          await page.reload();
          await twoBar(page).getByText("/app 現在開的是：新畫面").waitFor();

          // 回舊畫面: the setting is the old page again, and the old page opens at the same place.
          await twoBar(page).getByRole("link", { name: "回舊畫面", exact: true }).click();
          await page.waitForURL((u: URL) => u.pathname === "/app1");
          assert.equal(pathOf(page), "/app1#docs");
          assert.equal(o.hub.settings.appPage, undefined, "the setting was put back");
          await hasRead(page);
          assert.equal(await (phone ? tabBar(page) : sideBar(page)).locator('[aria-current="page"]').innerText().then((x: string) => x.trim()), "文件");
          await go(page, `${o.url}/app`);
          await hasRead(page);
          assert.equal(await twoBar(page).count(), 0, "/app is the old page");
          assert.equal(dialogs, 0, "never the browser's own dialog");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }

        // A browser that is not signed in: the hub does not take the change; why, and what to do, beside the buttons, in sight.
        const out = await open(b, o, width, height, { phone, signedIn: false });
        try {
          await go(out.page, `${o.url}/app2#plan`);
          const bar = twoBar(out.page);
          // It does not know which page /app is, and says why (not "the old page"); what it cannot do is not offered.
          await bar.getByText("還沒登入，所以讀不到 /app 開的是哪個畫面。").waitFor();
          assert.equal(await bar.getByText(/現在開的是/).count(), 0);
          assert.equal(await bar.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
          assert.equal(await bar.getByRole("button", { name: "把 /app 換成新畫面" }).isDisabled(), true);
          // 回舊畫面 cannot put the setting back either: it says so, with what to do, and stays; the link beside it opens the old page, changing nothing.
          await bar.getByRole("link", { name: "回舊畫面", exact: true }).click();
          const why = bar.getByRole("alert");
          await why.waitFor();
          assert.match(await why.innerText(), /^這個瀏覽器還沒有登入，所以不能改 \/app 開哪個畫面。先開舊畫面，照畫面上的指示登入，再回來按一次。\s*只開舊畫面（不改 \/app）$/);
          const box = (await why.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `in sight: ${JSON.stringify(box)}`);
          assert.equal(o.hub.settings.appPage, undefined, "nothing changed");
          assert.ok(await noSideways(out.page));
          assert.equal(pathOf(out.page), "/app2#plan");
          await why.getByRole("link", { name: "只開舊畫面（不改 /app）" }).click();
          await out.page.waitForURL((u: URL) => u.pathname === "/app1");
          assert.equal(pathOf(out.page), "/app1#plan");
        } finally { await out.ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 when its program is slow or does not load: after a few seconds a link that needs no script leads to the old page, and failed is said only when it did; when one part breaks, that part alone says so (1440 and 390)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        // The module the page starts with is slow (it never comes here): the page says it is still loading and, after a few seconds,
        // offers the old page. It does not say failed: nothing has.
        const slow = await open(b, o, width, height, { phone });
        try {
          await slow.page.route(/\/web\/main\.js(\?|$)/, () => { /* never answered */ });
          await slow.page.goto(`${o.url}/app2#plan`, { waitUntil: "commit" });
          const link = slow.page.getByRole("link", { name: "開舊畫面", exact: true });
          await slow.page.getByRole("status").getByText("讀取中…").waitFor();
          assert.equal(await link.isVisible(), false, "not at once: the program has its time");
          await link.waitFor({ state: "visible", timeout: 15_000 });
          await slow.page.getByText("還在載入…").waitFor();
          assert.equal(await slow.page.getByText(/載入失敗/).isVisible(), false, "still loading is not failed");
          const box = (await link.boundingBox())!;
          assert.ok(box.height >= 44 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
        } finally { await slow.ctx.close(); }

        // The module the page starts with cannot be fetched: that is said at once, with the way to the old page.
        const lost = await open(b, o, width, height, { phone });
        try {
          await lost.page.route(/\/web\/main\.js(\?|$)/, (r: any) => r.abort());
          await go(lost.page, `${o.url}/app2#plan`);
          const link = lost.page.getByRole("link", { name: "開舊畫面", exact: true });
          await lost.page.getByText(/^載入失敗/).waitFor({ state: "visible", timeout: 3_000 });
          await link.waitFor({ state: "visible", timeout: 3_000 });
          const box = (await link.boundingBox())!;
          assert.ok(box.height >= 44 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
          assert.equal(await twoBar(lost.page).count(), 0, "nothing of the program is on the page");
          await link.click();
          await lost.page.waitForURL((u: URL) => u.pathname === "/app1");
          await hasRead(lost.page);
        } finally { await lost.ctx.close(); }

        // One part throws while it is drawn (計畫's, and only it): that part says so; the ways around and the other parts go on.
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          await page.route(/\/web\/not-yet\.js(\?|$)/, (r: any) => r.fulfill({ contentType: "text/javascript; charset=utf-8", body: `
            import { html } from "./lib.js";
            export function NotYet({ what }) { if (what === "計畫") throw new Error("這一塊壞了"); return html\`<div role="group" aria-label=\${what + "還沒搬到新畫面"}>\${what}</div>\`; }` }));
          await go(page, `${o.url}/app2`);
          await hasRead(page);
          const bar = phone ? tabBar(page) : sideBar(page);
          await onFloor(page).waitFor();
          await bar.getByRole("button", { name: "計畫", exact: true }).click();
          const broke = floorOf(page).getByRole("alert", { name: "計畫出錯" });
          await broke.waitFor();
          assert.match(await broke.innerText(), /^這一塊出錯\s*「計畫」畫不出來，其他部分不受影響。舊畫面的功能都還在。\s*這一塊壞了\s*回舊畫面\s*再試一次$/);
          assert.equal(await broke.getByRole("link", { name: "回舊畫面" }).getAttribute("href"), "/app1#plan");
          const box = (await broke.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `in sight: ${JSON.stringify(box)}`);
          // The rest of the page is as it was: the row above, the bar with the tab marked, and wide the other columns' parts.
          await twoBar(page).getByText("這是新畫面（改寫中）").waitFor();
          assert.equal(await bar.locator('[aria-current="page"]').innerText().then((x: string) => x.trim()), "計畫");
          if (!phone) {
            await reportsOf(rightOf(page)).waitFor();
            await rightOf(page).getByRole("region", { name: "要你決定" }).or(rightOf(page).getByText("沒有要你決定的事")).first().waitFor();
          }
          assert.ok(await noSideways(page));
          // And goes on working: another tab is drawn, and the broken one says so again when gone back to.
          await bar.getByRole("button", { name: "文件", exact: true }).click();
          await notYet(floorOf(page), "文件").waitFor();
          assert.equal(await floorOf(page).getByRole("alert").count(), 0);
          await bar.getByRole("button", { name: "計畫", exact: true }).click();
          await broke.waitFor();
          await broke.getByRole("link", { name: "回舊畫面" }).click();
          await page.waitForURL((u: URL) => u.pathname === "/app1");
          assert.equal(pathOf(page), "/app1#plan");
          // The one error of the page is the one thrown (React says it, and the page tells the hub's log).
          assert.ok(errors.length > 0 && errors.every((e) => /這一塊壞了/.test(e)), JSON.stringify(errors));
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2's 工作中 beside the old page's at the same time (1440 and 390): the same people, states, faces and clocks; it follows the hub with no reload, a selection kept; a person pressed opens their conversation", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Mio", office: shop.id, cwd: o.shop });
    // Where it is wide a person's panel opens at their live terminal: Mio has one the office can show.
    withTerminals(o);
    const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
    let n = 0;
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          // Both pages are told the same of the hub: what it says, and (so that a clock runs) that Sora has been at work for 65 seconds.
          const since = Date.now() - 65_000;
          await ctx.route(/\/api\/state(\?|$)/, async (r: any) => {
            const res = await answerOf(r), state = await res.json();
            const e = state.employees.find((x: any) => x.id === sora.id);
            Object.assign(e, { status: "working", currentTaskId: "tx" });
            state.tasks.push({ id: "tx", title: "盤點庫存", status: "running", assigneeId: sora.id, officeId: shop.id, createdAt: since, updatedAt: since });
            await r.fulfill({ response: res, json: state });
          });
          const old = await ctx.newPage();
          await go(old, `${o.url}/app1#board`);
          await go(page, `${o.url}/app2#board`);
          await hasRead(old); await hasRead(page);
          /** Everyone on a page's floor: what their face says of their state, and all their card says (the clock's digits apart: the two pages are not read in the same second). */
          const people = async (p: any) => {
            const out = [];
            for (const one of await floorOf(p).getByRole("button").filter({ has: p.getByRole("img") }).all()) out.push({ state: await one.getByRole("img").getAttribute("aria-label"), says: (await one.innerText()).replace(/\d+:\d\d/, "m:ss").replace(/\s+/g, " ").trim(), face: await one.getByRole("img").locator("img") /* the picture in the face has no name of its own (the face says the state): found as the image it is */.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), badge: await one.getByRole("img").innerText() });
            return out;
          };
          await floorOf(page).getByRole("button", { name: /Sora/ }).waitFor();
          const [was, now] = [await people(old), await people(page)];
          // The same people, faces and badges as the old page. How a state is said is this page's own since "states" (test/web-states.test.ts): a sign and a word, and the glossary's words for the board's.
          // Put back in the old page's words, each person reads on this page as on the old one, to the letter: the state the face says, all the card says, the face, the badge.
          const asOld = (x: string) => x.replace(/ 負責人( |$)/, " lead$1").replace(/ – 待命/g, " 待命").replace("◠ 工作中 m:ss 盤點庫存", "m:ss › 盤點庫存");
          const likeOld = (all: typeof now) => all.map((x) => ({ ...x, says: asOld(x.says) }));
          assert.notDeepEqual(now, was);
          assert.deepEqual(likeOld(now), was, "the same people as the old page");
          assert.deepEqual(was.find((x) => x.says.includes("Mio")), { state: "待命", says: "C Mio lead 待命", face: true, badge: "C" }, "the old page is as it was");
          assert.ok(now.length >= 2 && now.every((x) => x.face), JSON.stringify(now));
          assert.deepEqual(now.find((x) => x.says.includes("Sora")), { state: "工作中", says: "C Sora 開發 · 臨時 ◠ 工作中 m:ss 盤點庫存", face: true, badge: "C" });
          assert.deepEqual(now.find((x) => x.says.includes("Mio")), { state: "待命", says: "C Mio 負責人 – 待命", face: true, badge: "C" });
          // The rest of the floor too: the rooms, their names and what they say (and wide, the title with how many work and the platforms).
          const floorText = (p: any) => floorOf(p).innerText().then((x: string) => x.replace(/\d+:\d\d/g, "m:ss").replace(/\s+/g, " ").trim());
          // The rest is the old page's to the letter: with this page's own words for the people put back to the old page's, the two floors read the same.
          assert.notEqual(await floorText(page), await floorText(old));
          assert.equal(asOld(await floorText(page)), await floorText(old));
          if (!phone) assert.match(await floorText(page), /^工作中 LIVE 1 運作 1 等你 C ?Claude Code G ?Antigravity π ?Pi /);
          // A phone has no title on the floor: how many work and how many things wait are beside the page's name at the top, as on the old page.
          // (That row has no name or role of its own on either page: it is found as what holds the page's name.)
          const top = (p: any) => p.getByRole("heading", { name: "Atrium", level: 1, includeHidden: true }).locator("xpath=..").innerText().then((x: string) => x.replace(/\s+/g, " ").trim());
          if (phone) assert.deepEqual([await top(page), await top(old)], ["Atrium 1 運作 1 等你", "Atrium 1 運作 1 等你"]);
          assert.ok(await noSideways(page), "no sideways scroll");

          // The clock goes on by itself: a later time, with nothing read from the hub in between.
          const clock = floorOf(page).getByRole("button", { name: /Sora/ }).getByText(/^\d+:\d\d$/), first = await clock.innerText();
          assert.match(first, /^1:\d\d$/);
          await floorOf(page).getByRole("button", { name: /Sora/ }).getByText(/^\d+:\d\d$/).filter({ hasNotText: first }).waitFor();
          const secs = (x: string) => Number(x.split(":")[0]) * 60 + Number(x.split(":")[1]);
          assert.ok(secs(await clock.innerText()) > secs(first), "later");

          // The hub changes (someone is hired): the floor follows with no reload. Mio's card is the very one it was, the text selected in it still selected, the floor not scrolled.
          const mio = floorOf(page).getByRole("button", { name: /Mio/ }), mioName = mio.getByText("Mio", { exact: true });
          await mio.evaluate((row: Element) => { Object.assign(window, { __row: row, __here: true }); });
          const mark = await mioName.evaluate((name: Element) => {
            const r = document.createRange(); r.selectNodeContents(name);
            getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
            Object.assign(window, { __name: name.firstChild });
            return getSelection()!.toString();
          });
          assert.equal(mark, "Mio");
          const name = `Nova${++n}`;
          await o.hub.hire({ platform: "claude", role: "worker", name, office: shop.id, cwd: o.shop });
          // At once, because the hub said it changed: the page asks on its own only every 30 seconds while that line is open, so a
          // page that no longer listens would show the new card too, half a minute late. A few seconds is all it gets here.
          await floorOf(page).getByRole("button", { name: new RegExp(name) }).waitFor({ timeout: 5_000 });
          const after = { here: await page.evaluate(() => (window as any).__here === true), sameRow: await mio.evaluate((row: Element) => row === (window as any).__row), sameText: await mioName.evaluate((e: Element) => e.firstChild === (window as any).__name), selected: await page.evaluate(() => getSelection()!.toString()) };
          assert.deepEqual(after, { here: true, sameRow: true, sameText: true, selected: "Mio" });
          // And the old page, loaded again, says the same of the new state.
          await old.reload(); await hasRead(old);
          await floorOf(old).getByRole("button", { name: new RegExp(name) }).waitFor();
          assert.deepEqual(likeOld(await people(page)), await people(old));
          assert.equal((await people(page)).length, now.length + 1);

          // A person pressed: their conversation (test/e2e-talk.test.ts), and under it, in sight, the button that speaks to them (test/e2e-say.test.ts); closed, the floor is as it was.
          await floorOf(page).getByRole("button", { name: /Mio/ }).click();
          await toTalk(page);
          const panel = focusOf(page);
          await panel.getByRole("log", { name: "Mio 的對話" }).waitFor();
          const link = panel.getByRole("button", { name: "說", exact: true });
          await panel.getByRole("textbox", { name: "對 Mio 說…" }).waitFor();
          await page.waitForFunction((e: Element) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }, await link.elementHandle());
          assert.ok(await noSideways(page));
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await panel.getByRole("log", { name: "Mio 的對話" }).waitFor({ state: "detached" });
          await floorOf(page).getByRole("button", { name: /Mio/ }).click({ trial: true });
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2's 工作中, a person's state (1440 and 390): five states each said by a sign and a word, the face named by the word; no \"lead\", no \"檢查 #\" and no English title of the office's on the page", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!, hire = (name: string, role = "worker") => o.hub.hire({ platform: "claude", role: role as never, name, office: shop.id, cwd: o.shop });
    const lena = await hire("Lena", "manager"), wim = await hire("Wim"), kai = await hire("Kai"), mika = await hire("Mika"), erin = await hire("Erin"), otto = await hire("Otto"), vera = await hire("Vera"), hugo = await hire("Hugo");
    await hire("Ida"); // free, and stays so
    o.hub.askManager(lena.id, "要不要換供應商？");
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          // What the hub says, with each of them put in a state of their own: the hub's words for it, as its own tests make them.
          const at = Date.now();
          await ctx.route(/\/api\/state(\?|$)/, async (r: any) => {
            const res = await answerOf(r), state = await res.json(), set = (id: string, more: object) => Object.assign(state.employees.find((x: any) => x.id === id), more);
            set(lena.id, { status: "working", currentTaskId: "t-lena" }); set(wim.id, { status: "working", currentTaskId: "t-wim" }); set(kai.id, { status: "working", currentTaskId: "t-kai" });
            set(mika.id, { status: "waiting", currentTaskId: "t-mika" }); set(erin.id, { status: "error" }); set(otto.id, { status: "offline" }); set(vera.id, { status: "idle", currentTaskId: "t-vera" });
            const task = (id: string, title: string, who: string, more: object = {}) => ({ id, title, status: "running", assigneeId: who, officeId: shop.id, createdAt: at - 65_000, updatedAt: at - 65_000, ...more });
            state.tasks.push(task("t-lena", "Plan finished: 看一下庫存", lena.id), task("t-wim", "Message from Lena", wim.id), task("t-kai", "看一遍盤點腳本", kai.id, { planId: "p-x", itemId: "i2" }), task("t-mika", "Question from Kai", mika.id), task("t-vera", "寫週報", vera.id));
            state.plans.push({ id: "p-x", officeId: shop.id, title: "每週盤點", status: "running", updatedAt: at, items: [{ id: "i1", to: "Wim", kind: "work", status: "done" }, { id: "i2", to: "Kai", kind: "check", status: "running", taskId: "t-kai" }] });
            await r.fulfill({ response: res, json: state });
          });
          await ctx.route(/\/api\/needs(\?|$)/, async (r: any) => {
            const res = await answerOf(r), body = await res.json();
            body.needs.push({ id: `waiting:${mika.id}:${at - 65_000}`, kind: "waiting", title: "Mika 在等你選", text: "要執行 npm test 嗎？", options: ["Yes", "No"], office: "Shop", since: at - 65_000 },
              { id: `held:${hugo.id}:t9:office`, kind: "held", title: "Hugo 的工作沒有開始", text: "Atrium：Hugo 的工作已經排隊，因為同時進行的工作到了上限（整個 office 同時最多 6 個）。", options: [], office: "Shop" });
            await r.fulfill({ response: res, json: body });
          });
          await go(page, `${o.url}/app2#board`);
          await hasRead(page);
          await floorOf(page).getByRole("button", { name: /Hugo/ }).waitFor();
          const said: Record<string, { face: string | null; says: string }> = {};
          for (const one of await floorOf(page).getByRole("button").filter({ has: page.getByRole("img") }).all()) {
            const says = (await one.innerText()).replace(/\d+:\d\d/, "m:ss").replace(/\s+/g, " ").trim().replace(/^C /, "");
            said[says.split(" ")[0]] = { face: await one.getByRole("img").getAttribute("aria-label"), says };
          }
          assert.deepEqual(said, {
            Lena: { face: "工作中", says: "Lena 負責人 ◠ 工作中 m:ss 計畫做完了：看一下庫存" },
            Mika: { face: "等你", says: "Mika 開發 · 臨時 ? 等你 m:ss Mika 等你選：要執行 npm test 嗎？" },
            Erin: { face: "出問題", says: "Erin ! 出問題 終端機出錯停住了。點開看對話，或到舊畫面重新啟動。" },
            Hugo: { face: "出問題", says: "Hugo ! 出問題 Hugo 的工作還沒開始：同時最多 6 位在工作" },
            Kai: { face: "工作中", says: "Kai 驗收 #2 ◠ 工作中 m:ss 看一遍盤點腳本" },
            Wim: { face: "工作中", says: "Wim 開發 · 臨時 ◠ 工作中 m:ss Lena 的訊息" },
            Vera: { face: "工作中", says: "Vera 開發 · 臨時 ◠ 工作中 m:ss 辦公室驗證中：驗證、整合交出的工作" },
            Ida: { face: "待命", says: "Ida – 待命" },
            Otto: { face: "離線", says: "Otto × 離線" },
          });
          // The whole of 工作中, and (wide) what is beside it: nothing of the board's own words, no English title of the office's.
          const floor = await floorOf(page).innerText();
          for (const text of [floor, phone ? "" : await page.locator("body").innerText()]) {
            assert.doesNotMatch(text, /\blead\b/i);
            assert.doesNotMatch(text, /檢查 #|測試中/);
            // No title of the office's own is left in English: how each begins is read out of the office's source (test/office-titles.ts).
            assert.ok(STARTS.length >= 15, STARTS.join(" | "));
            assert.doesNotMatch(text, new RegExp(`(^|[\\s›])(${STARTS.join("|")})(?![A-Za-z])`, "m"));
          }
          // The sign is for the eye: each state's is another character, and it is not read out (the word is).
          const signs = await floorOf(page).locator(".st-sign").evaluateAll((all: Element[]) => all.map((e) => [e.textContent, e.getAttribute("aria-hidden"), getComputedStyle(e).animationName]));
          assert.deepEqual([...new Set(signs.map((s) => s[0]))].sort(), ["!", "?", "×", "–", "◠"].sort());
          assert.ok(signs.every((s) => s[1] === "true"));
          // 工作中's sign turns, and no other does.
          assert.ok(signs.every((s) => (s[0] === "◠") === (s[2] !== "none")), JSON.stringify(signs));
          // The line under a name does not push the page sideways, however long the card's title.
          assert.ok(await noSideways(page), "no sideways scroll");
          // Loaded again: the same.
          await page.reload(); await hasRead(page);
          await floorOf(page).getByRole("button", { name: /Hugo/ }).getByText("出問題").waitFor();
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});
