// The reports on /app2 ("reports" in MOVED of src/hub/web/place.js), in a real browser against a real hub (fake
// agents, throwaway data: test/e2e.ts): a routine's run that ended is a line of the list, in the right column wide and
// under 回報 on a phone, and is still there once the page is loaded again; words that are hard to keep are shown as
// written and make nothing of the page. What the two pages share (a line's clock, a face's state) is
// test/e2e-needs.test.ts's; the part taken out of MOVED is test/e2e-app2.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { office, browser, go, signIn, until, soon, hasRead, readsAgain, frames, passes, floorOf, focusOf, rightOf, tabBar, reportsOf, noSideways } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";

const AT = "/app2";
/** Where pictures of the page are put, when asked for (a folder that is there): nothing is written otherwise. */
const SHOTS = process.env.ATRIUM_E2E_SHOTS;
/** The words that are hard to keep: several lines with an empty one and no line end, brackets of both kinds, and a long run with no space. */
const LINES = "第一行\n第二行\n\n第四行\n第五行\n第六行\n第七行\n第八行沒有換行";
const SQUARE = "[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]";
const ANGLE = "<b>粗體</b> 和 <img src=x>，還有 a < b > c";
const LONG = "長".repeat(2000);
/** Tags are short (the hub keeps 16 characters of one). */
const TAGS = ["<b>標籤</b>", "[x](y)"];

const here = (t: any) => {
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`回報的這些測試只看新畫面（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 有自己的`);
  if (!MOVED.includes("reports")) return void t.skip("回報還沒搬到新畫面（src/hub/web/place.js 的 MOVED 沒有 reports）");
  return true;
};
async function open(b: any, o: { url: string }, width: number, height: number, phone: boolean) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  await signIn(page, o);
  await go(page, `${o.url}${AT}${phone ? "#reports" : ""}`);
  await hasRead(page);
  return { ctx, page, errors };
}
/** The list: in the right column wide, in the tab's own column on a phone. */
const listOf = (page: any, phone: boolean) => reportsOf(phone ? floorOf(page) : rightOf(page));
/** A line of the list by words it holds. */
const line = (page: any, phone: boolean, words: string) => listOf(page, phone).getByRole("button").filter({ hasText: words });

test("/app2: a routine's run that ended is a line of 回報 (the right column at 1440, the tab at 390), still there once loaded again; the awkward words as written, no element of theirs, nothing sideways, no error", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: shop.id, cwd: o.shop }), agent = o.adapters.at(-1)! as any;
    let n = 0;
    /** A routine of Nadia's office runs now and ends with these words (and what goes on its card). */
    const runs = async (text: string, card: object = {}) => {
      const rt = o.hub.saveRoutine({ name: `巡檢${++n}`, text: "巡檢系統", at: "09:00", office: shop.id });
      o.hub.runRoutines(new Date(), rt.id);
      await until(() => o.hub.snapshot().employees.find((e) => e.id === lead.id)!.currentTaskId, "the routine was given to Nadia");
      const id = o.hub.snapshot().employees.find((e) => e.id === lead.id)!.currentTaskId;
      o.hub.answerUser(lead.id, text, false, card);
      agent.finish();
      await until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", "the run is over");
    };
    /** Every awkward word is in the list to the letter, and none of them made an element. */
    const asWritten = async (page: any, phone: boolean) => {
      const asks = line(page, phone, "[[雙層]]"), long = line(page, phone, "第八行沒有換行");
      assert.equal(await asks.count(), 1);
      assert.equal(await long.count(), 1);
      const said = await asks.textContent();
      assert.ok(said.includes(SQUARE), "the square brackets, in the run's own sentence");
      assert.ok(said.includes(`要你做：${ANGLE}`), "the angle brackets, in what it asks");
      for (const tag of TAGS) assert.ok(said.includes(`#${tag}`), tag);
      // Its text (no sentence of its own): every character, the line ends too.
      assert.ok((await long.textContent()).includes(`${LINES}\n${LONG}`), "eight lines and the long run");
      // Nothing of them became markup: no bold, no link, and the only pictures are the faces, one a line.
      const list = listOf(page, phone), lines = await list.getByRole("button").filter({ has: page.getByRole("img") }).count();
      assert.deepEqual([await list.locator("b, a, script").count(), await list.locator("img").count()], [0, lines]);
      assert.equal(await list.locator('img:not([src^="blob:"])').count(), 0);
      // The one that asks something stands in 待回覆, with its button.
      const owed = list.getByRole("region", { name: "待回覆" });
      assert.equal(await owed.getByRole("button").filter({ hasText: "[[雙層]]" }).count(), 1);
      assert.equal(await owed.getByRole("button", { name: "✓ 標示已回覆", exact: true }).count(), 2, "the one the office began with, and this one");
      // The long run wraps where it stands: the line is no wider than its column, and the page does not slide sideways.
      const col = (await list.boundingBox())!, box = (await long.boundingBox())!;
      assert.ok(box.x >= col.x - 1 && box.x + box.width <= col.x + col.width + 1, `${JSON.stringify(box)} in ${JSON.stringify(col)}`);
      assert.ok(await noSideways(page), "nothing slides sideways");
    };

    // 1440: the list is in the right column from the start; a run that ends comes into it with no reload.
    const desk = await open(b, o, 1440, 900, false);
    try {
      await line(desk.page, false, "房東問續約").waitFor();
      await runs(LINES, { summary: SQUARE, needs: ANGLE, tags: TAGS });
      await line(desk.page, false, "[[雙層]]").waitFor({ timeout: 15_000 });
      await runs(`${LINES}\n${LONG}`);
      await line(desk.page, false, "第八行沒有換行").waitFor({ timeout: 15_000 });
      await asWritten(desk.page, false);
      // Newest first among the ones that ask nothing; who said it and where.
      assert.match((await line(desk.page, false, "第八行沒有換行").textContent())!, /^Nadia/);
      if (SHOTS) await desk.page.screenshot({ path: join(SHOTS, "f4-reports-1440.png") });
      await desk.page.reload();
      await hasRead(desk.page);
      await line(desk.page, false, "[[雙層]]").waitFor();
      await asWritten(desk.page, false);
      assert.deepEqual(desk.errors, []);
    } finally { await desk.ctx.close(); }

    // 390: the same list under 回報; a run that ends comes into it there too.
    const mob = await open(b, o, 390, 844, true);
    try {
      await line(mob.page, true, "房東問續約").waitFor();
      await asWritten(mob.page, true);
      await runs("今天沒有新訂單。", { summary: "手機上看到的這一則" });
      await line(mob.page, true, "手機上看到的這一則").waitFor({ timeout: 15_000 });
      if (SHOTS) await mob.page.screenshot({ path: join(SHOTS, "f4-reports-390.png") });
      await mob.page.reload();
      await hasRead(mob.page);
      await line(mob.page, true, "手機上看到的這一則").waitFor();
      await asWritten(mob.page, true);
      // What can be pressed is a finger high.
      for (const l of [line(mob.page, true, "手機上看到的這一則"), listOf(mob.page, true).getByRole("button", { name: "✓ 標示已回覆", exact: true }).first()]) assert.ok((await l.boundingBox())!.height >= 44);
      assert.deepEqual(mob.errors, []);
    } finally { await mob.ctx.close(); }
  } finally { await o.close(); }
});

