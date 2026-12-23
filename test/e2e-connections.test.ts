// 設定's connections: Google's card, and a connection restarted (one of this computer's, a remote one).
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PAGE, moved, office, browser, go, signIn, focusOf, setRow, toneOf, answerOf } from "./e2e.ts";

/** How long a connection restarted may take to say what came of it: its server is a program started again, which a busy computer holds back. */
const SLOW = 90_000;

test("Google's card: the client JSON uploaded by a button or pasted; what is wrong said in the card, in Chinese, in sight; kept after a reload", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "set")) return;
  const o = await office({ google: true });
  const files = join(o.dir, "json");
  mkdirSync(files, { recursive: true });
  const web = (uris: string[]) => JSON.stringify({ web: { client_id: "1234567890-abc.apps.googleusercontent.com", project_id: "demo", client_secret: "GOCSPX-abcdefghijkl", redirect_uris: uris } });
  const port = new URL(o.url).port, callback = `http://127.0.0.1:${port}/oauth/callback`;
  writeFileSync(join(files, "broken.json"), "{ this is not JSON");
  writeFileSync(join(files, "no-redirect.json"), web([]));
  writeFileSync(join(files, "client_secret.json"), web([callback]));
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const page = await ctx.newPage();
        await signIn(page, o);
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        // Nothing kept from the size before: each starts with no client.
        const kept = join(o.dir, "data", "connections", ".clients", "google.user.json");
        if (existsSync(kept)) rmSync(kept);
        const openCard = async () => {
          await go(page, `${o.url}${PAGE}#set`); await page.waitForLoadState("networkidle");
          const card = page.getByRole("group", { name: /^Google/ });
          // Loaded again, a phone opens the view it was on (the add-connection sheet) by itself.
          if (!(await card.isVisible())) await setRow(page, "新增連線").getByRole("button").click();
          await card.waitFor();
          await card.getByRole("button", { name: "上傳 client JSON", exact: true }).scrollIntoViewIfNeeded();
          return card;
        };
        const card = await openCard();
        // What the card answers: an alert when it refuses, a status when it took it.
        const said = card.getByRole("alert").or(card.getByRole("status"));
        // The browser's own file field: the element itself (it has no name, and is not shown).
        const file = card.locator("input[type=file]");
        const connect = (l: any) => l.getByRole("button", { name: "連線", exact: true });
        const inSight = async () => {
          // Once it has come to rest in the screen (the card is brought to it); one that never does is measured where it stopped, and fails below.
          await page.waitForFunction((e: Element) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }, await said.elementHandle(), { timeout: 5_000 }).catch(() => {});
          const box = await said.boundingBox();
          const view = page.viewportSize()!;
          assert.ok(box && box.y >= 0 && box.y + box.height <= view.height, `the answer in sight (${JSON.stringify(box)})`);
        };
        assert.match(await card.innerText(), /需要你準備東西/);
        assert.ok((await card.innerText()).includes(callback), "the redirect URI to add, before any client");
        assert.match(await card.innerText(), /桌面（Desktop）類型免設/);
        assert.equal(await connect(card).isDisabled(), true);
        assert.equal(await file.isHidden(), true, "the browser's own file field is not shown");
        // Not JSON: said in the card at once (the hub not asked), in Chinese.
        let asked = 0;
        page.on("request", (q: any) => { if (q.url().endsWith("/api/connections/google-client")) asked++; });
        await file.setInputFiles(join(files, "broken.json"));
        await said.waitFor();
        assert.match(await said.innerText(), /這不是 JSON/);
        assert.equal(asked, 0, "not sent");
        await inSight();
        // A web client without the office's callback: the hub refuses, the card says why in Chinese.
        await file.setInputFiles(join(files, "no-redirect.json"));
        await said.filter({ hasText: /重新導向 URI/ }).waitFor({ timeout: 10_000 });
        assert.equal(asked, 1);
        assert.match(await said.innerText(), /這份 client JSON 沒有重新導向 URI/);
        assert.doesNotMatch(await said.innerText(), /[A-Za-z]{4,} [a-z]{3,} [a-z]{3,}/, "no English sentence");
        await inSight();
        // The right one, from a file: kept; 連線 can be pressed, 需要你準備東西 gone.
        await file.setInputFiles(join(files, "client_secret.json"));
        await said.filter({ hasText: /client 存好了/ }).waitFor({ timeout: 10_000 });
        await inSight();
        const text = await card.innerText();
        assert.match(text, /client 上傳了/);
        assert.ok(text.includes("1234567890-abc.apps.googleusercontent.com"));
        assert.doesNotMatch(text, /需要你準備東西/);
        assert.equal(await connect(card).isDisabled(), false);
        // Pasted: the same, from the box.
        rmSync(kept);
        const paste = card.getByRole("textbox");
        await paste.fill(web([callback]));
        await card.getByRole("button", { name: "儲存 JSON", exact: true }).click();
        await said.filter({ hasText: /client 存好了/ }).waitFor({ timeout: 10_000 });
        await page.waitForFunction((a: HTMLTextAreaElement) => !a.isConnected || !a.value, await paste.elementHandle(), { timeout: 10_000 });
        assert.equal(await paste.inputValue(), "", "the box is emptied once it is kept");
        assert.ok(existsSync(kept), "kept by the hub");
        assert.equal(statSync(kept).mode & 0o777, 0o600);
        // Loaded again: still kept.
        await page.reload();
        const again = await openCard();
        assert.match(await again.innerText(), /client 上傳了/);
        assert.doesNotMatch(await again.innerText(), /需要你準備東西/);
        assert.equal(await connect(again).isDisabled(), false);
        if (phone) {
          for (const name of ["上傳 client JSON", "儲存 JSON", "連線"]) {
            const h = (await again.getByRole("button", { name, exact: true }).boundingBox())!.height;
            assert.ok(h >= 44, `${name}: ${h}px high`);
          }
        }
        assert.ok(await page.evaluate((w: number) => document.documentElement.scrollWidth <= w, width), "nothing slides sideways");
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  } finally {
    await o.close();
  }
});

