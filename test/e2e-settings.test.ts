// 設定: a duty's sandbox.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, moved, office, browser, go, signIn, asks, focusOf } from "./e2e.ts";

test("a duty's sandbox in its settings: a switch 44px high, the hosts its commands may reach and what it holds back, said in Chinese; a refused host said beside the field; kept after a reload; off and said why for another platform (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "set")) return;
  const o = await office({ noKai: true });
  const market = o.hub.saveOffice({ name: "市場", standing: true, goal: "每天整理台股和美股的市場脈動。", lead: { platform: "claude" } });
  const mail = o.hub.saveOffice({ name: "信件", standing: true, goal: "看信，重要的才回報。", lead: { platform: "codex" } });
  const post = () => o.hub.offices.find((x) => x.id === market.id)!;
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      await t.test(`${width}×${height}`, async () => {
        o.hub.saveOffice({ id: market.id, sandbox: false, sandboxDomains: [] });
        const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const page = await ctx.newPage();
        await signIn(page, o);
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        const asked = asks(page);
        // A duty's view is headed by its name; its part 指令沙箱 holds the switch, the hosts and 儲存.
        const part = page.getByRole("group", { name: "指令沙箱", exact: true }), turn = part.getByRole("switch", { name: "讓這個職務的指令在沙箱裡跑", exact: true });
        const headed = (name: string) => focusOf(page).getByRole("heading", { level: 2, name, exact: true });
        const open = async (name: string) => {
          await go(page, `${o.url}${PAGE}#set`); await page.waitForLoadState("networkidle");
          // Loaded again, a phone opens the view it was on by itself: this duty's, or the one before it, which is closed first.
          if (!(await headed(name).isVisible()) && await turn.isVisible()) await focusOf(page).getByRole("button", { name: "關閉", exact: true }).click();
          if (!(await headed(name).isVisible())) await page.getByRole("button", { name: `管理 ${name}`, exact: true }).click();
          await headed(name).waitFor();
          await turn.waitFor();
          await asked.answered(); // what the view reads of the hub is in, and it is drawn for the last time
        };
        /** Wholly inside the page's width, and as high as a finger needs when it is pressed. */
        const fits = async (l: any, press = false) => {
          await l.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
          const box = await l.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.width > 0 && (!press || box.height >= 44), JSON.stringify(box));
        };
        await open("市場");
        const hosts = part.getByRole("textbox", { name: "沙箱裡可以連的網域", exact: true }), save = part.getByRole("button", { name: "儲存", exact: true });
        assert.deepEqual([await turn.getAttribute("role"), await turn.getAttribute("aria-checked"), await turn.isDisabled()], ["switch", "false", false], "off until the user turns it on");
        for (const l of [turn, save]) await fits(l, true);
        await fits(hosts);
        assert.equal(await save.isDisabled(), true, "nothing to save yet");
        const text = await part.innerText();
        assert.match(text, /只能寫進它自己的文件資料夾和職務資料夾，只能連下面列出的網域/);
        assert.match(text, /留空就是指令完全不能連網/);
        const why = part.getByText(/沙箱只有 Claude Code 才有，所以不能打開/);
        assert.equal(await why.count(), 0, "Claude Code: nothing in the way");
        // Every line of the part (its notes too) is inside the page's width: none is cut or runs off.
        assert.deepEqual(await part.evaluate((el: Element, w: number) => [...el.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > w); }).map((e) => (e.textContent ?? "").slice(0, 30)), width), []);

        await turn.click();
        await part.getByRole("switch", { checked: true }).waitFor();
        assert.equal(post().sandbox, true);
        // A pattern is refused: said beside the field, in Chinese, in sight; nothing kept.
        await hosts.fill("ok.example.com\n*.example.com");
        // Pressed as a browser does that leaves the cursor in the box (Safari): the answer is shown all the same.
        await hosts.focus();
        await save.evaluate((el: HTMLElement) => el.click());
        const said = part.getByText(/^這不是一般的主機名稱/);
        await said.waitFor();
        assert.match(await said.innerText(), /這不是一般的主機名稱：\*\.example\.com。不能有萬用字元、空白或控制字元/);
        await fits(said);
        const box = await said.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= height, `the refusal in sight (${JSON.stringify(box)})`);
        assert.equal(post().sandboxDomains, undefined);
        assert.equal(await hosts.inputValue(), "ok.example.com\n*.example.com", "what was typed is still there to mend");
        await hosts.fill("Finance.Example.com\n news.example.com ");
        await save.click();
        await said.waitFor({ state: "detached" });
        assert.deepEqual(post().sandboxDomains, ["finance.example.com", "news.example.com"]);

        // Loaded again: on, with its hosts.
        await open("市場");
        assert.equal(await turn.getAttribute("aria-checked"), "true");
        assert.equal(await hosts.inputValue(), "finance.example.com\nnews.example.com");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing slides sideways");

        // Another platform's duty: the switch cannot be turned on, and why is beside it.
        await open("信件");
        assert.deepEqual([await turn.getAttribute("aria-checked"), await turn.isDisabled()], ["false", true]);
        assert.match(await why.innerText(), /負責人用的是 Codex：沙箱只有 Claude Code 才有，所以不能打開/);
        await fits(why);
        await fits(turn, true);
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  } finally { await o.close(); }
});