// ---- what is pressed on the list: 全部已讀, 更早的回報, ✓ 標示已回覆 ----

/** An office with Nadia leading Shop, and a way to have a routine of hers run and end. The office begins with one report: Yusuf's, which asks something (r1) and counts as read (it ended before the office started). */
async function start() {
  const o = await office({ noKai: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: shop.id, cwd: o.shop }), agent = o.adapters.at(-1)! as any;
  let n = 0;
  /** Runs now and ends with these words (and what goes on its card); answers the run's id, which is its report's. */
  const runs = async (text: string, card: object = {}, during: (leadId: string) => unknown = () => {}) => {
    const rt = o.hub.saveRoutine({ name: `巡檢${++n}`, text: "巡檢系統", at: "09:00", office: shop.id });
    o.hub.runRoutines(new Date(), rt.id);
    await until(() => o.hub.snapshot().employees.find((e) => e.id === lead.id)!.currentTaskId, "the routine was given to Nadia");
    const id = o.hub.snapshot().employees.find((e) => e.id === lead.id)!.currentTaskId!;
    await during(lead.id);
    o.hub.answerUser(lead.id, text, false, card);
    agent.finish();
    await until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", "the run is over");
    return id;
  };
  return { o, runs, shop };
}
/** What the page sends to mark something read (POST /api/read), as it is sent: kept in the order sent. */
function marks(page: any) {
  const sent: string[][] = [];
  page.on("request", (q: any) => { if (q.method() === "POST" && new URL(q.url()).pathname === "/api/read") sent.push(JSON.parse(q.postData() || "{}").ids); });
  return sent;
}
const WIDTHS = [[1440, 900, false], [390, 844, true]] as const;
const unreadDots = (page: any, phone: boolean) => listOf(page, phone).getByRole("img", { name: "未讀", exact: true });
const allRead = (page: any, phone: boolean) => listOf(page, phone).getByRole("button", { name: "全部已讀", exact: true });
/** The lines of the list, in the order drawn: each report's id and time. */
const linesOf = (page: any, phone: boolean) => listOf(page, phone).locator("button[data-id]").evaluateAll((all: HTMLElement[]) => all.map((b) => ({ id: b.dataset.id!, at: Number(b.querySelector<HTMLElement>("[data-at]")!.dataset.at) })));

