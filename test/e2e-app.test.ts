// /app used in a real browser against a real hub (fake agents, throwaway data): what the source-
// reading tests cannot see. Each flow is done as a person does it, then the page is loaded again
// and the result must still be there, so "the button did nothing" and "it came back after a
// reload" are caught. The browser is the office's own Playwright (data/tools/playwright of this
// install, found through git even from a worktree) driving Chrome, or its own Chromium; with
// neither on this computer the file is skipped and says so (ATRIUM_E2E=require makes that a failure).
import { after, test, type TestContext } from "node:test";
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
import { Connections, type Kind } from "../src/hub/connect.ts";
import { createServer } from "node:net";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { commitAll, git, headOf, tryGit } from "../src/hub/git.ts";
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
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  attach() { return this.#attach?.(); }
  async stop() {}
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const PASSWORD = "test-password-1";

/** A small MCP server for a connection: it says its tools after `listMs` (a restart is seen going), reads mail, could send it. */
function mcpServer(dir: string, listMs: number): string {
  const file = join(dir, "mcp.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return setTimeout(() => out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "mail_search", description: "Find mail.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "mail_send", description: "Send a mail.", inputSchema: { type: "object" } },
  ] } }), ${listMs});
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ok" }] } });
});
`);
  return file;
}

/**
 * A hub with a project whose worker left a branch waiting, a routine's report that wants an answer, and nothing else.
 * `desk`: also a request the front desk answered three times since. `stale.now`: whether its code changed on disk since it started.
 * `refused`: also a post (市場) whose holder was refused three commands: one with a folder to read, one with no rule to offer, one whose rules are not enough.
 */
async function office(opts: { liveTerm?: boolean; noKai?: boolean; conns?: boolean; google?: boolean; desk?: boolean; stale?: { now: boolean }; refused?: boolean } = {}) {
  const dir = tmp("atrium-e2e-"), projects = join(dir, "p"), shop = join(projects, "shop");
  mkdirSync(shop, { recursive: true });
  const g = (...args: string[]) => git(shop, ["-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  g("init", "-q", "-b", "main");
  writeFileSync(join(shop, "a.txt"), "1\n"); g("add", "-A"); g("commit", "-qm", "one");
  if (!opts.noKai) {
    g("checkout", "-qb", "atrium/desk-kai-11112222"); writeFileSync(join(shop, "b.txt"), "kai\n"); g("add", "-A"); g("commit", "-qm", "Kai's old idea");
    g("checkout", "-q", "main");
  }
  const store = new Store(join(dir, "a.sqlite")), now = Date.now();
  store.saveTask({
    id: "r1", title: "Routine: 看信", body: "b", createdBy: "routine", status: "done", assigneeId: "gone", assigneeName: "Yusuf", assigneeRole: "post", cwd: "/",
    createdAt: now - 60_000, updatedAt: now - 50_000, summary: "三封新信", report: { routineId: "r1", from: "信箱", summary: "房東問續約", tags: ["信箱"], needs: "回覆房東續約日期" },
  } as any);
  if (opts.desk) {
    const desk = { status: "done", assigneeId: "gone-desk", assigneeName: "Dana", assigneeRole: "desk", officeId: "main", cwd: "/" };
    store.saveTask({ ...desk, id: "q1", title: "修購物車", body: "# Instruction from the user\n修購物車", createdBy: "user", createdAt: now - 40_000, updatedAt: now - 39_000, summary: "交給店的團隊了" } as any);
    for (const [i, said] of ["還在查", "找到原因了", "修好了，到待辦合併"].entries())
      store.saveTask({ ...desk, id: `f${i}`, title: `Answer: ${i}`, body: "b", createdBy: "hub", forTask: "q1", createdAt: now - 30_000 + i * 1000, updatedAt: now - 29_500 + i * 1000, summary: said } as any);
  }
  if (opts.liveTerm) {
    store.saveEmployee({
      id: "e-menu", name: "Menu", role: "desk", gender: "female", seed: "menu", platform: "claude",
      status: "idle", cwd: shop, officeId: "main", createdAt: now - 60_000, updatedAt: now - 60_000,
    });
  }
  const menuAttach = opts.liveTerm
    ? () => ({ argv: ["/bin/sh", "-c", 'printf "Choose an option:\\r\\n  1. Option A\\r\\n  2. Option B\\r\\n  3. Option C\\r\\n> "; exec cat'], env: {} })
    : undefined;
  if (opts.refused) {
    const was = { officeId: "p1", tool: "Bash", shaped: false, by: "Yusuf", count: 1 };
    store.set("offices", [{ id: "g1", name: "助理", projects: [], group: true }, { id: "p1", name: "市場", projects: [], standing: true, within: "g1", goal: "掌握市場脈動", allow: ["WebSearch"] }]);
    store.set("refusals", [
      { ...was, id: "aaaa1111", show: "ls -t /Users/u/shared/reports", rules: ["Read(//Users/u/shared/reports/**)"], at: now - 3 * 3600_000 },
      { ...was, id: "bbbb2222", show: 'grep -rl "半碼" /etc', rules: [], noRule: "wide", at: now - 2 * 3600_000 },
      { ...was, id: "cccc3333", show: "curl -s https://a.example/q | jq . /Users/u/shared/*.json", rules: ["Bash(curl *)", "Bash(jq *)"], noRule: "pattern", at: now - 3600_000 },
    ]);
  }
  const uploads = new Uploads({ dir: join(dir, "up"), store });
  const terminals = new Terminals();
  const adapters: Fake[] = [];
  const hub = new Hub({ store, uploads, projectsRoot: projects, worktreeRoot: join(dir, "wt"), postsRoot: join(dir, "posts"), docsRoot: join(dir, "docs"), hubUrl: "http://x", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p, menuAttach); adapters.push(a); return a; } });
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
  // Connections: one that starts (its tools said after 700 ms) and one that never does.
  if (opts.conns) {
    const script = mcpServer(dir, 700);
    const kinds: Kind[] = [
      { id: "mail", label: "Fake mail", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) },
      { id: "broken", label: "Broken", note: "", fields: [], launch: () => ({ command: process.execPath, args: ["-e", "process.exit(3)"] }) },
    ];
    connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
    await connections.add({ source: "kind:mail", name: "mail", everyone: true });
    await connections.add({ source: "kind:broken", name: "broken", everyone: true });
  }
  const server = createHubHttpServer({ hub, login, uploads, terminals, hosts, hubUrl: `http://127.0.0.1:${port}`, port, connections, callbacks: opts.google ? callbackUrls(port, undefined) : undefined, ...(opts.stale ? { isStale: () => opts.stale!.now } : {}) });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(url.slice(7));
  return { hub, shop, url, store, terminals, adapters, dir, connections, close: () => { terminals.closeAll(); connections?.close(); return new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }); } };
}

