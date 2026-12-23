// A person's panel on /app2 with its head and their terminal, in a real browser (390, 1024 and 1440). Only
// read: the office's own GET /api/screen/<id>, with a screen made up here. Live: the office's GET
// /api/term/<id> with the test office's terminal (a menu, then cat), what is typed, how many lines to the
// office the page holds at each step, the office closing it, the emulator not loading. And the page with
// the switch's line taken out of place.js: the panel as it was. Things are found by what a person is told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { office, browser, signIn, go, hasRead, readsAgain, answerOf, soon, frames, noSideways, floorOf, focusOf, rightOf, tabBar } from "./e2e.ts";

const WIDTHS = [[390, 844, true], [1024, 768, false], [1440, 900, false]] as const;
const ESC = String.fromCharCode(27);
/** What a terminal may hold that a page must draw to the letter: marks of markup, of links, a very long word, a colour's code. */
const SQUARE = ["[Atrium message 1a2b3c4d from Yuna]", "[x](y)", "[[雙層]]"];
const ANGLE = ["<b>粗體</b>", "<img src=x>", "a < b > c", "<script>window.__ran = 1</script>", '<a href="/x">連結</a>'];
const LONG = "長".repeat(2000);
const COLOUR = `${ESC}[31m紅色的字${ESC}[0m 之後`, COLOUR_READ = "紅色的字 之後";
const ONE_LINE = [...SQUARE, ...ANGLE, LONG];
/** The screen: something said to them, each sample as something they said, what they did, then a second thing said to them and a long answer. */
const screenOf = (more: string[] = []) => [
  "❯ 數一下箱子", "",
  ...ONE_LINE.flatMap((s) => [`⏺ ${s}`, ""]), `⏺ ${COLOUR}`, "",
  "⏺ Bash(ls)", "  ⎿ 第一行", "     第二行", "",
  "❯ 只要數大箱子就好", "",
  ...Array.from({ length: 40 }, (_, i) => [`⏺ 第 ${i + 1} 區看完了`, ""]).flat(),
  ...more.flatMap((s) => [`⏺ ${s}`, ""]),
].join("\n");
/** Without the colour's code: what the page draws of it. */
const plain = (s: string) => s.replaceAll(`${ESC}[31m`, "").replaceAll(`${ESC}[0m`, "");

async function open(b: any, o: { url: string }, width: number, height: number, phone: boolean, scheme: "dark" | "light" = "dark") {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme: scheme });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  await signIn(page, o);
  return { ctx, page, errors };
}
/** The floor of an address, with its quiet office open, so that the people in it can be pressed. */
async function floor(page: any, url: string) {
  await go(page, url);
  await hasRead(page);
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  if (await unfold.count()) await unfold.first().click();
}
/**
 * The office says something that is nothing to the panel that is open (someone is hired), and the page has read it and drawn it: the
 * one hired is on the floor. Waited for as what is on the page, and not as one answer of the office caught on its way: an answer to
 * something the page asked before the hiring would do for that, and one that is missed says nothing of the page. For a page whose
 * floor is on it (under a phone's panel too). Not drawn in time, it fails as any wait does, and says what the page asked of the office
 * meanwhile and whether it was in sight, which is what tells a page that did not read from one that read and did not draw.
 */
async function hiredShows(page: any, hire: () => Promise<{ name: string }>) {
  const began = Date.now(), seen: string[] = [], path = (x: any) => new URL(x.url()).pathname, ours = (x: any) => /^\/api\/(state|needs|live)$/.test(path(x));
  const asked = (q: any) => { if (ours(q)) seen.push(`+${Date.now() - began} asked ${path(q)}`); }, got = (r: any) => { if (ours(r)) seen.push(`+${Date.now() - began} ${r.status()} ${path(r)}`); }, lost = (q: any) => { if (ours(q)) seen.push(`+${Date.now() - began} failed ${path(q)} ${q.failure()?.errorText ?? ""}`); };
  page.on("request", asked); page.on("response", got); page.on("requestfailed", lost);
  try {
    const one = await hire(), there = Date.now() - began;
    try { await floorOf(page).getByRole("button", { name: new RegExp(one.name) }).first().waitFor({ state: "attached" }); } catch (e) {
      const now = await page.evaluate(() => ({ hidden: document.hidden, focus: document.hasFocus(), live: !!document.body?.innerText.includes("LIVE") })).catch((x: unknown) => String(x));
      throw new Error(`${one.name} was hired (${there} ms) and is not on the floor ${Date.now() - began} ms on: ${(e as Error).message}\nthe page meanwhile: ${JSON.stringify(now)}\nwhat it asked of the office: ${seen.join("; ") || "nothing"}`, { cause: e });
    }
    await frames(page);
  } finally { page.off("request", asked); page.off("response", got); page.off("requestfailed", lost); }
}
/** The element that scrolls, and where it is. */
const place = (l: any) => l.evaluate((e: Element) => ({ top: e.scrollTop, fromBottom: e.scrollHeight - e.scrollTop - e.clientHeight }));
const scrollTo = (l: any, top: number | "bottom") => l.evaluate((e: Element, to: number | "bottom") => { e.scrollTop = to === "bottom" ? e.scrollHeight : to; return new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))); }, top);
/** The office has been asked for the screen once more, from now, and the page has drawn the answer. */
async function readAgain(page: any, id: string) {
  const asked = page.waitForRequest((q: any) => new URL(q.url()).pathname === `/api/screen/${id}`);
  const answer = await (await asked).response();
  await answer.finished();
  await frames(page);
}

