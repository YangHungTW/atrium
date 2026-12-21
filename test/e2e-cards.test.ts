// The messages between people in a person's conversation as cards, on the page written again (/app2;
// the old page has no such cards), in a real browser against a real hub (fake agents, throwaway data,
// a made-up record of a conversation: test/e2e.ts), wide and on a phone: each card is found by from
// whom to whom it is, a tool that hands words to someone is a card and no line of a tool, whoever is
// not named is the office, a card stays the node it was while the conversation grows and when its
// tool's answer comes, the office's notes are fetched when pressed, nothing is cut or sideways on a
// phone, a card that breaks says so alone, and the box under it all still sends.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MOVED } from "../src/hub/web/place.js";
import { office, browser, signIn, go, hasRead, until, soon, noSideways, floorOf, focusOf } from "./e2e.ts";

type O = Awaited<ReturnType<typeof office>>;
const AT = "/app2";
/** A name long enough to be cut where names are cut: it must stand whole. */
const LONG = "Maximilian-Alexander-von-Hohenberg";
/** Every card of the made-up conversation, by the name a reader of the screen hears, in its order. */
const CARDS = ["辦公室 給 Sora 的交辦", `${LONG} 給 Sora 的提問`, "Sora 給 負責人 的提問", "負責人 給 Sora 的回答", "Sora 給 Mio 的同事訊息", "Mio 給 Sora 的同事訊息", "Mio 給 Sora 的回報", "Sora 給 辦公室 的回報"];

