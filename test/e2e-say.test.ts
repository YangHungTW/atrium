// Saying something to one person from their panel, in a real browser against a real hub (fake agents,
// throwaway data: test/e2e.ts). What both pages have is run on both, each in its turn: the box named
// 對 <name> 說… and the button 說 send what is typed to the hub once, nothing when nothing is written,
// Shift+Enter is a new line, an input method's Enter picks a word and does not send, and on a phone
// Enter is a new line and the button sends. Then what only the page written again has (/app2): what
// was said waits at the end of the conversation until it is in it, what is half written is not touched
// by the page reading again, what the hub did not take says why with a way to send again, a browser
// signed out, a megabyte pasted, the box broken, a colleague with no record, one who is offline.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, PAGES, moved, office, browser, signIn, go, hasRead, until, asks, roundTrip, noSideways, floorOf, focusOf } from "./e2e.ts";

type O = Awaited<ReturnType<typeof office>>;
const MB = 1024 * 1024;

/** A page of its own, signed in, that keeps what goes wrong in it (a request the test itself has refused is no error of the page's). */
async function open(b: any, o: O, width: number, height: number, opts: { phone?: boolean; colorScheme?: "dark" | "light" } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: !!opts.phone, isMobile: !!opts.phone, colorScheme: opts.colorScheme ?? "dark" });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "") && !/Failed to load resource/.test(m.text())) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  await signIn(page, o);
  return { ctx, page, errors };
}
/** A team with Sora (Claude Code, with a made-up record of a conversation) and Kody (Codex, with none to read). */
async function team() {
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  const kody = await o.hub.hire({ platform: "codex", role: "worker", name: "Kody", office: shop.id, cwd: o.shop });
  const rec = o.record(sora.id);
  rec.add(rec.line("user", `${rec.NOTE}\n\n# Task: 盤點庫存\n把倉庫裡的箱子數一遍，寫成清單。`), rec.line("assistant", [{ type: "text", text: "大箱子一共 28 箱。" }]));
  return { o, sora, kody, rec };
}
/** What the user said to someone, as the hub itself kept it (the hub runs in this process). */
const saidTo = (o: O, id: string) => o.hub.snapshot().said.filter((s) => s.fromUser && s.employeeId === id).map((s) => s.text);
/**
 * The page at 工作中 with one person pressed, and everything it asked of the hub for that answered and
 * drawn: their panel is there, with what the page has read of them. (A room where nobody works is folded on the new page.)
 */
