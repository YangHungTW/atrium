// The front desk's box: what Enter does, with an input method, and on a phone.
// What the user says there with no mark of what it answers: the front desk is given it with what waits
// on the user after it, and the pages show the user's words alone.
// An answer to a question: another office's manager is refused and the card says the office did not
// take it; the answer of the office's own is a card with the answer alone, whatever the question holds.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, moved, office, browser, go, signIn, roundTrip, until, soon, hasRead, floorOf, focusOf, toTalk } from "./e2e.ts";
import { MOVED } from "../src/hub/web/place.js";
import { WAITING_HEAD } from "../src/hub/talk.ts";
import { needs } from "../src/hub/needs.ts";

type O = Awaited<ReturnType<typeof office>>;
/** The page that has a person's conversation as cards. */
const AT = "/app2";
/**
 * Whoever was hired last, heard: what the hub tells them is kept, and written to the record of their conversation
 * (made up: test/e2e.ts record()) as Claude Code would, so that the page reads what the hub really sent.
 */
function heard(o: O, employeeId: string) {
  const a = o.adapters.at(-1)! as any, told: string[] = [], tell = a.prompt.bind(a);
  let rec: ReturnType<O["record"]> | undefined;
  a.prompt = async (text: string) => { told.push(text); rec ??= o.record(employeeId); rec.add(rec.line("user", text)); return tell(); };
  return { told, finish: () => a.finish(), add: (...lines: [("user" | "assistant"), unknown][]) => { rec ??= o.record(employeeId); rec.add(...lines.map(([type, content]) => rec!.line(type, content))); } };
}
/** `who` pressed on the floor of /app2, their conversation read as far as `words`. */
async function conversation(page: any, o: O, who: string, words: string) {
  await go(page, `${o.url}${AT}#board`);
  await hasRead(page);
  const unfold = floorOf(page).getByRole("button", { name: /展開/ });
  for (let k = await unfold.count(); k > 0; k--) await unfold.first().click();
  await floorOf(page).getByRole("button").filter({ has: page.getByText(who, { exact: true }) }).click();
  await toTalk(page);
  const log = focusOf(page).getByRole("log", { name: `${who} 的對話` });
  await log.getByText(words).first().waitFor({ state: "attached" });
  return log;
}

