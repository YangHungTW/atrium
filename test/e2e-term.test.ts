// A person's panel on /app2 with its head and their terminal, only read, in a real browser (390, 1024 and
// 1440). Until all of the panel is written again it is tried by the address (?person=1): without that the
// page is as it was (test/web-shell.test.ts, test/web-talk.test.ts). The terminal is the office's own
// GET /api/screen/<id>, with a screen made up here. Things are found by what a person is told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { office, browser, signIn, go, hasRead, soon, frames, noSideways, floorOf, focusOf } from "./e2e.ts";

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

async function open(b: any, o: { url: string }, width: number, height: number, phone: boolean) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme: "dark" });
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

test("/app2?person=1, a person pressed (390, 1024, 1440): the head says what the floor says; their terminal is read and the conversation is as it was left; what is selected stays; a terminal's text to the letter", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  // Their terminal: the adapter the office holds for them reads this screen (the test's own adapter has none of its own).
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
          // Without the flag the panel is the one there was: a name and 關閉, and no row of views.
          await floor(page, `${o.url}/app2`);
          await floorOf(page).getByRole("button", { name: /Sora/ }).click();
          await focusOf(page).getByRole("log", { name: "Sora 的對話" }).waitFor();
          assert.equal(await focusOf(page).getByRole("group", { name: "檢視" }).count(), 0, "no views without the flag");
          assert.equal(await focusOf(page).locator(".person-head").count(), 0);

          await floor(page, `${o.url}/app2?person=1`);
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
          // Opened: on a phone at the conversation, wider at their terminal (only read for now: no 即時 yet).
          const talkBtn = views.getByRole("button", { name: "對話", exact: true }), termBtn = views.getByRole("button", { name: "終端機", exact: true });
          assert.equal(await termBtn.getAttribute("aria-pressed"), phone ? "false" : "true");
          assert.equal(await talkBtn.getAttribute("aria-pressed"), phone ? "true" : "false");
          assert.equal(await focus.getByRole("button", { name: /即時/ }).count(), 0);
          const log = focus.getByRole("log", { name: "Sora 的對話" }), list = log.locator(".."), term = focus.getByRole("group", { name: "Sora 的終端機" }), body = term.locator(".term-read-body");
          const say = focus.getByRole("textbox", { name: "對 Sora 說…" });
          if (!phone) {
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
          await termBtn.click();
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