test("/app2 全部已讀 (1440 and 390): three not read say 3 新; the line to the office cut, the number comes back and why is said in Chinese; pressed again it is taken, once: no number, no button, no dot, the same once loaded again, and the office has the three as read", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of WIDTHS) {
    await t.test(`${width}×${height}`, async () => {
      const { o, runs } = await start();
      try {
        const ids = [await runs("第一則的內文", { summary: "第一則" }), await runs("第二則的內文", { summary: "第二則" }), await runs("第三則的內文", { summary: "第三則" })];
        const { ctx, page, errors } = await open(b, o, width, height, phone);
        try {
          const sent = marks(page), list = listOf(page, phone), head = list.getByText("3 新", { exact: true });
          await head.waitFor();
          assert.equal(await unreadDots(page, phone).count(), 3);
          assert.ok((await allRead(page, phone).boundingBox())!.height >= 44);

          // The line to the office is cut: as it was before the press, and why beside the button.
          await page.route("**/api/read", (route: any) => route.abort());
          await allRead(page, phone).click();
          const why = list.getByRole("alert");
          await why.waitFor();
          assert.equal(await why.innerText(), "連不到 Atrium，沒有標成已讀。連上後再按一次。");
          await head.waitFor();
          assert.equal(await unreadDots(page, phone).count(), 3, "not read after all");
          assert.equal(await allRead(page, phone).isEnabled(), true, "can be pressed again");
          assert.equal(sent.length, 1, "sent once, and not again by itself");
          assert.ok(!ids.some((id) => o.hub.read.includes(id)), "the office has none of them as read");

          // The line is back: pressed again, it is taken.
          await page.unroute("**/api/read");
          await allRead(page, phone).click();
          await head.waitFor({ state: "detached" });
          assert.equal(await list.getByText(/^\d+ 新$/).count(), 0);
          assert.equal(await allRead(page, phone).count(), 0);
          assert.equal(await unreadDots(page, phone).count(), 0);
          assert.equal(await why.count(), 0, "why it was not done is said no longer");
          assert.equal(sent.length, 2, "one request a press");
          assert.deepEqual([...sent[1]].sort(), [...ids].sort());
          assert.deepEqual([...sent[0]].sort(), [...ids].sort());
          for (const id of ids) assert.ok(o.hub.read.includes(id), `the office has ${id} as read`);
          assert.deepEqual((o.store.get("read") as string[]).filter((x) => ids.includes(x)).sort(), [...ids].sort(), "and keeps it");
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `f5-allread-${width}.png`) });

          await page.reload();
          await hasRead(page);
          await line(page, phone, "第三則").waitFor();
          assert.deepEqual([await list.getByText(/^\d+ 新$/).count(), await allRead(page, phone).count(), await unreadDots(page, phone).count()], [0, 0, 0], "the same once loaded again");
          // Read is not answered: Yusuf's still waits.
          assert.equal(await list.getByRole("region", { name: "待回覆" }).getByRole("button", { name: "✓ 標示已回覆", exact: true }).count(), 1);
          assert.equal(sent.length, 2);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      } finally { await o.close(); }
    });
  }
});

test("/app2 更早的回報 (1440 and 390): of 35 reports the newest 30 are shown, with the button; pressed, all 35 and no button; newest first, none twice", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  const { o, runs } = await start();
  try {
    // 34 runs and the one the office began with. A moment between two: reports are told apart, and paged, by when they ended.
    for (let i = 1; i <= 34; i++) { await runs(`第 ${i} 次巡檢的內文`, { summary: `第 ${i} 次巡檢` }); await new Promise((r) => setTimeout(r, 3)); }
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, phone);
        try {
          const asked: string[] = [];
          page.on("request", (q: any) => { const u = new URL(q.url()); if (u.pathname === "/api/reports" && u.searchParams.has("before")) asked.push(u.search); });
          const more = listOf(page, phone).getByRole("button", { name: "更早的回報", exact: true });
          await more.waitFor();
          const first = await linesOf(page, phone);
          assert.equal(first.length, 30);
          assert.ok((await more.boundingBox())!.height >= 44);
          await more.click();
          await more.waitFor({ state: "detached" });
          const all = await linesOf(page, phone);
          assert.equal(all.length, 35);
          assert.equal(new Set(all.map((l) => l.id)).size, 35, "none twice");
          assert.ok(all.some((l) => l.id === "r1"), "the oldest one is there now");
          // Yusuf's asks something and stands first, in 待回覆; after it, newest first.
          const rest = all.filter((l) => l.id !== "r1");
          assert.deepEqual(rest.map((l) => l.at), rest.map((l) => l.at).sort((x, y) => y - x), "newest first");
          assert.deepEqual(asked, [`?limit=30&before=${first.at(-1)!.at}`], "asked once, for what is before the last one shown");
          assert.equal(await line(page, phone, "第 1 次巡檢").filter({ hasNotText: /第 1\d 次/ }).count(), 1);
          if (SHOTS) { await more.or(line(page, phone, "第 1 次巡檢").first()).first().scrollIntoViewIfNeeded().catch(() => {}); await page.screenshot({ path: join(SHOTS, `f5-earlier-${width}.png`) }); }
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 ✓ 標示已回覆 (1440 and 390): pressed twice it is sent once; the report leaves 待回覆 and stays in the list, the same once loaded again; the office keeps did:<id>; a phone's tab says no number once the office is read again", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of WIDTHS) {
    await t.test(`${width}×${height}`, async () => {
      const { o } = await start();
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
      try {
        const page = await ctx.newPage(), errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        await page.clock.install(); // the page's timers are moved on by the test: the office is read again when the test says so
        await signIn(page, o);
        await go(page, `${o.url}${AT}${phone ? "#reports" : ""}`);
        await hasRead(page);
        const sent = marks(page), list = listOf(page, phone), owed = list.getByRole("region", { name: "待回覆" }), done = owed.getByRole("button", { name: "✓ 標示已回覆", exact: true });
        const tab = tabBar(page).getByRole("button", { name: /^回報/ }), tabSays = () => tab.innerText().then((x: string) => x.replace(/\s+/g, ""));
        await done.waitFor();
        assert.equal(await owed.getByRole("button").filter({ hasText: "房東問續約" }).count(), 1);
        if (phone) assert.equal(await tabSays(), "回報1", "one waits for an answer");
        // The office takes a moment to answer: the second press comes while the first is on its way.
        await page.route("**/api/read", async (route: any) => { await new Promise((r) => setTimeout(r, 300)); await route.continue(); });
        await done.dblclick();
        await owed.waitFor({ state: "detached" });
        assert.deepEqual(sent, [["did:r1", "r1"]], "sent once");
        // It is among the others now, read, and asks nothing more in its line.
        const mine = line(page, phone, "房東問續約");
        assert.equal(await mine.count(), 1);
        assert.doesNotMatch((await mine.textContent())!, /要你做/);
        assert.equal(await unreadDots(page, phone).count(), 0);
        assert.ok(o.hub.read.includes("did:r1"));
        assert.ok(JSON.stringify(o.store.get("read") ?? []).includes("did:r1"), "kept by the office");
        // The tab's number is the office's own count: the page reads the reports again once the office took the mark, with no wait
        // (the page's timers stand still here). It still holds after the reading the page does by itself every half a minute.
        if (phone) {
          await soon(async () => (await tabSays()) === "回報", async () => `at once, the tab says ${await tabSays()}`);
          await page.clock.runFor(31_000);
          await soon(async () => (await tabSays()) === "回報", async () => `the tab says ${await tabSays()}`);
        }
        await page.reload();
        await hasRead(page);
        await line(page, phone, "房東問續約").waitFor();
        assert.equal(await list.getByRole("region", { name: "待回覆" }).count(), 0, "not owed once loaded again");
        if (phone) assert.equal(await tabSays(), "回報");
        assert.equal(sent.length, 1);
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); await o.close(); }
    });
  }
});

