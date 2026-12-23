// The messages between people in a person's conversation as cards, on the page written again (/app2;
// the old page has no such cards), in a real browser against a real hub (fake agents, throwaway data,
// a made-up record of a conversation: test/e2e.ts), wide and on a phone: each card is found by from
// whom to whom it is, a tool that hands words to someone is a card and no line of a tool, whoever is
// not named is the office, a card stays the node it was while the conversation grows and when its
// tool's answer comes, the office's notes are fetched when pressed, nothing is cut or sideways on a
// phone, a card that breaks says so alone, and the box under it all still sends.
// And with what a hub that numbers its messages gives (two people, one message that went out of one's
// conversation and came into the other's under the same number): the whole of what went out, who gave a
// task, a message the office did not take, the way from a card to the same message where it arrived,
// and a colleague's message with no heading, as a lead gets it.
// Things are found by what a person is told: a role and its name, a text. Never by how the page is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { MOVED } from "../src/hub/web/place.js";
import { office, browser, signIn, go, hasRead, until, soon, frames, noSideways, floorOf, focusOf, toTalk, withTerminals } from "./e2e.ts";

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
  // Where it is wide a person's panel opens at their live terminal: each has one the office can show.
  withTerminals(o);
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
const talkOf = (page: any, who: string) => focusOf(page).getByRole("log", { name: `${who} 的對話` });
const logOf = (page: any) => talkOf(page, "Sora");
const cardOf = (page: any, name: string) => logOf(page).getByRole("article", { name, exact: true });
const boxOf = (page: any, who = "Sora") => focusOf(page).getByRole("textbox", { name: `對 ${who} 說…` });
/** The panel of `who` is up (on a phone it slides up): the box under it no longer moves, and is on the screen. */
async function up(page: any, height: number, who = "Sora") {
  let was = -1;
  await soon(async () => { const r = await boxOf(page, who).boundingBox(), y = r ? r.y + r.height : -1, still = y === was; was = y; return still && y > 0 && y <= height; }, "the person's panel is up");
}
/** `who` pressed on the floor (found by their name alone: another's line may name them), their conversation read as far as `words`. */
async function press(page: any, height: number, who: string, words: string) {
  await floorOf(page).getByRole("button").filter({ has: page.getByText(who, { exact: true }) }).click();
  await toTalk(page);
  await talkOf(page, who).getByText(words).first().waitFor({ state: "attached" });
  await up(page, height, who);
}
/** 工作中 with Sora pressed and their conversation read. */
async function sora(page: any, o: O, height: number, words = "大箱子一共 28 箱。") {
  await go(page, `${o.url}${AT}#board`);
  await hasRead(page);
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  if (await unfold.count()) await unfold.first().click();
  await press(page, height, "Sora", words);
}

/** What went out whole: longer than the one line a card had of it (160 characters), on more lines than one. */
const WHOLE = `只數大箱子，一共 28 箱。\n${"第 1 區到第 9 區的清單放在 docs 資料夾，小箱子另外記在最後一頁。".repeat(6)}\n有問題再跟我說。`;
const TO_LEAD = "第 3 區有兩個破箱，先放在門口。";
/** A number no message has: the office's answer names it, and nobody's conversation has it. */
const NOWHERE = "ffffffff";
const LINK = /的對話看這一則$/;
/**
 * Sora, Mio and Rin (the lead), on a hub that numbers its messages. Sora's messages to Mio and to Rin went through the hub itself
 * (send_message), so each has the number the hub gave it, and the hub knows in whose conversation it is; the records of the three
 * are made up with those numbers: it went out of Sora's, and came into Mio's (far from both ends) and into Rin's (no heading over it).
 */