test("/app's boxes: Enter sends, Shift+Enter is a new line, Ctrl+Enter sends, an input method's Enter is held; a phone's Enter is a new line", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "chat")) return;
  const o = await office();
  try {
    // Someone to hand the work to: without a lead the hub says so and keeps what was written.
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const page = await (await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) })).newPage();
      await signIn(page, o);
      const sent: string[] = [], errors: string[] = [];
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}").text); });
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { page, sent, errors };
    };
    // Each POST answered before the next step looks: the box is emptied once the hub has it.
    // The box work is handed over in, and its button: both are called 交辦.
    const boxOf = (page: any) => page.getByRole("textbox", { name: "交辦", exact: true });
    /** The box holds just this (a send would have emptied it); if it never does, the check after says what it holds. */
    const holds = (page: any, text: string) => boxOf(page).elementHandle().then((a: any) => page.waitForFunction(([a, text]: [HTMLTextAreaElement, string]) => a.value === text, [a, text], { timeout: 5_000 })).catch(() => {});
    const settled = async (page: any, sent: string[], n: number) => { await page.waitForFunction((a: HTMLTextAreaElement) => a.value === "", await boxOf(page).elementHandle(), { timeout: 10_000 }); assert.equal(sent.length, n); };

    await t.test("1440×900: Enter sends once, Shift+Enter is a new line, Ctrl+Enter sends, blank sends nothing", async () => {
      const { page, sent, errors } = await at(1440, 900);
      await go(page, `${o.url}${PAGE}`); await page.waitForLoadState("networkidle");
      const box = boxOf(page);
      assert.equal(await box.getAttribute("enterkeyhint") ?? await box.evaluate((e: HTMLTextAreaElement) => e.enterKeyHint), "send");
      await box.click(); await box.pressSequentially("first"); await box.press("Enter");
      await settled(page, sent, 1);
      assert.deepEqual(sent, ["first"]);
      await box.pressSequentially("line one"); await box.press("Shift+Enter"); await box.pressSequentially("line two");
      await holds(page, "line one\nline two");
      await roundTrip(page);
      assert.equal(await box.inputValue(), "line one\nline two", "a new line, not sent");
      assert.equal(sent.length, 1);
      await box.press("Control+Enter");
      await settled(page, sent, 2);
      assert.equal(sent[1], "line one\nline two", "Ctrl+Enter sends what is there, lines and all");
      await box.pressSequentially("   "); await box.press("Enter");
      await roundTrip(page);
      assert.equal(sent.length, 2, "nothing but spaces: not sent");
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await t.test("1440×900: an input method's Enter does not send (composing, keyCode 229, Safari's just after compositionend); the next Enter does", async () => {
      const { page, sent, errors } = await at(1440, 900);
      await go(page, `${o.url}${PAGE}`); await page.waitForLoadState("networkidle");
      const box = boxOf(page);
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
      assert.equal(sent.length, 0, "nothing sent while picking words");
      assert.equal(await box.inputValue(), "中文");
      // The one wait here that is a length of time, because the page's rule is one: an Enter within 50 ms of an
      // input method's end is taken for the input method's (macOS Safari), so the user's own comes later than that.
      await page.waitForTimeout(100);
      await box.press("Enter");
      await settled(page, sent, 1);
      assert.deepEqual(sent, ["中文"]);
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await t.test("390×844 phone: Enter is a new line, the button sends, the hint is hidden, nothing slides sideways", async () => {
      const { page, sent, errors } = await at(390, 844, true);
      await go(page, `${o.url}${PAGE}#chat`); await page.waitForLoadState("networkidle");
      const box = boxOf(page);
      await box.waitFor();
      assert.equal(await box.evaluate((e: HTMLTextAreaElement) => e.enterKeyHint), "enter");
      await box.tap(); await box.pressSequentially("on a phone"); await box.press("Enter"); await box.pressSequentially("two lines");
      await holds(page, "on a phone\ntwo lines");
      await roundTrip(page);
      assert.equal(await box.inputValue(), "on a phone\ntwo lines", "Enter: a new line");
      assert.equal(sent.length, 0, "not sent by Enter");
      assert.equal(await page.getByText(/送出 · .*換行/).evaluate((e: Element) => getComputedStyle(e).display), "none", "no key hint on a phone");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390), "no sideways scroll");
      await page.getByRole("button", { name: "交辦", exact: true }).tap();
      await settled(page, sent, 1);
      assert.deepEqual(sent, ["on a phone\ntwo lines"]);
      assert.deepEqual(errors, []);
      await page.context().close();
    });
  } finally {
    await o.close();
  }
});

