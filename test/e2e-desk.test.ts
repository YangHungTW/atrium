// The front desk's box: what Enter does, with an input method, and on a phone.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, moved, office, browser, go, signIn, roundTrip } from "./e2e.ts";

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
