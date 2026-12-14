// /app used in a real browser against a real hub (fake agents, throwaway data): what the source-
// reading tests cannot see. Each flow is done as a person does it, then the page is loaded again
// and the result must still be there, so "the button did nothing" and "it came back after a
// reload" are caught. The browser is the office's own Playwright (data/tools/playwright of this
// install, found through git even from a worktree) driving Chrome, or its own Chromium; with
// neither on this computer the file is skipped and says so (ATRIUM_E2E=require makes that a failure).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Terminals } from "../src/hub/term.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { OAuth, callbackUrls } from "../src/hub/oauth.ts";
import { Google } from "../src/hub/google.ts";
import { Connections } from "../src/hub/connect.ts";
import { createServer } from "node:net";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { git } from "../src/hub/git.ts";
import { tmp } from "./repo.ts";

/** playwright-core of this install: the office's own copy, in the checkout this worktree belongs to. */
function playwright(): any {
  const here = dirname(fileURLToPath(import.meta.url));
  const tries = [process.env.ATRIUM_PLAYWRIGHT, join(here, "..", "data", "tools", "playwright", "node_modules", "playwright-core")];
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: here, encoding: "utf8" }).trim();
    tries.push(join(dirname(common), "data", "tools", "playwright", "node_modules", "playwright-core"));
  } catch {}
  for (const p of tries) if (p && existsSync(join(p, "package.json"))) return createRequire(join(p, "package.json"))(resolve(p));
  return undefined;
}

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  #attach?: () => { argv: string[]; env: Record<string, string> };
  constructor(platform: Platform, attach?: () => { argv: string[]; env: Record<string, string> }) { this.platform = platform; this.#attach = attach; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() {}
  async interrupt() {}
  answer() {}
  attach() { return this.#attach?.(); }
  async stop() {}
}

const PASSWORD = "test-password-1";

/** A hub with a project whose worker left a branch waiting, a routine's report that wants an answer, and nothing else. */
async function office(opts: { liveTerm?: boolean; google?: boolean } = {}) {
  const dir = tmp("atrium-e2e-"), projects = join(dir, "p"), shop = join(projects, "shop");
  mkdirSync(shop, { recursive: true });
  const g = (...args: string[]) => git(shop, ["-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  g("init", "-q", "-b", "main");
  writeFileSync(join(shop, "a.txt"), "1\n"); g("add", "-A"); g("commit", "-qm", "one");
  g("checkout", "-qb", "atrium/desk-kai-11112222"); writeFileSync(join(shop, "b.txt"), "kai\n"); g("add", "-A"); g("commit", "-qm", "Kai's old idea");
  g("checkout", "-q", "main");
  const store = new Store(join(dir, "a.sqlite")), now = Date.now();
  store.saveTask({
    id: "r1", title: "Routine: 看信", body: "b", createdBy: "routine", status: "done", assigneeId: "gone", assigneeName: "Yusuf", assigneeRole: "post", cwd: "/",
    createdAt: now - 60_000, updatedAt: now - 50_000, summary: "三封新信", report: { routineId: "r1", from: "信箱", summary: "房東問續約", tags: ["信箱"], needs: "回覆房東續約日期" },
  } as any);
  if (opts.liveTerm) {
    store.saveEmployee({
      id: "e-menu", name: "Menu", role: "desk", gender: "female", seed: "menu", platform: "claude",
      status: "idle", cwd: shop, officeId: "main", createdAt: now - 60_000, updatedAt: now - 60_000,
    });
  }
  const menuAttach = opts.liveTerm
    ? () => ({ argv: ["/bin/sh", "-c", 'printf "Choose an option:\\r\\n  1. Option A\\r\\n  2. Option B\\r\\n  3. Option C\\r\\n> "; exec cat'], env: {} })
    : undefined;
  const uploads = new Uploads({ dir: join(dir, "up"), store });
  const terminals = new Terminals();
  const hub = new Hub({ store, uploads, projectsRoot: projects, postsRoot: join(dir, "posts"), docsRoot: join(dir, "docs"), hubUrl: "http://x", officeScript: "/dev/null", createAdapter: (p) => new Fake(p, menuAttach) });
  await hub.restore();
  hub.saveOffice({ name: "Shop", projects: ["shop"] });
  hub.updateSettings({ language: "zh-TW" });
  const login = new Login(join(dir, "login.json"));
  login.setPassword(PASSWORD);
  const hosts = new Set<string>();
  // Google's card needs the hub's own callback, so its port is known before: a free one, asked of the system.
  const port = opts.google ? await new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)); }); }) : 0;
  let connections: Connections | undefined;
  if (opts.google) {
    const secrets = new Secrets(join(dir, "data")), callbacks = callbackUrls(port, undefined);
    const oauth = new OAuth({ secrets, redirects: callbacks, log: () => {} });
    const google = new Google({ secrets, callbacks, fetch: (async () => { throw new Error("no network in a test"); }) as any, oauth: { headers: (id, url) => oauth.headers(id, url), renew: (id, used) => oauth.renew(id, used) } });
    connections = new Connections({ store, file: () => ({}), kinds: [], callMs: 5000, oauth, google, log: () => {} });
  }
  const server = createHubHttpServer({ hub, login, uploads, terminals, hosts, hubUrl: `http://127.0.0.1:${port}`, port, connections, callbacks: opts.google ? callbackUrls(port, undefined) : undefined });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(url.slice(7));
  return { hub, shop, url, store, terminals, dir, close: () => { terminals.closeAll(); connections?.close(); return new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }); } };
}