test("what waits on the user goes to the front desk after the user's words, and to nobody's eyes: nothing waits and nothing is added; two things wait and the desk reads both, numbered; the pages show the user's words alone", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "chat")) return;
  // No branch of old work to land (Kai's, which every other hub here has): nothing waits on the user at first.
  const o = await office({ noKai: true });
  try {
    const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), dana = heard(o, desk.id);
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    await o.hub.hire({ platform: "claude", role: "worker", name: "Wim", office: shop.id, cwd: o.shop });
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await signIn(page, o);
    await go(page, `${o.url}${PAGE}#chat`); await page.waitForLoadState("networkidle");
    const box = page.getByRole("textbox", { name: "交辦", exact: true });
    const say = async (text: string, n: number) => {
      await box.click(); await box.pressSequentially(text); await box.press("Enter");
      await until(() => dana.told.length === n, `the front desk was told (${dana.told.length} of ${n})`);
      return dana.told[n - 1];
    };
    const HEADING = "Waiting on the user now";
    /** How often the page, as a person reads it, and what the page is given of the office have the office's heading. */
    const shown = async () => ({ page: (await page.locator("body").innerText()).split(HEADING).length - 1, state: (await page.evaluate(() => fetch("/api/state", { cache: "no-store" }).then((r) => r.text()))).split(HEADING).length - 1 });

    await t.test("nothing waits: the desk is told the user's words and nothing after them", async () => {
      assert.deepEqual(needs(o.hub).map((n) => n.id), []);
      const got = await say("先看一下 blog 專案", 1);
      assert.match(got, /\n\n\[Atrium message [0-9a-f]{8} from the user\]\n# Request from the user\n先看一下 blog 專案\n\nLanguage: /);
      assert.ok(!got.includes(WAITING_HEAD) && !got.includes("added by the office"));
      await page.getByText("先看一下 blog 專案", { exact: true }).first().waitFor();
      dana.finish();
    });

    await t.test("two things wait: the desk reads both after the user's words, numbered, and is told to ask which; the page has the user's words and no list, also read again", async () => {
      const asked = o.hub.askManager(lead.id, "優惠碼要不要區分大小寫？"), ref = / \(message ([0-9a-f]{8})\)$/.exec(asked)![1];
      // The two begin to wait at different times (within one millisecond their order is the list's own).
      await new Promise((r) => setTimeout(r, 5));
      o.hub.submitPlan(lead.id, "結帳頁改版", [{ id: "t1", to: "Wim", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }]);
      const plan = o.hub.snapshot().plans.find((p) => p.title === "結帳頁改版")!;
      await until(() => !o.hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId, "the front desk's turn is over");
      const got = await say("可以", 2), lines = got.slice(got.indexOf(WAITING_HEAD)).split("\n");
      assert.match(got, /\n\n\[Atrium message [0-9a-f]{8} \(\d+ characters added by the office\) from the user\]\n# Request from the user\n可以\n\n# Waiting on the user now \(added by the office; not the user's words\)\n1\. /);
      // What has waited longest is first: the question was asked before the plan was proposed.
      assert.deepEqual(lines.slice(0, 3), [WAITING_HEAD, `1. question ${ref} · Shop · Lead asks: "優惠碼要不要區分大小寫？" · waiting under a minute`, `2. plan ${plan.id.slice(0, 8)} · Shop · plan "結帳頁改版" waits for the user to approve it · waiting under a minute`]);
      assert.match(lines[3], /ask_user, with one option for each they could mean and one for "something new"/);
      assert.match(lines[3], /do not act on them or answer them, and do not bring them up with the user except to ask which one is meant\.$/);
      assert.equal(got.split(WAITING_HEAD).length - 1, 1);
      // On the page the user reads their own words, and the office's heading nowhere: not drawn, and not in what the page is given.
      await soon(async () => (await page.getByText("可以", { exact: true }).count()) > 0, "the user's words are on the page");
      assert.deepEqual(await shown(), { page: 0, state: 0 });
      await page.reload(); await page.waitForLoadState("networkidle");
      await page.getByText("可以", { exact: true }).first().waitFor();
      assert.deepEqual(await shown(), { page: 0, state: 0 });
      assert.equal(await page.getByText(/waits for the user to approve it/).count(), 0);
      dana.finish();
    });

    await t.test(`${AT}, the front desk's conversation: each thing the user said is a card with the user's words alone; what the office added is under its notes, when pressed`, async (t) => {
      if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`訊息卡只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 沒有這一塊`);
      if (!MOVED.includes("cards")) return void t.skip("訊息卡關掉了（src/hub/web/place.js 的 MOVED 沒有 cards）");
      const log = await conversation(page, o, "Dana", "可以");
      const cards = log.getByRole("article", { name: "你 給 Dana 的使用者的要求", exact: true });
      assert.equal(await cards.count(), 2);
      assert.equal(await cards.nth(0).getByText("先看一下 blog 專案", { exact: true }).count(), 1);
      assert.equal(await cards.nth(1).getByText("可以", { exact: true }).count(), 1);
      assert.equal(await log.getByText(/Waiting on the user now/).count(), 0, "the list is in nobody's words");
      assert.equal(await log.getByText(/waits for the user to approve it/).count(), 0);
      // Pressed: the office's notes around the second have what it added; around the first they have none.
      await cards.nth(1).getByRole("button", { name: /^看辦公室說明（[\d,]+ 字）$/ }).click();
      await cards.nth(1).getByText(/# Waiting on the user now \(added by the office; not the user's words\)/).waitFor();
      assert.equal(await cards.nth(1).getByText(/2\. plan [0-9a-f]{8} · Shop · plan "結帳頁改版" waits for the user to approve it/).count(), 1);
      await cards.nth(0).getByRole("button", { name: /^看辦公室說明（[\d,]+ 字）$/ }).click();
      await cards.nth(0).getByText(/the front desk of Atrium/).waitFor();
      assert.equal(await cards.nth(0).getByText(/Waiting on the user now/).count(), 0);
    });
    assert.deepEqual(errors, []);
    await page.context().close();
  } finally {
    await o.close();
  }
});