async function pair() {
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop });
  const mio = await o.hub.hire({ platform: "claude", role: "worker", name: "Mio", office: shop.id, cwd: o.shop });
  const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
  // Where it is wide a person's panel opens at their live terminal: each has one the office can show.
  withTerminals(o);
  const numbered = (answer: string) => { const n = / \(message ([0-9a-f]{8})\)$/.exec(answer); assert.ok(n, `the hub's answer ends with the message's number: ${answer}`); return n[1]; };
  const toMio = o.hub.sendMessage(sora.id, "Mio", WHOLE), toRin = o.hub.sendMessage(sora.id, "Rin", TO_LEAD);
  const ref = numbered(toMio), refLead = numbered(toRin);
  const rs = o.record(sora.id), rm = o.record(mio.id), rr = o.record(rin.id);
  rs.add(
    rs.line("user", `${rs.NOTE}\n\n[Atrium message 4cf2be8e from Mio]\n# Task: 盤點庫存\n把倉庫裡的箱子數一遍，寫成清單。`),
    rs.line("user", `${rs.NOTE}\n\n[Atrium message 61f2476c from the user]\n# Task: 加一行\n在 notes.txt 最後加一行。`),
    rs.line("assistant", [{ type: "text", text: "我先從第 1 區開始數。" },
      { type: "tool_use", id: "t1", name: "mcp__office__send_message", input: { to: "Mio", text: WHOLE } },
      { type: "tool_use", id: "t2", name: "mcp__office__send_message", input: { to: "Mio", text: "這一則很舊了。" } },
      { type: "tool_use", id: "t3", name: "mcp__office__send_message", input: { to: "Nobody", text: "你在嗎？" } },
      { type: "tool_use", id: "t4", name: "mcp__office__send_message", input: { to: "Rin", text: TO_LEAD } }]),
    rs.line("user", [{ type: "tool_result", tool_use_id: "t1", content: toMio }, { type: "tool_result", tool_use_id: "t2", content: `Delivered to Mio. (message ${NOWHERE})` },
      { type: "tool_result", tool_use_id: "t3", content: "No colleague named Nobody." }, { type: "tool_result", tool_use_id: "t4", content: toRin }]),
  );
  const zones = (rec: typeof rm, from: number) => Array.from({ length: 14 }, (_, k) => rec.line("assistant", [{ type: "text", text: `第 ${from + k} 區數完了。\n這一區有十二箱。\n沒有別的。` }]));
  const MIO = "You are Mio, an engineer in the Atrium office, running on Claude Code.\nColleagues:\n- Sora (Claude Code, worker)\nWork in /work/shop.";
  rm.add(...zones(rm, 1), rm.line("user", `${MIO}\n\n[Atrium message ${ref} from Sora]\n# Task: Message from Sora\nMessage from your colleague Sora (Claude Code):\n${WHOLE}`), ...zones(rm, 15));
  const LEAD = "You are Rin, the lead of the team for the project shop in Atrium (the program the user runs their agents with), running on Claude Code in read-only mode.\nRules:\n- one worker per task.";
  rr.add(rr.line("assistant", [{ type: "text", text: "我在看大家的進度。" }]), rr.line("user", `${LEAD}\n\n[Atrium message ${refLead} from Sora]\nMessage from your colleague Sora (Claude Code):\n${TO_LEAD}\n\nLanguage: the user reads Traditional Chinese.`));
  return { o, sora, ref, refLead };
}
/** Is `l` where a person sees it: inside the screen, and what is drawn at its middle is its own (nothing lies over it)? */
const seen = (l: any) => l.evaluate((e: Element) => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && !!at && e.contains(at); });
/** Screenshots are taken only when asked for: ATRIUM_E2E_SHOTS is the folder they go to (each named by its width and its colours). */
const SHOTS = process.env.ATRIUM_E2E_SHOTS;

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
          // A conversation from before the hub numbered its messages (this one): as the cards were, with none of what the numbers bring.
          assert.equal(await log.getByRole("button", { name: LINK }).count(), 0, "no way to another's conversation: nothing has a number");
          assert.equal(await log.getByText(/辦公室已收下|辦公室沒有收下/).count(), 0, "nothing is said to be taken or not: it is not known");
          assert.equal(await log.getByRole("article", { name: /^你 給 / }).count(), 0, "who gave the task is not known: the office, as before");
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

    // With what a hub that numbers its messages gives: two people and their lead, one message under one number in two conversations.
    const two = await pair();
    try {
      await t.test(`${width}×${height}: what went out whole; who gave a task; not taken; from a card to the message where it arrived; not found; a lead's message with no heading; the box as ever`, async () => {
        const finds: string[] = [], o = two.o;
        // The browser itself notes the hub's 404 for the number nobody has: that one is asked for here.
        const { ctx, page, errors } = await open(b, o, width, height, phone, async (p) => p.on("request", (r: any) => { if (r.url().includes("/talk/find")) finds.push(new URL(r.url()).search); }));
        try {
          await sora(page, o, height, "我先從第 1 區開始數。");
          const log = logOf(page);
          // Who gave a task is on its card: a colleague by name, the user as 你.
          for (const [name, from, title] of [["Mio 給 Sora 的交辦", "Mio", "盤點庫存"], ["你 給 Sora 的交辦", "你", "加一行"]]) {
            assert.equal(await cardOf(page, name).count(), 1, name);
            assert.deepEqual((await cardOf(page, name).innerText()).split("\n").filter(Boolean).slice(0, 5), [from, "→", "Sora", "交辦", title], name);
          }
          assert.equal(await log.getByRole("article", { name: "辦公室 給 Sora 的交辦" }).count(), 0, "no task is said to be the office's");
          assert.equal(await log.getByText(/Atrium message|4cf2be8e|61f2476c/).count(), 0, "the line the hub puts before a message is not shown");
          // What went out is on its card whole (every line of it), and the office took it.
          const toMio = log.getByRole("article", { name: "Sora 給 Mio 的同事訊息", exact: true });
          assert.equal(await toMio.count(), 2);
          const went = toMio.filter({ hasText: "只數大箱子，一共 28 箱。" }), old = toMio.filter({ hasText: "這一則很舊了。" });
          assert.ok(WHOLE.length > 160 && (await went.innerText()).includes(WHOLE), "the whole of what went out");
          assert.equal(await went.getByText("辦公室已收下").count(), 1);
          assert.equal(await log.getByText(/完整內容在 Sora 的終端機/).count(), 0, "nothing is said to be elsewhere");
          // What the office did not take says so, and where the reason is; the reason itself when pressed. It leads nowhere.
          const refused = cardOf(page, "Sora 給 Nobody 的同事訊息");
          assert.equal(await refused.getByText("辦公室沒有收下").count(), 1);
          assert.equal(await refused.getByText("原因在工具回覆裡，按「看工具回覆」看。").count(), 1);
          assert.equal(await refused.getByText("辦公室已收下").count(), 0);
          assert.equal(await refused.getByRole("button", { name: LINK }).count(), 0, "what was not taken arrived nowhere");
          await refused.getByRole("button", { name: /^看工具回覆（\d+ 字）$/ }).click();
          await refused.getByText("No colleague named Nobody.").waitFor();
          // The way to where a message arrived: on the cards the office took and numbered, named with whose conversation; nothing asked before a press.
          const toRin = cardOf(page, "Sora 給 Rin 的同事訊息");
          for (const [card, name] of [[went, "到 Mio 的對話看這一則"], [old, "到 Mio 的對話看這一則"], [toRin, "到 Rin 的對話看這一則"]] as const) assert.equal(await card.getByRole("button", { name, exact: true }).count(), 1, name);
          assert.equal(await log.getByRole("button", { name: LINK }).count(), 3, "and on no other card");
          if (phone) for (const btn of await log.getByRole("button").filter({ visible: true }).all()) assert.ok((await btn.boundingBox())!.height >= 44, `${await btn.innerText()}: a finger's height`);
          assert.ok(await noSideways(page));
          assert.deepEqual(finds, [], "nothing asked of the hub before a press");
          // Something half typed to Sora: it must be there after going to another and back.
          const draft = `還沒打完的草稿 ${width}`;
          await boxOf(page).fill(draft);
          // Not found: the card says so, and the page stays in Sora's conversation.
          await old.getByRole("button", { name: LINK }).click();
          await old.getByRole("alert").getByText("在 Mio 的對話裡找不到（可能太舊或還沒送到）").waitFor();
          assert.deepEqual(finds, [`?ref=${NOWHERE}`]);
          assert.equal(await talkOf(page, "Mio").count(), 0, "not gone anywhere");
          assert.equal(await went.getByRole("alert").count(), 0, "said on that card alone");
          assert.equal(await boxOf(page).inputValue(), draft);
          if (SHOTS) {
            mkdirSync(SHOTS, { recursive: true });
            await went.scrollIntoViewIfNeeded();
            for (const scheme of ["dark", "light"]) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `theo-c2cards-${width}-${scheme}.png`) }); }
            await page.emulateMedia({ colorScheme: null });
          }
          // Found: Mio's conversation takes the panel, and that message (far from both its ends) is where it is seen, set apart and said to be it.
          await went.getByRole("button", { name: LINK }).click();
          const there = talkOf(page, "Mio").getByRole("group", { name: "從訊息卡跳過來看的這一則" });
          await there.waitFor();
          await up(page, height, "Mio");
          assert.deepEqual(finds, [`?ref=${NOWHERE}`, `?ref=${two.ref}`], "one question, by the message's number");
          const came = there.getByRole("article", { name: "Sora 給 Mio 的同事訊息", exact: true });
          assert.equal(await came.count(), 1);
          assert.ok((await came.innerText()).includes(WHOLE), "the same words, where they arrived");
          assert.equal(await there.getByText("從訊息卡跳過來看的是這一則").count(), 1);
          await soon(() => seen(there), "the message come to is on the screen, with nothing over it");
          assert.equal(await talkOf(page, "Mio").getByRole("group", { name: "從訊息卡跳過來看的這一則" }).count(), 1, "that one alone");
          assert.equal(await talkOf(page, "Mio").getByText("第 28 區數完了。").count(), 1, "the conversation around it is all there");
          assert.equal(await seen(talkOf(page, "Mio").getByText("第 28 區數完了。")), false, "its end is not what is shown");
          // Read again (every 2 s), the place is kept.
          const y = (await there.boundingBox())!.y;
          await page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith("/talk") && r.status() === 200);
          await frames(page);
          assert.ok(Math.abs((await there.boundingBox())!.y - y) < 2, "not moved by the next reading");
          assert.equal(await boxOf(page, "Mio").inputValue(), "", "Sora's draft is not Mio's");
          // Back to Sora: the draft is there, the reason of the other card too, and nothing is set apart.
          if (phone) await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await press(page, height, "Sora", "我先從第 1 區開始數。");
          await soon(async () => (await boxOf(page).inputValue()) === draft, "what was half typed to Sora is there again");
          assert.equal(await log.getByRole("group", { name: "從訊息卡跳過來看的這一則" }).count(), 0);
          // To the lead: a colleague's message with no heading over it is a card from its sender, with its words (not 辦公室訊息, its words under a button).
          await toRin.getByRole("button", { name: LINK }).click();
          const lead = talkOf(page, "Rin").getByRole("group", { name: "從訊息卡跳過來看的這一則" }).getByRole("article", { name: "Sora 給 Rin 的同事訊息", exact: true });
          await lead.waitFor();
          await up(page, height, "Rin");
          assert.deepEqual((await lead.innerText()).split("\n").filter(Boolean).slice(0, 4), ["Sora", "→", "Rin", "同事訊息"]);
          assert.equal(await lead.getByText(TO_LEAD, { exact: true }).count(), 1, "its words are on the card");
          assert.equal(await lead.getByRole("button", { name: /^看辦公室說明（\d+ 字）$/ }).count(), 1, "the office's notes around it are a button");
          assert.equal(await talkOf(page, "Rin").getByText(/the lead of the team|Language: the user reads/).count(), 0);
          assert.equal(await talkOf(page, "Rin").getByRole("article", { name: /辦公室訊息/ }).count(), 0);
          await soon(() => seen(lead), "the lead's message is on the screen");
          assert.deepEqual(finds.slice(2), [`?ref=${two.refLead}`]);
          // Opened by hand, a conversation has nothing set apart.
          if (phone) await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await press(page, height, "Mio", "第 28 區數完了。");
          assert.equal(await talkOf(page, "Mio").getByRole("article", { name: "Sora 給 Mio 的同事訊息", exact: true }).count(), 1);
          assert.equal(await talkOf(page, "Mio").getByRole("group", { name: "從訊息卡跳過來看的這一則" }).count(), 0);
          // The box as ever: back with Sora, the draft is sent, the hub hears it once, and it waits at the end.
          if (phone) await focusOf(page).getByRole("button", { name: "關閉" }).click();
          await press(page, height, "Sora", "我先從第 1 區開始數。");
          await soon(async () => (await boxOf(page).inputValue()) === draft, "the draft, after two others");
          const heard = () => o.hub.snapshot().said.filter((s) => s.fromUser && s.employeeId === two.sora.id).map((s) => s.text), before = heard().length;
          await focusOf(page).getByRole("button", { name: "說", exact: true }).click();
          await until(() => heard().length === before + 1, "the hub heard it");
          assert.equal(heard().at(-1), draft);
          await log.getByRole("article", { name: "你剛說的" }).getByText(draft).waitFor();
          assert.equal(await boxOf(page).inputValue(), "");
          // Reloaded: the cards and their ways are there again, and nothing is asked until pressed.
          finds.length = 0;
          await page.reload();
          await sora(page, o, height, "我先從第 1 區開始數。");
          assert.equal(await logOf(page).getByRole("button", { name: LINK }).count(), 3);
          assert.equal(await logOf(page).getByText("辦公室沒有收下").count(), 1);
          assert.deepEqual(finds, []);
          // Nothing went wrong in the page: only the 404 the hub answered for the number nobody has.
          assert.deepEqual(errors.filter((e) => !e.includes(`/api/person/talk/find?ref=${NOWHERE}`)), []);
          assert.equal(errors.length, 1, "and that one once");
        } finally { await ctx.close(); }
      });
    } finally { await two.o.close(); }
  }
});