async function browser(t: TestContext) {
  const pw = playwright();
  if (!pw) {
    if (process.env.ATRIUM_E2E === "require") throw new Error("no Playwright for the browser tests (data/tools/playwright): start the hub once, or set ATRIUM_PLAYWRIGHT");
    t.skip("no Playwright on this computer (data/tools/playwright): the browser tests did not run");
    return undefined;
  }
  try { return await pw.chromium.launch({ channel: "chrome" }); }
  catch { return await pw.chromium.launch(); }
}

test("/app in a real browser: what is pressed is done, and still so after the page is loaded again", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
    assert.equal(r.status(), 200, await r.text());
    const open = async (hash: string) => { await page.goto(`${o.url}/app${hash}`); await page.waitForLoadState("networkidle"); };

    await t.test("it loads with no error on the page", async () => {
      await open("");
      await page.locator("article.need").first().waitFor();
      assert.deepEqual(errors, []);
    });

    await t.test("待辦: a left worker's branch is deleted after the second press, and stays gone", async () => {
      await open("#needs");
      const card = page.locator("article.need", { hasText: "Kai" }).first();
      await card.waitFor();
      await card.locator("button", { hasText: "刪除分支" }).click();
      await card.locator("button.danger").first().click(); // "delete it for good?"
      await page.locator("article.need", { hasText: "Kai" }).waitFor({ state: "detached", timeout: 10_000 });
      await open("#needs");
      await page.waitForTimeout(500);
      assert.equal(await page.locator("article.need", { hasText: "Kai" }).count(), 0, "gone after a reload");
      assert.equal(git(o.shop, ["branch", "--list", "atrium/desk-kai-*"]).trim(), "", "and in git");
    });

    await t.test("回報: a report that wanted an answer, marked answered, stays answered", async () => {
      await open("#reports");
      const owed = page.locator(".owedrow:visible");
      await owed.first().waitFor();
      await owed.first().locator("> .btn").click();
      await page.waitForFunction(() => !document.querySelector(".owedrow"), undefined, { timeout: 10_000 }).catch(() => {});
      await open("#reports");
      await page.waitForTimeout(500);
      assert.equal(await page.locator(".owedrow:visible").count(), 0, "not owed after a reload");
      assert.ok(JSON.stringify(o.store.get("read") ?? []).includes("did:r1"), "kept by the hub");
    });

    await t.test("設定: a skill written on the page is kept, and turned off it stays off", async () => {
      await open("#set");
      await page.locator(".setrow", { has: page.locator(".lbl", { hasText: /^Skill$/ }) }).getByRole("button", { name: "管理" }).click();
      await page.getByRole("button", { name: /新增 skill|New skill/ }).click();
      await page.getByLabel("名稱，例如 mail-triage", { exact: true }).fill("e2e-skill");
      await page.getByLabel("一句話：什麼時候用", { exact: true }).fill("When testing the page.");
      await page.getByLabel("步驟", { exact: true }).fill("Press things, then reload.");
      await page.getByLabel("步驟", { exact: true }).locator("xpath=..").getByRole("button", { name: /^(Add|新增)$/ }).click();
      await page.waitForTimeout(800);
      assert.ok(o.hub.skills.some((k) => k.name === "e2e-skill"), "the hub has it");
      await open("#set");
      await page.locator(".setrow", { has: page.locator(".lbl", { hasText: /^Skill$/ }) }).getByRole("button", { name: "管理" }).click();
      const it = page.locator("details", { hasText: "e2e-skill" }).first();
      await it.locator("summary").click();
      await it.getByRole("button", { name: "停用" }).click();
      await page.waitForTimeout(800);
      await open("#set");
      await page.locator(".setrow", { has: page.locator(".lbl", { hasText: /^Skill$/ }) }).getByRole("button", { name: "管理" }).click();
      await page.locator("details", { hasText: "e2e-skill" }).first().waitFor();
      assert.match(await page.locator("details", { hasText: "e2e-skill" }).first().locator("summary").innerText(), /停用/, "off after a reload");
      assert.equal(o.hub.skills.find((k) => k.name === "e2e-skill")?.off, true);
    });

    await t.test("設定: who reviews work outside plans is Claude at first, and a platform chosen stays chosen", async () => {
      await open("#set");
      const pick = page.getByLabel("計畫外的工作由誰審查", { exact: true });
      assert.equal(await pick.inputValue(), "claude");
      await pick.selectOption("codex");
      await page.waitForTimeout(800);
      await open("#set");
      assert.equal(await page.getByLabel("計畫外的工作由誰審查", { exact: true }).inputValue(), "codex", "after a reload");
      assert.equal(o.hub.settings.reviewer.platform, "codex");
    });

    assert.deepEqual(errors, [], "no error on the page along the way");
  } finally {
    await b.close();
    await o.close();
  }
});