let sharedChrome: Promise<any> | undefined;
after(async () => { if (sharedChrome) await (await sharedChrome).close().catch(() => {}); });

async function browser(t: TestContext) {
  const pw = playwright();
  if (!pw) {
    if (process.env.ATRIUM_E2E === "require") throw new Error("no Playwright for the browser tests (data/tools/playwright): start the hub once, or set ATRIUM_PLAYWRIGHT");
    t.skip("no Playwright on this computer (data/tools/playwright): the browser tests did not run");
    return undefined;
  }
  sharedChrome ??= pw.chromium.launch({ channel: "chrome" }).catch(() => pw.chromium.launch());
  return await sharedChrome;
}

// ---- how the page is found ----
// By what a person, or a screen reader, is told: a part's name (aria-label), a heading, a button's words,
// the text itself. Never by how the page is written (its classes and ids), so that a page written another
// way that keeps these names passes the same tests. Where nothing of the kind names a thing, the selector
// that is left says why beside it.
/** The bar at the side (wide) and the tabs at the bottom (a phone): each is on the page at every width, one of them hidden. */
const sideBar = (page: any) => page.getByRole("navigation", { name: "主選單", includeHidden: true });
const tabBar = (page: any) => page.getByRole("navigation", { name: "分頁", includeHidden: true });
/** The three columns: the floor (a tab's own view), what is opened (wide: the middle; narrower: a sheet), and what waits on the user. */
const floorOf = (page: any) => page.getByRole("region", { name: "主欄" });
const focusOf = (page: any) => page.getByRole("region", { name: "詳情", includeHidden: true });
const rightOf = (page: any) => page.getByRole("complementary", { name: "等你的事", includeHidden: true });
/** The cards of 待辦 that can be seen: a card is an article, named by its title. */
const needCards = (page: any) => page.getByRole("article").filter({ visible: true });
/** One row of 設定, by its label. */
const setRow = (page: any, name: string | RegExp) => page.getByRole("group", { name, exact: true });
/**
 * How a line that says what came of a press went: well ("ok") or not ("bad"). The page says it by the line's
 * colour alone (no word and no role tells the two apart), so this reads the class that colours it.
 */