test("a connection restarted by force: 重連 says 重連中… while it goes, then what it came to in the card, kept after a reload; off, why is beside it; a row that does not start has its own 重連 (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "set")) return;
  const o = await office({ conns: true });
  const conns = o.connections!, mail = () => conns.list.find((c) => c.name === "mail")!;
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        try {
          const page = await ctx.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e: Error) => errors.push(e.message));
          // The browser asks for /favicon.ico by itself (the hub has none): not the page's.
          page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
          await signIn(page, o);
          const settings = async () => { await go(page, `${o.url}${PAGE}#set`); await page.waitForLoadState("networkidle"); };
          const row = (name: string) => setRow(page, new RegExp(`^${name}( · |$)`));
          // A connection's own view is what is opened (the middle, or a phone's sheet); 這條連線 heads the part with its buttons.
          const openCard = async () => {
            await settings();
            const card = focusOf(page), part = card.getByRole("heading", { name: "這條連線", exact: true });
            if (!(await part.isVisible())) await row("mail").getByRole("button", { name: "管理", exact: true }).click();
            await part.waitFor();
            return card;
          };
          const fits = async () => assert.ok(await page.evaluate((w: number) => document.documentElement.scrollWidth <= w, width), "nothing slides sideways");

          // On: 重連 beside 測試; pressed, it says 重連中… and cannot be pressed again; then what it came to, in the card and in sight.
          const card = await openCard();
          const before = mail().checkedAt!;
          const restart = card.getByRole("button", { name: "重連", exact: true });
          assert.equal(await restart.isEnabled(), true);
          assert.equal(await card.getByText(/才能重連$/).count(), 0, "nothing to say why while it can be pressed");
          await restart.click();
          const going = card.getByRole("button", { name: "重連中…" });
          await going.waitFor();
          assert.equal(await going.isDisabled(), true, "pressed once only");
          const said = card.getByRole("status").filter({ hasText: "重連" });
          await said.waitFor({ timeout: SLOW }); // the server is a program started again
          assert.equal(await said.textContent(), "重連好了：開了 1/2 個工具");
          assert.equal(await toneOf(said), "ok", "said as something that went well");
          assert.ok(await said.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }), "said where it was pressed, in sight");
          assert.ok(await restart.isEnabled());
          const after = mail().checkedAt!;
          assert.ok(after > before, "listed again");
          if (phone) {
            // The buttons of the connection's parts: every one of the view but the sheet's own 關閉 at its top.
            const btns = (await card.getByRole("button").filter({ visible: true }).all());
            assert.ok(btns.length > 3, `its buttons are there (${btns.length})`);
            for (const btn of btns) {
              if (await btn.getAttribute("aria-label") === "關閉") continue;
              const h = (await btn.boundingBox())!.height;
              assert.ok(h >= 44, `${await btn.textContent()}: ${h}px high`);
            }
          }
          await fits();

          // Loaded again: when it was checked is still there.
          await page.reload(); await page.waitForLoadState("networkidle");
          const again = await openCard();
          assert.equal(mail().checkedAt, after);
          const seen = await page.evaluate(async () => (await (await fetch("/api/connections")).json()).connections.find((c: any) => c.name === "mail").checkedAt);
          assert.equal(seen, after, "the page reads when it was checked");
          assert.ok(await again.getByText(/\S檢查$/).first().isVisible(), "when it was checked is said under its name");
          assert.ok(await again.getByRole("heading", { name: "這條連線", exact: true }).isVisible());

          // Turned off: 重連 (and 測試) cannot be pressed, and why is said beside them, whole and in sight.
          conns.update(mail().id, { enabled: false });
          await page.reload(); await page.waitForLoadState("networkidle");
          const off = await openCard();
          assert.equal(await off.getByRole("button", { name: "重連", exact: true }).isDisabled(), true);
          assert.equal(await off.getByRole("button", { name: "測試", exact: true }).isDisabled(), true);
          const why = off.getByText(/才能重連$/);
          assert.equal(await why.textContent(), "關著：先打開才能重連");
          await why.scrollIntoViewIfNeeded();
          assert.ok(await why.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth; }), "whole, not cut");
          await fits();
          conns.update(mail().id, { enabled: true });

          // The settings' row of one that does not start: 重連 there, and what it came to said on the row, in Chinese.
          await settings();
          if (phone && await focusOf(page).getByRole("heading", { name: "這條連線", exact: true }).isVisible()) await focusOf(page).getByRole("button", { name: "關閉", exact: true }).click();
          const broken = row("broken");
          await broken.waitFor();
          assert.equal(await row("mail").getByRole("button", { name: "重連", exact: true }).count(), 0, "one that works has none on its row");
          await broken.getByRole("button", { name: "重連", exact: true }).click();
          const note = broken.getByRole("status");
          await note.waitFor({ timeout: SLOW });
          assert.equal(await toneOf(note), "bad", "said as something that went wrong");
          assert.match(await note.textContent() ?? "", /[一-鿿]/, "in Chinese");
          assert.doesNotMatch(await note.textContent() ?? "", /process exited|did not start/);
          assert.equal(await focusOf(page).getByRole("heading", { level: 2, name: "broken", exact: true }).count(), 0, "pressing 重連 on the row does not open it");
          if (phone) {
            const btns = await broken.getByRole("button").all();
            assert.ok(btns.length >= 2, "重連 and 管理 on its row");
            for (const btn of btns) assert.ok((await btn.boundingBox())!.height >= 44);
          }
          await fits();
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});

