// The reports on /app2 ("reports" in MOVED of src/hub/web/place.js), in a real browser against a real hub (fake
// agents, throwaway data: test/e2e.ts): a routine's run that ended is a line of the list, in the right column wide and
// under 回報 on a phone, and is still there once the page is loaded again; words that are hard to keep are shown as
// written and make nothing of the page. What the two pages share (a line's clock, a face's state) is
// test/e2e-needs.test.ts's; the part taken out of MOVED is test/e2e-app2.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { office, browser, go, signIn, until, hasRead, floorOf, rightOf, reportsOf, noSideways } from "./e2e.ts";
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