test("live terminal at 1440, 1024 and 390: xterm stays inside .termhost when focused, shows the 1/2/3 menu, keys send bytes, and tapping focuses it", async (t) => {
  const b = await browser(t);
  if (!b) return;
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
          const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
          assert.equal(r.status(), 200, await r.text());
          await page.goto(`${o.url}/app#board`, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => document.getElementById("boot")?.classList.contains("gone"), undefined, { timeout: 10_000 });
          await page.locator('.node[data-id="e-menu"]').click();
          if (phone) {
            await page.getByRole("button", { name: "看 terminal" }).click();
            await page.getByRole("button", { name: "即時" }).click();
          }
          await page.waitForFunction(() => document.getElementById("termstate")?.textContent === "即時，可以直接打字", undefined, { timeout: 10_000 });
          await page.waitForFunction(() => (document.querySelector(".termhost .xterm-rows")?.textContent ?? "").includes("2. Option B"), undefined, { timeout: 10_000 });
          // Wait for the drawer/sheet slide-in transition (.col.focus.open, 220ms) to finish before checking viewport bounds.
          await page.waitForFunction(() => {
            const r = document.getElementById("focus")!.getBoundingClientRect();
            return r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1;
          }, undefined, { timeout: 5_000 });

          const geom = () => page.evaluate(() => {
            const host = document.querySelector(".termhost")!.getBoundingClientRect();
            const scr = document.querySelector(".termhost .xterm-screen")!.getBoundingClientRect();
            const xterm = document.querySelector(".termhost .terminal.xterm")!;
            const rows = document.querySelectorAll(".termhost .xterm-rows > div").length;
            const text = document.querySelector(".termhost .xterm-rows")?.textContent ?? "";
            const keyHeights = [...document.querySelectorAll(".termkeys button")].map((e) => e.getBoundingClientRect().height);
            return {
              focused: xterm.classList.contains("focus"),
              host: { left: host.left, right: host.right, top: host.top, bottom: host.bottom, width: host.width, height: host.height },
              scr: { left: scr.left, right: scr.right, top: scr.top, bottom: scr.bottom, width: scr.width, height: scr.height },
              rows, text, keyHeights,
              scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth,
            };
          });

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
              page.locator(".termkeys button", { hasText: new RegExp(`^${label}$`) }).click(),
            ]);
            assert.equal(sent.slice(before).join(""), want, `key ${label} bytes`);
          }

          // Blurring then clicking .termhost restores focus to .xterm-helper-textarea and keeps xterm visible.
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await page.locator(".termhost").click();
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
    await b.close();
    await o.close();
  }
});