/**
 * Nori, who asked three things with ask_manager, each through the hub itself: one while the office had no lead (it went to the user,
 * who answered), one once Rin led it (it went to Rin, who answered), and one whose card says Rin but whose number the hub finds in
 * Nori's own conversation (the first question's). A fourth is still being sent.
 */
async function asks() {
  const { ASKED_USER, askedManager } = await import("../src/hub/talk.ts");
  const o = await office();
  const shop = o.hub.offices.find((x) => x.name === "Shop")!;
  const nori = await o.hub.hire({ platform: "claude", role: "worker", name: "Nori", office: shop.id, cwd: o.shop });
  const numbered = (answer: string) => { const n = / \(message ([0-9a-f]{8})\)$/.exec(answer); assert.ok(n, `the hub's answer ends with the message's number: ${answer}`); return n[1]; };
  const toUser = o.hub.askManager(nori.id, Q_USER), own = numbered(toUser);
  assert.equal(toUser, `${ASKED_USER} (message ${own})`);
  const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
  // Where it is wide a person's panel opens at their live terminal: each has one the office can show.
  withTerminals(o);
  const toRin = o.hub.askManager(nori.id, Q_LEAD), ref = numbered(toRin);
  assert.equal(toRin, `${askedManager("Rin")} (message ${ref})`);
  const rn = o.record(nori.id), rr = o.record(rin.id);
  rn.add(
    rn.line("user", `${rn.NOTE}\n\n[Atrium message 61f2476c from the user]\n# Task: 問候語\n先問清楚再加一行。`),
    rn.line("assistant", [{ type: "text", text: "我先問清楚。" }, { type: "tool_use", id: "a1", name: "mcp__office__ask_manager", input: { question: Q_USER } }]),
    rn.line("user", [{ type: "tool_result", tool_use_id: "a1", content: toUser }]),
    rn.line("user", `[Atrium message ${own} from the user]\nAnswer from the user to your question "${Q_USER}":\n用中文。`),
    rn.line("assistant", [{ type: "tool_use", id: "a2", name: "mcp__office__ask_manager", input: { question: Q_LEAD } }]),
    rn.line("user", [{ type: "tool_result", tool_use_id: "a2", content: toRin }]),
    rn.line("user", `[Atrium message 0c0c0c0c from the manager]\nAnswer from the manager to your question "${Q_LEAD}":\n只數大箱子。`),
    rn.line("assistant", [{ type: "tool_use", id: "a3", name: "mcp__office__ask_manager", input: { question: Q_OWN } }]),
    rn.line("user", [{ type: "tool_result", tool_use_id: "a3", content: `${askedManager("Rin")} (message ${own})` }]),
    rn.line("assistant", [{ type: "text", text: "問完了，等回答。" }, { type: "tool_use", id: "a4", name: "mcp__office__ask_manager", input: { question: Q_RUNNING } }]),
  );
  const LEAD = "You are Rin, the lead of the team for the project shop in Atrium (the program the user runs their agents with), running on Claude Code in read-only mode.\nRules:\n- one worker per task.";
  rr.add(rr.line("assistant", [{ type: "text", text: "我在看大家的進度。" }]), rr.line("user", `${LEAD}\n\n[Atrium message ${ref} from Nori]\n# Question from Nori (Claude Code)\nquestion_id: q-1\n\n${Q_LEAD}`));
  return { o, nori };
}
const Q_USER = "notes.txt 的問候語要用中文還是英文？", Q_LEAD = "小箱子要一起數嗎？", Q_OWN = "這一題的編號在我自己的對話裡。", Q_RUNNING = "這一題還在送出。";