// ---- one report, opened (report.js) ----

/** The report that is opened: its head and what it holds, in the column a person's panel opens in. */
const openedOf = (page: any) => focusOf(page).getByRole("group", { name: "回報內容", exact: true });
const closeBtn = (page: any) => focusOf(page).getByRole("button", { name: "關閉", exact: true });
const LINK = "https://example.com/a?b=1";

test("/app2 a report opened (1440 and 390): its text as written and the list's line read; Esc gives the keys back to the line, and wide the front desk with what was half written; 待回覆 marked answered and back; what went wrong in three sentences; 找他; a document's card", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of WIDTHS) {
    await t.test(`${width}×${height}`, async () => {
      const { o, runs } = await start();
      try {
        // An office with nobody to lead it: its routine is given to no one, which is a report of what went wrong.
        mkdirSync(join(o.shop, "..", "lab", ".git"), { recursive: true });
        const lab = o.hub.saveOffice({ name: "Lab", projects: ["lab"] }) as any;
        const labId = lab?.id ?? o.hub.offices.find((x) => x.name === "Lab")!.id;
        o.hub.runRoutines(new Date(), o.hub.saveRoutine({ name: "沒人接", text: "看一下", at: "09:00", office: labId }).id);
        const DOC = "巡檢 [紀錄].html";
        const withDoc = await runs("紀錄寫在文件裡", { summary: "帶文件的這一則" }, (leadId) => {
          mkdirSync(join(o.dir, "docs", "Shop"), { recursive: true });
          writeFileSync(join(o.dir, "docs", "Shop", DOC), "<title>巡檢紀錄</title><p>紀錄的內文</p>");
          o.hub.shareDoc(leadId, join(o.dir, "docs", "Shop", DOC));
        });
        const asks = await runs("客人來信的內文", { summary: "要你回的這一則", needs: ANGLE });
        const TEXT = `${ANGLE}\n\n${SQUARE}\n\n${LINES}\n\n${LONG}\n\n看[說明](${LINK})`;
        const unread = await runs(TEXT, { summary: "未讀的這一則" });
        const { ctx, page, errors } = await open(b, o, width, height, phone);
        try {
          const sent = marks(page), list = listOf(page, phone), row = (words: string) => line(page, phone, words);
          const news = () => list.getByText(/^\d+ 新$/).innerText().then((x: string) => Number(x.split(" ")[0]));
          const press = (l: any) => (phone ? l.tap() : l.click());
          /** A line of the list pressed. On a phone an opened report lies over the list: it is closed first, as a person would. */
          const openRow = async (words: string) => { if (phone && await closeBtn(page).count()) { await press(closeBtn(page)); await openedOf(page).waitFor({ state: "detached" }); } await press(row(words)); };
          await row("未讀的這一則").waitFor();
          const before = await news(), dots = await unreadDots(page, phone).count();
          assert.ok(before >= 3 && dots === before, `${before} not read, ${dots} dots`);
          // Wide, something is half written in the front desk's box before a report takes the middle.
          const box = page.getByRole("textbox", { name: "交辦", exact: true });
          if (!phone) await box.fill("打到一半的字");

          // 1. A report not read, opened: its text, and it is read.
          assert.equal(await openedOf(page).count(), 0);
          await openRow("未讀的這一則");
          const body = openedOf(page);
          await body.waitFor();
          assert.equal(await row("未讀的這一則").getAttribute("aria-current"), "true");
          await soon(async () => (await news()) === before - 1, "one fewer not read");
          assert.equal(await row("未讀的這一則").getByRole("img", { name: "未讀", exact: true }).count(), 0);
          assert.equal(await unreadDots(page, phone).count(), before - 1);
          assert.deepEqual(sent, [[unread]], "told to the office once");
          await until(() => o.hub.read.includes(unread), "the office has it as read");
          // Who said it: Nadia, a routine's run, of Shop; she is on the floor, so 找他 is there.
          const head = focusOf(page).locator(".report-open");
          assert.match((await head.innerText()).replace(/\s+/g, " "), /^Nadia 例行工作 \d+m 找他 關閉 Shop \d{4}\/\d{1,2}\/\d{1,2} \d\d:\d\d:\d\d$/);
          // The awkward words, as written: every character there, nothing of them an element, one link (the address that begins with http).
          const words = (await body.textContent())!;
          for (const s of [ANGLE, SQUARE, LONG, ...LINES.split("\n").filter(Boolean)]) assert.ok(words.includes(s), s.slice(0, 16));
          assert.equal(await body.locator("b, img, script").count(), 0);
          assert.deepEqual(await body.locator("a").evaluateAll((all: HTMLAnchorElement[]) => all.map((a) => [a.getAttribute("href"), a.target, a.rel, a.textContent])), [[LINK, "_blank", "noopener noreferrer", "說明"]]);
          assert.ok(await body.evaluate((e: Element) => e.scrollWidth <= e.clientWidth), "the long run wraps inside it");
          assert.ok(await noSideways(page), "nothing slides sideways");
          if (!phone) assert.equal(await box.count(), 0, "the front desk gave the middle up");
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `f6-open-${width}.png`) });

          // Esc: closed, and the keys are on the line it was opened from. Wide, the front desk is back with what was half written.
          await page.keyboard.press("Escape");
          await body.waitFor({ state: "detached" });
          await soon(() => page.evaluate((id: string) => (document.activeElement as HTMLElement | null)?.dataset?.id === id && document.activeElement!.matches(".reports button"), unread), "the keys are on its line");
          if (!phone) { await page.getByRole("group", { name: "和前台的對話", exact: true }).waitFor(); assert.equal(await box.inputValue(), "打到一半的字"); }
          await page.reload();
          await hasRead(page);
          await row("未讀的這一則").waitFor();
          assert.equal(await row("未讀的這一則").getByRole("img", { name: "未讀", exact: true }).count(), 0, "read once loaded again");
          assert.equal(await news(), before - 1);
          assert.equal(await openedOf(page).count(), 0, "nothing opens by itself");

          // 2. One that asks something: marked answered in the report, and back; the list agrees at each step, loaded again too.
          const owedList = list.getByRole("region", { name: "待回覆" }), inOwed = () => owedList.getByRole("button").filter({ hasText: "要你回的這一則" }).count();
          const again = async () => { await page.reload(); await hasRead(page); await row("要你回的這一則").waitFor(); };
          assert.equal(await inOwed(), 1);
          await openRow("要你回的這一則");
          const owes = openedOf(page).getByRole("group", { name: "待回覆", exact: true }), answered = openedOf(page).getByRole("group", { name: "已回覆", exact: true });
          await owes.waitFor();
          assert.equal(await owes.locator(".note").textContent(), ANGLE, "what it asks, to the letter");
          assert.equal(await owes.locator("b, img, script, a").count(), 0);
          await press(owes.getByRole("button", { name: "✓ 標示已回覆", exact: true }));
          await answered.getByRole("button", { name: "改回待回覆", exact: true }).waitFor();
          assert.equal(await owes.count(), 0);
          await soon(async () => (await inOwed()) === 0, "it left 待回覆 in the list");
          assert.ok(o.hub.read.includes(`did:${asks}`));
          await again();
          assert.equal(await inOwed(), 0, "answered once loaded again");
          await openRow("要你回的這一則");
          await press(answered.getByRole("button", { name: "改回待回覆", exact: true }));
          await owes.getByRole("button", { name: "✓ 標示已回覆", exact: true }).waitFor();
          await soon(async () => (await inOwed()) === 1, "back in 待回覆 in the list");
          assert.ok(!o.hub.read.includes(`did:${asks}`));
          await again();
          assert.equal(await inOwed(), 1, "it waits again once loaded again");

          // 3. A run that went wrong: what it came to, why, what to do, each in Chinese.
          await openRow("沒能派出去");
          const wrong = openedOf(page).getByRole("group", { name: "出錯", exact: true });
          await wrong.waitFor();
          const three = await wrong.locator("div").allInnerTexts();
          assert.deepEqual(three, ["沒能派出去", "「Lab」沒有主管，排程交不出去。", "先替「Lab」雇一位主管，再手動執行一次。"]);
          assert.equal(await openedOf(page).getByText("結束了，沒有留下回報。").count(), 0);
          assert.equal(await focusOf(page).getByRole("button", { name: "找他" }).count(), 0, "nobody to find: it was given to no one");

          // 4. Someone who left has no 找他. Someone on the floor has: their panel opens, and the report is closed.
          await openRow("房東問續約");
          await openedOf(page).getByRole("group", { name: "待回覆", exact: true }).waitFor();
          assert.equal(await focusOf(page).getByRole("button", { name: "找他" }).count(), 0);
          // 5. A report with a document: its card under the text, which opens the document in a tab of its own.
          await openRow("帶文件的這一則");
          const card = openedOf(page).getByRole("button", { name: `打開文件 ${DOC}`, exact: true });
          await card.waitFor();
          assert.ok(await openedOf(page).evaluate((e: Element) => { const md = e.querySelector(".md"), c = e.querySelector(".doc-cards"); return !!md && !!c && !!(md.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); }), "under the text");
          assert.ok((await card.boundingBox())!.height >= 44);
          const told = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/docs/open");
          const [tab] = await Promise.all([ctx.waitForEvent("page"), press(card)]);
          const given = (await (await told).json()).url;
          assert.match(given, /^\/doc\//);
          await tab.waitForURL((u: URL) => u.pathname.startsWith("/doc/"));
          await tab.close();
          await page.bringToFront();
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `f6-doc-${width}.png`) });
          assert.ok(o.hub.read.includes(withDoc), "opened, it was read");
          // 找他, from that report (Nadia's).
          await press(focusOf(page).getByRole("button", { name: "找他" }));
          await page.getByRole("log", { name: "Nadia 的對話" }).waitFor();
          assert.equal(await openedOf(page).count(), 0, "the report gave the column to her panel");
          assert.equal(await list.locator('button[aria-current="true"]').count(), 0);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      } finally { await o.close(); }
    });
  }
});