test("/app's columns at each width: the front desk the widest, then 待辦, then 工作中; nothing slides sideways", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    // A lead with a long name: on the narrow 工作中 column its name, its chip and its time share one row.
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Bartholomew-Maximilian Featherstonehaugh", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const page = await (await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) })).newPage();
      const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
      assert.equal(r.status(), 200, await r.text());
      return page;
    };
    const open = async (page: any, hash: string) => { await page.goto(`${o.url}/app${hash}`); await page.waitForLoadState("networkidle"); await page.locator("#floorhead h2").waitFor({ state: "attached" }); }; // a phone hides the head, not the page
    // The columns' widths, which tab the page says it shows, and whatever is wider than its box (the page or a column).
    const measure = (page: any) => page.evaluate(() => {
      const w = (s: string) => document.querySelector(s)!.getBoundingClientRect().width;
      const over = [document.documentElement, ...document.querySelectorAll(".floor, .focus, .right, .col-body")]
        .filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map((e) => e === document.documentElement ? "page" : e.className);
      return { tab: document.getElementById("app")!.dataset.tab, floor: w(".floor"), focus: w(".focus"), right: w(".right"), over };
    });

    for (const [width, height, floor, focus, right] of [[1280, 800, 280, 568, 360], [1440, 900, 288, 677, 403], [1920, 1080, 340, 988, 520]]) {
      await t.test(`${width}×${height}, 工作中: 前臺 ${focus} > 待辦 ${right} > 工作中 ${floor}`, async () => {
        const page = await at(width, height);
        await open(page, "#board");
        const m = await measure(page);
        assert.equal(m.tab, "board");
        assert.ok(m.focus > m.right && m.right > m.floor, JSON.stringify(m));
        for (const [k, want] of [["floor", floor], ["focus", focus], ["right", right]] as const) assert.ok(Math.abs(m[k] - want) <= 2, `${k}: ${m[k]}, not ${want}`);
        assert.ok(m.floor >= 278, "工作中 keeps room for its cards");
        assert.deepEqual(m.over, [], "nothing wider than its box");
        if (width < 1920) {
          // The person's card: the name (all of it, the chip too) ends before the time on its right begins.
          const quiet = page.locator(".quietbtn");
          if (await quiet.count()) await quiet.first().click();
          await page.locator(".node", { hasText: "Bartholomew" }).waitFor();
          const cards = await page.evaluate(() => [...document.querySelectorAll(".floor .node")].map((n) => {
            const nm = n.querySelector(".nm")!, ro = n.querySelector(":scope > .ro"), chip = nm.querySelector(".chip");
            const right = Math.max(nm.getBoundingClientRect().right, ...[...nm.querySelectorAll("*")].map((e) => e.getBoundingClientRect().right));
            return { name: n.textContent, right, ro: ro?.getBoundingClientRect().left ?? null, chip: chip?.getBoundingClientRect().width ?? null, nmScroll: nm.scrollWidth - nm.clientWidth };
          }));
          const lead = cards.find((c) => c.name!.includes("Bartholomew"))!;
          assert.ok(lead.ro !== null && lead.chip! > 20, `the lead shows its chip and its time: ${JSON.stringify(lead)}`);
          for (const c of cards) if (c.ro !== null) assert.ok(c.right <= c.ro + 0.5, `${width}px: the name runs over the time by ${c.right - c.ro}px: ${JSON.stringify(c)}`);
        }
        await page.context().close();
      });
    }

    await t.test("1440×900: another tab gives the floor its width back, and 工作中 takes the narrow one again", async () => {
      const page = await at(1440, 900);
      await open(page, "#board");
      const board = await measure(page);
      for (const tab of ["plan", "docs", "set"]) {
        await page.locator(`#nav button[data-tab="${tab}"]`).click();
        await page.waitForFunction((k: string) => document.getElementById("app")!.dataset.tab === k, tab);
        const m = await measure(page);
        assert.ok(m.floor >= 500 && m.floor > board.floor + 150, `${tab}: the floor ${m.floor}`);
        assert.ok(Math.abs(m.focus - 520) <= 2 && Math.abs(m.right - 340) <= 2, `${tab}: ${JSON.stringify(m)}`);
        assert.deepEqual(m.over, [], `${tab}: nothing wider than its box`);
      }
      await page.locator('#nav button[data-tab="board"]').click();
      await page.waitForFunction(() => document.getElementById("app")!.dataset.tab === "board");
      const back = await measure(page);
      assert.ok(back.focus > back.right && back.right > back.floor, JSON.stringify(back));
      assert.ok(Math.abs(back.floor - board.floor) <= 2, "the same as before");
      await page.context().close();
    });

    await t.test("1024×768: the floor and 待辦 side by side, the front desk a tab in the bar and its sheet out of sight", async () => {
      const page = await at(1024, 768);
      await open(page, "#board");
      const m = await measure(page);
      assert.ok(await page.locator('#nav button[data-tab="chat"]').isVisible(), "前台 in the bar");
      assert.ok(Math.abs(m.right - 320) <= 2 && Math.abs(m.floor - (1024 - 72 - 320)) <= 2, JSON.stringify(m));
      const sheet = await page.evaluate(() => ({ open: document.getElementById("focus")!.classList.contains("open"), left: document.getElementById("focus")!.getBoundingClientRect().left }));
      assert.ok(!sheet.open && sheet.left >= 1024, `the sheet waits off the right edge: ${JSON.stringify(sheet)}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
      await page.context().close();
    });

    await t.test("390×844: one column, no sideways scroll, every tab at the bottom 44px or more", async () => {
      const page = await at(390, 844, true);
      await open(page, "#board");
      const m = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        floor: document.querySelector(".floor")!.getBoundingClientRect().width,
        hidden: [".nav", ".right"].map((s) => getComputedStyle(document.querySelector(s)!).display),
        tabs: [...document.querySelectorAll("#tabbar button, #tabbar a")].map((e) => e.getBoundingClientRect().height),
      }));
      assert.ok(m.scroll <= 390, `scrollWidth ${m.scroll}`);
      assert.equal(Math.round(m.floor), 390, "the floor is the screen's width");
      assert.deepEqual(m.hidden, ["none", "none"]);
      assert.ok(m.tabs.length >= 7 && m.tabs.every((x: number) => x >= 44), `tab heights ${m.tabs}`);
      await page.context().close();
    });
  } finally {
    await b.close();
    await o.close();
  }
});

test("Google's card: the client JSON uploaded by a button or pasted; what is wrong said in the card, in Chinese, in sight; kept after a reload", async (t) => {
  const b = await browser(t);
  if (!b) return;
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
        const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
        assert.equal(r.status(), 200, await r.text());
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        // Nothing kept from the size before: each starts with no client.
        const kept = join(o.dir, "data", "connections", ".clients", "google.user.json");
        if (existsSync(kept)) rmSync(kept);
        const openCard = async () => {
          await page.goto(`${o.url}/app#set`); await page.waitForLoadState("networkidle");
          const card = page.locator(".conn.gclient");
          // Loaded again, a phone opens the view it was on (the add-connection sheet) by itself.
          if (!(await card.isVisible())) await page.locator(".setrow", { has: page.locator(".lbl", { hasText: "新增連線" }) }).locator("button").click();
          await card.waitFor();
          await card.locator("button", { hasText: "上傳 client JSON" }).scrollIntoViewIfNeeded();
          return card;
        };
        const card = await openCard();
        const said = card.locator(".gsaid");
        const inSight = async () => {
          await page.waitForTimeout(200);
          const box = await said.boundingBox();
          const view = page.viewportSize()!;
          assert.ok(box && box.y >= 0 && box.y + box.height <= view.height, `the answer in sight (${JSON.stringify(box)})`);
        };
        assert.match(await card.innerText(), /需要你準備東西/);
        assert.ok((await card.innerText()).includes(callback), "the redirect URI to add, before any client");
        assert.match(await card.innerText(), /桌面（Desktop）類型免設/);
        assert.equal(await card.locator("button", { hasText: /^連線$/ }).isDisabled(), true);
        assert.equal(await card.locator("input[type=file]").isHidden(), true, "the browser's own file field is not shown");
        // Not JSON: said in the card at once (the hub not asked), in Chinese.
        let asked = 0;
        page.on("request", (q: any) => { if (q.url().endsWith("/api/connections/google-client")) asked++; });
        await card.locator("input[type=file]").setInputFiles(join(files, "broken.json"));
        await said.waitFor();
        assert.match(await said.innerText(), /這不是 JSON/);
        assert.equal(asked, 0, "not sent");
        await inSight();
        // A web client without the office's callback: the hub refuses, the card says why in Chinese.
        await card.locator("input[type=file]").setInputFiles(join(files, "no-redirect.json"));
        await page.waitForFunction(() => /重新導向 URI/.test(document.querySelector(".gclient .gsaid")?.textContent ?? ""), undefined, { timeout: 10_000 });
        assert.equal(asked, 1);
        assert.match(await said.innerText(), /這份 client JSON 沒有重新導向 URI/);
        assert.doesNotMatch(await said.innerText(), /[A-Za-z]{4,} [a-z]{3,} [a-z]{3,}/, "no English sentence");
        await inSight();
        // The right one, from a file: kept; 連線 can be pressed, 需要你準備東西 gone.
        await card.locator("input[type=file]").setInputFiles(join(files, "client_secret.json"));
        await page.waitForFunction(() => /client 存好了/.test(document.querySelector(".gclient .gsaid")?.textContent ?? ""), undefined, { timeout: 10_000 });
        await inSight();
        const text = await card.innerText();
        assert.match(text, /client 上傳了/);
        assert.ok(text.includes("1234567890-abc.apps.googleusercontent.com"));
        assert.doesNotMatch(text, /需要你準備東西/);
        assert.equal(await card.locator("button", { hasText: /^連線$/ }).isDisabled(), false);
        // Pasted: the same, from the box.
        rmSync(kept);
        await card.locator("textarea").fill(web([callback]));
        await card.locator("button", { hasText: "儲存 JSON" }).click();
        await page.waitForFunction(() => /client 存好了/.test(document.querySelector(".gclient .gsaid")?.textContent ?? "") && !document.querySelector(".gclient textarea")?.value, undefined, { timeout: 10_000 });
        assert.ok(existsSync(kept), "kept by the hub");
        assert.equal(statSync(kept).mode & 0o777, 0o600);
        // Loaded again: still kept.
        await page.reload();
        const again = await openCard();
        assert.match(await again.innerText(), /client 上傳了/);
        assert.doesNotMatch(await again.innerText(), /需要你準備東西/);
        assert.equal(await again.locator("button", { hasText: /^連線$/ }).isDisabled(), false);
        if (phone) {
          for (const name of ["上傳 client JSON", "儲存 JSON", "連線"]) {
            const h = (await again.locator("button", { hasText: new RegExp(`^${name}$`) }).boundingBox())!.height;
            assert.ok(h >= 44, `${name}: ${h}px high`);
          }
        }
        assert.ok(await page.evaluate((w: number) => document.documentElement.scrollWidth <= w, width), "nothing slides sideways");
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  } finally {
    await b.close();
    await o.close();
  }
});
