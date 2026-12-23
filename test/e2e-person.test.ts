// A person's own view: the live terminal.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, moved, office, browser, go, signIn, focusOf } from "./e2e.ts";

test("live terminal at 1440, 1024 and 390: xterm stays inside .termhost when focused, shows the 1/2/3 menu, keys send bytes, and tapping focuses it", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "person")) return;
  const o = await office({ liveTerm: true });
  try {
    for (const [width, height, phone] of [[1440, 900, false], [1024, 768, false], [390, 844, true]] as const) {
      await t.test(`${width}×${height}${phone ? " (phone)" : ""}`, async () => {
        const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const page = await ctx.newPage();
        const errors: string[] = [];
        const sent: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        page.on("request", (req: any) => {
          if (req.method() === "POST" && req.url().endsWith("/api/term/in")) {
            try { sent.push(Buffer.from(JSON.parse(req.postData() || "{}").data || "", "base64").toString("binary")); } catch {}
          }
        });
        try {
          await signIn(page, o);
          await go(page, `${o.url}${PAGE}#board`, { waitUntil: "domcontentloaded" });
          // A person on the floor is a button that says their name; it can be pressed once the office is drawn.
          await page.getByRole("button", { name: /Menu/ }).click({ timeout: 10_000 });
          // The page written again says 終端機 where the old page says terminal (the glossary's word): the names are found by page,
          // and everything measured below is the same on both.
          if (phone && PAGE === "/app2") {
            await page.getByRole("button", { name: "終端機", exact: true }).click();
            await page.getByRole("button", { name: "即時", exact: true }).click();
          } else
          if (phone) {
            await page.getByRole("button", { name: "看 terminal" }).click();
            await page.getByRole("button", { name: "即時" }).click();
          }
          await page.getByText("即時，可以直接打字", { exact: true }).waitFor({ timeout: 10_000 });
          // The terminal's own box is the page's (named 即時 terminal); what is inside it is xterm's, written by xterm
          // and the same under any page: its classes (.xterm-rows, .xterm-screen, .xterm, .xterm-helper-textarea) are the
          // only way to its rows, its screen and where it takes keys.
          const old = () => {
          const host = page.getByRole("group", { name: "即時 terminal" }), keys = page.getByRole("group", { name: "terminal 按鍵" });
            return { host, keys };
          };
          const { host, keys } = PAGE === "/app2" ? { host: page.getByRole("group", { name: "即時終端機" }), keys: page.getByRole("group", { name: "終端機按鍵" }) } : old();
          await host.locator(".xterm-rows").filter({ hasText: "2. Option B" }).waitFor({ timeout: 10_000 });
          // Wait for the drawer/sheet slide-in transition (220ms) to finish before checking viewport bounds.
          await focusOf(page).evaluate((el: Element) => new Promise<void>((ok, no) => {
            const till = Date.now() + 5_000;
            (function look() {
              const r = el.getBoundingClientRect();
              if (r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1) return ok();
              if (Date.now() > till) return no(new Error("the opened view did not come into the screen"));
              requestAnimationFrame(look);
            })();
          }));

          const geom = async () => ({ ...await host.evaluate((el: Element) => {
            const host = el.getBoundingClientRect();
            const scr = el.querySelector(".xterm-screen")!.getBoundingClientRect();
            const xterm = el.querySelector(".terminal.xterm")!;
            const rows = el.querySelectorAll(".xterm-rows > div").length;
            const text = el.querySelector(".xterm-rows")?.textContent ?? "";
            return {
              focused: xterm.classList.contains("focus"),
              host: { left: host.left, right: host.right, top: host.top, bottom: host.bottom, width: host.width, height: host.height },
              scr: { left: scr.left, right: scr.right, top: scr.top, bottom: scr.bottom, width: scr.width, height: scr.height },
              rows, text,
              scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth,
            };
          }), keyHeights: await keys.getByRole("button").evaluateAll((all: Element[]) => all.map((e) => e.getBoundingClientRect().height)) });

          const g = await geom();
          assert.ok(g.focused, "xterm itself has .focus class (which previously collided with side-panel .focus)");
          assert.ok(g.scr.width > 0 && g.scr.height > 0, `xterm screen size: ${JSON.stringify(g.scr)}`);
          assert.ok(g.scr.left >= g.host.left - 1 && g.scr.right <= g.host.right + 1 && g.scr.top >= g.host.top - 1 && g.scr.bottom <= g.host.bottom + 1,
            `xterm screen must sit inside .termhost: scr=${JSON.stringify(g.scr)} host=${JSON.stringify(g.host)}`);
          assert.ok(g.scr.left >= 0 && g.scr.right <= width + 1 && g.scr.top >= 0 && g.scr.bottom <= height + 1,
            `xterm screen must sit inside viewport: ${JSON.stringify(g.scr)}`);
          assert.ok(g.rows >= 10, `expected >= 10 visible terminal rows, got ${g.rows}`);
          for (const opt of ["1. Option A", "2. Option B", "3. Option C"]) assert.ok(g.text.includes(opt), `missing "${opt}"`);
          if (phone) assert.ok(g.keyHeights.length >= 9 && g.keyHeights.every((h: number) => h >= 44), `phone key heights: ${g.keyHeights}`);
          assert.ok(g.scrollWidth <= g.innerWidth, `horizontal overflow: ${g.scrollWidth} > ${g.innerWidth}`);

          // Pressing keys in .termkeys sends the expected escape / digit / enter bytes to /api/term/in.
          for (const [label, want] of [["↓", "\x1b[B"], ["2", "2"], ["⏎", "\r"]] as const) {
            const before = sent.length;
            await Promise.all([
              page.waitForResponse((res: any) => res.url().endsWith("/api/term/in") && res.status() === 200),
              keys.getByRole("button", { name: label, exact: true }).click(),
            ]);
            assert.equal(sent.slice(before).join(""), want, `key ${label} bytes`);
          }

          // Blurring then clicking the terminal's box restores focus to where xterm takes keys and keeps xterm visible.
          // (That field is xterm's own, known by xterm's class xterm-helper-textarea: it has no name or role of the page's.)
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await host.click();
          const afterClick = await page.evaluate(() => ({
            active: document.activeElement?.className ?? "",
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          assert.match(afterClick.active, /xterm-helper-textarea/, `expected xterm textarea focus, got "${afterClick.active}"`);
          assert.ok(afterClick.scrollWidth <= afterClick.innerWidth, "no horizontal overflow after focusing terminal");
          const g2 = await geom();
          assert.ok(g2.scr.left >= g2.host.left - 1 && g2.scr.right <= g2.host.right + 1 && g2.scr.top >= g2.host.top - 1 && g2.scr.bottom <= g2.host.bottom + 1,
            "xterm stays inside .termhost after click focus");
          assert.deepEqual(errors, [], "no pageerror");
        } finally {
          await ctx.close();
        }
      });
    }
  } finally {
    await o.close();
  }
});
