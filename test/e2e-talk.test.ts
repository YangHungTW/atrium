// A person's whole conversation on /app2, in a real browser (1440 and 390): read from a record of
// Claude Code's that is made up here (test/e2e.ts, record()), kept up to date without the page drawing
// what it had again, its long parts fetched only when pressed. And what the page says when there is no
// record to read, when that part breaks, while its program is slow, and while the browser is signed out.
// The old page has no such part: these run on /app2 alone. Things are found by what a person is told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, signIn, go, hasRead, until, soon, frames, noSideways, floorOf, focusOf, toTalk, withTerminals, answerOf } from "./e2e.ts";

const WIDTHS = [[1440, 900, false], [390, 844, true]] as const;
/** A page of its own, signed in (or not), that keeps what goes wrong on it. */
async function open(b: any, o: { url: string }, width: number, height: number, opts: { phone?: boolean; signedIn?: boolean } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: !!opts.phone, isMobile: !!opts.phone, colorScheme: "dark" });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  if (opts.signedIn !== false) await signIn(page, o);
  return { ctx, page, errors };
}
const twoBar = (page: any) => page.getByRole("region", { name: "新舊畫面" });
const talkOf = (page: any, name: string) => focusOf(page).getByRole("log", { name: `${name} 的對話` });
/** A person pressed on the floor, and their conversation: where it is wide a panel opens at their terminal, and 對話 is the view these tests are of. */
async function press(page: any, name: RegExp) {
  await floorOf(page).getByRole("button", { name }).click();
  await toTalk(page);
}
/** The floor with its quiet office open, so that the people in it can be pressed. */
async function floor(page: any, o: { url: string }) {
  await go(page, `${o.url}/app2`);
  await hasRead(page);
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  if (await unfold.count()) await unfold.first().click();
}
/** The list's own scrolling: the element that scrolls is the log's parent, found from the log (it has no name of its own). */
const scroll = (log: any) => log.evaluate((e: Element) => { const box = e.parentElement!; return { top: box.scrollTop, fromBottom: box.scrollHeight - box.scrollTop - box.clientHeight }; });
const scrollTo = (log: any, top: number | "bottom") => log.evaluate((e: Element, to: number | "bottom") => { const box = e.parentElement!; box.scrollTop = to === "bottom" ? box.scrollHeight : to; return new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))); }, top);

/** A team with Sora (Claude Code, with a made-up record of a longer conversation) and Kody (Codex, with none to read). */
async function team() {
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  const kody = await o.hub.hire({ platform: "codex", role: "worker", name: "Kody", office: shop.id, cwd: o.shop });
  const rec = o.record(sora.id);
  rec.add(rec.line("user", `${rec.NOTE}\n\n# Task: 盤點庫存\n把倉庫裡的箱子數一遍，寫成清單。\n\nDeleting files: what this task made you delete as you need.`));
  for (let i = 1; i <= 12; i++) rec.add(
    rec.line("assistant", [{ type: "thinking", thinking: "想法不該出現在頁面上" }, { type: "text", text: `第 ${i} 區看完了，這一區有 ${i + 1} 箱。` }, { type: "tool_use", id: `tool-${i}`, name: "Bash", input: { command: `ls /work/shop/zone-${i}` } }]),
    rec.line("user", [{ type: "tool_result", tool_use_id: `tool-${i}`, content: `zone-${i}-box-a\nzone-${i}-box-b` }]),
  );
  rec.add(rec.line("user", "只要數大箱子就好"), rec.line("user", "壓縮摘要不該出現", { isCompactSummary: true }), rec.line("assistant", [{ type: "text", text: "大箱子一共 28 箱。" }]));
  // Where it is wide a person's panel opens at their live terminal: each has one the office can show.
  withTerminals(o);
  return { o, sora, kody, rec };
}