async function person(page: any, o: O, path: string, name: string) {
  await go(page, `${o.url}${path}#board`);
  await hasRead(page);
  await pressed(page, name);
}
async function pressed(page: any, name: string) {
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  if (await unfold.count()) await unfold.first().click();
  const asked = asks(page);
  await floorOf(page).getByRole("button", { name: new RegExp(name) }).click();
  await boxOf(page, name).waitFor();
  await asked.answered();
}
/** The box that speaks to them, and the button that sends: named alike on both pages. */
const boxOf = (page: any, name: string) => focusOf(page).getByRole("textbox", { name: `對 ${name} 說…` });
const sayOf = (page: any) => focusOf(page).getByRole("button", { name: "說", exact: true });
const logOf = (page: any, name: string) => focusOf(page).getByRole("log", { name: `${name} 的對話` });
/** What was said and is not in the conversation yet (the new page's). */
const waiting = (page: any, name: string) => logOf(page, name).getByRole("article", { name: "你剛說的" });
/** Until something of the page's is so (until() of test/e2e.ts is for what the hub itself has: it asks nothing of the browser). */
async function soon(so: () => Promise<unknown>, what: string, ms = 10_000) {
  for (const end = Date.now() + ms; !(await so());) {
    if (Date.now() > end) throw new Error(`${what}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
/** A person's panel on a phone slides up: it is up once the box is inside what can be seen and no longer moves. */
async function sheetUp(page: any, name: string, height: number) {
  let was = -1;
  await soon(async () => { const r = await boxOf(page, name).boundingBox(), y = r ? r.y + r.height : -1, still = y === was; was = y; return still && y > 0 && y <= height; }, "the person's panel is up");
}

for (const AT of PAGES) {
  test(`${AT}: saying something to a person from their panel: sent once, not when nothing is written, Shift+Enter a new line, an input method's Enter not sent, a phone`, async (t) => {
    const b = await browser(t);
    if (!b) return;
    if (!moved(t, "say")) return;
    const { o, sora } = await team();
    const heard = () => saidTo(o, sora.id);
    try {
      await t.test("1440×900: what is typed and sent with Enter reaches the hub once, and the box is empty again", async () => {
        const { ctx, page, errors } = await open(b, o, 1440, 900);
        try {
          await person(page, o, AT, "Sora");
          const box = boxOf(page, "Sora");
          await box.fill("只數大箱子就好");
          await box.press("Enter");
          await until(() => heard().includes("只數大箱子就好"), "the hub heard it");
          await soon(async () => (await box.inputValue()) === "", "the box is empty again");
          await roundTrip(page);
          assert.deepEqual(heard(), ["只數大箱子就好"], "once");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test("1440×900: nothing written, or only spaces: Enter and the button send nothing", async () => {
        const { ctx, page, errors } = await open(b, o, 1440, 900);
        try {
          await person(page, o, AT, "Sora");
          const box = boxOf(page, "Sora"), before = heard().length;
          await box.click();
          await box.press("Enter");
          await sayOf(page).click();
          await box.fill("   ");
          await box.press("Enter");
          await sayOf(page).click();
          await roundTrip(page);
          assert.equal(heard().length, before);
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test("1440×900: Shift+Enter starts a new line and sends nothing; Enter then sends both lines", async () => {
        const { ctx, page, errors } = await open(b, o, 1440, 900);
        try {
          await person(page, o, AT, "Sora");
          const box = boxOf(page, "Sora"), before = heard().length;
          await box.click();
          await box.pressSequentially("第一行");
          await box.press("Shift+Enter");
          await box.pressSequentially("第二行");
          assert.equal(await box.inputValue(), "第一行\n第二行");
          await roundTrip(page);
          assert.equal(heard().length, before, "not sent by Shift+Enter");
          await box.press("Enter");
          await until(() => heard().length === before + 1, "the hub heard it");
          assert.equal(heard().at(-1), "第一行\n第二行");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test("1440×900: an input method's Enter does not send (composing, keyCode 229, Safari's just after compositionend); the next Enter does", async () => {
        const { ctx, page, errors } = await open(b, o, 1440, 900);
        try {
          await person(page, o, AT, "Sora");
          const box = boxOf(page, "Sora"), before = heard().length;
          await box.click(); await box.fill("中文");
          const held = await box.evaluate((a: HTMLTextAreaElement) => {
            const enter = (props: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...props }); a.dispatchEvent(e); return e.defaultPrevented; };
            const out: boolean[] = [];
            a.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            out.push(enter({ isComposing: true }));
            out.push(enter({ keyCode: 229 } as KeyboardEventInit));
            a.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "文" }));
            out.push(enter({ keyCode: 13 } as KeyboardEventInit)); // macOS Safari: the Enter that picked the word, in the same task
            a.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            a.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "文" }));
            out.push(enter({ keyCode: 229 } as KeyboardEventInit));
            return out;
          });
          assert.deepEqual(held, [false, false, false, false], "none of them taken: the input method keeps its Enter");
          await roundTrip(page);
          assert.equal(heard().length, before, "nothing sent while picking words");
          assert.equal(await box.inputValue(), "中文");
          // The one wait here that is a length of time, because the page's rule is one: an Enter within 50 ms of an
          // input method's end is taken for the input method's (macOS Safari), so the user's own comes later than that.
          await page.waitForTimeout(100);
          await box.press("Enter");
          await until(() => heard().length === before + 1, "the hub heard it");
          assert.equal(heard().at(-1), "中文");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test("390×844 phone: Enter is a new line, the button sends, both a finger's size, nothing slides sideways", async () => {
        const { ctx, page, errors } = await open(b, o, 390, 844, { phone: true });
        try {
          await person(page, o, AT, "Sora");
          const box = boxOf(page, "Sora"), say = sayOf(page), before = heard().length;
          await sheetUp(page, "Sora", 844);
          await box.tap(); await box.pressSequentially("手機上"); await box.press("Enter"); await box.pressSequentially("兩行");
          assert.equal(await box.inputValue(), "手機上\n兩行", "Enter: a new line");
          await roundTrip(page);
          assert.equal(heard().length, before, "not sent by Enter");
          assert.ok(await noSideways(page));
          const r = (await say.boundingBox())!;
          assert.ok(r.y >= 0 && r.y + r.height <= 844 && r.x >= 0 && r.x + r.width <= 390, `the button is in sight: ${JSON.stringify(r)}`);
          await say.tap();
          await until(() => heard().length === before + 1, "the hub heard it");
          assert.equal(heard().at(-1), "手機上\n兩行");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    } finally { await o.close(); }
  });
}

test("/app2, what was said (1440 and 390): it waits at the end of the conversation until it is in it; half written, it is not touched; refused, it says why; and what the box cannot do", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (PAGE !== "/app" && PAGE !== "/app2") return void t.skip(`只有新畫面（/app2）有這些：舊畫面送出後沒有暫時列、原因和停用說明（ATRIUM_E2E_PAGE=${PAGE}）`);
  const { o, sora, kody, rec } = await team();
  let n = 0;
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const at = () => open(b, o, width, height, { phone });
      const send = async (page: any, name: string, text: string) => { await boxOf(page, name).fill(text); await sayOf(page).click(); };

      await t.test(`${width}×${height}: sent, it waits at the end as taken by the hub; once it is in the conversation the row is gone and it is there once, also after a reload`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Sora");
          const text = `先數第 ${++n} 排`, row = waiting(page, "Sora");
          await send(page, "Sora", text);
          await row.getByText("hub 收下了，還沒進對話").waitFor();
          assert.match(await row.innerText(), new RegExp(text));
          assert.equal(await boxOf(page, "Sora").inputValue(), "");
          assert.equal(saidTo(o, sora.id).filter((x) => x === text).length, 1);
          // It is in their conversation (Claude Code's record of it has the line): the row leaves, the words are there once.
          rec.add(rec.line("user", text));
          await row.waitFor({ state: "detached", timeout: 5_000 });
          assert.equal(await logOf(page, "Sora").getByText(text, { exact: true }).count(), 1);
          await page.reload();
          await hasRead(page);
          await pressed(page, "Sora");
          await logOf(page, "Sora").getByText(text, { exact: true }).waitFor();
          assert.equal(await logOf(page, "Sora").getByText(text, { exact: true }).count(), 1);
          assert.equal(await row.count(), 0);
          assert.equal(await boxOf(page, "Sora").inputValue(), "", "sent: nothing left half written");
          assert.equal(saidTo(o, sora.id).filter((x) => x === text).length, 1, "and it was sent once");
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: half written, the page reads the conversation again twice: the same box, its words, the cursor and the focus stay; and after a reload, and after another person`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Sora");
          const box = boxOf(page, "Sora"), was = await box.elementHandle();
          await box.click();
          await box.pressSequentially("寫到一半的字");
          await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(2, 2));
          for (const more of [`又數了一次 ${++n}`, `再數一次 ${++n}`]) {
            rec.add(rec.line("assistant", [{ type: "text", text: more }]));
            await logOf(page, "Sora").getByText(more).waitFor({ timeout: 5_000 });
          }
          assert.deepEqual(await box.evaluate((e: HTMLTextAreaElement, old: Element) => ({ same: e === old, value: e.value, at: e.selectionStart, focus: document.activeElement === e }), was), { same: true, value: "寫到一半的字", at: 2, focus: true });
          await page.reload();
          await hasRead(page);
          await pressed(page, "Sora");
          assert.equal(await box.inputValue(), "寫到一半的字", "after a reload");
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await pressed(page, "Kody");
          assert.equal(await boxOf(page, "Kody").inputValue(), "", "what is written to one is not written to another");
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await pressed(page, "Sora");
          assert.equal(await box.inputValue(), "寫到一半的字", "after another person");
          assert.equal(saidTo(o, sora.id).includes("寫到一半的字"), false, "and none of it was sent");
          await box.fill("");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: the hub answers 400: not sent, why in Chinese; back to the box, and sent again once when asked`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Sora");
          const text = `換模型時說的 ${++n}`, row = waiting(page, "Sora"), box = boxOf(page, "Sora");
          await page.route("**/api/say", (r: any) => r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Sora is changing models right now: try again in a moment" }) }));
          await send(page, "Sora", text);
          await row.getByText("沒送出", { exact: true }).waitFor();
          await row.getByRole("alert").getByText("Sora 正在換模型，沒有送出。等一下再按「重送」。").waitFor();
          assert.match(await row.innerText(), new RegExp(text), "the words are kept");
          await row.getByRole("button", { name: "放回輸入框" }).click();
          await row.waitFor({ state: "detached" });
          assert.equal(await box.inputValue(), text);
          await box.press(phone ? "Control+Enter" : "Enter");
          await row.getByText("沒送出", { exact: true }).waitFor();
          assert.equal(await box.inputValue(), "");
          assert.equal(saidTo(o, sora.id).includes(text), false, "the hub took nothing");
          await page.unroute("**/api/say");
          await row.getByRole("button", { name: "重送" }).click();
          await row.getByText("hub 收下了，還沒進對話").waitFor();
          await roundTrip(page);
          assert.equal(saidTo(o, sora.id).filter((x) => x === text).length, 1, "sent once");
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: the hub answers 401: not sent, it says the browser is not signed in with the way to sign in; signed out for good, the box cannot be used and says why right above it`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Sora");
          const text = `登出後說的 ${++n}`, row = waiting(page, "Sora"), box = boxOf(page, "Sora");
          await page.route("**/api/say", (r: any) => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "sign in first" }) }));
          await send(page, "Sora", text);
          await row.getByRole("alert").getByText("這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。").waitFor();
          assert.equal(await row.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
          assert.equal(saidTo(o, sora.id).includes(text), false);
          // The session is gone: the page is told so the next time it reads the conversation.
          await ctx.clearCookies();
          const why = focusOf(page).getByRole("note").filter({ hasText: "這個瀏覽器還沒有登入，所以不能說話。" });
          await why.waitFor({ timeout: 5_000 });
          assert.equal(await why.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
          assert.ok(await box.isDisabled() && await sayOf(page).isDisabled());
          if (phone) await sheetUp(page, "Sora", height);
          const w = (await why.boundingBox())!, r = (await box.boundingBox())!;
          assert.ok(w.y >= 0 && w.x >= 0 && w.x + w.width <= width && w.y + w.height <= r.y + 1 && r.y + r.height <= height, `the reason is right above the box, all of it in sight: ${JSON.stringify({ w, r })}`);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: a megabyte with no space in it, pasted and sent: within a second it says too long, nothing is sent, the page can be used and the hub answers it as ever`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Sora");
          const box = boxOf(page, "Sora"), before = saidTo(o, sora.id).length;
          let posted = 0;
          page.on("request", (q: any) => { if (q.method() === "POST" && new URL(q.url()).pathname === "/api/say") posted++; });
          await box.fill("x".repeat(MB));
          const t0 = Date.now();
          await sayOf(page).click();
          await focusOf(page).getByRole("alert").getByText(/太長了：一則最多 20,000 字，這一則有 1,048,576 字。/).waitFor();
          // Used: another button of the panel answers a press; and the hub is asked and answers meanwhile.
          assert.equal(await roundTrip(page), 200, "/api/state is answered as ever");
          await focusOf(page).getByRole("button", { name: /看辦公室說明/ }).click();
          await focusOf(page).getByRole("button", { name: "收起辦公室說明" }).waitFor();
          const ms = Date.now() - t0;
          assert.ok(ms < 1000, `said, the hub asked and a button pressed in ${ms} ms`);
          // The conversation goes on being read by itself.
          await page.waitForRequest((q: any) => /\/api\/person\/[^/]+\/talk(\?|$)/.test(q.url()), { timeout: 3_000 });
          assert.equal(posted, 0, "nothing of it left the browser");
          assert.equal(saidTo(o, sora.id).length, before);
          assert.equal((await box.inputValue()).length, MB, "what was pasted is still in the box");
          await box.fill("");
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: the box breaks while it is drawn: it alone says so, with the way to answer from the old page; the conversation above is there`, async () => {
        const { ctx, page } = await at();
        try {
          // The module of the box throws when the box is drawn (and only then): the rest of it is the real one's.
          await page.route(/\/web\/say\.js(\?|$)/, (r: any) => (new URL(r.request().url()).searchParams.has("real") ? r.continue() : r.fulfill({ contentType: "text/javascript; charset=utf-8", body: `
            export { SayBroke, SaidRows, whyNoSay } from "/web/say.js?real";
            export function SayBox() { throw new Error("輸入框壞了"); }` })));
          await go(page, `${o.url}/app2#board`);
          await hasRead(page);
          const unfold = floorOf(page).getByRole("button", { name: /展開/ });
          if (await unfold.count()) await unfold.first().click();
          await floorOf(page).getByRole("button", { name: /Sora/ }).click();
          const broke = focusOf(page).getByRole("alert", { name: "對 Sora 說話出錯" });
          await broke.getByText("輸入框出錯了，上面的對話不受影響。").waitFor();
          assert.equal(await broke.getByRole("link", { name: "開舊畫面回話" }).getAttribute("href"), "/app1#board");
          await logOf(page, "Sora").getByText("大箱子一共 28 箱。").waitFor();
          assert.equal(await page.getByText("這一塊出錯", { exact: true }).count(), 0, "no other part says it broke");
          assert.equal(await focusOf(page).getByRole("textbox").count(), 0);
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await broke.waitFor({ state: "detached" });
          assert.ok(await noSideways(page));
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: a colleague on Codex, whose conversation cannot be read, is spoken to all the same: what was said shows in what the hub kept, once`, async () => {
        const { ctx, page, errors } = await at();
        try {
          await person(page, o, "/app2", "Kody");
          await focusOf(page).getByRole("group", { name: "讀不到完整對話" }).waitFor();
          const text = `Kody 你好 ${++n}`;
          await send(page, "Kody", text);
          await logOf(page, "Kody").getByRole("article", { name: "你說的" }).getByText(text, { exact: true }).waitFor({ timeout: 5_000 });
          await waiting(page, "Kody").waitFor({ state: "detached", timeout: 5_000 });
          assert.equal(await logOf(page, "Kody").getByText(text, { exact: true }).count(), 1);
          assert.equal(saidTo(o, kody.id).filter((x) => x === text).length, 1);
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: a colleague who is offline: the box and the button cannot be used, and why and what to do stand right above the box, in sight`, async () => {
        const { ctx, page, errors } = await at();
        try {
          // The hub says of Sora that they are offline (its answer is the hub's own, but for that one word).
          await page.route("**/api/state", async (r: any) => { const res = await r.fetch(), j = await res.json(); for (const e of j.employees ?? []) if (e.name === "Sora") e.status = "offline"; await r.fulfill({ response: res, json: j }); });
          await person(page, o, "/app2", "Sora");
          const box = boxOf(page, "Sora"), why = focusOf(page).getByRole("note").filter({ hasText: "Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話到舊畫面看 Sora 的終端機。" });
          await why.waitFor();
          assert.ok(await box.isDisabled() && await sayOf(page).isDisabled());
          if (phone) await sheetUp(page, "Sora", height);
          const w = (await why.boundingBox())!, r = (await box.boundingBox())!;
          assert.ok(w.y >= 0 && w.x >= 0 && w.x + w.width <= width && w.y + w.height <= r.y + 1 && r.y + r.height <= height, `the reason is right above the box, all of it in sight: ${JSON.stringify({ w, r })}`);
          await logOf(page, "Sora").getByText("大箱子一共 28 箱。").waitFor();
          assert.ok(await noSideways(page));
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      await t.test(`${width}×${height}: through it all the page's console has no error of its program: opened, a person pressed, said, arrived, closed, another pressed, loaded again`, async () => {
        const { ctx, page } = await at();
        const all: string[] = [];
        page.on("console", (m: any) => { if (m.type() === "error" || m.type() === "warning") all.push(`${m.type()}: ${m.text()}`); });
        try {
          await person(page, o, "/app2", "Sora");
          const text = `最後一句 ${++n}`;
          await send(page, "Sora", text);
          await waiting(page, "Sora").getByText("hub 收下了，還沒進對話").waitFor();
          rec.add(rec.line("user", text));
          await waiting(page, "Sora").waitFor({ state: "detached", timeout: 5_000 });
          await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await pressed(page, "Kody");
          await page.reload();
          await hasRead(page);
          await pressed(page, "Sora");
          await logOf(page, "Sora").getByText(text, { exact: true }).waitFor();
          assert.deepEqual(all.filter((x) => !/favicon/.test(x)), []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});