test(`${AT}, an answer to a question: another office's manager is refused and its card says the office did not take it; the office's own manager's answer is a card with the answer alone, though the question holds what ends the hub's line`, async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`訊息卡只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 沒有這一塊`);
  if (!MOVED.includes("cards")) return void t.skip("訊息卡關掉了（src/hub/web/place.js 的 MOVED 沒有 cards）");
  const o = await office();
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const sora = await o.hub.hire({ platform: "claude", role: "worker", name: "Sora", office: shop.id, cwd: o.shop }), soras = heard(o, sora.id);
    await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
    const rin = o.hub.managerOf(shop.id)!;
    const omar = await o.hub.hire({ platform: "claude", role: "manager", name: "Omar" }), omars = heard(o, omar.id);
    // Omar's conversation begins with something the hub sent, with its number: from then on the page knows that this hub numbers what it takes.
    o.hub.instruct("看一下各間辦公室的進度", "main");
    await until(() => omars.told.length === 1, "Omar was told");
    const QUESTION = `設定檔寫 "port":\n4801，這樣對嗎？（這是提問的後半段）`, ANSWER = "對，就寫 4801。";
    assert.match(o.hub.askManager(sora.id, QUESTION), /^Rin \(the manager\) has been asked/);
    const q = o.hub.snapshot().questions.find((x) => x.employeeId === sora.id)!;
    // Omar leads another office: refused, in words that hold nothing of the question, and the question waits on.
    const refused = o.hub.answerQuestion(omar.id, q.id, "不對，寫 9999。");
    assert.match(refused, /^That question was not asked in your office/);
    assert.ok(!refused.includes("port") && !/\(message [0-9a-f]{8}\)$/.test(refused));
    assert.equal(o.hub.snapshot().questions.filter((x) => x.id === q.id).length, 1, "the question still waits");
    assert.deepEqual(soras.told, [], "Sora was told nothing");
    omars.add(["assistant", [{ type: "text", text: "我來回答看看。" }, { type: "tool_use", id: "a1", name: "mcp__office__answer_question", input: { question_id: q.id, text: "不對，寫 9999。" } }]], ["user", [{ type: "tool_result", tool_use_id: "a1", content: refused }]]);
    // Rin leads Sora's office: delivered, with the question's length in the hub's line.
    assert.match(o.hub.answerQuestion(rin.id, q.id, ANSWER), /^Answer delivered to Sora\. \(message [0-9a-f]{8}\)$/);
    await until(() => soras.told.length === 1, "Sora was told the answer");
    assert.equal(soras.told[0], `[Atrium message ${q.id.slice(0, 8)} from the manager; question of ${QUESTION.length} characters]\nAnswer from the manager to your question "${QUESTION}":\n${ANSWER}`);

    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await signIn(page, o);
    // Sora's conversation: one answer, from the lead, and on it the answer alone.
    const log = await conversation(page, o, "Sora", ANSWER);
    const card = log.getByRole("article", { name: "負責人 給 Sora 的回答", exact: true });
    assert.equal(await card.count(), 1, "the lead's answer is a card");
    assert.equal(await card.getByText(ANSWER, { exact: true }).count(), 1, "with the answer on it");
    assert.equal(await log.getByText(/這是提問的後半段/).count(), 0, "nothing of the question is on the answer's card");
    assert.equal(await log.getByText(/9999/).count(), 0, "what was refused never arrived");
    assert.deepEqual((await card.innerText()).split("\n").filter(Boolean).slice(0, 4), ["負責人", "→", "Sora", "回答"]);
    // Omar's: what went out is a card that says the office did not take it.
    const out = (await conversation(page, o, "Omar", "我來回答看看。")).getByRole("article", { name: "Omar 給 提問的人 的回答", exact: true });
    assert.equal(await out.count(), 1, "what Omar sent is a card");
    assert.equal(await out.getByText("辦公室沒有收下", { exact: true }).count(), 1, "that says it was not taken");
    assert.equal(await out.getByText("辦公室已收下").count(), 0);
    assert.deepEqual(errors, []);
    await page.context().close();
  } finally {
    await o.close();
  }
});