test("/app2, a person pressed (390, 1024, 1440): the head says what the floor says; their terminal is read and the conversation is as it was left; what is selected stays; a terminal's text to the letter", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  // Their terminal, read: the adapter the office holds for them reads this screen (the test's own adapter has none of its own).
  let more: string[] = [];
  Object.assign(o.adapters.at(-1)!, { name: "tmux", screen: async () => screenOf(more) });
  const rec = o.record(sora.id);
  rec.add(rec.line("user", "先數箱子"));
  for (let i = 1; i <= 30; i++) rec.add(rec.line("assistant", [{ type: "text", text: `對話裡的第 ${i} 句，這一區有 ${i + 1} 箱。` }]));
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        more = [];
        const { ctx, page, errors } = await open(b, o, width, height, phone);
        try {
          await floor(page, `${o.url}/app2`);
          const card = floorOf(page).getByRole("button", { name: /Sora/ });
          await card.click();
          const focus = focusOf(page), head = focus.locator(".person-head"), views = focus.getByRole("group", { name: "檢視" });
          await head.waitFor();
          // The head says of them what their card on the floor says: the name, the role, the state's sign and word.
          const words = (l: any) => l.evaluate((e: Element) => ["nm > span:first-child", "nm .chip", "st-sign", "st-word"].map((c) => e.querySelector(`.${c}`)?.textContent ?? null));
          const onFloor = await words(card);
          assert.equal(onFloor[0], "Sora");
          assert.ok(onFloor[3], "the floor says a state");
          assert.deepEqual(await words(head), onFloor);
          // Opened: on a phone at the conversation, wider at their terminal, live; 唯讀 is the terminal only read.
          const talkBtn = views.getByRole("button", { name: "對話", exact: true }), termBtn = views.getByRole("button", { name: "終端機", exact: true });
          assert.equal(await termBtn.getAttribute("aria-pressed"), phone ? "false" : "true");
          assert.equal(await talkBtn.getAttribute("aria-pressed"), phone ? "true" : "false");
          const readBtn = focus.getByRole("button", { name: "唯讀", exact: true });
          /** To their terminal, only read: from the conversation 終端機 opens it live where a panel opens live. */
          const toRead = async () => { await termBtn.click(); if (!phone) await readBtn.click(); };
          const log = focus.getByRole("log", { name: "Sora 的對話" }), list = log.locator(".."), term = focus.getByRole("group", { name: "Sora 的終端機" }), body = term.locator(".term-read-body");
          const say = focus.getByRole("textbox", { name: "對 Sora 說…" });
          if (!phone) {
            await focus.getByRole("group", { name: "即時終端機" }).waitFor();
            assert.equal(await focus.getByRole("button", { name: "即時", exact: true }).getAttribute("aria-pressed"), "true");
            await readBtn.click();
            await focus.getByRole("group", { name: "即時終端機" }).waitFor({ state: "detached" });
            await term.getByText("只要數大箱子就好").waitFor();
            assert.equal(await log.isVisible(), false, "the conversation is out of sight under the terminal");
            await say.waitFor();
            await talkBtn.click();
          }
          // The conversation: scrolled up, and something half typed to them.
          await log.getByText("對話裡的第 30 句，這一區有 31 箱。").waitFor();
          assert.equal(await term.count(), 0, "no terminal is read while the conversation is the view");
          await soon(async () => (await place(list)).fromBottom < 2, "the conversation opens at its end", 3_000);
          await scrollTo(list, 60);
          const left = await place(list);
          assert.ok(left.fromBottom > 100, "scrolled up, away from the end");
          await say.fill(`打到一半 ${width}`);

          // Their terminal: made to be read, opened at the last thing said to them (12 px under the top), the box that speaks to them still there.
          await toRead();
          await term.getByText("只要數大箱子就好").waitFor();
          assert.equal(await log.isVisible(), false);
          assert.equal(await say.isVisible(), true);
          assert.equal(await say.inputValue(), `打到一半 ${width}`);
          const last = term.getByText("只要數大箱子就好");
          await soon(async () => Math.abs((await last.boundingBox())!.y - (await body.boundingBox())!.y - 12) <= 1, "opened at the last thing said to them");
          for (const s of [...ONE_LINE, COLOUR_READ]) assert.equal(await term.getByText(s, { exact: true }).count(), 1, s.slice(0, 40));
          assert.equal(await term.locator("b, img, script, a").count(), 0, "a terminal's text makes no element");
          assert.equal(await page.evaluate(() => (window as any).__ran), undefined);
          assert.ok(await noSideways(page), "nothing wider than the screen");
          assert.ok(await body.evaluate((e: Element) => e.scrollWidth <= e.clientWidth), "made to be read, a long word is broken, not scrolled to");

          // Something selected, the reader scrolled up. Read again with the same text, then with a line more: the node is the one it was,
          // its text still selected, the reader where they were; the line more is on the page.
          const first = term.getByText("數一下箱子", { exact: true });
          await scrollTo(body, 0);
          await first.evaluate((e: Element) => {
            const r = document.createRange(); r.selectNodeContents(e);
            getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
            Object.assign(window, { __node: e, __text: e.firstChild });
          });
          const kept = () => first.evaluate((e: Element) => ({ sameNode: e === (window as any).__node, sameText: e.firstChild === (window as any).__text, selected: getSelection()!.toString() }));
          const same = { sameNode: true, sameText: true, selected: "數一下箱子" };
          await readAgain(page, sora.id);
          assert.deepEqual(await kept(), same, "read again, the same text");
          more = [`多出來的一行 ${width}`];
          await term.getByText(`多出來的一行 ${width}`).waitFor({ state: "attached", timeout: 8_000 });
          assert.deepEqual(await kept(), same, "read again, a line more");
          assert.equal((await place(body)).top, 0, "the reader who scrolled up stays there");
          // A reader at the very end is taken along.
          await scrollTo(body, "bottom");
          more = [...more, `再多一行 ${width}`];
          await term.getByText(`再多一行 ${width}`).waitFor({ state: "attached", timeout: 8_000 });
          await soon(async () => (await place(body)).fromBottom < 2, "the terminal follows its end", 3_000);
          // What they did on the way is one line; opened, it stays open when the screen is read again.
          const way = term.getByText("過程：3 行");
          await way.scrollIntoViewIfNeeded();
          await way.click();
          await term.getByText(/第二行/).waitFor();
          await readAgain(page, sora.id);
          more = [...more, `第三次 ${width}`];
          await term.getByText(`第三次 ${width}`).waitFor({ state: "attached", timeout: 8_000 });
          assert.equal(await term.getByText(/第二行/).isVisible(), true, "what was opened is still open");

          // As it is: the screen to the letter (a colour's code left out), in a box that may scroll sideways by itself; the page does not.
          await focus.getByRole("button", { name: "原樣", exact: true }).click();
          const pre = term.locator("pre");
          await pre.waitFor();
          assert.equal(await pre.evaluate((e: Element) => e.textContent), plain(screenOf(more)));
          assert.equal(await term.locator("b, img, script, a").count(), 0);
          assert.ok(await noSideways(page), "nothing wider than the screen, as it is");
          if (phone) for (const btn of await focus.getByRole("button").filter({ visible: true }).all()) assert.ok((await btn.boundingBox())!.height >= 44, `${await btn.innerText()}: a finger's height`);
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g4-raw-${width}.png` });
          await focus.getByRole("button", { name: "整理過", exact: true }).click();
          await term.getByText("只要數大箱子就好").waitFor();
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g4-read-${width}.png` });

          // Back to the conversation: where it was left, with what was half typed.
          await talkBtn.click();
          await log.getByText("對話裡的第 30 句，這一區有 31 箱。").waitFor({ state: "attached" });
          await frames(page);
          assert.equal(await log.isVisible(), true);
          assert.equal((await place(list)).top, left.top, "the conversation is where it was left");
          assert.equal(await say.inputValue(), `打到一半 ${width}`);
          assert.equal(await term.count(), 0);
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g4-talk-${width}.png` });

          // 說話 in the head: the keys go to the box. 關閉 closes the panel.
          await head.getByRole("button", { name: /說話/ }).click();
          assert.equal(await say.evaluate((e: Element) => e === document.activeElement), true);
          await head.getByRole("button", { name: "關閉" }).click();
          await head.waitFor({ state: "detached" });
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

/** A page that counts the lines it holds to a terminal of the office's (its EventSources to /api/term/): how many were made, how many are open. */
async function counted(b: any, o: { url: string }, width: number, height: number, phone: boolean, scheme: "dark" | "light" = "dark") {
  const got = await open(b, o, width, height, phone, scheme), sent: string[] = [];
  await got.ctx.addInitScript(() => {
    const Real = window.EventSource, all: EventSource[] = [];
    Object.assign(window, { __lines: all, EventSource: class extends Real { constructor(url: string, init?: EventSourceInit) { super(url, init); if (new URL(this.url).pathname.startsWith("/api/term/")) all.push(this); } } });
  });
  got.page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/term/in")) sent.push(Buffer.from(JSON.parse(q.postData() || "{}").data || "", "base64").toString("utf8")); });
  const lines = () => got.page.evaluate(() => { const all = (window as any).__lines as EventSource[]; return { made: all.length, open: all.filter((e) => e.readyState !== 2).length }; });
  return { ...got, sent, lines };
}

test("/app2, a live terminal (390, 1024, 1440): what is typed reaches the office to the byte, a paste as one message; one line to the office at most at every step; closed by the office it says so and waits for 重新連線", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  // The office's side: each terminal it opens for a viewer asks the person's adapter how (attach), once.
  let attached = 0, made = 0;
  for (const a of o.adapters) { const was = a.attach.bind(a); a.attach = () => { attached++; return was(); }; }
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors, sent, lines } = await counted(b, o, width, height, phone);
        try {
          await floor(page, `${o.url}/app2`);
          const focus = focusOf(page), host = focus.getByRole("group", { name: "即時終端機" }), keys = focus.getByRole("group", { name: "終端機按鍵" });
          const on = focus.getByText("即時，可以直接打字", { exact: true }), menu = host.locator(".xterm-rows").filter({ hasText: "2. Option B" });
          const talkBtn = focus.getByRole("button", { name: "對話", exact: true }), termBtn = focus.getByRole("button", { name: "終端機", exact: true }), liveBtn = focus.getByRole("button", { name: "即時", exact: true });
          /** From the conversation to the live terminal: a phone's 終端機 is the one only read, then 即時. */
          const toLive = async () => { await termBtn.click(); if (phone) await liveBtn.click(); await on.waitFor(); await menu.waitFor(); };
          assert.deepEqual(await lines(), { made: 0, open: 0 }, "no line before a terminal is opened");
          await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
          if (phone) { await focus.getByRole("log", { name: "Menu 的對話" }).waitFor(); assert.deepEqual(await lines(), { made: 0, open: 0 }, "a phone opens at the conversation"); await toLive(); } else { await on.waitFor(); await menu.waitFor(); }
          assert.deepEqual(await lines(), { made: 1, open: 1 }, "opened");
          assert.equal(await focus.getByRole("button", { name: "重新連線" }).count(), 0);
          assert.equal(await keys.getByRole("button").count(), 12);

          // Typed: ls and Enter, as the office gets them. A paste of 500 characters is one message, then what is typed after it another.
          await host.click();
          await page.keyboard.type("ls");
          await page.keyboard.press("Enter");
          await soon(async () => sent.join("") === "ls\r", () => `typed: ${JSON.stringify(sent)}`);
          const before = sent.length, pasted = "貼".repeat(500);
          await host.locator(".xterm-helper-textarea").evaluate((e: Element, text: string) => {
            const data = new DataTransfer();
            data.setData("text/plain", text);
            e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
          }, pasted);
          // Sent (the message before it may still be on its way: it is this one that is waited for), then one thing more typed.
          await soon(async () => sent.length === before + 1, () => `the paste: ${sent.length - before} messages`);
          await page.keyboard.type("x");
          await soon(async () => sent.at(-1) === "x", () => `after the paste: ${sent.length - before} messages`);
          assert.deepEqual(sent.slice(before), [pasted, "x"], "the paste is one message");
          // The terminal (cat) says back what it got: on the screen, inside its box, nothing wider than the page.
          await host.locator(".xterm-rows").filter({ hasText: "貼貼貼" }).waitFor();
          const box = await host.evaluate((e: Element) => { const h = e.getBoundingClientRect(), s = e.querySelector(".xterm-screen")!.getBoundingClientRect(); return s.left >= h.left - 1 && s.right <= h.right + 1 && s.top >= h.top - 1 && s.bottom <= h.bottom + 1; });
          assert.ok(box, "what xterm draws is inside its box");
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g5-live-${width}.png` });

          // To the conversation: the line is closed. Back: one line, a new one.
          await talkBtn.click();
          await host.waitFor({ state: "detached" });
          assert.deepEqual(await lines(), { made: 2 - 1, open: 0 }, "at the conversation");
          await toLive();
          assert.deepEqual(await lines(), { made: 2, open: 1 }, "back at the terminal");
          // Only read, and live again.
          await focus.getByRole("button", { name: "唯讀", exact: true }).click();
          await host.waitFor({ state: "detached" });
          assert.deepEqual(await lines(), { made: 2, open: 0 }, "only read");
          await liveBtn.click();
          await on.waitFor();
          assert.deepEqual(await lines(), { made: 3, open: 1 }, "live again");

          // Another person (wide, their card is beside the panel; narrower the panel is closed first): never two lines.
          if (width < 1280) { await focus.getByRole("button", { name: "關閉" }).click(); await host.waitFor({ state: "detached" }); assert.deepEqual(await lines(), { made: 3, open: 0 }, "closed"); }
          await floorOf(page).getByRole("button", { name: /Sora/ }).click();
          await focus.locator(".person-head").filter({ hasText: "Sora" }).waitFor();
          if (phone) { assert.deepEqual(await lines(), { made: 3, open: 0 }); await toLive(); } else { await on.waitFor(); await menu.waitFor(); }
          assert.deepEqual(await lines(), { made: 4, open: 1 }, "another person: the first one's line is closed");

          // The office closes the terminal: said, the line closed, and no other made by itself. 重新連線 makes one.
          o.terminals.closeAll();
          await focus.getByText("終端機關了", { exact: true }).waitFor();
          const again = focus.getByRole("button", { name: "重新連線" });
          await again.waitFor();
          await frames(page);
          assert.deepEqual(await lines(), { made: 4, open: 0 }, "closed by the office: not connected again by itself");
          // It was live when the office closed it: nothing is asked of why, and no reason is said under the row.
          assert.equal(await focus.locator(".person-tools-why").count(), 0, "closed by the office: 終端機關了 alone");
          assert.equal(await on.count(), 0);
          if (phone) assert.ok((await again.boundingBox())!.height >= 44);
          await again.click();
          await on.waitFor();
          await menu.waitFor();
          assert.deepEqual(await lines(), { made: 5, open: 1 }, "重新連線");
          assert.equal(await again.count(), 0);

          // The panel closed: no line left.
          await focus.getByRole("button", { name: "關閉" }).click();
          await host.waitFor({ state: "detached" });
          assert.deepEqual(await lines(), { made: 5, open: 0 }, "the panel closed");
          made += 5;
          assert.equal(attached, made, "the office opened as many terminals as the page made lines");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, the emulator does not load: the panel says why and their terminal is only read, not a blank box; 即時 tries again", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  try {
    const { ctx, page, errors, lines } = await counted(b, o, 1440, 900, false);
    try {
      let lost = true;
      await page.route(/\/vendor\/xterm\/xterm\.js(\?|$)/, (r: any) => (lost ? r.abort() : r.continue()));
      await floor(page, `${o.url}/app2`);
      await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
      const focus = focusOf(page);
      await focus.getByText("終端機的程式沒有載到，所以先用唯讀的。按「即時」再試一次。", { exact: true }).waitFor();
      await focus.getByRole("group", { name: "Menu 的終端機" }).waitFor();
      assert.equal(await focus.getByRole("group", { name: "即時終端機" }).count(), 0, "no empty box");
      assert.equal(await focus.getByRole("button", { name: "唯讀", exact: true }).getAttribute("aria-pressed"), "true");
      assert.deepEqual(await lines(), { made: 0, open: 0 });
      // The only thing that went wrong on the page is that file not loading.
      assert.ok(errors.length >= 1 && errors.every((e) => /vendor\/xterm\/xterm\.js/.test(e)), JSON.stringify(errors));
      // It loads now: 即時 is the live terminal, and what was said is gone.
      lost = false;
      await focus.getByRole("button", { name: "即時", exact: true }).click();
      await focus.getByText("即時，可以直接打字", { exact: true }).waitFor();
      await focus.getByRole("group", { name: "即時終端機" }).locator(".xterm-rows").filter({ hasText: "2. Option B" }).waitFor();
      assert.equal(await focus.getByText(/沒有載到/).count(), 0);
      assert.deepEqual(await lines(), { made: 1, open: 1 });
    } finally { await ctx.close(); }
  } finally { await o.close(); }
});