async function open(b: any, o: O, width: number, height: number, phone: boolean, before?: (page: any) => Promise<void>) {
  const ctx = await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(String(e)));
  // The browser asks for /favicon.ico by itself (the hub has none): not the page's.
  page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
  await before?.(page);
  await signIn(page, o);
  return { ctx, page, errors };
}
/** Sora, with a conversation that has every way a message comes and goes; the last thing sent has no answer yet. */
async function team() {
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  const rec = o.record(sora.id);
  rec.add(
    rec.line("user", `${rec.NOTE}\n\n# Task: 盤點庫存\n把倉庫裡的箱子數一遍，寫成清單。`),
    rec.line("assistant", [{ type: "text", text: "我先從第 1 區開始數。" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls /work/shop/zone-1" } }]),
    rec.line("user", [{ type: "tool_result", tool_use_id: "t1", content: "box-a\nbox-b" }]),
    rec.line("user", `${rec.NOTE}\n\n# Question from ${LONG} (Claude Code)\nquestion_id: q1\n小箱子要一起數嗎？`),
    rec.line("assistant", [{ type: "tool_use", id: "t2", name: "mcp__office__ask_manager", input: { question: "小箱子要一起數嗎？" } }]),
    rec.line("user", [{ type: "tool_result", tool_use_id: "t2", content: "Asked. Stop and wait." }]),
    rec.line("user", `Answer from the manager to your question "小箱子要一起數嗎？":\n只數大箱子。`),
    rec.line("user", "只要數大箱子就好"),
    rec.line("assistant", [{ type: "text", text: "大箱子一共 28 箱。" }, { type: "tool_use", id: "t3", name: "mcp__office__send_message", input: { to: "Mio", text: "只數大箱子，28 箱。" } }]),
    rec.line("user", [{ type: "tool_result", tool_use_id: "t3", content: "Message sent to Mio." }]),
    rec.line("user", `${rec.NOTE}\n\n# Task: Message from Mio\nMessage from your colleague Mio (Claude Code):\n收到，我這邊數第 2 區。`),
    rec.line("user", `${rec.NOTE}\n\n# Report from Mio (Claude Code)\n第 2 區數完了，12 箱。`),
    rec.line("assistant", [{ type: "tool_use", id: "t4", name: "mcp__office__report_done", input: { summary: "數完了：大箱子 28 箱，清單在 list.md。" } }]),
  );
  return { o, sora, rec };
}
const logOf = (page: any) => focusOf(page).getByRole("log", { name: "Sora 的對話" });
const cardOf = (page: any, name: string) => logOf(page).getByRole("article", { name, exact: true });
const boxOf = (page: any) => focusOf(page).getByRole("textbox", { name: "對 Sora 說…" });
/** 工作中 with Sora pressed and their conversation read. On a phone their panel slides up: it is up once the box under it no longer moves. */
async function sora(page: any, o: O, height: number) {
  await go(page, `${o.url}${AT}#board`);
  await hasRead(page);
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  if (await unfold.count()) await unfold.first().click();
  await floorOf(page).getByRole("button", { name: /Sora/ }).click();
  await logOf(page).getByText("大箱子一共 28 箱。").waitFor();
  let was = -1;
  await soon(async () => { const r = await boxOf(page).boundingBox(), y = r ? r.y + r.height : -1, still = y === was; was = y; return still && y > 0 && y <= height; }, "the person's panel is up");
}

test("/app2, a person's conversation (1440 and 390): messages between people are cards that say from whom to whom", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`訊息卡只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 沒有這一塊`);
  if (!MOVED.includes("cards")) return void t.skip("訊息卡關掉了（src/hub/web/place.js 的 MOVED 沒有 cards）");
  // Each width has a conversation of its own: the one before it has grown.
  for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
    const { o, sora: who, rec } = await team();
    try {
      await t.test(`${width}×${height}: every card by its name; kept as the node it was; notes when pressed; nothing cut; the box still sends`, async () => {
        const parts: string[] = [];
        const { ctx, page, errors } = await open(b, o, width, height, phone, async (p) => p.on("request", (r: any) => { if (r.url().includes("/talk/part")) parts.push(new URL(r.url()).search); }));
        try {
          await sora(page, o, height);
          const log = logOf(page);
          // 1. Each card is found by from whom to whom it is; its first line says the same in words, with what it is and when.
          for (const name of CARDS) assert.equal(await cardOf(page, name).count(), 1, name);
          assert.equal(await log.getByRole("article", { name: / 給 .+ 的/ }).count(), CARDS.length, "and no card besides");
          for (const [name, from, to, kind] of [[CARDS[1], LONG, "Sora", "提問"], [CARDS[4], "Sora", "Mio", "同事訊息"], [CARDS[6], "Mio", "Sora", "回報"], [CARDS[3], "負責人", "Sora", "回答"]]) {
            const card = cardOf(page, name), line = (await card.innerText()).split("\n").filter(Boolean);
            assert.deepEqual(line.slice(0, 4), [from, "→", to, kind], name);
            assert.equal(await card.getByRole("time").count(), 1, `${name}: when`);
            assert.match(await card.getByRole("time").innerText(), /^\d\d:\d\d$/);
          }
          // What came in has its words as the office wrote them (a question's with the number to answer it by).
          assert.equal(await cardOf(page, CARDS[1]).getByText("小箱子要一起數嗎？").count(), 1);
          assert.equal(await cardOf(page, CARDS[5]).getByText("收到，我這邊數第 2 區。").count(), 1);
          // 2. A tool that hands words to someone is a card, and no line of a tool; another tool is a line as before.
          assert.deepEqual(await log.getByRole("group", { name: /^工具 / }).evaluateAll((all: Element[]) => all.map((e) => e.getAttribute("aria-label"))), ["工具 Bash"]);
          assert.equal(await log.getByText(/mcp__office__/).count(), 0, "the tool's own name is nowhere");
          // What went out has its words (the hub gives them now): nothing is said to be in the terminal only.
          assert.equal(await cardOf(page, CARDS[4]).getByText("只數大箱子，28 箱。").count(), 1, "the words that went out are on the card");
          assert.equal(await cardOf(page, CARDS[2]).getByText("小箱子要一起數嗎？").count(), 1);
          assert.equal(await log.getByText(/完整內容在 Sora 的終端機/).count(), 0, "nothing is said to be elsewhere");
          assert.equal(await cardOf(page, CARDS[4]).getByText("工具已回覆").count(), 1);
          assert.equal(await log.getByText("已送出").count(), 0, "never said to have arrived");
          // What is no message is as it was: the user's own, their own words.
          assert.equal(await log.getByRole("article", { name: "你說的" }).getByText("只要數大箱子就好").count(), 1);
          assert.equal(await log.getByRole("article", { name: "Sora 說的" }).getByText("大箱子一共 28 箱。").count(), 1);
          // 3. Nobody is named for the task: it is the office's, not a guess.
          assert.deepEqual((await cardOf(page, CARDS[0]).innerText()).split("\n").filter(Boolean).slice(0, 5), ["辦公室", "→", "Sora", "交辦", "盤點庫存"]);

          // 6. The office's notes and a tool's answer: the hub is asked for them only when pressed.
          assert.deepEqual(parts, [], "nothing asked for before a press");
          assert.equal(await log.getByText(/an engineer in the Atrium office/).count(), 0);
          const task = cardOf(page, CARDS[0]);
          await task.getByRole("button", { name: /^看辦公室說明（\d+ 字）$/ }).click();
          await task.getByText(/an engineer in the Atrium office/).waitFor();
          assert.equal(parts.length, 1);
          assert.match(parts[0], /what=note/);
          const sent = cardOf(page, CARDS[4]);
          await sent.getByRole("button", { name: /^看工具回覆（\d+ 字）$/ }).click();
          await sent.getByText("Message sent to Mio.").waitFor();
          assert.equal(parts.length, 2);
          assert.match(parts[1], /what=result/);

          // 4. The conversation grows: a card is the node it was, what is selected in it stays selected, what was opened stays open.
          const asked = cardOf(page, CARDS[1]), words = asked.getByText("小箱子要一起數嗎？"), going = cardOf(page, CARDS[7]);
          await going.getByText("送出中…").waitFor();
          await words.evaluate((e: Element) => {
            const r = document.createRange(); r.selectNodeContents(e);
            getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
            Object.assign(window, { __words: e, __text: e.firstChild });
          });
          await asked.evaluate((e: Element) => Object.assign(window, { __card: e }));
          await going.evaluate((e: Element) => Object.assign(window, { __going: e }));
          const said = `新的一句 ${width}`;
          rec.add(rec.line("assistant", [{ type: "text", text: said }]));
          await log.getByText(said).waitFor({ state: "attached", timeout: 5_000 });
          assert.deepEqual(await words.evaluate((e: Element) => ({ sameWords: e === (window as any).__words, sameText: e.firstChild === (window as any).__text, selected: getSelection()!.toString() })), { sameWords: true, sameText: true, selected: "question_id: q1\n小箱子要一起數嗎？" });
          assert.equal(await asked.evaluate((e: Element) => e === (window as any).__card), true, "the card is the node it was");
          assert.equal(await task.getByText(/an engineer in the Atrium office/).count(), 1, "the notes that were opened are still open");
          // 5. Its tool's answer comes: the same card says so, and is the node it was.
          rec.add(rec.line("user", [{ type: "tool_result", tool_use_id: "t4", content: "Recorded." }]));
          await going.getByText("工具已回覆").waitFor({ timeout: 5_000 });
          assert.equal(await going.getByText("送出中…").count(), 0);
          assert.equal(await going.evaluate((e: Element) => e === (window as any).__going), true, "the card that changed is the node it was");
          assert.equal(await going.getByRole("button", { name: /^看工具回覆（\d+ 字）$/ }).count(), 1, "and its answer can be looked at now");
          assert.equal(await cardOf(page, CARDS[7]).count(), 1, "one card of it, not two");

          // 7. Nothing leaves the screen or is cut: every card inside it, no name shortened, nothing sideways; on a phone a finger's height.
          assert.ok(await noSideways(page));
          for (const name of CARDS) {
            const card = cardOf(page, name);
            await card.scrollIntoViewIfNeeded();
            const r = (await card.boundingBox())!;
            assert.ok(r.x >= 0 && r.x + r.width <= width + 0.5, `${name}: ${JSON.stringify(r)}`);
          }
          for (const who of [asked.getByText(LONG, { exact: true }), asked.getByText("Sora", { exact: true }), sent.getByText("Mio", { exact: true })]) {
            const fits = await who.evaluate((e: Element) => ({ whole: e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).textOverflow !== "ellipsis", inside: e.getBoundingClientRect().right <= innerWidth && e.getBoundingClientRect().left >= 0, text: e.textContent }));
            assert.deepEqual({ whole: fits.whole, inside: fits.inside }, { whole: true, inside: true }, fits.text ?? "");
          }
          assert.equal(await asked.getByText(LONG, { exact: true }).innerText(), LONG, "the long name stands whole");
          if (phone) for (const btn of await log.getByRole("button").filter({ visible: true }).all()) assert.ok((await btn.boundingBox())!.height >= 44, `${await btn.innerText()}: a finger's height`);

          // 9. The box under it still sends: the hub hears it once, and it waits at the end until it is in the conversation.
          const heard = () => o.hub.snapshot().said.filter((s) => s.fromUser && s.employeeId === who.id).map((s) => s.text);
          const mine = `清單寫好後傳給我 ${width}`, before = heard().length;
          await boxOf(page).fill(mine);
          await focusOf(page).getByRole("button", { name: "說", exact: true }).click();
          await until(() => heard().length === before + 1, "the hub heard it");
          assert.equal(heard().at(-1), mine);
          await log.getByRole("article", { name: "你剛說的" }).getByText(mine).waitFor();
          for (const name of CARDS) assert.equal(await cardOf(page, name).count(), 1, `${name}: still there`);
          // 10. Nothing went wrong in the page.
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });

      // 8. A card that throws while it is drawn: that card alone says so; the others, the conversation and the box go on.
      await t.test(`${width}×${height}: a card that breaks says so alone`, async () => {
        const real = readFileSync(new URL("../src/hub/web/talk-card.js", import.meta.url), "utf8"), mark = "  const press = ";
        assert.ok(real.includes(mark));
        const { ctx, page, errors } = await open(b, o, width, height, phone, (p) => p.route(/\/web\/talk-card\.js(\?|$)/, (r: any) => r.fulfill({ contentType: "text/javascript; charset=utf-8", body: real.replace(mark, `  if (card.kind === "提問" && card.way === "in") throw new Error("卡片壞了");\n${mark}`) })));
        try {
          await sora(page, o, height);
          const log = logOf(page), broke = log.getByRole("alert", { name: "這一則訊息出錯" });
          await broke.getByText("這一則訊息畫不出來，其他對話不受影響。").waitFor();
          assert.equal(await broke.count(), 1, "that card alone");
          assert.equal(await broke.getByRole("button", { name: "再試一次" }).count(), 1);
          assert.equal(await cardOf(page, CARDS[1]).count(), 0);
          assert.equal(await page.getByText("這一塊出錯", { exact: true }).count(), 0, "no part of the page says it broke");
          for (const name of CARDS.filter((n) => n !== CARDS[1])) assert.equal(await cardOf(page, name).count(), 1, `${name}: drawn`);
          assert.equal(await log.getByRole("article", { name: "你說的" }).getByText("只要數大箱子就好").count(), 1);
          assert.equal(await log.getByRole("group", { name: "工具 Bash" }).count(), 1);
          await boxOf(page).fill("還能打字");
          assert.equal(await boxOf(page).inputValue(), "還能打字");
          assert.equal(await focusOf(page).getByRole("button", { name: "說", exact: true }).isEnabled(), true);
          assert.ok(errors.length > 0 && errors.every((e) => e.includes("卡片壞了")), `only the card's own error: ${JSON.stringify(errors)}`);
        } finally { await ctx.close(); }
      });
    } finally { await o.close(); }
  }
});