const toneOf = (l: any) => l.evaluate((e: Element) => (e.classList.contains("bad") ? "bad" : e.classList.contains("ok") ? "ok" : ""));
/** Nothing wider than the screen. */
const noSideways = (page: any) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("/app in a real browser: what is pressed is done, and still so after the page is loaded again", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const stale = { now: false }, o = await office({ desk: true, stale });
  let ctx: any;
  try {
    ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
    assert.equal(r.status(), 200, await r.text());
    const open = async (hash: string) => { await page.goto(`${o.url}/app${hash}`); await page.waitForLoadState("networkidle"); };

    await t.test("it loads with no error on the page", async () => {
      await open("");
      await page.getByRole("article").first().waitFor();
      assert.deepEqual(errors, []);
    });

    await t.test("前台: a request's earlier news is one row under it; opened, it stays open when the page draws again", async () => {
      await open("");
      const row = page.getByRole("button", { name: /更早的 3 則進度$/ });
      await row.waitFor();
      assert.equal(await row.innerText(), "更早的 3 則進度");
      const chat = page.getByRole("group", { name: "和前台的對話" });
      assert.equal(await chat.getByText("還在查").count(), 0, "folded");
      assert.match(await chat.innerText(), /修好了，到待辦合併\s*回覆\s*$/, "the newest answer shown, last");
      await row.click();
      await chat.getByText("還在查").waitFor();
      // Drawn again (the reply box opens under the newest answer), and a poll later: still open.
      await chat.getByRole("button", { name: "回覆" }).last().click();
      await page.waitForTimeout(3500);
      assert.equal(await row.innerText(), "收起更早的 3 則進度");
      assert.equal(await chat.getByText("還在查").count(), 1);
      // A phone: the front desk's tab, the row a finger high, nothing wider than the screen.
      await page.setViewportSize({ width: 390, height: 844 });
      await open("#chat"); await page.reload(); await page.waitForLoadState("networkidle");
      const box = await row.boundingBox();
      assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
      assert.ok(await noSideways(page) && await chat.evaluate((e: Element) => e.scrollWidth <= e.clientWidth));
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await t.test("the hub's code changed on disk: a line says so on every tab; not restartable from here, it leads to 設定", async () => {
      await open("");
      const bar = page.getByRole("status").filter({ hasText: "hub 的程式更新了" });
      assert.equal(await bar.count(), 0, "nothing while the code is the one it runs");
      stale.now = true;
      // Loaded again, not only a hash changed: what the hub says is read anew at once.
      await open("#plan"); await page.reload(); await page.waitForLoadState("networkidle");
      await bar.getByText("hub 的程式更新了，重啟後才會生效").waitFor();
      // Started by hand, not by launchd: it says so, and where to go.
      await bar.getByText("這個 hub 不是由 launchd 啟動的").waitFor();
      await bar.getByRole("button", { name: "到設定" }).click();
      await setRow(page, "重啟 hub").waitFor();
      for (const [w, high] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: high });
        assert.ok(await bar.isVisible(), `seen at ${w}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing wider than the screen at ${w}px`);
      }
      stale.now = false;
      await open(""); await page.reload(); await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500);
      assert.equal(await bar.count(), 0, "gone once the hub runs what is on disk");
    });

    await t.test("待辦: a left worker's branch is deleted after the second press, and stays gone", async () => {
      await open("#needs");
      const card = page.getByRole("article").filter({ hasText: "Kai" }).first();
      await card.waitFor();
      await card.getByRole("button", { name: "刪除分支", exact: true }).click();
      await card.getByRole("button", { name: "確定刪除？", exact: true }).click(); // the same button, asking once more
      await card.waitFor({ state: "detached", timeout: 10_000 });
      await open("#needs");
      await page.waitForTimeout(500);
      assert.equal(await card.count(), 0, "gone after a reload");
      assert.equal(git(o.shop, ["branch", "--list", "atrium/desk-kai-*"]).trim(), "", "and in git");
    });

    await t.test("回報: a report that wanted an answer, marked answered, stays answered", async () => {
      await open("#reports");
      // What a report asks of the user stands under 待回覆, each with its own button to mark it answered.
      const owed = page.getByRole("region", { name: "待回覆" }).filter({ visible: true }).getByRole("button", { name: "✓ 標示已回覆" });
      await owed.first().waitFor();
      await owed.first().click();
      await owed.first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
      await open("#reports");
      await page.waitForTimeout(500);
      assert.equal(await owed.count(), 0, "not owed after a reload");
      assert.ok(JSON.stringify(o.store.get("read") ?? []).includes("did:r1"), "kept by the hub");
    });

    await t.test("設定: a skill written on the page is kept, and turned off it stays off", async () => {
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      await page.getByRole("button", { name: /新增 skill|New skill/ }).click();
      await page.getByLabel("名稱，例如 mail-triage", { exact: true }).fill("e2e-skill");
      await page.getByLabel("一句話：什麼時候用", { exact: true }).fill("When testing the page.");
      await page.getByLabel("步驟", { exact: true }).fill("Press things, then reload.");
      // The button under the box, not another 新增 of the view: the box's own parent holds both (no name tells them apart).
      await page.getByLabel("步驟", { exact: true }).locator("xpath=..").getByRole("button", { name: /^(Add|新增)$/ }).click();
      await page.waitForTimeout(800);
      assert.ok(o.hub.skills.some((k) => k.name === "e2e-skill"), "the hub has it");
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      // A skill is a line that opens (details and its summary, the elements themselves): no class, no id.
      const it = page.locator("details", { hasText: "e2e-skill" }).first();
      await it.locator("summary").click();
      await it.getByRole("button", { name: "停用" }).click();
      await page.waitForTimeout(800);
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      await it.waitFor();
      assert.match(await it.locator("summary").innerText(), /停用/, "off after a reload");
      assert.equal(o.hub.skills.find((k) => k.name === "e2e-skill")?.off, true);
    });

    await t.test("設定: who reviews work outside plans is Claude at first, and a platform chosen stays chosen", async () => {
      await open("#set");
      // The row and the list in it are called the same: the list is meant.
      const pick = page.getByRole("combobox", { name: "計畫外的工作由誰審查", exact: true });
      assert.equal(await pick.inputValue(), "claude");
      await pick.selectOption("codex");
      await page.waitForTimeout(800);
      await open("#set");
      assert.equal(await pick.inputValue(), "codex", "after a reload");
      assert.equal(o.hub.settings.reviewer.platform, "codex");
    });

    assert.deepEqual(errors, [], "no error on the page along the way");
  } finally {
    await ctx?.close().catch(() => {});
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
          // A person on the floor is a button that says their name; it can be pressed once the office is drawn.
          await page.getByRole("button", { name: /Menu/ }).click({ timeout: 10_000 });
          if (phone) {
            await page.getByRole("button", { name: "看 terminal" }).click();
            await page.getByRole("button", { name: "即時" }).click();
          }
          await page.getByText("即時，可以直接打字", { exact: true }).waitFor({ timeout: 10_000 });
          // The terminal's own box is the page's (named 即時 terminal); what is inside it is xterm's, written by xterm
          // and the same under any page: its classes (.xterm-rows, .xterm-screen, .xterm, .xterm-helper-textarea) are the
          // only way to its rows, its screen and where it takes keys.
          const host = page.getByRole("group", { name: "即時 terminal" }), keys = page.getByRole("group", { name: "terminal 按鍵" });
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
    const open = async (page: any, hash: string) => { await page.goto(`${o.url}/app${hash}`); await page.waitForLoadState("networkidle"); await floorOf(page).getByRole("heading", { level: 2, includeHidden: true }).first().waitFor({ state: "attached" }); }; // a phone hides the head, not the page
    // The columns' widths, which tab the page says it shows, and whatever is wider than its box (the page or a column).
    const TAB: Record<string, string> = { board: "工作中", plan: "計畫", docs: "文件", set: "設定" };
    /** The tab the bar at the side marks as the one shown (aria-current). */
    const shown = (page: any, tab: string) => sideBar(page).getByRole("button", { name: TAB[tab], exact: true, includeHidden: true }).and(page.locator('[aria-current="page"]'));
    const measure = async (page: any) => {
      const cols = { floor: floorOf(page), focus: focusOf(page), right: rightOf(page) };
      const w = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().width);
      // Each column and the boxes right inside it (the ones that scroll): none holds anything wider than itself.
      const over: string[] = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) ? ["page"] : [];
      for (const [k, col] of Object.entries(cols))
        over.push(...await col.evaluate((el: Element, k: string) => [el, ...el.children].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map((e) => (e === el ? k : `in ${k}`)), k));
      const now: string = (await sideBar(page).locator('[aria-current="page"]').textContent())?.trim() ?? "", tab = Object.keys(TAB).find((k) => TAB[k] === now) ?? now;
      return { tab, floor: await w(cols.floor), focus: await w(cols.focus), right: await w(cols.right), over };
    };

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
          const quiet = page.getByRole("button", { name: /^安靜：/ });
          if (await quiet.count()) await quiet.first().click();
          // A person on the floor: a button with a face (an image that says their state), their name, their role's chip and their time.
          const people = floorOf(page).getByRole("button").filter({ has: page.getByRole("img") });
          await people.filter({ hasText: "Bartholomew" }).waitFor();
          const cards = [];
          for (const p of await people.all()) {
            const right = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().right);
            const name = p.getByText(/Featherstonehaugh$/), chip = p.getByText("lead", { exact: true }), time = p.getByText(/^(待命|z\s)/);
            cards.push({ name: await p.textContent(), right: Math.max(await right(name), await right(chip)), ro: await time.count() ? (await time.boundingBox())!.x : null, chip: (await chip.boundingBox())?.width ?? null });
          }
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
        await sideBar(page).getByRole("button", { name: TAB[tab], exact: true }).click();
        await shown(page, tab).waitFor();
        const m = await measure(page);
        assert.ok(m.floor >= 500 && m.floor > board.floor + 150, `${tab}: the floor ${m.floor}`);
        assert.ok(Math.abs(m.focus - 520) <= 2 && Math.abs(m.right - 340) <= 2, `${tab}: ${JSON.stringify(m)}`);
        assert.deepEqual(m.over, [], `${tab}: nothing wider than its box`);
      }
      await sideBar(page).getByRole("button", { name: TAB.board, exact: true }).click();
      await shown(page, "board").waitFor();
      const back = await measure(page);
      assert.ok(back.focus > back.right && back.right > back.floor, JSON.stringify(back));
      assert.ok(Math.abs(back.floor - board.floor) <= 2, "the same as before");
      await page.context().close();
    });

    await t.test("1024×768: the floor and 待辦 side by side, the front desk a tab in the bar and its sheet out of sight", async () => {
      const page = await at(1024, 768);
      await open(page, "#board");
      const m = await measure(page);
      assert.ok(await sideBar(page).getByRole("button", { name: "前台", exact: true }).isVisible(), "前台 in the bar");
      assert.ok(Math.abs(m.right - 320) <= 2 && Math.abs(m.floor - (1024 - 72 - 320)) <= 2, JSON.stringify(m));
      // Not opened: all of it is past the right edge, and nothing lies over the floor for it (an opened sheet shades the page behind it).
      const sheet = { left: await focusOf(page).evaluate((e: Element) => e.getBoundingClientRect().left), open: !await floorOf(page).evaluate((e: Element) => e.contains(document.elementFromPoint(300, 400))) };
      assert.ok(!sheet.open && sheet.left >= 1024, `the sheet waits off the right edge: ${JSON.stringify(sheet)}`);
      assert.ok(await noSideways(page), "no sideways scroll");
      await page.context().close();
    });

    await t.test("390×844: one column, no sideways scroll, every tab at the bottom 44px or more", async () => {
      const page = await at(390, 844, true);
      await open(page, "#board");
      const display = (l: any) => l.evaluate((e: Element) => getComputedStyle(e).display);
      const m = {
        scroll: await page.evaluate(() => document.documentElement.scrollWidth),
        floor: await floorOf(page).evaluate((e: Element) => e.getBoundingClientRect().width),
        hidden: [await display(sideBar(page)), await display(rightOf(page))],
        tabs: await tabBar(page).getByRole("button").or(tabBar(page).getByRole("link")).evaluateAll((all: Element[]) => all.map((e) => e.getBoundingClientRect().height)),
      };
      assert.ok(m.scroll <= 390, `scrollWidth ${m.scroll}`);
      assert.equal(Math.round(m.floor), 390, "the floor is the screen's width");
      assert.deepEqual(m.hidden, ["none", "none"]);
      assert.ok(m.tabs.length >= 7 && m.tabs.every((x: number) => x >= 44), `tab heights ${m.tabs}`);
      await page.context().close();
    });
  } finally {
    await o.close();
  }
});