test("/app2 with the line MOVED.push(\"person\") taken out of place.js: a person's panel is a name, 關閉 and their conversation, to the letter as it was; put back, the head and the views", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  try {
    for (const [width, height, phone] of WIDTHS) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors, lines } = await counted(b, o, width, height, phone);
        try {
          const LINE = 'MOVED.push("person");';
          let without = true;
          await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
            if (!without) return route.continue();
            const r = await answerOf(route), text = await r.text();
            assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
            await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
          });
          await floor(page, `${o.url}/app2`);
          await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
          const focus = focusOf(page), log = focus.getByRole("log", { name: "Menu 的對話" });
          await log.waitFor();
          // The head as it was before the panel was written again, and the conversation's list right after it.
          const was = await focus.evaluate((e: Element) => ({ head: e.children[0].outerHTML, next: e.children[1].className, hidden: (e.children[1] as HTMLElement).hidden }));
          assert.deepEqual(was, { head: '<div class="who-head plain"><div class="nm"><span>Menu</span></div><button type="button" class="btn sm">關閉</button></div>', next: "talk-box", hidden: false });
          assert.equal(await focus.locator(".person-head, .person-tools, .term-live, .term-read, .term-keys").count(), 0);
          assert.equal(await focus.getByRole("button", { name: /終端機|即時|唯讀/ }).count(), 0);
          assert.deepEqual(await lines(), { made: 0, open: 0 }, "no terminal is asked for");
          assert.equal(await page.evaluate(() => "Terminal" in window), false, "the emulator is not loaded");
          // Put back and loaded again: the same office, the head and the views.
          without = false;
          await page.reload();
          await hasRead(page);
          await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
          await focus.locator(".person-head").waitFor();
          await focus.getByRole("group", { name: "檢視" }).waitFor();
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, the keys under the live terminal (390 and 1440): each of the ten that send, as the office gets it; Ctrl and Alt locked for what is typed next and let go by it; the keys stay in the terminal; a phone's row is one line of keys a finger's size, in sight over an open keyboard", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: o.hub.offices.find((x) => x.name === "Shop")!.id, cwd: o.shop });
  // Their terminal takes every byte as a byte (raw: 3 is not a signal that ends what runs in it) and says READY once it does.
  for (const a of o.adapters) a.attach = () => ({ argv: ["/bin/sh", "-c", "stty raw -echo; printf READY; exec cat"], env: {} });
  const TEN: [string, number[]][] = [["1", [49]], ["2", [50]], ["3", [51]], ["↑", [27, 91, 65]], ["↓", [27, 91, 66]], ["⏎", [13]], ["Esc", [27]], ["Tab", [9]], ["Ctrl+C", [3]], ["Shift+Tab", [27, 91, 90]]];
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, phone), got: number[][] = [];
        page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/term/in")) got.push([...Buffer.from(JSON.parse(q.postData() || "{}").data || "", "base64")]); });
        try {
          await floor(page, `${o.url}/app2`);
          await floorOf(page).getByRole("button", { name: /Sora/ }).click();
          const focus = focusOf(page), host = focus.getByRole("group", { name: "即時終端機" }), keys = focus.getByRole("group", { name: "終端機按鍵" });
          if (phone) { await focus.getByRole("button", { name: "終端機", exact: true }).click(); await focus.getByRole("button", { name: "即時", exact: true }).click(); }
          await focus.getByText("即時，可以直接打字", { exact: true }).waitFor();
          await host.locator(".xterm-rows").filter({ hasText: "READY" }).waitFor();
          const key = (label: string) => keys.getByRole("button", { name: label, exact: true });
          const inTerm = () => host.evaluate((e: Element) => e.contains(document.activeElement) && (document.activeElement as Element).classList.contains("xterm-helper-textarea"));
          /** What the office was sent by `doing`, as bytes: all of it, once it is `want` long (a key's bytes go out together). */
          const sentBy = async (doing: () => Promise<unknown>, want: number, what = "") => { const from = got.length; await doing(); await soon(async () => got.slice(from).flat().length >= want, () => `${what} sent: ${JSON.stringify(got.slice(from))}`); return got.slice(from).flat(); };
          assert.deepEqual(await keys.getByRole("button").allInnerTexts(), [...TEN.map(([l]) => l), "Ctrl", "Alt"]);
          await host.click();
          assert.ok(await inTerm());

          // The ten that send: each once, the bytes of the table; the keys stay in the terminal after each.
          for (const [label, bytes] of TEN) {
            assert.deepEqual(await sentBy(() => key(label).click(), bytes.length, label), bytes, label);
            assert.ok(await inTerm(), `${label}: the focus is in the terminal`);
          }
          // Ctrl locked (said by aria-pressed and a mark), then c typed: 3, and Ctrl lets go by itself.
          const ctrl = key("Ctrl"), alt = key("Alt");
          assert.equal(await ctrl.getAttribute("aria-pressed"), "false");
          const before = got.length;
          await ctrl.click();
          assert.equal(await ctrl.getAttribute("aria-pressed"), "true");
          assert.equal(await ctrl.textContent(), "Ctrl●", "a mark beside the name, not its colour alone");
          assert.ok(await inTerm(), "Ctrl: the focus is in the terminal");
          assert.equal(got.length, before, "a lock sends nothing itself");
          assert.deepEqual(await sentBy(() => page.keyboard.type("c"), 1), [3]);
          await soon(async () => (await ctrl.getAttribute("aria-pressed")) === "false", "Ctrl lets go once used");
          assert.equal(await ctrl.textContent(), "Ctrl");
          assert.deepEqual(await sentBy(() => page.keyboard.type("c"), 1), [99], "let go: the next c is a c");
          // Alt locked, then b: Escape and b. Both locked, then c: Escape and 3. Locked and pressed again: let go, nothing sent.
          await alt.click();
          assert.equal(await alt.getAttribute("aria-pressed"), "true");
          assert.ok(await inTerm(), "Alt: the focus is in the terminal");
          assert.deepEqual(await sentBy(() => page.keyboard.type("b"), 2), [27, 98]);
          await soon(async () => (await alt.getAttribute("aria-pressed")) === "false", "Alt lets go once used");
          await ctrl.click(); await alt.click();
          assert.deepEqual(await sentBy(() => page.keyboard.type("c"), 2), [27, 3]);
          await ctrl.click();
          assert.equal(await ctrl.getAttribute("aria-pressed"), "true");
          await ctrl.click();
          assert.equal(await ctrl.getAttribute("aria-pressed"), "false");
          assert.deepEqual(await sentBy(() => page.keyboard.type("d"), 1), [100]);
          // A key pressed while Ctrl is locked is sent as it is (no letter comes first in it), and lets the lock go.
          await ctrl.click();
          assert.deepEqual(await sentBy(() => key("2").click(), 1), [50]);
          await soon(async () => (await ctrl.getAttribute("aria-pressed")) === "false", "a key lets the lock go too");
          assert.ok(await noSideways(page));

          if (phone) {
            // One line of keys, each a finger's size; the row is slid sideways by itself, the page is not.
            const boxes = await keys.getByRole("button").evaluateAll((all: Element[]) => all.map((e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, top: Math.round(r.top) }; }));
            assert.ok(boxes.every((r: any) => r.w >= 44 && r.h >= 44), JSON.stringify(boxes));
            assert.equal(new Set(boxes.map((r: any) => r.top)).size, 1, "one line");
            assert.ok(await keys.evaluate((e: Element) => e.scrollWidth > e.clientWidth && getComputedStyle(e).overflowX === "auto"), "the row itself is slid");
            // The keyboard opens (the part that can be seen gets shorter while the terminal takes keys, which is how keyboard.js knows):
            // the row is in sight above it, whole, with the terminal over it.
            const SEEN = 480;
            await page.setViewportSize({ width, height: SEEN });
            await page.waitForFunction(() => document.documentElement.classList.contains("kb-open"));
            await frames(page);
            const row = (await keys.boundingBox())!, box = (await host.boundingBox())!;
            assert.ok(row.y >= 0 && row.y + row.height <= SEEN, `the row is in sight: ${JSON.stringify(row)}`);
            assert.ok(box.y >= 0 && box.height >= 80 && box.y + box.height <= row.y + 1, `the terminal over it: ${JSON.stringify(box)}`);
            assert.ok(await inTerm());
            assert.deepEqual(await sentBy(() => key("3").click(), 1), [51], "and it still sends");
            if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g6-keys-kb-${width}.png` });
            await page.setViewportSize({ width, height });
            await page.waitForFunction(() => !document.documentElement.classList.contains("kb-open"));
          }
          await ctrl.click();
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g6-keys-${width}.png` });
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, the live terminal measured (390 and 1440, dark and light): the office says other things and the terminal is the one it was, its line too; the head's clock goes on in the node it is in; a phone's one tap takes the keys, from the box that speaks too, and over an open keyboard the panel is all that is seen, with the terminal, its keys and that box; a window made narrower and wide again is told to the office", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  let hired = 0;
  try {
    for (const scheme of ["dark", "light"] as const) for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${scheme} ${width}×${height}`, async () => {
        const { ctx, page, errors, lines } = await counted(b, o, width, height, phone, scheme), sizes: { cols: number; rows: number }[] = [];
        page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/term/size")) { const said = JSON.parse(q.postData() || "{}"); sizes.push({ cols: said.cols, rows: said.rows }); } });
        // The office says Sora has been at work for 65 seconds, so that a clock runs in the head of her panel.
        const since = Date.now() - 65_000;
        await ctx.route(/\/api\/state(\?|$)/, async (r: any) => {
          const res = await answerOf(r), state = await res.json();
          Object.assign(state.employees.find((x: any) => x.id === sora.id), { status: "working", currentTaskId: "tx" });
          state.tasks.push({ id: "tx", title: "盤點庫存", status: "running", assigneeId: sora.id, officeId: shop.id, createdAt: since, updatedAt: since });
          await r.fulfill({ response: res, json: state });
        });
        try {
          await floor(page, `${o.url}/app2`);
          await floorOf(page).getByRole("button", { name: /Sora/ }).click();
          const focus = focusOf(page), head = focus.locator(".person-head"), host = focus.getByRole("group", { name: "即時終端機" }), keys = focus.getByRole("group", { name: "終端機按鍵" }), say = focus.getByRole("textbox", { name: "對 Sora 說…" });
          if (phone) { await focus.getByRole("button", { name: "終端機", exact: true }).click(); await focus.getByRole("button", { name: "即時", exact: true }).click(); }
          await focus.getByText("即時，可以直接打字", { exact: true }).waitFor();
          const menu = host.locator(".xterm-rows").filter({ hasText: "2. Option B" });
          await menu.waitFor();
          const inTerm = () => host.evaluate((e: Element) => e.contains(document.activeElement) && (document.activeElement as Element).classList.contains("xterm-helper-textarea"));
          const inside = () => host.evaluate((e: Element) => { const h = e.getBoundingClientRect(), s = e.querySelector(".xterm-screen")!.getBoundingClientRect(); return s.width > 0 && s.left >= h.left - 1 && s.right <= h.right + 1 && s.top >= h.top - 1 && s.bottom <= h.bottom + 1; });
          assert.ok(await inside(), "what xterm draws is inside its box");
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g7-live-${scheme}-${width}.png` });

          // The office says two things that are nothing to this terminal (someone is hired, twice): the emulator's element is the one it was,
          // the line to the office the one it was, what is on its screen and what is half typed to her still there.
          await host.evaluate((e: Element) => { Object.assign(window, { __xterm: e.querySelector(".xterm"), __host: e }); });
          await say.fill("打到一半");
          for (let k = 0; k < 2; k++) {
            await hiredShows(page, () => o.hub.hire({ platform: "claude", role: "worker", name: `Nova${++hired}`, office: shop.id, cwd: o.shop }));
            assert.deepEqual(await host.evaluate((e: Element) => ({ host: e === (window as any).__host, xterm: e.querySelector(".xterm") === (window as any).__xterm })), { host: true, xterm: true }, `update ${k + 1}: the same element`);
            assert.deepEqual(await lines(), { made: 1, open: 1 }, `update ${k + 1}: the same line`);
            assert.equal(await say.inputValue(), "打到一半");
            assert.equal(await menu.count(), 1, "what was on its screen is there");
          }
          await floorOf(page).getByRole("button", { name: new RegExp(`Nova${hired}`) }).waitFor({ state: "attached" });

          // The head's clock, four minutes on: it says so in the node it was in, and the terminal is not touched by it.
          const tick = head.locator(".tick"), secs = (text: string) => { const m = /^(\d+):(\d\d)$/.exec(text); assert.ok(m, `a clock: ${text}`); return Number(m![1]) * 60 + Number(m![2]); };
          const was = secs((await tick.textContent()) ?? "");
          await tick.evaluate((e: Element) => { Object.assign(window, { __tick: e, __head: e.closest(".person-head") }); });
          await page.clock.setFixedTime(Date.now() + 4 * 60_000);
          await soon(async () => secs((await tick.textContent()) ?? "") >= was + 239, () => `the clock went on from ${was}`);
          assert.deepEqual(await tick.evaluate((e: Element) => ({ tick: e === (window as any).__tick, head: e.closest(".person-head") === (window as any).__head })), { tick: true, head: true });
          assert.deepEqual(await host.evaluate((e: Element) => e.querySelector(".xterm") === (window as any).__xterm), true);
          assert.deepEqual(await lines(), { made: 1, open: 1 });

          if (phone) {
            // One tap on the terminal and it takes the keys: with nothing in focus, and with the cursor in the box that speaks to her.
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await host.tap();
            assert.ok(await inTerm(), "one tap, from nothing");
            await say.tap();
            assert.equal(await say.evaluate((e: Element) => e === document.activeElement), true);
            await host.tap();
            assert.ok(await inTerm(), "one tap, from the box that speaks to her");
            // The keyboard opens (what can be seen gets shorter while the terminal takes keys): the panel is all of it, its head lower
            // than it was, the terminal 220 px high at least, and the keys and the box that speaks both in sight under it.
            const SEEN = 480, headWas = (await head.boundingBox())!.height;
            await page.setViewportSize({ width, height: SEEN });
            await page.waitForFunction(() => document.documentElement.classList.contains("kb-open"));
            await frames(page);
            const at = async (l: any) => { const r = (await l.boundingBox())!; return { top: Math.round(r.y), bottom: Math.round(r.y + r.height), height: Math.round(r.height), left: Math.round(r.x), right: Math.round(r.x + r.width) }; };
            const panel = await at(focus), term = await at(host), row = await at(keys), box = await at(say), top = await at(head);
            const seen = JSON.stringify({ panel, top, term, row, box });
            assert.deepEqual({ top: panel.top, bottom: panel.bottom, left: panel.left, right: panel.right }, { top: 0, bottom: SEEN, left: 0, right: width }, `the panel is all that is seen: ${seen}`);
            assert.ok(top.height < headWas, `the head is lower than it was (${headWas}): ${seen}`);
            assert.ok(term.height >= 220, `the terminal is 220 px high at least: ${seen}`);
            assert.ok(row.top >= term.bottom && row.bottom <= box.top && box.bottom <= SEEN, `the keys under the terminal, the box under them, all in sight: ${seen}`);
            assert.ok(await inside());
            assert.ok(await inTerm(), "the keyboard is the terminal's still");
            if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g7-keyboard-${scheme}-${width}.png` });
            await page.setViewportSize({ width, height });
            await page.waitForFunction(() => !document.documentElement.classList.contains("kb-open"));
          } else {
            // The window made narrower (1024) and wide again: the terminal has other columns, the office is told each time, and what it draws stays in its box.
            const first = Number(new URL(await page.evaluate(() => ((window as any).__lines[0] as EventSource).url)).searchParams.get("cols"));
            assert.ok(first > 20, `opened ${first} columns wide`);
            await page.setViewportSize({ width: 1024, height: 768 });
            await soon(async () => sizes.length > 0 && sizes.at(-1)!.cols !== first, () => `told of 1024: ${JSON.stringify(sizes)}`);
            await soon(inside, "inside its box at 1024");
            const narrow = sizes.at(-1)!.cols, told = sizes.length;
            assert.equal(await host.evaluate((e: Element) => e.querySelector(".xterm") === (window as any).__xterm), true);
            await page.setViewportSize({ width, height });
            await soon(async () => sizes.length > told && sizes.at(-1)!.cols === first, () => `told of ${width} again (${first}): ${JSON.stringify(sizes)}`);
            await soon(inside, "inside its box again");
            assert.notEqual(narrow, first);
            assert.ok(await noSideways(page));
            assert.deepEqual(await lines(), { made: 1, open: 1 }, "the same line through it all");
          }
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, 停止 in the head (390 and 1440): there for someone at work and for nobody free, waiting for the user or offline; pressed, the office is asked once (twice at once too) and the head says so; not reached, why, and nothing is sent again by itself; without its line in place.js it is not there and the rest is", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const hire = (name: string) => o.hub.hire({ platform: "claude", role: "worker", name, office: shop.id, cwd: o.shop });
  const sora = await hire("Sora"), mio = await hire("Mio"), nori = await hire("Nori"), rin = await hire("Rin");
  // The office's side: how often Sora's agent was told to stop.
  let stops = 0;
  const agent = o.adapters.find((a, i) => i === o.adapters.length - 4)!, was = agent.interrupt.bind(agent);
  agent.interrupt = async () => { stops++; await was(); };
  // Every one has a terminal the office can show.
  for (const a of o.adapters) a.attach = () => ({ argv: ["/bin/sh", "-c", "exec cat"], env: {} });
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, phone), asked: string[] = [];
        page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/interrupt")) asked.push(JSON.parse(q.postData() || "{}").employeeId); });
        // The office says Sora has been at work for 65 seconds, that Nori waits for the user and that Rin is offline.
        const since = Date.now() - 65_000;
        await ctx.route(/\/api\/state(\?|$)/, async (r: any) => {
          const res = await answerOf(r), state = await res.json();
          Object.assign(state.employees.find((x: any) => x.id === sora.id), { status: "working", currentTaskId: "tx" });
          Object.assign(state.employees.find((x: any) => x.id === rin.id), { status: "offline" });
          Object.assign(state.employees.find((x: any) => x.id === nori.id), { status: "waiting" });
          state.tasks.push({ id: "tx", title: "盤點庫存", status: "running", assigneeId: sora.id, officeId: shop.id, createdAt: since, updatedAt: since });
          await r.fulfill({ response: res, json: state });
        });
        // place.js as the page gets it, the file untouched: the line that adds 停止 taken out while `without` holds.
        const LINE = 'MOVED.push("stop");';
        let without = true;
        await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
          if (!without) return route.continue();
          const r = await answerOf(route), text = await r.text();
          assert.ok(text.includes(`\n${LINE}\n`), "the line as place.js has it, on a line of its own");
          await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
        });
        try {
          const focus = focusOf(page), head = focus.locator(".person-head"), stop = head.getByRole("button", { name: "停止", exact: true });
          /** Their panel, from the floor (the one that is open is closed first where it covers the floor). */
          const press = async (name: string) => {
            if (await head.count() && width < 1280) { await head.getByRole("button", { name: "關閉" }).click(); await head.waitFor({ state: "detached" }); }
            await floorOf(page).getByRole("button", { name: new RegExp(name) }).first().click();
            await head.filter({ hasText: name }).waitFor();
            return (await head.locator(".st-word").textContent()) ?? "";
          };
          // Without the line: someone at work has no 停止, and the head is there with all else: the state and its clock, 說話, 關閉, the views.
          await floor(page, `${o.url}/app2`);
          assert.equal(await press("Sora"), "工作中");
          assert.match((await head.locator(".tick").textContent()) ?? "", /^\d+:\d\d$/);
          assert.equal(await stop.count(), 0, "no 停止 without its line");
          assert.equal(await page.getByText("停止").count(), 0);
          assert.deepEqual(await head.getByRole("button").evaluateAll((all: Element[]) => all.map((e) => e.getAttribute("aria-label") ?? e.textContent)), ["說話", "關閉"]);
          await focus.getByRole("group", { name: "檢視" }).getByRole("button", { name: "終端機", exact: true }).waitFor();
          await focus.getByRole("textbox", { name: "對 Sora 說…" }).waitFor();

          // With it (the page loaded again, the same office): 停止 between 說話 and 關閉 for Sora, who is at work.
          without = false;
          await floor(page, `${o.url}/app2`);
          await page.reload();
          await hasRead(page);
          const unfold = floorOf(page).getByRole("button", { name: /展開/ });
          if (await unfold.count()) await unfold.first().click();
          // Nobody who is free, waits for the user or is offline has it.
          for (const [name, word] of [["Mio", "待命"], ["Nori", "等你"], ["Rin", "離線"]] as const) {
            assert.equal(await press(name), word, name);
            assert.equal(await stop.count(), 0, `${name} (${word}) has no 停止`);
          }
          assert.equal(await press("Sora"), "工作中");
          await stop.waitFor();
          assert.deepEqual(await head.getByRole("button").evaluateAll((all: Element[]) => all.map((e) => e.getAttribute("aria-label") ?? e.textContent)), ["說話", "停止", "關閉"]);
          const box = (await stop.boundingBox())!;
          if (phone) {
            // A finger's size; its word is not shown and the button is named all the same.
            assert.ok(box.height >= 44 && box.width >= 44, JSON.stringify(box));
            assert.equal(await stop.getByText("停止", { exact: true }).isVisible(), false, "only the sign on a phone");
            assert.equal(await stop.getAttribute("aria-label"), "停止");
          } else assert.equal(await stop.getByText("停止", { exact: true }).isVisible(), true);
          assert.ok(await noSideways(page));

          // Pressed twice at once: the office is asked once, Sora's agent is told once, and the head says so (a status, not an alert).
          const before = stops;
          await stop.dblclick();
          const said = head.getByRole("status").filter({ hasText: "請 Sora 停下來了" });
          await said.waitFor();
          assert.equal(await said.textContent(), "請 Sora 停下來了");
          assert.deepEqual(asked, [sora.id], "asked once, for Sora");
          assert.equal(stops, before + 1, "her agent was told once");
          assert.equal(await stop.isEnabled(), true);
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g8-stop-${width}.png` });

          // The office cannot be reached for this (the request is cut): why, in Chinese, as an alert; nothing sent again by itself.
          let cut = true;
          await page.route(/\/api\/interrupt$/, (r: any) => (cut ? r.abort() : r.continue()));
          await stop.click();
          const why = head.getByRole("alert");
          await why.waitFor();
          assert.equal(await why.textContent(), "連不到 Atrium，沒有請他停下來。連上後再按一次。");
          assert.equal(await said.count(), 0, "what was done is no longer said");
          assert.equal(stops, before + 1, "nothing reached the office");
          // The office is read again and time passes for the page: still asked twice in all, the second the one that was cut.
          await hiredShows(page, () => hire(`Nova${width}`));
          assert.equal(asked.length, 2, "not sent again by itself");
          assert.equal(stops, before + 1);
          assert.equal(await why.count(), 1, "why stays until pressed again");
          // Reached again: pressed, done.
          cut = false;
          await stop.click();
          await said.waitFor();
          assert.equal(await why.count(), 0);
          assert.equal(stops, before + 2);
          assert.equal(asked.length, 3);
          // The only thing that went wrong on the page is the request that was cut.
          assert.ok(errors.length <= 1 && errors.every((e) => /api\/interrupt/.test(e)), JSON.stringify(errors));
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, what they are at in their conversation (390 and 1440): 正在做 with three lines at most, renewed in place; 等你 with 到終端機回答; a card's 開終端機; the awkward words to the letter; without \"person\" the old page is named as before", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  // Their terminal as the office reads it: what was said to them, then what they did, the last of it `last`.
  let last: string[] = [];
  const reads = () => ["❯ 數一下箱子", "", "⏺ 很早以前做的", "", ...last.flatMap((l) => [`⏺ ${l}`, ""])].join("\n");
  Object.assign(o.adapters.at(-1)!, { name: "tmux", screen: async () => reads() });
  const rec = o.record(sora.id);
  rec.add(rec.line("user", "先數箱子"));
  for (let i = 1; i <= 30; i++) rec.add(rec.line("assistant", [{ type: "text", text: `對話裡的第 ${i} 句，這一區有 ${i + 1} 箱。` }]));
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, phone), screens: string[] = [];
        page.on("request", (q: any) => { if (new URL(q.url()).pathname.startsWith("/api/screen/")) screens.push(q.url()); });
        // What the office says of Sora (its own answer but for these words), and a card of someone who waits in their terminal.
        let status = "working", card = false, without = false;
        const since = Date.now() - 65_000;
        await ctx.route(/\/api\/state(\?|$)/, async (r: any) => {
          const res = await answerOf(r), state = await res.json();
          Object.assign(state.employees.find((x: any) => x.id === sora.id), { status, ...(status === "working" ? { currentTaskId: "tx" } : {}) });
          state.tasks.push({ id: "tx", title: "盤點庫存", status: "running", assigneeId: sora.id, officeId: shop.id, createdAt: since, updatedAt: since });
          await r.fulfill({ response: res, json: state });
        });
        await ctx.route(/\/api\/needs(\?|$)/, async (r: any) => {
          const res = await answerOf(r), j = await res.json();
          if (card) j.needs.push({ id: `waiting:${sora.id}:${since}`, kind: "waiting", title: "Sora 在終端機裡等你", text: "Sora 已經在終端機裡等了 1 分鐘。", options: [], office: "Shop", since });
          await r.fulfill({ response: res, json: j });
        });
        await page.route(/\/web\/place\.js(\?|$)/, async (route: any) => {
          if (!without) return route.continue();
          const r = await answerOf(route), text = await r.text(), LINE = 'MOVED.push("person");';
          assert.ok(text.includes(`\n${LINE}\n`));
          await route.fulfill({ response: r, body: text.replace(`\n${LINE}\n`, "\n\n") });
        });
        try {
          const focus = focusOf(page), head = focus.locator(".person-head"), views = focus.getByRole("group", { name: "檢視" });
          const log = focus.getByRole("log", { name: "Sora 的對話" }), list = log.locator("..");
          const doing = focus.getByRole("status", { name: "Sora 正在做" }), waits = focus.getByRole("status", { name: "Sora 等你" });
          const lines = (l: any) => l.locator(".talk-doing-line").allTextContents();
          const live = focus.getByRole("group", { name: "即時終端機" });
          /** The office is read again by the page (someone is hired, which it tells every page), so what it says of Sora now is drawn. */
          let hired = 0;
          const told = () => readsAgain(page, () => o.hub.hire({ platform: "claude", role: "worker", name: `N${width}x${++hired}`, office: shop.id, cwd: o.shop }));
          const toSora = async () => {
            await floor(page, `${o.url}/app2`);
            await floorOf(page).getByRole("button", { name: /Sora/ }).first().click();
            await head.waitFor();
            if (!phone) await views.getByRole("button", { name: "對話", exact: true }).click();
            await log.getByText("對話裡的第 30 句").waitFor();
          };

          // 1. At work: the last thing of the conversation is 正在做 with the last three lines of their terminal, after every turn.
          last = ["第一區看完了", "第二區看完了", "第三區看完了", "第四區看完了"];
          await toSora();
          await doing.waitFor();
          assert.equal(await doing.locator("b").textContent(), "正在做");
          assert.deepEqual(await lines(doing), ["第二區看完了", "第三區看完了", "第四區看完了"]);
          assert.equal(await doing.evaluate((e: Element) => e.parentElement!.lastElementChild === e && !!e.closest('[role="log"]')), true, "the last thing of the conversation");
          assert.equal(await doing.getByRole("button").count(), 0, "nothing to answer while at work");
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g9-doing-${width}.png` });
          // The lines change: the block is the same element with other words, the turns are the same elements, and where the reader was stays.
          await scrollTo(list, 120);
          const mark = () => log.evaluate((e: Element) => { const all = [...e.querySelectorAll(".talk-doing, article")]; for (const x of all) (x as any).__kept = true; return all.length; });
          const kept = () => log.evaluate((e: Element) => [...e.querySelectorAll(".talk-doing, article")].filter((x) => (x as any).__kept).length);
          const marked = await mark(), was = await place(list);
          assert.ok(marked > 20 && was.top === 120, JSON.stringify({ marked, was }));
          last = [...last, "第五區看完了"];
          await soon(async () => (await lines(doing)).join() === "第三區看完了,第四區看完了,第五區看完了", "the block shows the new last lines");
          assert.equal(await kept(), marked, "no element of the conversation was made again, the block neither");
          assert.equal((await place(list)).top, was.top, "where the reader was");
          // At the end of it, it is followed: the block's new line is in sight.
          await scrollTo(list, "bottom");
          last = [...last, "第六區看完了"];
          await soon(async () => (await lines(doing)).at(-1) === "第六區看完了", "the next line");
          await frames(page);
          assert.ok((await place(list)).fromBottom <= 2, "followed at the end");

          // 4. The awkward words as the last three lines: to the letter, and nothing of them is run or made an element.
          for (const three of [SQUARE.slice(0, 3), ANGLE.slice(0, 3), [ANGLE[3], ANGLE[4], COLOUR]]) {
            last = ["前面的", ...three];
            const want = three.map((x) => (x === COLOUR ? COLOUR_READ : x));
            await soon(async () => (await lines(doing)).join("\n") === want.join("\n"), () => `the three lines to the letter: ${want.join(" | ").slice(0, 80)}`);
            assert.equal(await doing.locator(".talk-doing-line *").count(), 0, "text and only text");
          }
          assert.equal(await page.evaluate(() => (window as any).__ran), undefined);
          assert.ok(await noSideways(page));
          last = [LONG];
          await soon(async () => (await lines(doing)).at(-1) === LONG, "a line of 2000 letters, whole");
          assert.ok(await noSideways(page), "a long line wraps");

          // 2. They wait for the user: 等你, their last lines, and 到終端機回答, which goes to their terminal, live, its keys in sight.
          last = ["要不要連小箱子一起數？", "1. 要", "2. 不要"];
          status = "waiting";
          await told();
          await waits.waitFor();
          assert.equal(await doing.count(), 0);
          await soon(async () => (await lines(waits)).join() === "要不要連小箱子一起數？,1. 要,2. 不要", "what they ask, from their terminal");
          const answer = waits.getByRole("button", { name: "到終端機回答", exact: true });
          if (phone) assert.ok((await answer.boundingBox())!.height >= 44);
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g9-waits-${width}.png` });
          const asked = screens.length;
          await answer.click();
          await live.waitFor();
          assert.equal(await views.getByRole("button", { name: "終端機", exact: true }).getAttribute("aria-pressed"), "true");
          const keys = focus.getByRole("group", { name: "終端機按鍵" }), kb = (await keys.boundingBox())!;
          assert.ok(await keys.isVisible() && kb.y >= 0 && kb.y + kb.height <= height, `the keys are in sight: ${JSON.stringify(kb)}`);
          assert.equal(await log.isVisible(), false);
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g9-answer-${width}.png` });
          // Under the terminal the conversation does not go on reading their screen.
          await told();
          const quiet = screens.length;
          await told();
          assert.ok(screens.length === quiet && quiet <= asked + 1, `their screen is not read for the conversation while the terminal is the view: ${asked} ${quiet} ${screens.length}`);
          // Someone free has no such block.
          status = "idle";
          await told();
          await views.getByRole("button", { name: "對話", exact: true }).click();
          await log.getByText("對話裡的第 30 句").waitFor();
          await soon(async () => (await head.locator(".st-word").textContent()) === "待命", "the office says they are free");
          assert.equal(await focus.locator(".talk-doing").count(), 0);

          // 3. A card of someone who waits in their terminal: 開終端機 opens their panel at their terminal (a phone: from the 待辦 tab).
          status = "waiting";
          card = true;
          await go(page, `${o.url}/app2`);
          await hasRead(page);
          if (phone) await tabBar(page).getByText("待辦").click();
          const need = (phone ? page.getByRole("region", { name: "主欄" }) : rightOf(page)).getByRole("article").filter({ hasText: "Sora 在終端機等你" });
          await need.waitFor();
          assert.equal(await need.getByText("到舊畫面開終端機").count(), 0);
          await need.getByRole("button", { name: "開終端機", exact: true }).click();
          await head.filter({ hasText: "Sora" }).waitFor();
          await live.waitFor();
          assert.equal(await views.getByRole("button", { name: "終端機", exact: true }).getAttribute("aria-pressed"), "true");
          assert.equal(await focus.isVisible(), true);
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g9-card-${width}.png` });
          assert.deepEqual(errors, []);

          // 5. Without "person" (its line taken out of place.js as the page gets it): the card names the old page as before, an offline
          // person's box too, and nobody's screen is read for the conversation.
          without = true;
          await go(page, `${o.url}/app2`);
          await hasRead(page);
          if (phone) await tabBar(page).getByText("待辦").click();
          await need.waitFor();
          assert.equal(await need.getByRole("button", { name: "開終端機", exact: true }).count(), 0);
          assert.equal(await need.getByRole("link", { name: "到舊畫面開終端機", exact: true }).getAttribute("href"), "/app1#board");
          const before = screens.length;
          await need.getByRole("button", { name: "看 Sora 的對話", exact: true }).click();
          await log.getByText("對話裡的第 30 句").waitFor();
          assert.equal(await focus.locator(".talk-doing").count(), 0, "no block without the switch");
          status = "offline";
          await told();
          await focus.getByRole("note").filter({ hasText: "Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話到舊畫面看 Sora 的終端機。" }).waitFor();
          assert.equal(await focus.getByRole("button", { name: "看 Sora 的終端機" }).count(), 0);
          assert.equal(screens.length, before, "their screen is not asked for");
          // With it again: the same person, offline, has the button, which goes to their terminal.
          without = false;
          await toSora();
          const why = focus.getByRole("note").filter({ hasText: "Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話可以看 Sora 的終端機。" });
          await why.waitFor();
          assert.equal(await focus.locator(".talk-doing").count(), 0, "nothing is said to be done by someone offline");
          await why.getByRole("button", { name: "看 Sora 的終端機", exact: true }).click();
          await soon(async () => (await views.getByRole("button", { name: "終端機", exact: true }).getAttribute("aria-pressed")) === "true", "at their terminal");
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