test("/app2, a person pressed (1440 and 390): their whole conversation; a line more comes within seconds with nothing drawn again; long parts only when pressed; no record says why", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const { o, rec } = await team();
  // The record is one, and goes on from width to width: what a width added (one thing said, one typed) is there at the next.
  let rounds = 0;
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone }), added = rounds++;
        try {
          await floor(page, o);
          await press(page, /Sora/);
          const log = talkOf(page, "Sora");
          // What was typed, what the office sent in (as the office's, with its kind), what they said, each tool as a line; where it was made shorter, a line.
          await log.getByText("大箱子一共 28 箱。").waitFor();
          // The office's is a card that says from whom to whom (test/web-card.test.ts has each kind; nobody is named for a task, so it is the office's).
          const task = log.getByRole("article", { name: "辦公室 給 Sora 的交辦" });
          await task.getByText("盤點庫存").waitFor();
          assert.equal(await task.getByText("把倉庫裡的箱子數一遍，寫成清單。").count(), 1);
          assert.equal(await log.getByRole("article", { name: "你說的" }).getByText("只要數大箱子就好").count(), 1);
          assert.equal(await log.getByRole("article", { name: "你說的" }).count(), 1 + added, "what the office sent in is not drawn as the user's");
          assert.equal(await log.getByRole("article", { name: "Sora 說的" }).count(), 13 + added);
          assert.equal(await log.getByRole("group", { name: "工具 Bash" }).count(), 12);
          assert.equal(await log.getByRole("separator", { name: "這之前的對話被壓縮過" }).count(), 1);
          assert.equal(await page.getByText(/想法不該出現|壓縮摘要不該出現/).count(), 0, "no thinking, no summary of a compaction");
          assert.ok((await scroll(log)).fromBottom < 2, "opened at the end of the conversation");
          // The office's notes and a tool's result are not on the page until pressed.
          assert.equal(await page.getByText(/Colleagues:|zone-1-box-a/).count(), 0);
          await scrollTo(log, 0);
          const noteAsked = page.waitForRequest((q: any) => /\/talk\/part\?.*what=note/.test(q.url()));
          await task.getByRole("button", { name: /^看辦公室說明（\d+ 字）$/ }).click();
          await noteAsked;
          await task.getByText(/Colleagues:/).waitFor();
          const firstTool = log.getByRole("group", { name: "工具 Bash" }).first();
          await firstTool.getByRole("button", { name: /^看結果（\d+ 字）$/ }).click();
          await firstTool.getByText(/zone-1-box-a/).waitFor();
          assert.equal(await firstTool.getByRole("button", { name: "收起結果" }).getAttribute("aria-expanded"), "true");

          // The reader has scrolled up and selected something. One line more in the record: on the page within 5 s, with no reload,
          // the item that was there the very node it was, its text still selected, the list where it was, what was opened still open.
          const first = log.getByText("第 1 區看完了，這一區有 2 箱。");
          await scrollTo(log, 60);
          const before = await scroll(log);
          assert.ok(before.fromBottom > 100, "scrolled up, away from the end");
          await first.evaluate((e: Element) => {
            const r = document.createRange(); r.selectNodeContents(e);
            getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
            Object.assign(window, { __here: true, __node: e, __text: e.firstChild });
          });
          const said = `新的一句 ${width}`;
          rec.add(rec.line("assistant", [{ type: "text", text: said }]));
          await log.getByText(said).waitFor({ state: "attached", timeout: 5_000 });
          const after = await first.evaluate((e: Element) => ({ here: (window as any).__here === true, sameNode: e === (window as any).__node, sameText: e.firstChild === (window as any).__text, selected: getSelection()!.toString() }));
          assert.deepEqual(after, { here: true, sameNode: true, sameText: true, selected: "第 1 區看完了，這一區有 2 箱。" });
          assert.equal((await scroll(log)).top, before.top, "the list did not move under the reader");
          assert.equal(await firstTool.getByText(/zone-1-box-a/).isVisible(), true, "the result that was opened is still open");
          assert.equal(await task.getByText(/Colleagues:/).isVisible(), true);
          // A reader at the very end is taken along.
          await scrollTo(log, "bottom");
          const more = `再一句 ${width}`;
          rec.add(rec.line("user", [{ type: "text", text: more }]));
          await log.getByText(more).waitFor({ timeout: 5_000 });
          await soon(async () => (await scroll(log)).fromBottom < 2, "the list follows the end", 3_000);
          // Under it, the box that speaks to them, in sight, named as on the old page (test/e2e-say.test.ts has what it does). Nothing sideways.
          assert.equal(await focusOf(page).getByText(/還不能回話/).count(), 0);
          const say = focusOf(page).getByRole("button", { name: "說", exact: true }), box = (await say.boundingBox())!;
          await focusOf(page).getByRole("textbox", { name: "對 Sora 說…" }).waitFor();
          assert.ok(box.height >= 44 && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
          assert.equal(await focusOf(page).getByRole("textbox").count(), 1, "the one box, and no other to type in");
          assert.ok(await noSideways(page));
          if (phone) for (const btn of await focusOf(page).getByRole("button").filter({ visible: true }).all()) assert.ok((await btn.boundingBox())!.height >= 44, `${await btn.innerText()}: a finger's height`);

          // Back to the floor, and someone who is not on Claude Code: why there is no whole conversation, what the hub kept, the way to the old page.
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await log.waitFor({ state: "detached" });
          await press(page, /Kody/);
          const none = talkOf(page, "Kody").getByRole("group", { name: "讀不到完整對話" });
          await none.getByText("Kody 用的是 Codex，完整對話目前只讀得到 Claude Code 的。").waitFor();
          await none.getByText("下面是辦公室自己記下的摘要。").waitFor();
          assert.equal(await none.getByRole("link", { name: "開舊畫面的這一頁" }).getAttribute("href"), "/app1#board");
          await talkOf(page, "Kody").getByText("辦公室這邊也還沒有和 Kody 的對話。").waitFor();
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 when the conversation breaks while it is drawn (1440 and 390): that part alone says so, with the way back; the floor goes on", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const { o } = await team();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page } = await open(b, o, width, height, { phone });
        try {
          // The module that draws an item throws for what Sora said (and only then).
          await page.route(/\/web\/talk-item\.js(\?|$)/, (r: any) => r.fulfill({ contentType: "text/javascript; charset=utf-8", body: `
            import { html } from "./lib.js";
            export const timeOf = () => "", count = String, sameItem = () => false, officeName = () => ({ kind: "", title: "" });
            export const When = () => null, Text = () => null, Fold = () => null;
            export function Item({ item }) { if (item.kind === "said") throw new Error("對話壞了"); return html\`<div>\${item.kind}</div>\`; }
            export const TalkItem = Item;` }));
          await floor(page, o);
          await press(page, /Sora/);
          const broke = focusOf(page).getByRole("alert", { name: "Sora 的個人對話出錯" });
          await broke.getByText("這一塊出錯", { exact: true }).waitFor();
          assert.equal(await broke.getByRole("link", { name: "回舊畫面" }).getAttribute("href"), "/app1#board");
          assert.equal(await page.getByText("這一塊出錯", { exact: true }).count(), 1, "that part alone");
          // The rest of the page is as it was: the row above, the floor with its people, and the panel can be closed.
          await twoBar(page).getByText("這是新畫面（改寫中）").waitFor();
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await broke.waitFor({ state: "detached" });
          await press(page, /Kody/);
          await talkOf(page, "Kody").getByRole("group", { name: "讀不到完整對話" }).waitFor();
          assert.ok(await noSideways(page));
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 while its program is slow (1440 and 390): still loading, with a way to the old page after a few seconds, and nothing says failed", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page } = await open(b, o, width, height, { phone });
        try {
          await page.route(/\/web\/main\.js(\?|$)/, () => { /* on its way, and never here */ });
          await page.goto(`${o.url}/app2`, { waitUntil: "commit" });
          await page.getByRole("status").getByText("讀取中…").waitFor();
          const link = page.getByRole("link", { name: "開舊畫面", exact: true });
          assert.equal(await link.isVisible(), false, "not at once");
          await link.waitFor({ state: "visible", timeout: 15_000 });
          await page.getByText("還在載入…").waitFor();
          assert.equal(await page.getByText(/失敗/).filter({ visible: true }).count(), 0, "nothing failed, and nothing says so");
          assert.doesNotMatch(await link.innerText(), /失敗/);
          assert.equal(await link.getAttribute("href"), "/app1");
          assert.ok(await noSideways(page));
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 in a browser that is not signed in (1440 and 390): the row above says why it cannot tell which page /app is, not that it is the old one", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page } = await open(b, o, width, height, { phone, signedIn: false });
        try {
          await go(page, `${o.url}/app2`);
          const bar = twoBar(page);
          await bar.getByText("還沒登入，所以讀不到 /app 開的是哪個畫面。").waitFor();
          assert.equal(await bar.getByText(/現在開的是/).count(), 0);
          assert.equal(await bar.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
          assert.equal(await bar.getByRole("button", { name: "把 /app 換成新畫面" }).isDisabled(), true);
          assert.equal(await bar.getByRole("link", { name: "回舊畫面", exact: true }).getAttribute("href"), "/app1#board");
          assert.ok(await noSideways(page));
          // Signed in and asked again: it knows, and says which.
          await signIn(page, o);
          await floorOf(page).getByRole("button", { name: "再試一次" }).click();
          await bar.getByText("/app 現在開的是：舊畫面").waitFor();
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 not signed in, the office's 401 coming after the page is drawn: which page /app is is asked once, not again on being found signed out", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page } = await open(b, o, width, height, { phone, signedIn: false });
        try {
          const asked: string[] = [];
          page.on("request", (q: any) => { const u = new URL(q.url()); if (u.pathname.startsWith("/api/")) asked.push(u.pathname); });
          // The hub's answer about the office is held back: the page is drawn, and has asked for the setting, before it learns it is signed out.
          await page.route(/\/api\/state(\?|$)/, async (r: any) => { await new Promise((ok) => setTimeout(ok, 400)); await r.continue(); });
          await go(page, `${o.url}/app2`);
          await floorOf(page).getByText("這個瀏覽器還沒有登入，讀不到辦公室。").waitFor();
          await twoBar(page).getByText("還沒登入，所以讀不到 /app 開的是哪個畫面。").waitFor();
          await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
          assert.deepEqual(asked.filter((p) => p === "/api/settings"), ["/api/settings"], "the setting is asked for once");
          // Signed in and asked again: now it is read.
          await signIn(page, o);
          await floorOf(page).getByRole("button", { name: "再試一次" }).click();
          await twoBar(page).getByText("還沒登入，所以讀不到 /app 開的是哪個畫面。").waitFor({ state: "detached" });
          assert.equal(asked.filter((p) => p === "/api/settings").length, 2, "read again once signed in");
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2 in a browser that is not signed in (1440 and 390): told 401, the page asks the hub nothing more until asked to, then goes on by itself", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page } = await open(b, o, width, height, { phone, signedIn: false });
        try {
          await page.clock.install(); // the page's timers are moved on by the test, not waited for
          const asked: string[] = [];
          page.on("request", (q: any) => { const u = new URL(q.url()); if (u.pathname.startsWith("/api/")) asked.push(u.pathname); });
          await go(page, `${o.url}/app2`);
          await floorOf(page).getByText("這個瀏覽器還沒有登入，讀不到辦公室。").waitFor();
          await twoBar(page).getByText("還沒登入，所以讀不到 /app 開的是哪個畫面。").waitFor();
          // The first round, each thing asked once: every one of them answered 401.
          assert.deepEqual([...asked].sort(), ["/api/live", "/api/needs", "/api/reports", "/api/settings", "/api/state"]);
          // Ten minutes of the page's clock: where it asked again every 3 s, it asks nothing.
          await page.clock.runFor(10 * 60_000);
          await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => ok())));
          assert.equal(asked.length, 5, `asked again while signed out: ${asked.slice(5).join(", ")}`);
          // Signed in (as on the sign-in page), then 再試一次: read, and from then on kept up to date by itself (someone hired shows with no press).
          await signIn(page, o);
          await floorOf(page).getByRole("button", { name: "再試一次" }).click();
          await page.getByText("LIVE", { exact: true }).first().waitFor({ state: "attached" });
          await floorOf(page).getByText("這個瀏覽器還沒有登入，讀不到辦公室。").waitFor({ state: "detached" });
          assert.ok(asked.filter((p) => p === "/api/live").length === 2, "the line of changes is taken up again");
          // Someone is hired: the page, told of the change by the line it took up again, reads the office with no press.
          // (The page's clock is the test's: what it does a moment after it is told is let run, until it has asked.)
          const shop = o.hub.offices.find((x) => x.name === "Shop")!, read = () => asked.filter((p) => p === "/api/state").length, had = read();
          await o.hub.hire({ platform: "claude", role: "worker", name: `Nova${width}`, office: shop.id, cwd: o.shop });
          for (const end = Date.now() + 5_000; read() === had;) {
            assert.ok(Date.now() < end, "the office is read again within 5 s of a change, with no press");
            await page.clock.runFor(100);
          }
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("the two waits of these tests: until() looks at what the hub has and refuses a condition that answers a promise; soon() awaits what is asked of the browser", async () => {
  // A condition that asks the browser answers a promise, which is always something: until() would wait for nothing.
  await assert.rejects(until(async () => false, "nothing of the browser's"), /nothing of the browser's: until\(\) 的條件回了 Promise，會立刻被當成成立。.*改用 soon\(\)/);
  await assert.rejects(until(() => Promise.resolve(true), () => "said late"), /^Error: said late: .*soon\(\)/);
  await assert.rejects(until(() => Promise.reject(new Error("never looked at")), "a promise that fails"), /soon\(\)/);
  // What is so is so at once; what becomes so is waited for; what never does fails and says what.
  await until(() => true, "so");
  let n = 0;
  await until(() => ++n >= 3, "the third look");
  assert.equal(n, 3);
  await assert.rejects(until(() => false, "never", 40), /^Error: never: not within 40 ms$/);
  await assert.rejects(until(() => 0, () => "nothing yet", 40), /^Error: nothing yet: not within 40 ms$/);
  let m = 0;
  await soon(async () => ++m >= 3, "the third answer");
  assert.equal(m, 3);
  await assert.rejects(soon(async () => false, "never of the browser", 40), /^Error: never of the browser: not within 40 ms$/);
  await assert.rejects(soon(async () => { throw new Error("the page is gone"); }, "x"), /the page is gone/);
});

test("/app2, more said at once than the office gives (1440 and 390): what was on the page stays, a line says where some are missing; what is being typed, the reader's place and what is selected are as they were; 5,000 at once and a megabyte in one do not hold the page up", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const { o, rec } = await team();
  const GAP = "這中間有一段對話沒有顯示。", HALF = "打到一半的字，還沒送出";
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        try {
          await floor(page, o);
          await press(page, /Sora/);
          const log = talkOf(page, "Sora"), box = focusOf(page).getByRole("textbox", { name: "對 Sora 說…" });
          // The record is one and goes on from width to width: each begins with a line of its own, which is what was there before the rest.
          const tag = `爆量${width}`, OPENED = `${tag}開場的一句。`;
          await log.getByRole("article").first().waitFor();
          rec.add(rec.line("assistant", [{ type: "text", text: OPENED }]));
          await log.getByText(OPENED).waitFor({ state: "attached", timeout: 5_000 });
          assert.equal(await log.getByText(GAP).count(), 0, "a page newly opened has no line in the middle");
          const held = await log.getByRole("article").count();
          // Something half written, the reader scrolled up, a text selected.
          await box.fill(HALF);
          const first = log.getByText(OPENED);
          await scrollTo(log, 60);
          const before = await scroll(log);
          assert.ok(before.fromBottom > 100, "scrolled up, away from the end");
          await first.evaluate((e: Element) => {
            const r = document.createRange(); r.selectNodeContents(e);
            getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
            Object.assign(window, { __node: e });
          });
          const selected = await page.evaluate(() => getSelection()!.toString());
          assert.ok(selected.length > 0);
          // 225 things said in one go: more than the office gives at once, so it gives the last 200 and says to begin again.
          rec.add(...Array.from({ length: 225 }, (_, i) => rec.line("assistant", [{ type: "text", text: `${tag}第 ${i + 1} 句。` }])));
          await log.getByText(`${tag}第 225 句。`).waitFor({ state: "attached", timeout: 8_000 });
          assert.equal(await log.getByText(GAP).count(), 1, "one line where some are missing");
          assert.equal(await log.getByRole("article").count(), held + 200, "all that were there, and the 200 that came");
          assert.equal(await log.getByText(`${tag}第 26 句。`).count(), 1);
          assert.equal(await log.getByText(`${tag}第 25 句。`).count(), 0, "the 25 between are the ones not shown");
          for (const once of [OPENED, `${tag}第 225 句。`]) assert.equal(await log.getByText(once, { exact: true }).count(), 1, `${once}: once`);
          // The line is between the last that was there and the first that came; the rest is in the record's order.
          const order = await log.evaluate((e: Element, [gap, tag]: string[]) => {
            // (The line is its sentence and the button that reads what is missing.)
            const all = [...e.children].map((c) => c.textContent ?? ""), at = all.findIndex((x) => x.replace(/\s+/g, "") === `${gap}補上這一段`);
            const nums = all.filter((x) => x.includes(`${tag}第 `)).map((x) => Number(/第 (\d+) 句/.exec(x)![1]));
            return { before: all[at - 1]?.includes(`${tag}開場的一句。`) ?? null, after: /第 26 句/.test(all[at + 1] ?? ""), rising: nums.every((n, i) => i === 0 || n === nums[i - 1] + 1), n: nums.length };
          }, [GAP, tag]);
          assert.deepEqual(order, { before: true, after: true, rising: true, n: 200 });
          // Nothing of the reader's was touched.
          assert.equal(await box.inputValue(), HALF, "what was being typed is still in the box");
          assert.equal((await scroll(log)).top, before.top, "the list did not move under the reader");
          assert.deepEqual(await first.evaluate((e: Element) => ({ sameNode: e === (window as any).__node, selected: getSelection()!.toString() })), { sameNode: true, selected });
          // Read on as always: one more goes last, and the line is still the one.
          rec.add(rec.line("assistant", [{ type: "text", text: `${tag}之後的一句。` }]));
          await log.getByText(`${tag}之後的一句。`).waitFor({ state: "attached", timeout: 5_000 });
          assert.equal(await log.getByText(GAP).count(), 1);
          // 5,000 at once, the last of them a megabyte with no space in it: on the page within seconds, and the page goes on answering meanwhile.
          const big = `${tag}很長`.padEnd(1 << 20, "字");
          rec.add(...Array.from({ length: 5000 }, (_, i) => rec.line("assistant", [{ type: "text", text: `${tag}大量第 ${i + 1} 句。` }])), rec.line("assistant", [{ type: "text", text: big }]));
          const t0 = Date.now();
          await log.getByText(`${tag}大量第 5000 句。`).waitFor({ state: "attached", timeout: 10_000 });
          const shown = Date.now() - t0;
          assert.equal(await box.inputValue(), HALF);
          assert.equal(await log.getByText(GAP).count(), 2, "a second line, the first still there");
          assert.equal(await log.getByRole("article").count(), held + 200 + 1 + 200);
          assert.equal(await log.getByText(OPENED, { exact: true }).count(), 1, "what was there at the start is still there");
          assert.equal((await scroll(log)).top, before.top);
          assert.deepEqual(await first.evaluate((e: Element) => ({ sameNode: e === (window as any).__node, selected: getSelection()!.toString() })), { sameNode: true, selected });
          // And the page answers at once: more is typed (which takes the selection, so it is looked at last).
          const typed = Date.now();
          await box.fill(`${HALF}，再多打幾個字`);
          assert.equal(await box.inputValue(), `${HALF}，再多打幾個字`);
          assert.ok(Date.now() - typed < 1000, `typing took ${Date.now() - typed} ms; the 5,001 were on the page after ${shown} ms`);
          assert.ok(await noSideways(page));
          // Loaded again, nothing is held: the last 200 the office gives, the line that says earlier ones are not shown, none in the middle.
          await page.reload();
          await hasRead(page);
          const unfold = floorOf(page).getByRole("button", { name: /展開/ });
          if (await unfold.count()) await unfold.first().click();
          await press(page, /Sora/);
          const again = talkOf(page, "Sora");
          await again.getByText(/^更早的對話沒有顯示，只有最近的 200 則。$/).waitFor();
          assert.equal(await again.getByText(GAP).count(), 0);
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, a conversation of 60 requests loaded again (1440 and 390): 看更早的對話 puts the page before on top with what was read staying where it was, back to the first thing said; an office that gives no place has only the line; a reading that fails says why beside the button", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const { o, rec } = await team();
  const NOTE = /^更早的對話沒有顯示，只有最近的 \d+ 則。$/, FIRST = "第 1 則要求：先數大箱子。";
  // 60 requests, each the user's words, what was said with a tool, its result and a last word: more than the office gives at once.
  for (let i = 1; i <= 60; i++) rec.add(
    rec.line("user", i === 1 ? FIRST : `第 ${i} 則要求。`),
    rec.line("assistant", [{ type: "text", text: `看第 ${i} 則。` }, { type: "tool_use", id: `req-${i}`, name: "Bash", input: { command: `echo ${i}` } }]),
    rec.line("user", [{ type: "tool_result", tool_use_id: `req-${i}`, content: `第 ${i} 則的結果` }]),
    rec.line("assistant", [{ type: "text", text: `第 ${i} 則做完了。` }]),
  );
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, { phone });
        const person = async () => {
          const unfold = floorOf(page).getByRole("button", { name: /展開/ });
          if (await unfold.count()) await unfold.first().click();
          await press(page, /Sora/);
          await talkOf(page, "Sora").getByText(NOTE).waitFor();
          return talkOf(page, "Sora");
        };
        try {
          // An office that was not restarted answers as before, with no place to ask from: the line as it was, no button, nothing wrong.
          const asIs = "**/api/person/*/talk";
          await page.route(asIs, async (route: any) => { const r = await answerOf(route), body = await r.json(); delete body.before; await route.fulfill({ response: r, json: body }); });
          await floor(page, o);
          let log = await person();
          assert.equal(await log.getByRole("button", { name: "看更早的對話" }).count(), 0, "no button without a place to ask from");
          assert.equal(await log.getByText(FIRST).count(), 0);
          assert.deepEqual(errors, []);
          await page.unroute(asIs);
          // Loaded again: the last 200, and the button under the line.
          await page.reload();
          await hasRead(page);
          log = await person();
          const older = log.getByRole("button", { name: "看更早的對話" });
          await older.waitFor();
          // (Of each request three are articles; its tool is a line.)
          assert.equal(await log.getByRole("article").count(), 150);
          assert.equal(await log.getByText(FIRST).count(), 0, "the first thing said is not on the page yet");
          await scrollTo(log, 0);
          // At 390 the panel slides in: where things are is measured once it has come to rest.
          let tap = (await older.boundingBox())!;
          await soon(async () => { await frames(page); const now = (await older.boundingBox())!, rests = now.y === tap.y; tap = now; return rests; }, "the panel has not come to rest");
          assert.ok(tap.height >= (phone ? 44 : 24) && tap.x >= 0 && tap.x + tap.width <= width, JSON.stringify(tap));
          // What is read now: the first item on the page, and where on the screen it is.
          // (The node itself is held: "the first article" is another one once a page is put before it.)
          const top = (await log.getByRole("article").first().elementHandle())!, words = await top.innerText(), was = (await top.boundingBox())!;
          // The reading fails: why and what to do, beside the button, in sight; nothing on the page changed.
          await page.route("**/talk?before=*", (route: any) => route.abort());
          await older.click();
          const why = log.getByRole("alert").filter({ hasText: "讀不到更早的對話：連不到 Atrium。再按一次。" });
          await why.waitFor();
          const said = (await why.boundingBox())!;
          assert.ok(said.y >= 0 && said.y + said.height <= height && said.x >= 0 && said.x + said.width <= width, JSON.stringify(said));
          assert.equal(await log.getByRole("article").count(), 150);
          assert.ok(await older.isEnabled(), "it can be pressed again");
          await page.unroute("**/talk?before=*");
          const failed = errors.splice(0);
          assert.ok(failed.every((e) => /ERR_FAILED|Failed to load resource/.test(e)), failed.join("\n"));
          // Pressed again it is read: the page before is on top, and what was read is where it was.
          await older.click();
          await log.getByText(FIRST).waitFor({ state: "attached", timeout: 5_000 });
          await log.getByText("已經是最早的對話了。").waitFor();
          const now = (await top.boundingBox())!;
          assert.ok(Math.abs(now.y - was.y) <= 2, `the item read moved from ${was.y} to ${now.y}`);
          assert.deepEqual(await top.evaluate((e: Element) => [e.isConnected, (e as HTMLElement).innerText]), [true, words], "the very node that was read, still on the page");
          assert.ok((await scroll(log)).top > 500, "the earlier page is above, not in place of what was read");
          assert.equal(await older.count(), 0, "nothing earlier to ask for");
          assert.equal(await log.getByText(NOTE).count(), 0);
          assert.equal(await log.getByRole("alert").count(), 0);
          // All of it, once each, in the record's order: what the made-up team said before (15 articles), then the 60 requests.
          const all = await log.getByRole("article").allInnerTexts();
          assert.equal(all.length, 15 + 60 * 3, "everything in the record");
          const asked = all.map((x) => /第 (\d+) 則要求/.exec(x)?.[1]).filter(Boolean).map(Number);
          assert.deepEqual(asked, Array.from({ length: 60 }, (_, i) => i + 1));
          assert.deepEqual(await log.getByText(FIRST, { exact: true }).count(), 1);
          await scrollTo(log, 0);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, 100 things said with the page open, then 80 more at once (1440 and 390): 補上這一段 on the line puts the 30 between back where the line was, pressed twice it reads once, what is said meanwhile and a tool that ends are there too; all 180 on the page, once, in order", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const GAP = "這中間有一段對話沒有顯示。", HALF = "補之前打到一半的字", MEAN = "補到一半的時候說的一句。";
  for (const [width, height, phone] of WIDTHS) {
    await t.test(`${width}×${height}`, async () => {
      // An office of its own for each width: the conversation begins the same way.
      const { o, rec } = await team();
      // Each thing the user says is four things in the record (three of them articles; the tool is a line).
      const ask = (i: number) => [
        rec.line("user", `第 ${i} 則要求。`),
        rec.line("assistant", [{ type: "text", text: `看第 ${i} 則。` }, { type: "tool_use", id: `req-${i}`, name: "Bash", input: { command: `echo ${i}` } }]),
        rec.line("user", [{ type: "tool_result", tool_use_id: `req-${i}`, content: `第 ${i} 則的結果` }]),
        rec.line("assistant", [{ type: "text", text: `第 ${i} 則做完了。` }]),
      ];
      const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => from + k);
      rec.add(...upTo(1, 100).flatMap(ask));
      const { ctx, page, errors } = await open(b, o, width, height, { phone });
      try {
        await floor(page, o);
        await press(page, /Sora/);
        const log = talkOf(page, "Sora"), box = focusOf(page).getByRole("textbox", { name: "對 Sora 說…" });
        const asked = async () => (await log.getByRole("article", { name: "你說的" }).allInnerTexts()).map((x) => /第 (\d+) 則要求。/.exec(x)?.[1]).filter(Boolean).map(Number);
        await log.getByText("第 100 則做完了。").waitFor({ state: "attached" });
        assert.deepEqual(await asked(), upTo(51, 100), "the page as opened: the last 200 things");
        await box.fill(HALF);
        // 80 more in one go (320 things): the office gives its last 200, so 101 to 130 are not on the page.
        rec.add(...upTo(101, 180).flatMap(ask));
        await log.getByText("第 180 則做完了。").waitFor({ state: "attached", timeout: 8_000 });
        assert.deepEqual(await asked(), [...upTo(51, 100), ...upTo(131, 180)]);
        const line = log.getByRole("note").filter({ hasText: GAP }), fill = line.getByRole("button", { name: "補上這一段" });
        assert.equal(await line.count(), 1);
        // The button: in sight when gone to, big enough for a finger, within the screen.
        await fill.scrollIntoViewIfNeeded();
        await frames(page);
        let tap = (await fill.boundingBox())!;
        await soon(async () => { await frames(page); const now = (await fill.boundingBox())!, rests = now.y === tap.y; tap = now; return rests; }, "the panel has not come to rest");
        assert.ok(tap.height >= (phone ? 44 : 24) && tap.x >= 0 && tap.x + tap.width <= width && tap.y >= 0 && tap.y + tap.height <= height, JSON.stringify(tap));
        const articles = await log.getByRole("article").count();
        // It cannot be read: why and what to do beside the button, in sight; nothing on the page changed, and it can be pressed again.
        await page.route("**/talk?before=*", (route: any) => route.abort());
        await fill.click();
        const why = line.getByRole("alert").filter({ hasText: "補不上這一段：連不到 Atrium。再按一次。" });
        await why.waitFor();
        const said = (await why.boundingBox())!;
        assert.ok(said.y >= 0 && said.y + said.height <= height && said.x >= 0 && said.x + said.width <= width, JSON.stringify(said));
        assert.equal(await log.getByRole("article").count(), articles);
        assert.ok(await fill.isEnabled());
        await page.unroute("**/talk?before=*");
        const failed = errors.splice(0);
        assert.ok(failed.every((e) => /ERR_FAILED|Failed to load resource/.test(e)), failed.join("\n"));
        // Pressed, and the office slow to answer: said so, pressed again nothing more is asked; meanwhile Sora goes on (a sentence, a tool begun).
        const reads: string[] = [];
        let let_go = () => {};
        const held = new Promise<void>((r) => { let_go = r; });
        await page.route("**/talk?before=*", async (route: any) => { reads.push(route.request().url()); await held; await route.continue(); });
        const at = await scroll(log), where = (await line.boundingBox())!;
        await fill.click();
        await line.getByRole("button", { name: "補上中…" }).waitFor();
        assert.ok(await line.getByRole("button").isDisabled());
        await line.getByRole("button").evaluate((e: HTMLElement) => { e.click(); e.click(); });
        rec.add(rec.line("assistant", [{ type: "text", text: MEAN }, { type: "tool_use", id: "mid", name: "Bash", input: { command: "echo mid" } }]));
        await log.getByText(MEAN).waitFor({ state: "attached", timeout: 5_000 });
        assert.equal(await log.getByRole("group", { name: "工具 Bash" }).last().getByText("執行中").count(), 1);
        assert.equal(await line.count(), 1, "still to be filled");
        assert.equal(reads.length, 1, "read once");
        let_go();
        // Filled: the line is gone, the first of what was missing is where the line was, and the list did not move under the reader.
        await log.getByText("第 101 則要求。").waitFor({ state: "attached", timeout: 5_000 });
        assert.equal(await log.getByText(GAP).count(), 0);
        assert.equal(reads.length, 1);
        await frames(page);
        const first = (await log.getByRole("article", { name: "你說的" }).filter({ hasText: "第 101 則要求。" }).boundingBox())!;
        assert.equal((await scroll(log)).top, at.top, "the list is as far down as it was");
        assert.ok(Math.abs(first.y - where.y) <= 12, `what was missing begins where the line was: ${first.y} and ${where.y}`);
        assert.deepEqual(await asked(), upTo(51, 180), "every one of them, once, in order");
        assert.equal(await log.getByText(MEAN, { exact: true }).count(), 1);
        assert.equal(await box.inputValue(), HALF, "what was being typed is still in the box");
        await page.unroute("**/talk?before=*");
        // The tool begun meanwhile ends: said so, as ever.
        rec.add(rec.line("user", [{ type: "tool_result", tool_use_id: "mid", content: "mid" }]), rec.line("assistant", [{ type: "text", text: "補完之後說的一句。" }]));
        await log.getByText("補完之後說的一句。").waitFor({ state: "attached", timeout: 5_000 });
        assert.equal(await log.getByRole("group", { name: "工具 Bash" }).last().getByText("完成").count(), 1);
        // The earlier pages are still asked for above the first thing: with them, all 180 the user said are on the page.
        for (let press = 0; press < 5 && !(await log.getByText("已經是最早的對話了。").count()); press++) {
          const n = await log.getByRole("article").count();
          await log.getByRole("button", { name: "看更早的對話" }).click();
          await soon(async () => (await log.getByRole("article").count()) > n || (await log.getByText("已經是最早的對話了。").count()) > 0, "the page before did not come");
        }
        assert.deepEqual(await asked(), upTo(1, 180));
        assert.equal(await log.getByRole("article").count(), 15 + 180 * 3 + 2, "everything in the record, once");
        assert.equal(await log.getByRole("alert").count(), 0);
        assert.ok(await noSideways(page));
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); await o.close(); }
    });
  }
});