// Its own time: some 60 steps in two browsers, each through the hub in this process, whose git runs
// synchronously. Alone it takes about 5 s; in the whole npm test, beside the other files, it was seen
// to take 305–352 s with every step moving (none stuck), past the 300 s each test is given. Each wait
// keeps its own limit (20–60 s), so one that truly hangs still fails there.
test("/app conflict flow: landing plan A pushes plan B conflict to 待辦/詳情/改動, one-click 解衝突 resolves & auto-reruns gate, 390px phone stays clean", { timeout: 600_000 }, async (t) => {
  const o = await office({ noKai: true });
  let deskCtx: any;
  let mobCtx: any;
  try {
    o.hub.updateSettings({ independentChecks: false, language: "zh-TW" });
    const shopOffice = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "codex", role: "manager", name: "Nadia", office: shopOffice.id, cwd: o.shop });
    const worker = await o.hub.hire({ platform: "claude", name: "Mika", office: shopOffice.id, cwd: o.shop });
    const leadAdapter = o.adapters[0], workerAdapter = o.adapters[1];
    const waitDone = async (p: ReturnType<Hub["snapshot"]>["plans"][number]) => {
      for (const end = Date.now() + 60_000; p.status !== "done";) {
        if (Date.now() > end) throw new Error(`plan ${p.title} did not finish (status=${p.status})`);
        await new Promise((r) => setTimeout(r, 15));
      }
    };

    // Two done plans modifying the same file a.txt; Plan B carries a gate so auto-rerunGate is exercised after resolve.
    o.hub.submitPlan(lead.id, "計畫甲", [{ id: "a1", to: "Mika", title: "改 a.txt (A)", body: "edit", accept: ["ok"] }]);
    const planA = o.hub.snapshot().plans[0];
    o.hub.resolvePlan(planA.id, true);
    writeFileSync(join(worker.worktree!, "a.txt"), "from plan A\n");
    o.hub.reportDone(worker.id, "done A");
    workerAdapter.finish();
    await waitDone(planA);

    o.hub.submitPlan(lead.id, "計畫乙", [{ id: "b1", to: "Mika", title: "改 a.txt (B)", body: "edit", accept: ["ok"] }], "true");
    const planB = o.hub.snapshot().plans[1];
    o.hub.resolvePlan(planB.id, true);
    writeFileSync(join(worker.worktree!, "a.txt"), "from plan B\n");
    o.hub.reportDone(worker.id, "done B");
    workerAdapter.finish();
    await waitDone(planB);
    while (lead.currentTaskId) leadAdapter.finish();
    // Warm clash & deskBranches caches before browser opens so initial /api/needs doesn't block under parallel npm test load.
    o.hub.planClashes(planA);
    o.hub.planClashes(planB);
    void o.hub.deskBranches;

    const b = await browser(t);
    if (!b) return;
    const openAt = async (width: number, height: number, phone = false) => {
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
      assert.equal(r.status(), 200, await r.text());
      const errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { ctx, page, errors };
    };

    // 1. Desktop 1440×900: land Plan A from 待辦; Plan B automatically flips to conflict card via SSE without pressing Plan B's merge.
    const desk = await openAt(1440, 900);
    deskCtx = desk.ctx;
    await desk.page.goto(`${o.url}/app`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const cardA = rightOf(desk.page).getByRole("article").filter({ hasText: "計畫甲" });
    const cardB = rightOf(desk.page).getByRole("article").filter({ hasText: "計畫乙" });
    // The line above a plan's change and above its items when it clashes with the checkout, and the plan's own buttons under it.
    const clashOf = (page: any) => page.getByRole("group", { name: "衝突", exact: true }), actsOf = (page: any) => page.getByRole("group", { name: "計畫的動作", exact: true });
    const resolveIn = (l: any) => l.getByRole("button", { name: "解衝突", exact: true });
    try {
      await cardA.waitFor({ timeout: 60_000 });
    } catch (err) {
      // What the page shows instead, to say why (the mark that covers it while it starts, the columns).
      const diag = await desk.page.evaluate(() => document.body.innerText.slice(0, 900)).catch((e: any) => String(e));
      const nr = await desk.page.request.get(`${o.url}/api/needs`).then(async (r: any) => ({ status: r.status(), body: (await r.text()).slice(0, 400) })).catch((e: any) => String(e));
      console.error("[conflict diag]", JSON.stringify({ diag, nr, errors: desk.errors }));
      throw err;
    }
    await cardB.waitFor({ timeout: 60_000 });
    await cardA.getByRole("button", { name: "合併", exact: true }).click();
    await cardA.waitFor({ state: "detached", timeout: 40_000 });

    // Plan B card proactively updates to conflict state with filename, 解衝突 button, and no 合併 button.
    await cardB.getByText("有衝突", { exact: true }).waitFor({ timeout: 40_000 });
    assert.match(await cardB.textContent() ?? "", /a\.txt/);
    assert.equal(await cardB.getByRole("button", { name: /合併/ }).count(), 0, "Merge hidden on conflicted plan card");
    await resolveIn(cardB).waitFor();

    // 2. Open full diff view (看改動) and plan detail view (回到計畫): both list a.txt, offer 解衝突, and hide 合併.
    await cardB.getByRole("link", { name: "看改動" }).click();
    await clashOf(desk.page).waitFor({ timeout: 20_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /a\.txt/);
    await resolveIn(clashOf(desk.page)).waitFor();

    await desk.page.getByRole("button", { name: "回到計畫", exact: true }).click();
    await actsOf(desk.page).waitFor({ timeout: 20_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /a\.txt/);
    assert.equal(await actsOf(desk.page).getByRole("button", { name: /合併/ }).count(), 0, "Merge hidden in conflicted plan detail");
    await resolveIn(actsOf(desk.page)).waitFor();

    // 3. Phone 390×844: conflict card and plan detail show filename & reason, buttons >= 44px, no sideways scroll.
    const mob = await openAt(390, 844, true);
    mobCtx = mob.ctx;
    await mob.page.goto(`${o.url}/app#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCardB = floorOf(mob.page).getByRole("article").filter({ hasText: "計畫乙" });
    await resolveIn(mobCardB).waitFor({ timeout: 60_000 });
    const high = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().height);
    const mobCardMetrics = { scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth), text: await mobCardB.textContent() ?? "", btnH: await high(resolveIn(mobCardB)) };
    assert.ok(mobCardMetrics.scroll <= 390, `phone needs scrollWidth=${mobCardMetrics.scroll}`);
    assert.match(mobCardMetrics.text, /a\.txt/);
    assert.ok(mobCardMetrics.btnH >= 44, `phone resolve button height=${mobCardMetrics.btnH}`);

    await mobCardB.getByRole("link", { name: "看改動" }).click();
    await clashOf(mob.page).waitFor({ timeout: 20_000 });
    await mob.page.getByRole("button", { name: "回到計畫", exact: true }).click();
    await resolveIn(actsOf(mob.page)).waitFor({ timeout: 20_000 });
    const mobPlanMetrics = {
      scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth),
      b1: await high(clashOf(mob.page).getByRole("button").first()), b2: await high(resolveIn(actsOf(mob.page))), text: await clashOf(mob.page).textContent() ?? "",
    };
    assert.ok(mobPlanMetrics.scroll <= 390, `phone plan scrollWidth=${mobPlanMetrics.scroll}`);
    assert.match(mobPlanMetrics.text, /a\.txt/);
    assert.ok(mobPlanMetrics.b1 >= 44 && mobPlanMetrics.b2 >= 44, `phone plan buttons ${mobPlanMetrics.b1}/${mobPlanMetrics.b2}`);
    assert.deepEqual(mob.errors, []);
    await mob.ctx.close();
    mobCtx = undefined;

    // 4. Click 解衝突 on desktop: switches to 解衝突中… (disabled), then after branch resolves & turn ends, auto-reruns gate and restores 合併.
    await resolveIn(actsOf(desk.page)).click();
    await actsOf(desk.page).getByRole("button", { name: "解衝突中…", exact: true, disabled: true }).waitFor({ timeout: 40_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /Nadia/);
    await cardB.getByText("解衝突中", { exact: true }).waitFor({ timeout: 40_000 });
    await cardB.getByRole("button", { name: "解衝突中…", exact: true, disabled: true }).waitFor();

    // Resolve Plan B branch against shop's HEAD in a scratch worktree and end Nadia's turn.
    const head = headOf(o.shop);
    const scratch = join(tmp("atrium-e2e-fix-"), "w");
    git(o.shop, ["worktree", "add", "-q", scratch, planB.branch!]);
    tryGit(scratch, ["merge", "--no-edit", head]);
    writeFileSync(join(scratch, "a.txt"), "from plan A + plan B\n");
    commitAll(scratch, "resolve conflict");
    git(o.shop, ["worktree", "remove", "--force", scratch]);

    o.hub.reportDone(lead.id, "resolved");
    leadAdapter.finish();
    await waitDone(planB);

    // SSE pushes updated clean state: 合併 button reappears in both 待辦 and 計畫詳情 (confirm shows 確定合併).
    await cardB.getByRole("button", { name: "合併", exact: true }).waitFor({ timeout: 40_000 });
    const mergeBtn = actsOf(desk.page).getByRole("button", { name: "合併", exact: true });
    await mergeBtn.waitFor({ timeout: 40_000 });
    await mergeBtn.click();
    await actsOf(desk.page).getByRole("button", { name: "確定合併", exact: true }).waitFor();
    assert.deepEqual(desk.errors, []);
  } finally {
    await mobCtx?.close().catch(() => {});
    await deskCtx?.close().catch(() => {});
    await o.close();
  }
});

test("/app's boxes: Enter sends, Shift+Enter is a new line, Ctrl+Enter sends, an input method's Enter is held; a phone's Enter is a new line", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    // Someone to hand the work to: without a lead the hub says so and keeps what was written.
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Lead", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const page = await (await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) })).newPage();
      const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
      assert.equal(r.status(), 200, await r.text());
      const sent: string[] = [], errors: string[] = [];
      page.on("request", (q: any) => { if (q.method() === "POST" && q.url().endsWith("/api/instruct")) sent.push(JSON.parse(q.postData() || "{}").text); });
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { page, sent, errors };
    };
    // Each POST answered before the next step looks: the box is emptied once the hub has it.
    // The box work is handed over in, and its button: both are called 交辦.
    const boxOf = (page: any) => page.getByRole("textbox", { name: "交辦", exact: true });
    const settled = async (page: any, sent: string[], n: number) => { await page.waitForFunction((a: HTMLTextAreaElement) => a.value === "", await boxOf(page).elementHandle(), { timeout: 10_000 }); assert.equal(sent.length, n); };

    await t.test("1440×900: Enter sends once, Shift+Enter is a new line, Ctrl+Enter sends, blank sends nothing", async () => {
      const { page, sent, errors } = await at(1440, 900);
      await page.goto(`${o.url}/app`); await page.waitForLoadState("networkidle");
      const box = boxOf(page);
      assert.equal(await box.getAttribute("enterkeyhint") ?? await box.evaluate((e: HTMLTextAreaElement) => e.enterKeyHint), "send");
      await box.click(); await box.pressSequentially("first"); await box.press("Enter");
      await settled(page, sent, 1);
      assert.deepEqual(sent, ["first"]);
      await box.pressSequentially("line one"); await box.press("Shift+Enter"); await box.pressSequentially("line two");
      await page.waitForTimeout(300);
      assert.equal(await box.inputValue(), "line one\nline two", "a new line, not sent");
      assert.equal(sent.length, 1);
      await box.press("Control+Enter");
      await settled(page, sent, 2);
      assert.equal(sent[1], "line one\nline two", "Ctrl+Enter sends what is there, lines and all");
      await box.pressSequentially("   "); await box.press("Enter");
      await page.waitForTimeout(500);
      assert.equal(sent.length, 2, "nothing but spaces: not sent");
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await t.test("1440×900: an input method's Enter does not send (composing, keyCode 229, Safari's just after compositionend); the next Enter does", async () => {
      const { page, sent, errors } = await at(1440, 900);
      await page.goto(`${o.url}/app`); await page.waitForLoadState("networkidle");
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
      await page.waitForTimeout(300);
      assert.equal(sent.length, 0, "nothing sent while picking words");
      assert.equal(await box.inputValue(), "中文");
      await page.waitForTimeout(100); // a task and more than 50ms later: an Enter of the user's own
      await box.press("Enter");
      await settled(page, sent, 1);
      assert.deepEqual(sent, ["中文"]);
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await t.test("390×844 phone: Enter is a new line, the button sends, the hint is hidden, nothing slides sideways", async () => {
      const { page, sent, errors } = await at(390, 844, true);
      await page.goto(`${o.url}/app#chat`); await page.waitForLoadState("networkidle");
      const box = boxOf(page);
      await box.waitFor();
      assert.equal(await box.evaluate((e: HTMLTextAreaElement) => e.enterKeyHint), "enter");
      await box.tap(); await box.pressSequentially("on a phone"); await box.press("Enter"); await box.pressSequentially("two lines");
      await page.waitForTimeout(300);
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
          await page.waitForTimeout(200);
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

test("待辦 text stays selectable and copyable across 3s heartbeat, unrelated SSE, and deferred real updates (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  let deskCtx: any;
  let mobCtx: any;
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "claude", role: "manager", name: "Nadia", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
      assert.equal(r.status(), 200, await r.text());
      const errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { ctx, page, errors };
    };

    // 1. Desktop 1440×900: drag-select text in a card of 待辦 (the right column), survive 3.5s heartbeat + unrelated SSE, defer real 待辦 update until selection clears.
    const desk = await at(1440, 900);
    deskCtx = desk.ctx;
    await desk.page.goto(`${o.url}/app`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const kaiCard = rightOf(desk.page).getByRole("article").filter({ hasText: "Kai" }).first();
    await kaiCard.waitFor({ timeout: 30_000 });

    const bodyBox = await kaiCard.getByText(/^Kai 在計畫之外做的工作/).boundingBox();
    assert.ok(bodyBox, "need card body has bounding box");
    await desk.page.mouse.move(bodyBox!.x + 4, bodyBox!.y + 8);
    await desk.page.mouse.down();
    await desk.page.mouse.move(bodyBox!.x + Math.min(200, bodyBox!.width - 4), bodyBox!.y + 8, { steps: 6 });
    await desk.page.mouse.up();
    // The card as it is now: the same element later means it was not drawn again.
    const kaiNode = await kaiCard.elementHandle(), firstCard = rightOf(desk.page).getByRole("article").first();
    const selected = (page: any) => page.evaluate(() => window.getSelection()?.toString() ?? "");
    const initialSel = await selected(desk.page);
    assert.ok(initialSel.length >= 4, `mouse drag selected text (${JSON.stringify(initialSel)})`);

    // Cross the 3000ms beat() heartbeat AND an unrelated SSE update (settings change).
    o.hub.updateSettings({ language: "zh-TW" });
    await desk.page.waitForTimeout(3600);
    const afterBeat = {
      sel: await selected(desk.page),
      connected: await kaiNode.evaluate((n: Element) => n.isConnected),
      same: await firstCard.evaluate((n: Element, was: Element) => n === was, kaiNode),
    };
    assert.equal(afterBeat.sel, initialSel, "selection survives 3.5s heartbeat + unrelated SSE");
    assert.equal(afterBeat.connected, true, "the card's own element stayed on the page");
    assert.equal(afterBeat.same, true, "the card's own element was not replaced");

    // Now push a REAL new 待辦 (lead asks the user a question): while selection is active, DOM stays untouched; once selection clears, it flushes automatically.
    o.hub.askManager(lead.id, "請確認部署順序");
    await desk.page.waitForTimeout(450);
    const asked = rightOf(desk.page).getByRole("article").filter({ hasText: "請確認部署順序" });
    const duringSel = { sel: await selected(desk.page), connected: await kaiNode.evaluate((n: Element) => n.isConnected), hasNewNeed: await asked.count() > 0 };
    assert.equal(duringSel.sel, initialSel, "selection stays intact even when a real new 待辦 arrives");
    assert.equal(duringSel.connected, true, "card DOM stays intact during selection");
    assert.equal(duringSel.hasNewNeed, false, "redraw deferred while user is selecting text");

    // Clear selection: selectionchange automatically flushes pendingRedraw and renders the new 待辦.
    await desk.page.evaluate(() => { window.getSelection()?.removeAllRanges(); });
    await asked.waitFor({ timeout: 15_000 });

    // Report row relative time ticks in-place without rebuilding DOM; live employee face state updates via reportsKey.
    // A report is a button in the right column; how long ago it came is the short "1m" in it. The page's clock is
    // put four minutes on (the report is about one old), its timers left running: the row says 5m within a second.
    const row = rightOf(desk.page).getByRole("button").filter({ hasText: "房東問續約" }).first(), ago = row.getByText(/^\d+[mhd]$/);
    const rowNode = await row.elementHandle(), before = await ago.textContent();
    await desk.page.clock.setFixedTime(Date.now() + 4 * 60_000);
    await desk.page.waitForTimeout(1200);
    const agoCheck = { before, after: await ago.textContent(), sameRow: await row.evaluate((n: Element, was: Element) => n === was, rowNode), connected: await rowNode.evaluate((n: Element) => n.isConnected) };
    assert.equal(agoCheck.after, "5m", `report relative time ticked in-place (before=${agoCheck.before})`);
    assert.equal(agoCheck.sameRow, true, "report row DOM node was not replaced by relative time tick");
    assert.equal(agoCheck.connected, true);

    // Run a real routine by Nadia so her report appears among the reports, then switch Nadia from idle -> working (with no new report) and verify her face says so (its state is its name).
    const rt = o.hub.saveRoutine({ name: "巡檢", text: "巡檢系統", at: "09:00", office: shop.id });
    o.hub.runRoutines(new Date(), rt.id);
    o.hub.answerUser(lead.id, "系統正常", false, { summary: "系統正常" });
    o.adapters[0].finish();
    const nadiaRow = rightOf(desk.page).getByRole("button").filter({ hasText: "系統正常" });
    await nadiaRow.waitFor({ timeout: 15_000 });
    await nadiaRow.getByRole("img", { name: "待命", exact: true }).waitFor({ timeout: 10_000 });
    o.adapters[0].events.emit({ type: "status", status: "working" });
    await nadiaRow.getByRole("img", { name: "工作中", exact: true }).waitFor({ timeout: 15_000 });
    o.adapters[0].events.emit({ type: "status", status: "idle" });

    assert.deepEqual(desk.errors, []);
    await desk.ctx.close();
    deskCtx = undefined;

    // 2. Phone 390×844: /app#needs keeps text selection across unrelated SSE, buttons >= 44px, no horizontal overflow.
    const mob = await at(390, 844, true);
    mobCtx = mob.ctx;
    await mob.page.goto(`${o.url}/app#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCard = floorOf(mob.page).getByRole("article").filter({ hasText: "Kai" }).first();
    await mobCard.waitFor({ timeout: 30_000 });
    const mobNode = await mobCard.elementHandle();

    // The card's title, all of it, marked.
    const mobBefore = await mobCard.getByText("合併 Kai 的工作：Kai's old idea", { exact: true }).evaluate((title: Element) => {
      const r = document.createRange();
      r.selectNodeContents(title);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
      return s.toString();
    });
    assert.ok(mobBefore.includes("Kai"), `phone selected text (${JSON.stringify(mobBefore)})`);

    o.hub.updateSettings({ language: "zh-TW" });
    await mob.page.waitForTimeout(500);
    // The card's answers (its buttons; 看全部, 忽略 and 用自己的話 are links in words, not answers).
    const btnHeights: number[] = [];
    for (const name of ["合併", "請團隊判斷", "刪除分支"]) btnHeights.push((await mobCard.getByRole("button", { name, exact: true }).boundingBox())!.height);
    const mobAfter = { sel: await selected(mob.page), connected: await mobNode.evaluate((n: Element) => n.isConnected), scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth), btnHeights };
    assert.equal(mobAfter.sel, mobBefore, "phone 待辦 selection survives unrelated SSE");
    assert.equal(mobAfter.connected, true, "phone 待辦 DOM node stays connected");
    assert.ok(mobAfter.scroll <= 390, `phone scrollWidth=${mobAfter.scroll}`);
    assert.ok(mobAfter.btnHeights.length > 0 && mobAfter.btnHeights.every((h) => h >= 44), `phone buttons >= 44px (${JSON.stringify(mobAfter.btnHeights)})`);
    assert.deepEqual(mob.errors, []);
    await mob.ctx.close();
    mobCtx = undefined;
  } finally {
    await mobCtx?.close().catch(() => {});
    await deskCtx?.close().catch(() => {});
    await o.close();
  }
});

test("a connection restarted by force: 重連 says 重連中… while it goes, then what it came to in the card, kept after a reload; off, why is beside it; a row that does not start has its own 重連 (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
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
          const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
          assert.equal(r.status(), 200, await r.text());
          const settings = async () => { await page.goto(`${o.url}/app#set`); await page.waitForLoadState("networkidle"); };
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
          await said.waitFor();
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
          await note.waitFor();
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
          const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
          assert.equal(r.status(), 200, await r.text());
          // A remote service cannot be served here (safe-net reaches https on public addresses only): the hub restarts mail
          // as it is, and its answer is made that of a remote one, as a remote service would leave it.
          let as: Record<string, unknown> = {};
          await page.route("**/api/connections/restart", async (route: any) => {
            const res = await route.fetch();
            const body = await res.json();
            Object.assign(body.connections.find((c: any) => c.name === "mail"), as);
            await route.fulfill({ response: res, json: body });
          });
          await page.goto(`${o.url}/app#set`);
          await page.waitForLoadState("networkidle");
          await setRow(page, /^mail( · |$)/).getByRole("button", { name: "管理", exact: true }).click();
          const card = focusOf(page);
          await card.getByRole("heading", { name: "這條連線", exact: true }).waitFor();
          // What came of the restart: the one status line of the connection's view.
          const saidIn = card.getByRole("status");
          const press = async () => {
            await card.getByRole("button", { name: "重連", exact: true }).click();
            const said = saidIn;
            await said.waitFor();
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
          const signIn = await press();
          assert.equal(signIn, "重連了，但服務說要重新登入：請按上方的「重新授權」重新登入");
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

test("a duty's sandbox in its settings: a switch 44px high, the hosts its commands may reach and what it holds back, said in Chinese; a refused host said beside the field; kept after a reload; off and said why for another platform (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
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
        const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
        assert.equal(r.status(), 200, await r.text());
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        // A duty's view is headed by its name; its part 指令沙箱 holds the switch, the hosts and 儲存.
        const part = page.getByRole("group", { name: "指令沙箱", exact: true }), turn = part.getByRole("switch", { name: "讓這個職務的指令在沙箱裡跑", exact: true });
        const headed = (name: string) => focusOf(page).getByRole("heading", { level: 2, name, exact: true });
        const open = async (name: string) => {
          await page.goto(`${o.url}/app#set`); await page.waitForLoadState("networkidle");
          // Loaded again, a phone opens the view it was on by itself: this duty's, or the one before it, which is closed first.
          if (!(await headed(name).isVisible()) && await turn.isVisible()) await focusOf(page).getByRole("button", { name: "關閉", exact: true }).click();
          if (!(await headed(name).isVisible())) await page.getByRole("button", { name: `管理 ${name}`, exact: true }).click();
          await headed(name).waitFor();
          await turn.waitFor();
          await page.waitForLoadState("networkidle"); // what the view reads of the hub is in, and it is drawn for the last time
          await page.waitForTimeout(300);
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

test("a refused command's card: 放行 on the card when there is a rule to offer, and it is gone; with none, why and what to do in sight without unfolding; an answer the hub does not take is said in Chinese on the card, kept with what was typed (1440×900 & 390×844)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
    await t.test(`${width}×${height}`, async () => {
      const o = await office({ noKai: true, refused: true });
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      try {
        const page = await ctx.newPage();
        const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
        assert.equal(r.status(), 200, await r.text());
        const errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        const open = async () => { await page.goto(`${o.url}/app${phone ? "#needs" : ""}`); await page.waitForLoadState("networkidle"); await needCards(page).first().waitFor(); };
        const card = (title: string) => page.getByRole("article", { name: title, exact: true }).filter({ visible: true });
        /** In sight once brought to the middle: inside the page's width, and above the phone's tab bar. */
        const inSight = async (l: any) => {
          await l.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
          const box = await l.boundingBox(), bar = phone ? await tabBar(page).boundingBox() : null;
          assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= (bar ? bar.y : height), `${JSON.stringify(box)} above ${JSON.stringify(bar)}`);
        };
        const post = () => o.hub.offices.find((x) => x.id === "p1")!;
        await open();

        // No rule to offer: said on the card itself, folded text or not, with the box to write a rule in open.
        // What allowing a card opens, or why it cannot be allowed, is a note on the card; what the hub did not take, an alert.
        const none = card("市場 被擋：shell"), told = none.getByRole("note");
        assert.equal(await none.getByRole("button", { name: "看全部", exact: true }).count(), 1, "its text is still folded");
        assert.match(await told.innerText(), /這張不能直接放行[\s\S]*範圍太大（根目錄、家目錄或更上層[\s\S]*要讓它通過：在下面寫一條規則（例如 Read\(\/\/Users\/你\/資料夾\/\*\*\)[\s\S]*「不用問就能用」[\s\S]*按「忽略」/);
        await inSight(told);
        assert.equal(await none.getByRole("button", { name: /^(放行|allow)$/ }).count(), 0, "no button that could only be refused");
        const box = none.getByRole("textbox"), send = none.getByRole("button", { name: "送出", exact: true });
        assert.equal(await box.getAttribute("placeholder"), "寫一條規則，例如 Read(//資料夾/**)");
        await inSight(box);

        // What is no rule: why, in Chinese, on the card beside its buttons; it stays, and so does what was typed.
        await box.fill("Retry");
        await send.click();
        const fail = none.getByRole("alert");
        await fail.waitFor();
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。");
        await page.waitForTimeout(3500); // past a toast's 2.2 s and the page's next reading of the hub
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。", "still there");
        assert.equal(await box.inputValue(), "Retry", "what was typed is still there to mend");
        await inSight(fail);
        // The toast is a status line of the page's own, which keeps its last words once it is gone: this was never among them.
        assert.equal(await page.getByRole("status").filter({ hasText: /不是規則的寫法|送出了/ }).count(), 0, "not said in a toast that goes away");
        assert.deepEqual(post().allow, ["WebSearch"], "nothing was allowed");
        // "allow" where there is none to allow: its own words, not the hub's English.
        await box.fill("放行");
        await send.click();
        await fail.filter({ hasText: /^這張卡沒有可以直接放行的規則/ }).waitFor();
        assert.equal(await fail.innerText(), "這張卡沒有可以直接放行的規則。請寫一條規則再送出，例如 Read(//Users/你/資料夾/**)。");
        assert.doesNotMatch(await none.innerText(), /no rule to allow|not a tool name/);
        assert.equal(await box.inputValue(), "放行");

        // Rules that are not enough: the button is there, and the card says so.
        const short = card("市場 被擋：curl, jq");
        assert.match(await short.getByRole("note").innerText(), /Bash\(curl \*\)[\s\S]*Bash\(jq \*\)[\s\S]*只放行上面的還不夠：它的路徑裡有規則會當成萬用字元的符號/);

        // A folder to read: which one is said on the card, 放行 is a button, and pressed the card is gone for good.
        const read = card("市場 被擋：讀取 reports");
        assert.match(await read.getByRole("note").innerText(), /放行只開放它的指令讀取這個資料夾（不能寫入）：\s*\/Users\/u\/shared\/reports/);
        const allow = read.getByRole("button", { name: "放行", exact: true });
        await inSight(allow);
        if (phone) assert.ok((await allow.boundingBox())!.height >= 44, "a finger high");
        await allow.click();
        await page.getByRole("article", { name: /讀取 reports/ }).first().waitFor({ state: "detached" });
        assert.deepEqual(post().allow, ["WebSearch", "Read(//Users/u/shared/reports/**)"]);
        await open();
        assert.equal(await card("市場 被擋：讀取 reports").count(), 0, "still gone after the page is loaded again");
        assert.equal(await card("市場 被擋：shell").count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, "nothing slides sideways");
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close().catch(() => {});
        await o.close();
      }
    });
  }
});