// ---- What goes wrong around a person's terminal (g10): no terminal, the office out of reach, not signed in, two tabs, let go ----
/** Only what the page's own program got wrong: a resource the office refused or that could not be fetched is the browser's note of it, not an error of the page. */
const ofProgram = (errors: string[]) => errors.filter((e) => !/Failed to load resource|net::ERR_/.test(e));

test("/app2, someone who has no terminal (390 and 1440): the live view says 終端機關了 and waits, the read one says 這個人沒有終端機可以看, the conversation is whole and says nothing of what they do", async (t) => {
  const b = await browser(t);
  if (!b) return;
  // An office whose agents have no terminal to show (the tests' own adapter has none unless it is given one).
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  const rec = o.record(sora.id);
  rec.add(rec.line("user", "先數箱子"));
  rec.add(rec.line("assistant", [{ type: "text", text: "大箱子一共 28 箱。" }]));
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors, lines } = await counted(b, o, width, height, phone);
        // The office says they are at work, so the conversation would say what they do if their terminal could be read.
        await ctx.route(/\/api\/state(\?|$)/, async (r: any) => { const res = await answerOf(r), j = await res.json(); Object.assign(j.employees.find((x: any) => x.id === sora.id), { status: "working" }); await r.fulfill({ response: res, json: j }); });
        try {
          await floor(page, `${o.url}/app2`);
          await floorOf(page).getByRole("button", { name: /Sora/ }).first().click();
          const focus = focusOf(page), views = focus.getByRole("group", { name: "檢視" }), log = focus.getByRole("log", { name: "Sora 的對話" });
          const pick = (name: string) => focus.getByRole("button", { name, exact: true });
          await focus.locator(".person-head").waitFor();
          // The conversation: whole, with the box to speak in; no 正在做, since nothing can be read of their terminal.
          if (!phone) await pick("對話").click();
          await log.getByText("大箱子一共 28 箱。").waitFor();
          await page.waitForResponse((r: any) => new URL(r.url()).pathname === `/api/screen/${sora.id}`);
          await frames(page);
          assert.equal(await focus.locator(".talk-doing").count(), 0);
          assert.equal(await focus.getByRole("textbox", { name: "對 Sora 說…" }).isEnabled(), true);
          assert.equal(await views.locator(".person-tools-now").textContent(), "", "at the conversation the row says nothing: 對話 is pressed, which says it");
          assert.equal(await page.getByText("你們的往來").count(), 0);
          // Only read: it says there is none, in Chinese, where the screen would be.
          await pick("終端機").click();
          if (!phone) await pick("唯讀").click();
          const term = focus.getByRole("group", { name: "Sora 的終端機" });
          await term.getByText("這個人沒有終端機可以看", { exact: true }).waitFor();
          assert.equal(await term.getByRole("alert").count(), 0, "said where the screen would be, not as something gone wrong");
          assert.equal(await views.getByText("終端機・唯讀", { exact: true }).count(), 1);
          // Live: the office has no terminal to open, so the line ends at once: 終端機關了, with 重新連線, and it is not tried again by itself.
          const asked: string[] = [], whyLine = focus.locator(".person-tools-why");
          page.on("request", (q: any) => { if (new URL(q.url()).pathname === `/api/screen/${sora.id}`) asked.push(q.method()); });
          await pick("即時").click();
          await views.getByText("終端機關了", { exact: true }).waitFor();
          const again = pick("重新連線");
          await again.waitFor();
          // Why, under the row: the office is asked once (what the terminal only read asks) and its answer said in the same words.
          await whyLine.getByText("這個人沒有終端機可以看", { exact: true }).waitFor();
          assert.equal(await whyLine.count(), 1);
          assert.equal(await whyLine.getByRole("link").count(), 0);
          assert.deepEqual(asked, ["GET"], "asked once why");
          const made = (await lines()).made;
          await hiredShows(page, () => o.hub.hire({ platform: "claude", role: "worker", name: `N${width}`, office: shop.id, cwd: o.shop }));
          assert.deepEqual(await lines(), { made, open: 0 }, "not tried again by itself");
          await page.waitForTimeout(3_000);
          assert.deepEqual(asked, ["GET"], "why is not asked again by itself (a reading every 2.5 s would have been by now)");
          await again.click();
          await soon(async () => (await lines()).made === made + 1 && (await lines()).open === 0, "asked once more when told to, and ended again");
          await views.getByText("終端機關了", { exact: true }).waitFor();
          await soon(async () => asked.length === 2, () => `each end asks why once: ${asked.length}`);
          await whyLine.getByText("這個人沒有終端機可以看", { exact: true }).waitFor();
          {
            const at = (await whyLine.boundingBox())!;
            assert.ok(at.x >= 0 && at.x + at.width <= width && at.y >= 0 && at.y + at.height <= height, `why is on the screen: ${JSON.stringify(at)}`);
            assert.equal(await whyLine.evaluate((e: HTMLElement) => e.scrollWidth > e.clientWidth), false, "whole");
          }
          // The conversation, and the terminal only read: no such line there.
          await pick("唯讀").click();
          await views.getByText("終端機・唯讀", { exact: true }).waitFor();
          assert.equal(await whyLine.count(), 0);
          await pick("即時").click();
          await whyLine.getByText("這個人沒有終端機可以看", { exact: true }).waitFor();
          assert.equal(await focus.getByRole("group", { name: "終端機按鍵" }).getByRole("button").count(), 12, "the keys are there, and send nothing without a line");
          assert.ok(await noSideways(page));
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g10-none-${width}.png` });
          assert.deepEqual(ofProgram(errors), []);
          // The page loaded again: no panel is open (who was open is kept in the page's memory alone), and the address names no person.
          await page.reload();
          await hasRead(page);
          assert.equal(await focus.locator(".person-head").count(), 0);
          assert.equal(await page.getByRole("group", { name: "檢視" }).count(), 0);
          assert.doesNotMatch(page.url(), new RegExp(sora.id));
          assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage).filter((k) => /view|person|term/i.test(k)), Object.keys(sessionStorage).filter((k) => /view|person|term/i.test(k))]), [[], []]);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, the office goes out of reach while a terminal is open: the read one keeps the screen it had and says 讀不到終端機：連不到辦公室; the live one keeps what it printed, says 終端機關了 and does not connect again by itself", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  let closed = false;
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  Object.assign(o.adapters.at(-1)!, { name: "tmux", screen: async () => screenOf() });
  try {
    // Two pages of one browser: a phone at Sora's terminal, only read; a wide one at Menu's, live.
    const read = await open(b, o, 390, 844, true), live = await counted(b, o, 1440, 900, false);
    try {
      await floor(read.page, `${o.url}/app2`);
      await floorOf(read.page).getByRole("button", { name: /Sora/ }).first().click();
      const rf = focusOf(read.page), term = rf.getByRole("group", { name: "Sora 的終端機" });
      await rf.getByRole("button", { name: "終端機", exact: true }).click();
      await term.getByText("只要數大箱子就好").waitFor();
      await floor(live.page, `${o.url}/app2`);
      await floorOf(live.page).getByRole("button", { name: /Menu/ }).first().click();
      const lf = focusOf(live.page), host = lf.getByRole("group", { name: "即時終端機" }), menu = host.locator(".xterm-rows").filter({ hasText: "2. Option B" });
      await lf.getByText("即時，可以直接打字", { exact: true }).waitFor();
      await menu.waitFor();
      assert.deepEqual(await live.lines(), { made: 1, open: 1 });
      // The office is gone: its program stops answering, for real.
      await o.close();
      closed = true;
      // Only read: the next reading fails; why is said as an alert and the screen read before stays under it.
      const why = term.getByRole("alert");
      await why.waitFor();
      assert.equal(await why.textContent(), "讀不到終端機：連不到辦公室");
      assert.equal(await term.getByText("只要數大箱子就好").count(), 1, "the screen it had stays");
      assert.equal(await term.getByText("第 40 區看完了").count(), 1);
      assert.ok(await noSideways(read.page));
      if (process.env.ATRIUM_SHOT) await read.page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g10-unreachable-read-390.png` });
      // Live: the line ended; it says so, what was printed is still there, 重新連線 waits, and no line was made meanwhile.
      await lf.getByRole("group", { name: "檢視" }).getByText("終端機關了", { exact: true }).waitFor();
      await lf.getByRole("button", { name: "重新連線", exact: true }).waitFor();
      assert.equal(await menu.count(), 1, "what it printed stays");
      assert.deepEqual(await live.lines(), { made: 1, open: 0 });
      // It was live before it ended: no reason is asked for and none is said.
      const lwhy = lf.locator(".person-tools-why"), asked: string[] = [];
      live.page.on("request", (q: any) => { if (new URL(q.url()).pathname.startsWith("/api/screen/")) asked.push(q.url()); });
      await frames(live.page);
      assert.equal(await lwhy.count(), 0);
      // Asked to connect again while the office is still away: one more try, ended again, said the same; nothing breaks.
      await lf.getByRole("button", { name: "重新連線", exact: true }).click();
      await soon(async () => { const l = await live.lines(); return l.made === 2 && l.open === 0; }, "one more try, which ends");
      await lf.getByRole("group", { name: "檢視" }).getByText("終端機關了", { exact: true }).waitFor();
      // This try ended before it was live: why is asked once, cannot be, and that is said.
      await lwhy.getByText("連不到辦公室", { exact: true }).waitFor();
      assert.equal(asked.length, 1, "asked once why");
      await live.page.waitForTimeout(3_000);
      assert.equal(asked.length, 1, "and not again by itself");
      assert.deepEqual(await live.lines(), { made: 2, open: 0 }, "no line made by itself");
      if (process.env.ATRIUM_SHOT) await live.page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g10-unreachable-live-1440.png` });
      assert.deepEqual(ofProgram(read.errors), []);
      assert.deepEqual(ofProgram(live.errors), []);
    } finally { await read.ctx.close(); await live.ctx.close(); }
  } finally { if (!closed) await o.close(); }
});

test("/app2, the browser is signed out while a terminal is open (1440): the read one says 這個瀏覽器還沒有登入 with the way to sign in and keeps its screen; the live one, tried, ends and says 終端機關了; nothing of the page's program fails; signed in again, 再試一次 reads on", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  let more: string[] = [];
  Object.assign(o.adapters.at(-1)!, { name: "tmux", screen: async () => screenOf(more) });
  try {
    const { ctx, page, errors, lines } = await counted(b, o, 1440, 900, false);
    try {
      await floor(page, `${o.url}/app2`);
      await floorOf(page).getByRole("button", { name: /Sora/ }).first().click();
      const focus = focusOf(page), views = focus.getByRole("group", { name: "檢視" }), term = focus.getByRole("group", { name: "Sora 的終端機" });
      await focus.getByText("即時，可以直接打字", { exact: true }).waitFor();
      await focus.getByRole("button", { name: "唯讀", exact: true }).click();
      await term.getByText("只要數大箱子就好").waitFor();
      const kept = await ctx.cookies();
      await ctx.clearCookies();
      // The next reading is refused: it says so with the way to sign in, the screen it had stays, and it stops asking.
      const banner = term.getByRole("alert").filter({ hasText: "這個瀏覽器還沒有登入，讀不到終端機。" });
      await banner.waitFor();
      assert.equal(await banner.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
      assert.equal(await term.getByText("只要數大箱子就好").count(), 1, "the screen it had stays");
      // Live, tried while signed out: the office refuses the line; 終端機關了 and 重新連線, no line left open.
      const made = (await lines()).made;
      await focus.getByRole("button", { name: "即時", exact: true }).click();
      await views.getByText("終端機關了", { exact: true }).waitFor();
      await focus.getByRole("button", { name: "重新連線", exact: true }).waitFor();
      assert.deepEqual(await lines(), { made: made + 1, open: 0 });
      // Why: this browser is not signed in, with the way to sign in. Said once on the page: under the row, or (once the page itself
      // has been refused) over the floor, where the page says it of the whole office.
      const whyLine = focus.locator(".person-tools-why"), whole = page.getByText("這個瀏覽器還沒有登入，讀不到辦公室。");
      await whyLine.or(whole).first().waitFor();
      await frames(page);
      const said = [await whyLine.count(), await whole.count()];
      t.diagnostic(`signed out, live: under the row ${said[0]}, of the whole office ${said[1]}`);
      assert.equal(said[0] + said[1], 1, "that the terminal is not there for want of signing in is said in one place");
      if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/x9-signed-out-1440.png` });
      if (said[0]) {
        assert.equal(await whyLine.textContent(), "這個瀏覽器還沒有登入，讀不到終端機。去登入");
        assert.equal(await whyLine.getByRole("link", { name: "去登入" }).getAttribute("href"), "/login?next=%2Fapp2");
      }
      assert.deepEqual(ofProgram(errors), [], "nothing of the page's program failed");
      if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/g10-signed-out-1440.png` });
      // Signed in again (the same session put back): 再試一次 reads, and what the terminal says now is drawn.
      await focus.getByRole("button", { name: "唯讀", exact: true }).click();
      await banner.waitFor();
      await ctx.addCookies(kept);
      more = ["登入之後才有的一行"];
      await banner.getByRole("button", { name: "再試一次" }).click();
      await term.getByText("登入之後才有的一行").waitFor();
      assert.equal(await term.getByRole("alert").count(), 0);
      assert.deepEqual(ofProgram(errors), []);
      // Signed out again, live tried, and then 重整 (the page loaded again, and refused): the page says it of the whole office with
      // the way to sign in; no panel is open then, so the line under the row is not there too.
      await ctx.clearCookies();
      await focus.getByRole("button", { name: "即時", exact: true }).click();
      await whyLine.getByText("這個瀏覽器還沒有登入，讀不到終端機。").waitFor();
      await page.getByTitle("重新整理", { exact: true }).click();
      await whole.waitFor();
      await frames(page);
      assert.equal(await whyLine.count(), 0, "said once: by the page, of the whole office");
      if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/x9-signed-out-whole-1440.png` });
      assert.equal(await views.count(), 0, "no panel is open on a page loaded again");
      assert.deepEqual(ofProgram(errors), []);
    } finally { await ctx.close(); }
  } finally { await o.close(); }
});