test("/app2, a question asked with ask_manager (1440 and 390): for the user with no way to go and their answer a card from 你; for the lead by name, with the way; found in one's own conversation, the card says why; an answer's card has the answer alone", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`訊息卡只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 沒有這一塊`);
  if (!MOVED.includes("cards") || !MOVED.includes("links")) return void t.skip("訊息卡或跳轉關掉了（src/hub/web/place.js 的 MOVED 沒有 cards 或 links）");
  for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
    const { o } = await asks();
    try {
      await t.test(`${width}×${height}`, async () => {
        const { ctx, page, errors } = await open(b, o, width, height, phone);
        try {
          await go(page, `${o.url}${AT}#board`);
          await hasRead(page);
          const unfold = floorOf(page).getByRole("button", { name: /展開/ });
          if (await unfold.count()) await unfold.first().click();
          await press(page, height, "Nori", "問完了，等回答。");
          const log = talkOf(page, "Nori"), card = (name: string) => log.getByRole("article", { name, exact: true });
          // Asked of the user: 你, taken, and no way anywhere. Their answer: a card from 你 with the answer alone.
          const toUser = card("Nori 給 你 的提問");
          assert.equal(await toUser.count(), 1);
          assert.deepEqual((await toUser.innerText()).split("\n").filter(Boolean).slice(0, 4), ["Nori", "→", "你", "提問"]);
          assert.equal(await toUser.getByText(Q_USER, { exact: true }).count(), 1);
          assert.equal(await toUser.getByText("辦公室已收下").count(), 1);
          assert.equal(await toUser.getByRole("button", { name: LINK }).count(), 0);
          const mine = card("你 給 Nori 的回答");
          assert.equal(await mine.count(), 1);
          assert.deepEqual((await mine.innerText()).split("\n").filter(Boolean).slice(0, 4), ["你", "→", "Nori", "回答"]);
          assert.equal(await mine.getByText("用中文。", { exact: true }).count(), 1, "the answer alone is its words");
          // Asked of the lead: by name, with the way; the lead's answer has the answer alone.
          const toRin = card("Nori 給 Rin 的提問"), asked = toRin.filter({ hasText: Q_LEAD }), own = toRin.filter({ hasText: Q_OWN });
          assert.equal(await toRin.count(), 2);
          for (const c of [asked, own]) assert.equal(await c.getByRole("button", { name: "到 Rin 的對話看這一則", exact: true }).count(), 1);
          const leads = card("負責人 給 Nori 的回答");
          assert.deepEqual((await leads.innerText()).split("\n").filter(Boolean).slice(0, 4), ["負責人", "→", "Nori", "回答"]);
          assert.equal(await leads.getByText("只數大箱子。", { exact: true }).count(), 1, "the answer alone is its words");
          assert.equal(await log.getByText(/Answer from the|to your question|Atrium message/).count(), 0, "the hub's lines are on no card");
          // Still being sent: nobody is known yet, and there is no way.
          const running = card("Nori 給 負責人 的提問");
          assert.equal(await running.count(), 1);
          assert.equal(await running.getByText("送出中…").count(), 1);
          assert.equal(await running.getByRole("button", { name: LINK }).count(), 0);
          assert.equal(await log.getByRole("button", { name: LINK }).count(), 2, "a way on the two for Rin, and on no other card");
          if (phone) for (const btn of await log.getByRole("button").filter({ visible: true }).all()) assert.ok((await btn.boundingBox())!.height >= 44, `${await btn.innerText()}: a finger's height`);
          assert.ok(await noSideways(page));
          // Found in Nori's own conversation: nothing moves, and the card says why.
          await own.getByRole("button", { name: LINK }).click();
          await own.getByRole("alert").getByText("這一則沒有送到別人的對話：辦公室查到的是 Nori 自己的對話，所以沒有跳過去。").waitFor();
          assert.equal(await talkOf(page, "Rin").count(), 0, "not gone anywhere");
          assert.equal(await log.getByRole("group", { name: "從訊息卡跳過來看的這一則" }).count(), 0, "and nothing is set apart");
          assert.ok(await noSideways(page));
          if (SHOTS) {
            mkdirSync(SHOTS, { recursive: true });
            await toUser.scrollIntoViewIfNeeded();
            for (const scheme of ["dark", "light"]) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `theo-c2asks-${width}-${scheme}.png`) }); }
            await page.emulateMedia({ colorScheme: null });
          }
          // After a reload it is all there again, as it was.
          await page.reload();
          await hasRead(page);
          const again = floorOf(page).getByRole("button", { name: /展開/ });
          if (await again.count()) await again.first().click();
          await press(page, height, "Nori", "問完了，等回答。");
          assert.equal(await card("Nori 給 你 的提問").count(), 1);
          assert.equal(await card("你 給 Nori 的回答").count(), 1);
          assert.equal(await log.getByRole("button", { name: LINK }).count(), 2);
          // To the lead: Rin's conversation, the question set apart.
          await card("Nori 給 Rin 的提問").filter({ hasText: Q_LEAD }).getByRole("button", { name: LINK }).click();
          const there = talkOf(page, "Rin").getByRole("group", { name: "從訊息卡跳過來看的這一則" });
          await there.getByRole("article", { name: "Nori 給 Rin 的提問", exact: true }).getByText(Q_LEAD).waitFor();
          await soon(() => seen(there), "the question is where it is seen");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    } finally { await o.close(); }
  }
});