// ---- what the page keeps while it reads the office again: what is marked, where the reader is, the lines' own nodes ----

test("/app2 回報 while the office is read again (1440 and 390, dark and light): words marked in an opened report and in a line stay marked, in the same nodes; where the reader is stays; the lines' clocks count on in place; on a phone everything pressed is a finger high and the opened report covers the page and closes", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of WIDTHS) for (const colorScheme of ["dark", "light"] as const) {
    await t.test(`${width}×${height} ${colorScheme}`, async () => {
      const { o, runs } = await start();
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme });
      try {
        // Enough reports for the list to be longer than its column, and one long enough to be read by scrolling.
        for (let i = 1; i <= 14; i++) { await runs(`第 ${i} 次的內文`, { summary: `巡檢結果第 ${i} 次，一切正常`, tags: ["巡檢"] }); await new Promise((r) => setTimeout(r, 3)); }
        const PARAS = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段：這一段是回報的內文，用來把詳情撐到要捲動才看得完。`);
        await runs(PARAS.join("\n\n"), { summary: "要打開來讀的這一則" });
        const page = await ctx.newPage(), errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        await page.clock.install(); // time goes on as it does; the test puts the page's clock forward later
        await signIn(page, o);
        await go(page, `${o.url}${AT}${phone ? "#reports" : ""}`);
        await hasRead(page);
        const list = listOf(page, phone), row = (words: string) => line(page, phone, words), press = (l: any) => (phone ? l.tap() : l.click());
        const selected = () => page.evaluate(() => getSelection()?.toString() ?? "");
        /** Marks the first `n` characters of the first text inside `l`, as a drag over them does; answers what is marked. */
        const mark = (l: any, n: number) => l.evaluate((el: Element, n: number) => {
          const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!, r = document.createRange();
          r.setStart(text, 0); r.setEnd(text, Math.min(n, text.textContent!.length));
          const s = getSelection()!; s.removeAllRanges(); s.addRange(r);
          return s.toString();
        }, n);
        /** Two readings of the office: one for something that has nothing to do with the reports, one for a report that just came. */
        let n = 0;
        const twice = async () => {
          await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
          const words = `剛來的第 ${++n} 則`;
          await runs("新來的內文", { summary: words });
          await row(words).waitFor({ state: "attached", timeout: 15_000 });
          await frames(page);
        };

        // 1. An opened report: words marked in its text, and the reader 300px down. Two readings later both are as they were.
        await row("要打開來讀的這一則").waitFor();
        await press(row("要打開來讀的這一則"));
        const body = focusOf(page).getByRole("group", { name: "回報內容", exact: true }), para = body.locator(".md p").nth(6);
        await para.waitFor();
        const paraNode = await para.elementHandle(), marked = await mark(para, 12);
        assert.ok(marked.length >= 8, JSON.stringify(marked));
        await body.evaluate((e: Element) => { e.scrollTop = 300; });
        await frames(page);
        assert.equal(await body.evaluate((e: Element) => e.scrollTop), 300, "it is long enough to be 300px down");
        await twice();
        assert.equal(await selected(), marked, "the words marked in the report are still marked");
        assert.equal(await para.evaluate((e: Element, was: Element) => e === was && was.isConnected, paraNode), true, "in the very node");
        assert.equal(await body.evaluate((e: Element) => e.scrollTop), 300, "the reader is where they were");

        // 5 (a phone). The opened report covers the page from under the top to the bottom, side to side; what is pressed in it is a finger high; it closes.
        if (phone) {
          // It covers the page as a person's panel does: side to side and down to the bottom, from under the frame's own top
          // (its bar, and the strip that says which page this is); every line of the list is under it.
          const sheet = (await focusOf(page).boundingBox())!, top = (await page.locator(".phead").boundingBox())!;
          assert.ok(sheet.x === 0 && sheet.width === width && Math.abs(sheet.y + sheet.height - height) <= 1 && sheet.y > top.y && sheet.y <= top.y + top.height + 1, `${JSON.stringify(sheet)} under ${JSON.stringify(top)}`);
          const under = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".reports button")].filter((x) => { const r = x.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= innerHeight) return false; const at = document.elementFromPoint(r.left + r.width / 2, Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2))); return !at?.closest(".col.focus, .scrim, .phead, .twobar"); }).length);
          assert.equal(under, 0, "no line of the list can be pressed past it");
          for (const name of ["找他", "關閉"]) assert.ok((await focusOf(page).getByRole("button", { name }).boundingBox())!.height >= 44, name);
          assert.ok(await noSideways(page));
        }
        if (SHOTS && !phone) await page.screenshot({ path: join(SHOTS, `theo-f7-${width}-${colorScheme}.png`) });
        await press(focusOf(page).getByRole("button", { name: "關閉", exact: true }));
        await body.waitFor({ state: "detached" });
        // The keys go back to its line, which the browser brings into sight: waited for, so that it does not move the list later.
        await soon(() => page.evaluate(() => !!document.activeElement?.matches(".reports button[data-id]")), "the keys are back on its line");
        await page.evaluate(() => getSelection()?.removeAllRanges());

        // 2 and 3. A line of the list, some way down: words marked in it. Two readings later (a new report came in above it) they are
        // still marked, the line is the node it was, and it is where it was in the window.
        const tenth = await list.locator("button[data-id]").nth(9).getAttribute("data-id");
        const mine = list.locator(`button[data-id="${tenth}"]`), text = mine.locator(".report-txt").first();
        await mine.evaluate((el: Element) => { const sc = el.closest(".col-body")!; sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 60; });
        await frames(page);
        const scrolled = await mine.evaluate((el: Element) => el.closest(".col-body")!.scrollTop);
        assert.ok(scrolled > 200, `the list is long enough to be scrolled (${scrolled})`);
        const mineNode = await mine.elementHandle(), inLine = await mark(text, 10), top = (await mine.boundingBox())!.y;
        assert.ok(inLine.length >= 8, JSON.stringify(inLine));
        await twice();
        assert.equal(await selected(), inLine, "the words marked in the line are still marked");
        assert.equal(await mine.evaluate((e: Element, was: Element) => e === was && was.isConnected, mineNode), true, "the line is the very node");
        const moved = Math.abs((await mine.boundingBox())!.y - top);
        assert.ok(moved <= 2, `the line the reader was at moved ${moved}px when a report came in above it`);
        await page.evaluate(() => getSelection()?.removeAllRanges());

        // 4. The page's clock four minutes on: every line says so in its own place, and no line is another node.
        await page.evaluate(() => { (window as any).__lines = [...document.querySelectorAll(".reports button[data-id]")]; (window as any).__agos = (window as any).__lines.map((l: Element) => l.querySelector(".ago")); });
        const said = () => list.locator("button[data-id] .ago").allTextContents();
        const before = await said();
        assert.ok(before.length >= 17 && before.every((x: string) => /^\d+[mhd]$/.test(x)), before.join());
        await page.clock.setFixedTime(Date.now() + 4 * 60_000);
        await passes(page, 1200);
        await soon(async () => (await said()).every((x: string, i: number) => x !== before[i]), async () => `${before.join()} then ${(await said()).join()}`);
        const after = await page.evaluate(() => {
          const now = [...document.querySelectorAll(".reports button[data-id]")], was = (window as any).__lines as Element[], agos = (window as any).__agos as Element[];
          return { same: now.length === was.length && now.every((l, i) => l === was[i] && l.querySelector(".ago") === agos[i]), right: now.every((l) => { const a = l.querySelector<HTMLElement>(".ago")!, m = Math.max(0, Math.round((Date.now() - Number(a.dataset.at)) / 60000)); return a.textContent === (m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`); }) };
        });
        assert.deepEqual(after, { same: true, right: true }, "each line's time is right by the page's clock, in the node it was in");
        assert.ok((await said()).some((x: string) => x === "4m" || x === "5m"), (await said()).join());

        // 5 (a phone). Every line and every button of the list is a finger high; nothing slides sideways.
        if (phone) {
          const low = await list.locator("button").evaluateAll((all: HTMLElement[]) => all.map((x) => [x.textContent!.slice(0, 16), Math.round(x.getBoundingClientRect().height)] as const).filter(([, h]) => h < 44));
          assert.deepEqual(low, [], "lower than 44px");
          assert.ok(await list.locator("button").count() >= 18);
        }
        assert.ok(await noSideways(page), "nothing slides sideways");
        if (SHOTS && phone) await page.screenshot({ path: join(SHOTS, `theo-f7-${width}-${colorScheme}.png`) });
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); await o.close(); }
    });
  }
});