test("/app2, two tabs of one browser at the same person's live terminal: the office opens a terminal for each, both get what it prints, and one tab closed leaves the other as it was", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  // Sora's terminal, as the office opens it for a viewer: each viewer is shown the same thing going on (a file that grows), as two
  // viewers of one real terminal are. How often the office opened one is counted.
  const file = join(o.dir, "sora-terminal.txt");
  writeFileSync(file, "FIRST LINE\n");
  let attached = 0;
  o.adapters.at(-1)!.attach = () => { attached++; return { argv: ["/usr/bin/tail", "-n", "+1", "-f", file], env: {} }; };
  try {
    const one = await counted(b, o, 1440, 900, false), two = await one.ctx.newPage(), errors2: string[] = [];
    two.on("pageerror", (e: Error) => errors2.push(String(e)));
    try {
      const at = async (page: any) => {
        await floor(page, `${o.url}/app2`);
        await floorOf(page).getByRole("button", { name: /Sora/ }).first().click();
        await focusOf(page).getByText("即時，可以直接打字", { exact: true }).waitFor();
        return focusOf(page).getByRole("group", { name: "即時終端機" }).locator(".xterm-rows");
      };
      const rows1 = await at(one.page), rows2 = await at(two);
      await rows1.filter({ hasText: "FIRST LINE" }).waitFor();
      await rows2.filter({ hasText: "FIRST LINE" }).waitFor();
      assert.equal(attached, 2, "the office opened a terminal for each tab: two viewers");
      // What the terminal prints next reaches both.
      appendFileSync(file, "SECOND LINE\n");
      await rows1.filter({ hasText: "SECOND LINE" }).waitFor();
      await rows2.filter({ hasText: "SECOND LINE" }).waitFor();
      // One tab closed: the other is still live and still gets what is printed; no terminal more was opened for it.
      await one.page.close();
      appendFileSync(file, "THIRD LINE\n");
      await rows2.filter({ hasText: "THIRD LINE" }).waitFor();
      assert.equal(await focusOf(two).getByText("即時，可以直接打字", { exact: true }).count(), 1);
      assert.equal(await focusOf(two).getByRole("button", { name: "重新連線" }).count(), 0);
      assert.equal(attached, 2);
      assert.deepEqual(ofProgram(one.errors), []);
      assert.deepEqual(errors2, []);
    } finally { await one.ctx.close(); }
  } finally { await o.close(); }
});