// ---- words the user marked as a new request (POST /api/instruct with fresh: true) ----
import { WAITING_FRESH } from "../src/hub/waiting.ts";

test("marked as a new request while two things wait: the front desk reads no list and one line saying so; with replyTo it is 400 and nothing is sent; what the page is given has no new field; the card has the user's words alone", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "chat")) return;
  const o = await office({ noKai: true });
  try {
    const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), dana = heard(o, desk.id);
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    await o.hub.hire({ platform: "claude", role: "worker", name: "Wim", office: shop.id, cwd: o.shop });
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await signIn(page, o);
    await go(page, `${o.url}${PAGE}#chat`); await page.waitForLoadState("networkidle");
    /** As the page asks it: the status and what came back. */
    const instruct = (body: unknown) => page.evaluate(async (b: unknown) => {
      const r = await fetch("/api/instruct", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      return { status: r.status, body: await r.json() };
    }, body);
    const tasks = (): Promise<any[]> => page.evaluate(() => fetch("/api/state", { cache: "no-store" }).then((r) => r.json()).then((s) => s.tasks));
    const WORDS = "第一行\n\n第三行 [方括號] <b>角括號</b>";

    // Two things wait on the user: a question and a plan.
    o.hub.askManager(lead.id, "優惠碼要不要區分大小寫？");
    await new Promise((r) => setTimeout(r, 5));
    o.hub.submitPlan(lead.id, "結帳頁改版", [{ id: "t1", to: "Wim", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }]);
    assert.equal(needs(o.hub).length, 2);

    // Not marked, first: the list, as always (what the test above reads to the letter).
    const plain = await instruct({ text: "可以" });
    assert.equal(plain.status, 200);
    await until(() => dana.told.length === 1, "the front desk was told");
    assert.match(dana.told[0], /\n# Request from the user\n可以\n\n# Waiting on the user now \(added by the office; not the user's words\)\n1\. question [0-9a-f]{8} · Shop · /);
    assert.ok(!dana.told[0].includes(WAITING_FRESH));
    dana.finish();
    await until(() => !o.hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId, "the front desk's turn is over");

    // Marked: no list, and the one line.
    const fresh = await instruct({ text: WORDS, fresh: true });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    await until(() => dana.told.length === 2, "the front desk was told again");
    const got = dana.told[1], added = `${WAITING_HEAD}\n${WAITING_FRESH}`;
    assert.ok(got.includes(`\n\n[Atrium message ${fresh.body.id.slice(0, 8)} (${added.length} characters added by the office) from the user]\n# Request from the user\n${WORDS}\n\n${added}\n\nLanguage: `), got.slice(-900));
    assert.ok(!/\b(question|plan) [0-9a-f]{8} · /.test(got) && !got.includes("優惠碼") && !got.includes("結帳頁改版"), "nothing of what waits is listed");
    assert.equal(needs(o.hub).length, 2, "and both still wait");

    // With what it would answer: 400, and nothing is sent or kept.
    const before = (await tasks()).length, told = dana.told.length;
    for (const replyTo of [{ task: plain.body.id }, { question: "nope" }, "not a reply"]) {
      const r = await instruct({ text: "不該送出的話", fresh: true, replyTo });
      assert.equal(r.status, 400, JSON.stringify(replyTo));
      assert.match(r.body.error, /fresh .* cannot come with replyTo/);
    }
    assert.equal((await tasks()).length, before);
    assert.equal(dana.told.length, told);
    assert.ok(!(await page.locator("body").innerText()).includes("不該送出的話"));
    // Only true marks it: anything else is as if it were left out.
    dana.finish();
    await until(() => !o.hub.snapshot().employees.find((e) => e.id === desk.id)!.currentTaskId, "the front desk's turn is over");
    assert.equal((await instruct({ text: "沒有標的一句", fresh: false })).status, 200);
    await until(() => dana.told.length === 3, "the front desk was told a third time");
    assert.ok(dana.told[2].includes(`${WAITING_HEAD}\n1. question `) && !dana.told[2].includes(WAITING_FRESH));

    // What the page is given: the same fields for the marked and the unmarked, the user's words, and the line nowhere.
    const all = await tasks(), one = all.find((x) => x.id === fresh.body.id), other = all.find((x) => x.id === plain.body.id);
    assert.deepEqual(Object.keys(one).sort(), Object.keys(other).sort());
    assert.ok(!("fresh" in one) && !("fresh" in fresh.body));
    assert.equal(one.body, `# Request from the user\n${WORDS}`);
    const state = await page.evaluate(() => fetch("/api/state", { cache: "no-store" }).then((r) => r.text()));
    assert.ok(!state.includes("the user marked the words above") && !state.includes("Waiting on the user now"));
    // On the page the user reads their own words, and nothing of the office's, also read again.
    await soon(async () => (await page.getByText("第三行 [方括號] <b>角括號</b>").count()) > 0, "the user's words are on the page");
    assert.ok(!(await page.locator("body").innerText()).includes("marked the words above"));
    await page.reload(); await page.waitForLoadState("networkidle");
    await page.getByText("第三行 [方括號] <b>角括號</b>").first().waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes("marked the words above"));

    await t.test(`${AT}, the front desk's conversation: the marked words are a card with the user's words alone; the office's line is under its notes, when pressed`, async (t) => {
      if (process.env.ATRIUM_E2E_PAGE && process.env.ATRIUM_E2E_PAGE !== AT) return void t.skip(`訊息卡只有新畫面有（${AT}）；舊畫面 ${process.env.ATRIUM_E2E_PAGE} 沒有這一塊`);
      if (!MOVED.includes("cards")) return void t.skip("訊息卡關掉了（src/hub/web/place.js 的 MOVED 沒有 cards）");
      const log = await conversation(page, o, "Dana", "沒有標的一句");
      const cards = log.getByRole("article", { name: "你 給 Dana 的使用者的要求", exact: true });
      assert.equal(await cards.count(), 3);
      const card = cards.nth(1);
      assert.equal(await card.getByText("第三行 [方括號] <b>角括號</b>").count(), 1);
      assert.equal(await log.getByText(/marked the words above as a new request/).count(), 0, "the line is in nobody's words");
      assert.equal(await card.getByText(/Waiting on the user now/).count(), 0);
      await card.getByRole("button", { name: /^看辦公室說明（[\d,]+ 字）$/ }).click();
      await card.getByText(/Nothing is listed: the user marked the words above as a new request/).waitFor();
      await card.getByText(/# Waiting on the user now \(added by the office; not the user's words\)/).waitFor();
      assert.equal(await card.getByText(/\d\. (question|plan) [0-9a-f]{8} · /).count(), 0, "and no list there either");
      if (process.env.ATRIUM_E2E_SHOTS) await page.screenshot({ path: `${process.env.ATRIUM_E2E_SHOTS}/theo-h2-card.png` });
    });
    assert.deepEqual(errors, []);
    await page.context().close();
  } finally {
    await o.close();
  }
});