test("a remote connection restarted: what the service said is in Chinese and marked as its own, and one signed out is told to press 重新授權 above (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "set")) return;
  const o = await office({ conns: true });
  const REMOTE = { url: "https://mcp.example.com/mcp", transport: "http" };
  try {
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      await t.test(`${width}×${height}`, async () => {
        const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        try {
          const page = await ctx.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e: Error) => errors.push(e.message));
          // The browser asks for /favicon.ico by itself (the hub has none): not the page's.
          page.on("console", (m: any) => { if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location()?.url ?? "")) errors.push(`${m.text()} @ ${m.location()?.url}`); });
          await signIn(page, o);
          // A remote service cannot be served here (safe-net reaches https on public addresses only): the hub restarts mail
          // as it is, and its answer is made that of a remote one, as a remote service would leave it.
          let as: Record<string, unknown> = {};
          await page.route("**/api/connections/restart", async (route: any) => {
            const res = await answerOf(route);
            const body = await res.json();
            Object.assign(body.connections.find((c: any) => c.name === "mail"), as);
            await route.fulfill({ response: res, json: body });
          });
          await go(page, `${o.url}${PAGE}#set`);
          await page.waitForLoadState("networkidle");
          await setRow(page, /^mail( · |$)/).getByRole("button", { name: "管理", exact: true }).click();
          const card = focusOf(page);
          await card.getByRole("heading", { name: "這條連線", exact: true }).waitFor();
          // What came of the restart: the one status line of the connection's view.
          const saidIn = card.getByRole("status");
          const press = async () => {
            await card.getByRole("button", { name: "重連", exact: true }).click();
            const said = saidIn;
            await said.waitFor({ timeout: SLOW });
            assert.equal(await toneOf(said), "bad", "said as something that went wrong");
            await said.scrollIntoViewIfNeeded();
            assert.ok(await said.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), "said in the card, in sight");
            return (await said.textContent()) ?? "";
          };

          // What the service said: in Chinese, marked as its own.
          as = { remote: REMOTE, error: "mcp.example.com sent no answer within 30 s" };
          assert.equal(await press(), "mcp.example.com 在 30 秒內沒有回覆（服務自己說的）");
          as = { remote: REMOTE, error: "https://mcp.example.com/mcp could not be reached: ECONNREFUSED" };
          assert.equal(await press(), "連不上 https://mcp.example.com/mcp：ECONNREFUSED（服務自己說的）");

          // Signed out: to press 重新授權, which is there above it.
          as = { remote: { ...REMOTE, oauth: { scopes: [] } }, signedIn: true, authError: { kind: "expired" }, error: "mcp.example.com said 401" };
          const signedOut = await press();
          assert.equal(signedOut, "重連了，但服務說要重新登入：請按上方的「重新授權」重新登入");
          const again = card.getByRole("button", { name: "重新授權", exact: true });
          assert.ok(await again.isVisible(), "重新授權 is there");
          assert.ok((await again.boundingBox())!.y < (await saidIn.boundingBox())!.y, "above what was said");
          assert.ok(await page.evaluate((w: number) => document.documentElement.scrollWidth <= w, width), "nothing slides sideways");
          assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
      });
    }
  } finally { await o.close(); }
});