test("/app2, the person is let go while their panel is open (390 and 1440), at their live terminal and at their conversation: the panel closes, its line to the office too, the floor is there without them, and nothing of the page's program fails", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const attach = () => ({ argv: ["/bin/sh", "-c", "printf READY; exec cat"], env: {} });
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      for (const view of ["即時終端機", "對話"] as const) {
        await t.test(`${width}×${height}, ${view}`, async () => {
          const name = `Sora${width}${view === "對話" ? "t" : "l"}`, sora = await o.hub.hire({ platform: "claude", role: "worker", name, office: shop.id, cwd: o.shop });
          o.adapters.at(-1)!.attach = attach;
          const { ctx, page, errors, lines } = await counted(b, o, width, height, phone);
          try {
            await floor(page, `${o.url}/app2`);
            await floorOf(page).getByRole("button", { name: new RegExp(name) }).first().click();
            const focus = focusOf(page), head = focus.locator(".person-head");
            await head.filter({ hasText: name }).waitFor();
            if (view === "即時終端機") {
              if (phone) { await focus.getByRole("button", { name: "終端機", exact: true }).click(); await focus.getByRole("button", { name: "即時", exact: true }).click(); }
              await focus.getByText("即時，可以直接打字", { exact: true }).waitFor();
              assert.deepEqual(await lines(), { made: 1, open: 1 });
            } else {
              if (!phone) await focus.getByRole("button", { name: "對話", exact: true }).click();
              await focus.getByRole("textbox", { name: `對 ${name} 說…` }).waitFor();
            }
            // Let go, at the office.
            await o.hub.fire(sora.id);
            await head.waitFor({ state: "detached" });
            assert.equal(await focus.getByRole("group", { name: "即時終端機" }).count(), 0);
            assert.equal(await focus.getByRole("textbox", { name: `對 ${name} 說…` }).count(), 0);
            assert.equal((await lines()).open, 0, "no line to the office is left open");
            // The floor is there, without them; someone else can be pressed.
            assert.equal(await floorOf(page).getByRole("button", { name: new RegExp(name) }).count(), 0);
            assert.equal(await floorOf(page).isVisible(), true);
            await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
            await head.filter({ hasText: "Menu" }).waitFor();
            assert.ok(await noSideways(page));
            assert.deepEqual(ofProgram(errors), []);
          } finally { await ctx.close(); }
        });
      }
    }
  } finally { await o.close(); }
});