// ---- the sixth state on the floor, 有新結果: someone free with a report of theirs not read (state.js, "fresh" in MOVED) ----

test("/app2 有新結果 (1440 and 390): a routine's run over and its person free, the floor says ● 有新結果 of them; it stays through a load, their panel opened and closed and one office's talk alone; the report opened, they are 待命 within 3 s and after a load; without the line that adds fresh, five states again", async (t) => {
  if (!here(t)) return;
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of WIDTHS) {
    await t.test(`${width}×${height}`, async () => {
      const { o, runs } = await start();
      try {
        const nadia = o.hub.snapshot().employees.find((e) => e.name === "Nadia")!.id;
        const first = await runs("第一次的內文", { summary: "第一次的結果" });
        const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
        try {
          const page = await ctx.newPage(), errors: string[] = [];
          page.on("pageerror", (e: Error) => errors.push(e.message));
          // place.js as the page gets it, the file untouched: the line that adds fresh taken out while `without` holds.
          const LINE = 'MOVED.push("fresh");';
          let without = false;
          await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
            if (!without) return route.continue();
            const r = await route.fetch(), text = await r.text();
            assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
            await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
          });
          await signIn(page, o);
          const press = (l: any) => (phone ? l.tap() : l.click()), sent = marks(page);
          /** The floor, loaded: on a phone it is the first tab. Her office is free, so it is among the ones folded: unfolded. */
          const floor = async () => {
            await go(page, `${o.url}${AT}`);
            await hasRead(page);
            await unfold();
          };
          const unfold = async () => {
            const fold = floorOf(page).getByRole("button", { name: /待命中的辦公室/ });
            await fold.waitFor();
            if ((await fold.getAttribute("aria-expanded")) !== "true") await press(fold);
            await her.waitFor();
          };
          const her = floorOf(page).locator(`button.node[data-id="${nadia}"]`), face = (word: string) => her.getByRole("img", { name: word, exact: true });
          /** What her card says, without the platform's badge on her face. */
          const says = () => her.locator(":scope > span").allInnerTexts().then((all: string[]) => all.join(" ").replace(/\s+/g, " ").trim());
          const isFresh = async (n: number) => {
            await face("有新結果").waitFor({ timeout: 10_000 });
            await soon(async () => (await says()) === `Nadia 負責人 ● 有新結果 有 ${n} 則新回報`, async () => `her card says ${await says()}`);
            assert.equal(await her.locator(".st-sign").textContent(), "●");
          };
          const isFree = async () => {
            await face("待命").waitFor({ timeout: 10_000 });
            assert.match(await says(), /^Nadia 負責人 – 待命/);
            assert.equal(await floorOf(page).getByText("有新結果").count(), 0);
          };

          // 1. Her run is over and she is free, its report not read: 有新結果, said by a sign of its own and the word, and how many.
          await floor();
          await isFresh(1);
          assert.ok(await noSideways(page));
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `theo-f8-${width}-fresh.png`) });
          // Loaded again without having read it: still so.
          await floor();
          await isFresh(1);
          // Her panel opened and closed: still so, and nothing was said to the office about reading.
          await press(her);
          await page.getByRole("log", { name: "Nadia 的對話" }).waitFor();
          await press(focusOf(page).getByRole("button", { name: "關閉", exact: true }));
          await page.getByRole("log", { name: "Nadia 的對話" }).waitFor({ state: "detached" });
          await isFresh(1);
          // Another office, Lab, with a lead of its own at work: 現況 has a line. Wide, the front desk's talk narrowed to that office
          // alone and back to all: she is still so, both ways.
          mkdirSync(join(o.shop, "..", "lab", ".git"), { recursive: true });
          o.hub.saveOffice({ name: "Lab", projects: ["lab"] });
          await o.hub.hire({ platform: "claude", role: "manager", name: "Lena", office: o.hub.offices.find((x) => x.name === "Lab")!.id });
          o.hub.instruct("請 Lab 看一件事", "Lab");
          if (!phone) {
            const narrow = page.locator(".nowline").filter({ hasText: "Lab" });
            await narrow.waitFor({ timeout: 15_000 });
            await narrow.click();
            await page.locator(".front-only").waitFor();
            assert.equal(await narrow.getAttribute("aria-pressed"), "true");
            await isFresh(1);
            await narrow.click();
            await page.locator(".front-only").waitFor({ state: "detached" });
            await isFresh(1);
          }
          // A second report of hers: two. Nothing here was read.
          const second = await runs("第二次的內文", { summary: "第二次的結果" });
          await isFresh(2);
          assert.deepEqual(sent, [], "nothing was marked read by any of this");
          assert.ok(!o.hub.read.includes(first) && !o.hub.read.includes(second));

          // 2. One of the two opened: one is left. The other opened: she is 待命, within 3 s of the press.
          const openReport = async (words: string) => {
            if (phone) await press(tabBar(page).getByRole("button", { name: /^回報/ }));
            await line(page, phone, words).waitFor();
            const at = Date.now();
            await press(line(page, phone, words));
            await openedOf(page).waitFor();
            if (phone) { await press(closeBtn(page)); await openedOf(page).waitFor({ state: "detached" }); await press(tabBar(page).getByRole("button", { name: /^工作中/ })); await unfold(); }
            return at;
          };
          await openReport("第一次的結果");
          await isFresh(1);
          const at = await openReport("第二次的結果");
          await face("待命").waitFor({ timeout: 3_000 });
          const took = Date.now() - at;
          assert.ok(took < 3_000, `待命 ${took} ms after the report was pressed`);
          t.diagnostic(`${width}: 待命 ${took} ms after the report was pressed`);
          await isFree();
          await until(() => o.hub.read.includes(first) && o.hub.read.includes(second), "the office has both as read");
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `theo-f8-${width}-read.png`) });
          // Loaded again: still 待命.
          await floor();
          await isFree();

          // 3. 全部已讀 reads too: a third report, 有新結果; all marked read, 待命.
          await runs("第三次的內文", { summary: "第三次的結果" });
          await isFresh(1);
          if (phone) await press(tabBar(page).getByRole("button", { name: /^回報/ }));
          await press(allRead(page, phone));
          if (phone) { await press(tabBar(page).getByRole("button", { name: /^工作中/ })); await unfold(); }
          await isFree();

          // 4. Without the line that adds fresh, loaded again (the office not started again): the five states, with a report of hers not read.
          await runs("第四次的內文", { summary: "第四次的結果" });
          await isFresh(1);
          without = true;
          await floor();
          await face("待命").waitFor();
          assert.match(await says(), /^Nadia 負責人 – 待命/);
          assert.equal(await floorOf(page).getByText("有新結果").count(), 0);
          assert.equal(await floorOf(page).locator(".st-fresh, .s-fresh").count(), 0);
          assert.equal(await line(page, phone, "第四次的結果").count(), phone ? 0 : 1, "the reports are as they were (on a phone, in their tab)");
          // Put back, loaded again: the sixth is back.
          without = false;
          await floor();
          await isFresh(1);
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      } finally { await o.close(); }
    });
  }
});