test("/app2, the row of views (390 and 1440): what it says of the view is whole in each of the five (連線中…, 即時，可以直接打字, 終端機關了, 終端機・唯讀, and the conversation, where it says nothing); a phone's buttons are on the screen and 44px at least; wide, the row is one line; 你們的往來 is nowhere", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await counted(b, o, width, height, phone);
        // The line to their terminal, as the test wants it: let through, kept waiting (連線中…), or broken at once (終端機關了).
        let line: "pass" | "hold" | "end" = "pass";
        const held: any[] = [];
        await ctx.route(/\/api\/term\/[^/?]+\?/, (r: any) => (line === "pass" ? r.continue() : line === "end" ? r.abort() : void held.push(r)));
        try {
          await floor(page, `${o.url}/app2`);
          const focus = focusOf(page), views = focus.getByRole("group", { name: "檢視", exact: true }), now = views.locator(".person-tools-now");
          const pick = (name: string) => views.getByRole("button", { name, exact: true });
          /** The row measured: what it says and whether that is cut; each button's box; how many lines the row is. */
          const row = () => views.evaluate((el: HTMLElement) => {
            const now = el.querySelector<HTMLElement>(".person-tools-now")!, box = (x: Element) => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
            const buttons = [...el.querySelectorAll("button")].map((x) => ({ name: x.textContent, ...box(x) }));
            const shown = now.getClientRects().length > 0, mids = [...buttons, ...(shown && now.textContent ? [box(now)] : [])].map((r) => Math.round((r.top + r.bottom) / 2));
            return { says: now.textContent, shown, cut: now.scrollWidth > now.clientWidth || now.scrollHeight > now.clientHeight, lines: new Set(mids).size, buttons, row: box(el) };
          });
          const whole = async (says: string, names: string[]) => {
            await frames(page);
            const r = await row();
            assert.equal(r.says, says);
            assert.deepEqual(r.buttons.map((x: any) => x.name), names);
            if (says) assert.ok(r.shown && !r.cut, `「${says}」 is whole: ${JSON.stringify(r)}`);
            for (const x of r.buttons) {
              assert.ok(x.left >= 0 && x.right <= width && x.top >= 0 && x.bottom <= height, `${x.name} is on the screen: ${JSON.stringify(x)}`);
              if (phone) assert.ok(x.height >= 44 && x.width >= 44, `${x.name} is 44px at least: ${JSON.stringify(x)}`);
            }
            if (!phone) assert.equal(r.lines, 1, `wide, the row is one line: ${JSON.stringify(r)}`);
            assert.ok(await noSideways(page));
            if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/x8-${names.length}-${says ? says.replace(/[^\p{L}]/gu, "") : "對話"}-${width}.png` });
            return r;
          };
          // 1. Kept waiting: 連線中…. A phone opens at the conversation, and its 終端機 is the one only read: 即時 from there.
          line = "hold";
          await floorOf(page).getByRole("button", { name: /Menu/ }).first().click();
          await views.waitFor();
          if (phone) { await pick("終端機").click(); await pick("即時").click(); }
          await now.getByText("連線中…", { exact: true }).waitFor();
          await whole("連線中…", ["即時", "唯讀", "對話", "終端機"]);
          // 2. Broken at once: 終端機關了, with 重新連線.
          line = "end";
          await pick("唯讀").click(); await now.getByText("終端機・唯讀", { exact: true }).waitFor();
          await pick("即時").click();
          await now.getByText("終端機關了", { exact: true }).waitFor();
          await whole("終端機關了", ["重新連線", "即時", "唯讀", "對話", "終端機"]);
          // 3. Let through: 即時，可以直接打字.
          line = "pass";
          await pick("重新連線").click();
          await now.getByText("即時，可以直接打字", { exact: true }).waitFor();
          await whole("即時，可以直接打字", ["即時", "唯讀", "對話", "終端機"]);
          // 4. Only read: 終端機・唯讀, with 整理過 and 原樣.
          await pick("唯讀").click();
          await now.getByText("終端機・唯讀", { exact: true }).waitFor();
          await whole("終端機・唯讀", ["整理過", "原樣", "即時", "唯讀", "對話", "終端機"]);
          // 5. The conversation: the row says nothing (對話 is pressed, which says it), and its two buttons are at its right.
          await pick("對話").click();
          await focus.getByRole("log", { name: "Menu 的對話" }).waitFor();
          const talk = await whole("", ["對話", "終端機"]);
          assert.equal(await pick("對話").getAttribute("aria-pressed"), "true");
          assert.ok(talk.row.right - talk.buttons.at(-1).right < 24, `the buttons are at the right: ${JSON.stringify(talk)}`);
          assert.ok(talk.row.height <= (phone ? 44 : 36) + 17, `the row with nothing said is one line of buttons: ${talk.row.height}`);
          // The words the glossary does not use are nowhere on the page, in none of the views that were open.
          assert.equal(await page.getByText("你們的往來").count(), 0);
          assert.doesNotMatch(await page.content(), /你們的往來/);
          assert.deepEqual(ofProgram(errors), []);
        } finally { for (const r of held) await r.abort().catch(() => {}); await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("/app2, Esc and a person's panel (390 and 1440): at the conversation with the keys in no box it closes the panel and the keys are on that person on the floor; in the live terminal it is the terminal's (27 reaches the office) and nothing closes; with half a sentence in the box nothing closes and the words stay, with the box emptied it closes; while words are composed nothing closes; the row's Esc key sends 27 and nothing closes", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ liveTerm: true });
  try {
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors, sent } = await counted(b, o, width, height, phone);
        try {
          await floor(page, `${o.url}/app2`);
          const focus = focusOf(page), head = focus.locator(".person-head"), views = focus.getByRole("group", { name: "檢視", exact: true });
          const pick = (name: string) => views.getByRole("button", { name, exact: true }), say = focus.getByRole("textbox", { name: "對 Menu 說…" });
          const menu = floorOf(page).getByRole("button", { name: /Menu/ }).first(), on = focus.getByText("即時，可以直接打字", { exact: true });
          const host = focus.getByRole("group", { name: "即時終端機" }), keys = focus.getByRole("group", { name: "終端機按鍵" });
          /** The panel on the conversation, the keys on the button that says so (in no box). */
          const atTalk = async () => { await menu.click(); await head.waitFor(); await pick("對話").click(); await focus.getByRole("log", { name: "Menu 的對話" }).waitFor(); await pick("對話").focus(); };
          const toLive = async () => { await pick("終端機").click(); if (await pick("即時").getAttribute("aria-pressed") !== "true") await pick("即時").click(); await on.waitFor(); await host.locator(".xterm-rows").filter({ hasText: "2. Option B" }).waitFor(); };
          const closed = async (what: string) => {
            await head.waitFor({ state: "detached" });
            await soon(() => menu.evaluate((e: Element) => e === document.activeElement), `${what}: the keys are on that person on the floor`);
            assert.equal(await menu.isVisible(), true);
          };
          const stays = async (what: string) => { await frames(page); await page.waitForTimeout(150); assert.equal(await head.count(), 1, `${what}: the panel is open`); };

          // 1. At the conversation, the keys in no box: Esc closes, and the keys are back on that person.
          await atTalk();
          await page.keyboard.press("Escape");
          await closed("at the conversation");
          // Another key does not; nor Esc with Shift held.
          await atTalk();
          await page.keyboard.press("Enter"); await page.keyboard.press("Shift+Escape");
          await stays("another key");

          // 2. Half a sentence in the box: nothing closes and the words stay. Emptied: it closes.
          await say.fill(`打到一半 ${width}`);
          await say.focus();
          await page.keyboard.press("Escape");
          await stays("half a sentence");
          assert.equal(await say.inputValue(), `打到一半 ${width}`);
          await pick("對話").focus();
          await page.keyboard.press("Escape");
          await closed("the keys out of the box: what is typed is kept by the page, and the panel closes as 關閉 does");
          await atTalk();
          assert.equal(await say.inputValue(), `打到一半 ${width}`, "what was typed is there when the panel is opened again");
          await say.fill(""); await say.focus();
          // 3. Words being composed in the (empty) box: nothing closes. The composition over: it closes.
          await say.dispatchEvent("compositionstart", { data: "" });
          await page.keyboard.press("Escape");
          await stays("words being composed");
          await say.dispatchEvent("compositionend", { data: "" });
          await page.keyboard.press("Escape");
          await closed("an empty box");

          // 4. The live terminal: Esc is the terminal's. The office gets 27 and nothing closes.
          await atTalk();
          await toLive();
          await host.click();
          let before = sent.length;
          await page.keyboard.press("Escape");
          await soon(async () => sent.slice(before).join("") === "\x1b", () => `the office got ${JSON.stringify(sent.slice(before))}`);
          await stays("in the live terminal");
          // 5. The row's Esc key: 27 again, and nothing closes.
          before = sent.length;
          await keys.getByRole("button", { name: "Esc", exact: true }).click();
          await soon(async () => sent.slice(before).join("") === "\x1b", () => `the office got ${JSON.stringify(sent.slice(before))}`);
          await stays("the row's Esc key");
          assert.equal(await on.count(), 1);
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/x10-live-${width}.png` });
          // Out of the terminal (the keys on a button of the row of views): it closes, and the line to the office with it.
          await pick("終端機").focus();
          await page.keyboard.press("Escape");
          await closed("out of the terminal");
          if (process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/x10-closed-${width}.png` });
          assert.ok(await noSideways(page));
          assert.deepEqual(ofProgram(errors), []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});
