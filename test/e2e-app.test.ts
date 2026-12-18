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
      await page.locator("article.need").first().waitFor();
      assert.deepEqual(errors, []);
    });

    await t.test("前台: a request's earlier news is one row under it; opened, it stays open when the page draws again", async () => {
      await open("");
      const row = page.locator("button.fold");
      await row.waitFor();
      assert.equal(await row.innerText(), "更早的 3 則進度");
      const chat = page.locator("#chatlist");
      assert.equal(await chat.getByText("還在查").count(), 0, "folded");
      assert.match(await chat.locator(".msg").last().innerText(), /修好了，到待辦合併/, "the newest answer shown, last");
      await row.click();
      await chat.getByText("還在查").waitFor();
      // Drawn again (the reply box opens under the newest answer), and a poll later: still open.
      await chat.locator(".msg").last().getByRole("button", { name: "回覆" }).click();
      await page.waitForTimeout(3500);
      assert.equal(await page.locator("button.fold").innerText(), "收起更早的 3 則進度");
      assert.equal(await chat.getByText("還在查").count(), 1);
      // A phone: the front desk's tab, the row a finger high, nothing wider than the screen.
      await page.setViewportSize({ width: 390, height: 844 });
      await open("#chat"); await page.reload(); await page.waitForLoadState("networkidle");
      const box = await page.locator("button.fold").boundingBox();
      assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById("chatlist")!.scrollWidth <= document.getElementById("chatlist")!.clientWidth));
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await t.test("the hub's code changed on disk: a line says so on every tab; not restartable from here, it leads to 設定", async () => {
      await open("");
      assert.equal(await page.locator("#hubbar .banner").count(), 0, "nothing while the code is the one it runs");
      stale.now = true;
      // Loaded again, not only a hash changed: what the hub says is read anew at once.
      await open("#plan"); await page.reload(); await page.waitForLoadState("networkidle");
      const bar = page.locator("#hubbar .banner");
      await bar.getByText("hub 的程式更新了，重啟後才會生效").waitFor();
      // Started by hand, not by launchd: it says so, and where to go.
      await bar.getByText("這個 hub 不是由 launchd 啟動的").waitFor();
      await bar.getByRole("button", { name: "到設定" }).click();
      await page.locator(".setrow", { has: page.locator(".lbl", { hasText: /^重啟 hub$/ }) }).waitFor();
      for (const [w, high] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: high });
        assert.ok(await bar.isVisible(), `seen at ${w}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing wider than the screen at ${w}px`);
      }
      stale.now = false;
      await open(""); await page.reload(); await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500);
      assert.equal(await page.locator("#hubbar .banner").count(), 0, "gone once the hub runs what is on disk");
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
    const cardA = desk.page.locator("#right .need", { hasText: "計畫甲" });
    const cardB = desk.page.locator("#right .need", { hasText: "計畫乙" });
    try {
      await cardA.waitFor({ timeout: 60_000 });
    } catch (err) {
      const diag = await desk.page.evaluate(() => ({
        boot: document.getElementById("boot")?.textContent,
        bootRuns: document.getElementById("boot")?.dataset.runs,
        right: document.getElementById("right")?.textContent?.slice(0, 400),
        floor: document.getElementById("floor")?.textContent?.slice(0, 300),
      })).catch((e: any) => String(e));
      const nr = await desk.page.request.get(`${o.url}/api/needs`).then(async (r: any) => ({ status: r.status(), body: (await r.text()).slice(0, 400) })).catch((e: any) => String(e));
      console.error("[conflict diag]", JSON.stringify({ diag, nr, errors: desk.errors }));
      throw err;
    }
    await cardB.waitFor({ timeout: 60_000 });
    await cardA.locator("button", { hasText: "合併" }).click();
    await cardA.waitFor({ state: "detached", timeout: 40_000 });

    // Plan B card proactively updates to conflict state with filename, 解衝突 button, and no 合併 button.
    await cardB.locator(".chip", { hasText: "有衝突" }).waitFor({ timeout: 40_000 });
    assert.match(await cardB.textContent() ?? "", /a\.txt/);
    assert.equal(await cardB.locator(".opts button", { hasText: "合併" }).count(), 0, "Merge hidden on conflicted plan card");
    await cardB.locator(".opts button.primary", { hasText: "解衝突" }).waitFor();

    // 2. Open full diff view (看改動) and plan detail view (回到計畫): both list a.txt, offer 解衝突, and hide 合併.
    await cardB.locator(".opts a", { hasText: "看改動" }).click();
    await desk.page.locator(".banner.clash").waitFor({ timeout: 20_000 });
    assert.match(await desk.page.locator(".banner.clash").textContent() ?? "", /a\.txt/);
    await desk.page.locator(".banner.clash button", { hasText: "解衝突" }).waitFor();

    await desk.page.locator(".planhead button", { hasText: "回到計畫" }).click();
    await desk.page.locator(".planacts").waitFor({ timeout: 20_000 });
    assert.match(await desk.page.locator(".banner.clash").textContent() ?? "", /a\.txt/);
    assert.equal(await desk.page.locator(".planacts button", { hasText: "合併" }).count(), 0, "Merge hidden in conflicted plan detail");
    await desk.page.locator(".planacts button.primary", { hasText: "解衝突" }).waitFor();

    // 3. Phone 390×844: conflict card and plan detail show filename & reason, buttons >= 44px, no sideways scroll.
    const mob = await openAt(390, 844, true);
    mobCtx = mob.ctx;
    await mob.page.goto(`${o.url}/app#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCardB = mob.page.locator("#floor .need", { hasText: "計畫乙" });
    await mobCardB.locator(".opts button.primary", { hasText: "解衝突" }).waitFor({ timeout: 60_000 });
    const mobCardMetrics = await mob.page.evaluate(() => {
      const card = [...document.querySelectorAll("#floor .need")].find((el) => el.textContent?.includes("計畫乙"))!;
      const btn = [...card.querySelectorAll(".opts button")].find((b) => b.textContent?.trim() === "解衝突")!;
      return { scroll: document.documentElement.scrollWidth, text: card.textContent ?? "", btnH: btn.getBoundingClientRect().height };
    });
    assert.ok(mobCardMetrics.scroll <= 390, `phone needs scrollWidth=${mobCardMetrics.scroll}`);
    assert.match(mobCardMetrics.text, /a\.txt/);
    assert.ok(mobCardMetrics.btnH >= 44, `phone resolve button height=${mobCardMetrics.btnH}`);

    await mobCardB.locator(".opts a", { hasText: "看改動" }).click();
    await mob.page.locator(".banner.clash").waitFor({ timeout: 20_000 });
    await mob.page.locator(".planhead button", { hasText: "回到計畫" }).click();
    await mob.page.locator(".planacts button.primary", { hasText: "解衝突" }).waitFor({ timeout: 20_000 });
    const mobPlanMetrics = await mob.page.evaluate(() => {
      const b1 = document.querySelector(".banner.clash button")!.getBoundingClientRect().height;
      const b2 = [...document.querySelectorAll(".planacts button")].find((b) => b.textContent?.trim() === "解衝突")!.getBoundingClientRect().height;
      return { scroll: document.documentElement.scrollWidth, b1, b2, text: document.querySelector(".banner.clash")!.textContent ?? "" };
    });
    assert.ok(mobPlanMetrics.scroll <= 390, `phone plan scrollWidth=${mobPlanMetrics.scroll}`);
    assert.match(mobPlanMetrics.text, /a\.txt/);
    assert.ok(mobPlanMetrics.b1 >= 44 && mobPlanMetrics.b2 >= 44, `phone plan buttons ${mobPlanMetrics.b1}/${mobPlanMetrics.b2}`);
    assert.deepEqual(mob.errors, []);
    await mob.ctx.close();
    mobCtx = undefined;

    // 4. Click 解衝突 on desktop: switches to 解衝突中… (disabled), then after branch resolves & turn ends, auto-reruns gate and restores 合併.
    await desk.page.locator(".planacts button.primary", { hasText: "解衝突" }).click();
    await desk.page.locator(".planacts button[disabled]", { hasText: "解衝突中…" }).waitFor({ timeout: 40_000 });
    assert.match(await desk.page.locator(".banner.clash").textContent() ?? "", /Nadia/);
    await cardB.locator(".chip", { hasText: "解衝突中" }).waitFor({ timeout: 40_000 });
    await cardB.locator(".opts button[disabled]", { hasText: "解衝突中…" }).waitFor();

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
    await cardB.locator(".opts button", { hasText: "合併" }).waitFor({ timeout: 40_000 });
    const mergeBtn = desk.page.locator(".planacts button", { hasText: "合併" });
    await mergeBtn.waitFor({ timeout: 40_000 });
    await mergeBtn.click();
    await desk.page.locator(".planacts button", { hasText: "確定合併" }).waitFor();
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
    const settled = (page: any, sent: string[], n: number) => page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")!.value === "", undefined, { timeout: 10_000 }).then(() => assert.equal(sent.length, n));

    await t.test("1440×900: Enter sends once, Shift+Enter is a new line, Ctrl+Enter sends, blank sends nothing", async () => {
      const { page, sent, errors } = await at(1440, 900);
      await page.goto(`${o.url}/app`); await page.waitForLoadState("networkidle");
      const box = page.locator(".composer textarea");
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
      const box = page.locator(".composer textarea");
      await box.click(); await box.fill("中文");
      const held = await page.evaluate(() => {
        const a = document.querySelector<HTMLTextAreaElement>(".composer textarea")!;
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
      const box = page.locator("#floordock .composer textarea");
      await box.waitFor();
      assert.equal(await box.evaluate((e: HTMLTextAreaElement) => e.enterKeyHint), "enter");
      await box.tap(); await box.pressSequentially("on a phone"); await box.press("Enter"); await box.pressSequentially("two lines");
      await page.waitForTimeout(300);
      assert.equal(await box.inputValue(), "on a phone\ntwo lines", "Enter: a new line");
      assert.equal(sent.length, 0, "not sent by Enter");
      assert.equal(await page.locator("#floordock .composer .ro.send").evaluate((e: Element) => getComputedStyle(e).display), "none", "no key hint on a phone");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390), "no sideways scroll");
      await page.locator("#floordock .composer button.primary").tap();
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

    // 1. Desktop 1440×900: drag-select text in #right .need, survive 3.5s heartbeat + unrelated SSE, defer real 待辦 update until selection clears.
    const desk = await at(1440, 900);
    deskCtx = desk.ctx;
    await desk.page.goto(`${o.url}/app`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const kaiCard = desk.page.locator("#right .need", { hasText: "Kai" }).first();
    await kaiCard.waitFor({ timeout: 30_000 });

    const bodyBox = await kaiCard.locator(".x").boundingBox();
    assert.ok(bodyBox, "need card body has bounding box");
    await desk.page.mouse.move(bodyBox!.x + 4, bodyBox!.y + 8);
    await desk.page.mouse.down();
    await desk.page.mouse.move(bodyBox!.x + Math.min(200, bodyBox!.width - 4), bodyBox!.y + 8, { steps: 6 });
    await desk.page.mouse.up();
    const initialSel = await desk.page.evaluate(() => {
      (window as any).__kaiCard = document.querySelector("#right .need");
      return window.getSelection()?.toString() ?? "";
    });
    assert.ok(initialSel.length >= 4, `mouse drag selected text (${JSON.stringify(initialSel)})`);

    // Cross the 3000ms beat() heartbeat AND an unrelated SSE update (settings change).
    o.hub.updateSettings({ language: "zh-TW" });
    await desk.page.waitForTimeout(3600);
    const afterBeat = await desk.page.evaluate(() => ({
      sel: window.getSelection()?.toString() ?? "",
      connected: (window as any).__kaiCard?.isConnected ?? false,
      same: (window as any).__kaiCard === document.querySelector("#right .need"),
    }));
    assert.equal(afterBeat.sel, initialSel, "selection survives 3.5s heartbeat + unrelated SSE");
    assert.equal(afterBeat.connected, true, "original .need DOM node stayed connected");
    assert.equal(afterBeat.same, true, "original .need DOM node was not replaced");

    // Now push a REAL new 待辦 (lead asks the user a question): while selection is active, DOM stays untouched; once selection clears, it flushes automatically.
    o.hub.askManager(lead.id, "請確認部署順序");
    await desk.page.waitForTimeout(450);
    const duringSel = await desk.page.evaluate(() => ({
      sel: window.getSelection()?.toString() ?? "",
      connected: (window as any).__kaiCard?.isConnected ?? false,
      hasNewNeed: [...document.querySelectorAll("#right .need")].some((el) => el.textContent?.includes("請確認部署順序")),
    }));
    assert.equal(duringSel.sel, initialSel, "selection stays intact even when a real new 待辦 arrives");
    assert.equal(duringSel.connected, true, "card DOM stays intact during selection");
    assert.equal(duringSel.hasNewNeed, false, "redraw deferred while user is selecting text");

    // Clear selection: selectionchange automatically flushes pendingRedraw and renders the new 待辦.
    await desk.page.evaluate(() => { window.getSelection()?.removeAllRanges(); });
    await desk.page.locator("#right .need", { hasText: "請確認部署順序" }).waitFor({ timeout: 15_000 });

    // Report row relative time ticks in-place without rebuilding DOM; live employee face state updates via reportsKey.
    const agoCheck = await desk.page.evaluate(async () => {
      const row = document.querySelector("#right-reports .report")!;
      const ago = row.querySelector<HTMLElement>(".ago[data-at]")!;
      const before = ago.textContent;
      ago.dataset.at = String(Date.now() - 5 * 60_000);
      await new Promise((ok) => setTimeout(ok, 1200));
      return { before, after: ago.textContent, sameRow: row === document.querySelector("#right-reports .report"), connected: row.isConnected };
    });
    assert.equal(agoCheck.after, "5m", `report relative time ticked in-place (before=${agoCheck.before})`);
    assert.equal(agoCheck.sameRow, true, "report row DOM node was not replaced by relative time tick");
    assert.equal(agoCheck.connected, true);

    // Run a real routine by Nadia so her report appears in #right-reports, then switch Nadia from idle -> working (with no new report) and verify her avatar class updates via reportsKey.
    const rt = o.hub.saveRoutine({ name: "巡檢", text: "巡檢系統", at: "09:00", office: shop.id });
    o.hub.runRoutines(new Date(), rt.id);
    o.hub.answerUser(lead.id, "系統正常", false, { summary: "系統正常" });
    o.adapters[0].finish();
    const nadiaRow = desk.page.locator("#right-reports .report", { hasText: "系統正常" });
    await nadiaRow.waitFor({ timeout: 15_000 });
    await nadiaRow.locator(".av.s-idle").waitFor({ timeout: 10_000 });
    o.adapters[0].events.emit({ type: "status", status: "working" });
    await nadiaRow.locator(".av.s-working").waitFor({ timeout: 15_000 });
    o.adapters[0].events.emit({ type: "status", status: "idle" });

    assert.deepEqual(desk.errors, []);
    await desk.ctx.close();
    deskCtx = undefined;

    // 2. Phone 390×844: /app#needs keeps text selection across unrelated SSE, buttons >= 44px, no horizontal overflow.
    const mob = await at(390, 844, true);
    mobCtx = mob.ctx;
    await mob.page.goto(`${o.url}/app#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCard = mob.page.locator("#floor .need", { hasText: "Kai" }).first();
    await mobCard.waitFor({ timeout: 30_000 });

    const mobBefore = await mob.page.evaluate(() => {
      const card = [...document.querySelectorAll("#floor .need")].find((el) => el.textContent?.includes("Kai"))!;
      const r = document.createRange();
      r.selectNodeContents(card.querySelector(".t")!);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
      (window as any).__mobKaiCard = card;
      return s.toString();
    });
    assert.ok(mobBefore.includes("Kai"), `phone selected text (${JSON.stringify(mobBefore)})`);

    o.hub.updateSettings({ language: "zh-TW" });
    await mob.page.waitForTimeout(500);
    const mobAfter = await mob.page.evaluate(() => {
      const card = (window as any).__mobKaiCard as Element;
      const btnHeights = [...card.querySelectorAll(".opts .btn")].map((btn) => btn.getBoundingClientRect().height);
      return {
        sel: window.getSelection()?.toString() ?? "",
        connected: card.isConnected,
        scroll: document.documentElement.scrollWidth,
        btnHeights,
      };
    });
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
          const row = (name: string) => page.locator(".setrow.click", { has: page.locator(".lbl", { hasText: new RegExp(`^${name}( · |$)`) }) });
          const openCard = async () => {
            await settings();
            const card = page.locator("#focusbody .planview");
            if (!(await card.locator("h3", { hasText: "這條連線" }).isVisible())) await row("mail").locator("button", { hasText: "管理" }).click();
            await card.locator("h3", { hasText: "這條連線" }).waitFor();
            return card;
          };
          const fits = async () => assert.ok(await page.evaluate((w: number) => document.documentElement.scrollWidth <= w, width), "nothing slides sideways");

          // On: 重連 beside 測試; pressed, it says 重連中… and cannot be pressed again; then what it came to, in the card and in sight.
          const card = await openCard();
          const before = mail().checkedAt!;
          const restart = card.getByRole("button", { name: "重連", exact: true });
          assert.equal(await restart.isEnabled(), true);
          assert.equal(await card.locator(".whynot").count(), 0, "nothing to say why while it can be pressed");
          await restart.click();
          const going = card.getByRole("button", { name: "重連中…" });
          await going.waitFor();
          assert.equal(await going.isDisabled(), true, "pressed once only");
          const said = card.locator(".connsaid.ok");
          await said.waitFor();
          assert.equal(await said.textContent(), "重連好了：開了 1/2 個工具");
          assert.ok(await said.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }), "said where it was pressed, in sight");
          assert.ok(await restart.isEnabled());
          const after = mail().checkedAt!;
          assert.ok(after > before, "listed again");
          if (phone) {
            for (const btn of await card.locator(".conn .btn.sm:visible").all()) {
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
          assert.match(await page.locator("#focusbody .planhead .meta").textContent() ?? "", /檢查/);
          assert.ok(await again.locator(".conn").first().isVisible());

          // Turned off: 重連 (and 測試) cannot be pressed, and why is said beside them, whole and in sight.
          conns.update(mail().id, { enabled: false });
          await page.reload(); await page.waitForLoadState("networkidle");
          const off = await openCard();
          assert.equal(await off.getByRole("button", { name: "重連", exact: true }).isDisabled(), true);
          assert.equal(await off.getByRole("button", { name: "測試", exact: true }).isDisabled(), true);
          const why = off.locator(".whynot");
          assert.equal(await why.textContent(), "關著：先打開才能重連");
          await why.scrollIntoViewIfNeeded();
          assert.ok(await why.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth; }), "whole, not cut");
          await fits();
          conns.update(mail().id, { enabled: true });

          // The settings' row of one that does not start: 重連 there, and what it came to said on the row, in Chinese.
          await settings();
          if (phone && await page.locator("#focusbody .planview").isVisible()) await page.locator("#focus.open .close, #focus.open button[aria-label='關閉']").first().click();
          const broken = row("broken");
          await broken.waitFor();
          assert.equal(await row("mail").getByRole("button", { name: "重連", exact: true }).count(), 0, "one that works has none on its row");
          await broken.getByRole("button", { name: "重連", exact: true }).click();
          const note = broken.locator(".connsaid.bad");
          await note.waitFor();
          assert.match(await note.textContent() ?? "", /[一-鿿]/, "in Chinese");
          assert.doesNotMatch(await note.textContent() ?? "", /process exited|did not start/);
          assert.notEqual(await page.locator("#focusbody .planhead h2").textContent().catch(() => null), "broken", "pressing 重連 on the row does not open it");
          if (phone) {
            for (const btn of await broken.locator(".ctl .btn.sm").all()) assert.ok((await btn.boundingBox())!.height >= 44);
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
          await page.locator(".setrow.click", { has: page.locator(".lbl", { hasText: /^mail( · |$)/ }) }).locator("button", { hasText: "管理" }).click();
          const card = page.locator("#focusbody .planview");
          await card.locator("h3", { hasText: "這條連線" }).waitFor();
          const press = async () => {
            await card.getByRole("button", { name: "重連", exact: true }).click();
            const said = card.locator(".connsaid.bad");
            await said.waitFor();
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
          assert.ok((await again.boundingBox())!.y < (await card.locator(".connsaid.bad").boundingBox())!.y, "above what was said");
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
        const part = page.locator(".conn", { has: page.locator("h3", { hasText: "指令沙箱" }) });
        const open = async (name: string, id: string) => {
          await page.goto(`${o.url}/app#set`); await page.waitForLoadState("networkidle");
          // Loaded again, a phone opens the view it was on by itself: this duty's, or the one before it, which is closed first.
          if (!(await page.locator(`[data-sandbox="${id}"]`).isVisible()) && await page.locator("#focus.open [data-sandbox]").isVisible()) await page.locator('#focus button[aria-label="關閉"]').click();
          if (!(await page.locator(`[data-sandbox="${id}"]`).isVisible())) await page.locator(`button.offrow[aria-label="管理 ${name}"]`).click();
          await page.locator(`[data-sandbox="${id}"]`).waitFor();
          await page.waitForLoadState("networkidle"); // what the view reads of the hub is in, and it is drawn for the last time
          await page.waitForTimeout(300);
        };
        /** Wholly inside the page's width, and as high as a finger needs when it is pressed. */
        const fits = async (l: any, press = false) => {
          await l.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
          const box = await l.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.width > 0 && (!press || box.height >= 44), JSON.stringify(box));
        };
        await open("市場", market.id);
        const turn = part.locator("[data-sandbox]"), hosts = part.locator("textarea"), save = part.locator("button", { hasText: /^儲存$/ });
        assert.deepEqual([await turn.getAttribute("role"), await turn.getAttribute("aria-checked"), await turn.isDisabled()], ["switch", "false", false], "off until the user turns it on");
        for (const l of [turn, save]) await fits(l, true);
        await fits(hosts);
        assert.equal(await save.isDisabled(), true, "nothing to save yet");
        const text = await part.innerText();
        assert.match(text, /只能寫進它自己的文件資料夾和職務資料夾，只能連下面列出的網域/);
        assert.match(text, /留空就是指令完全不能連網/);
        assert.equal(await part.locator("[data-sandbox-why]").count(), 0, "Claude Code: nothing in the way");
        for (const l of await part.locator(".note").all()) await fits(l);

        await turn.click();
        await page.locator('[data-sandbox][aria-checked="true"]').waitFor();
        assert.equal(post().sandbox, true);
        // A pattern is refused: said beside the field, in Chinese, in sight; nothing kept.
        await hosts.fill("ok.example.com\n*.example.com");
        // Pressed as a browser does that leaves the cursor in the box (Safari): the answer is shown all the same.
        await hosts.focus();
        await save.evaluate((el: HTMLElement) => el.click());
        const said = part.locator("[data-sandbox-said]");
        await said.waitFor();
        assert.match(await said.innerText(), /這不是一般的主機名稱：\*\.example\.com。不能有萬用字元、空白或控制字元/);
        await fits(said);
        const box = await said.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= height, `the refusal in sight (${JSON.stringify(box)})`);
        assert.equal(post().sandboxDomains, undefined);
        assert.equal(await hosts.inputValue(), "ok.example.com\n*.example.com", "what was typed is still there to mend");
        await hosts.fill("Finance.Example.com\n news.example.com ");
        await save.click();
        await page.waitForFunction(() => !document.querySelector("[data-sandbox-said]"));
        assert.deepEqual(post().sandboxDomains, ["finance.example.com", "news.example.com"]);

        // Loaded again: on, with its hosts.
        await open("市場", market.id);
        assert.equal(await turn.getAttribute("aria-checked"), "true");
        assert.equal(await hosts.inputValue(), "finance.example.com\nnews.example.com");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing slides sideways");

        // Another platform's duty: the switch cannot be turned on, and why is beside it.
        await open("信件", mail.id);
        assert.deepEqual([await turn.getAttribute("aria-checked"), await turn.isDisabled()], ["false", true]);
        const why = part.locator("[data-sandbox-why]");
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
        const open = async () => { await page.goto(`${o.url}/app${phone ? "#needs" : ""}`); await page.waitForLoadState("networkidle"); await page.locator("article.need:visible").first().waitFor(); };
        const card = (title: string) => page.locator("article.need:visible", { has: page.locator(".t", { hasText: title }) });
        /** In sight once brought to the middle: inside the page's width, and above the phone's tab bar. */
        const inSight = async (l: any) => {
          await l.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
          const box = await l.boundingBox(), bar = phone ? await page.locator("nav.tabbar").boundingBox() : null;
          assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= (bar ? bar.y : height), `${JSON.stringify(box)} above ${JSON.stringify(bar)}`);
        };
        const post = () => o.hub.offices.find((x) => x.id === "p1")!;
        await open();

        // No rule to offer: said on the card itself, folded text or not, with the box to write a rule in open.
        const none = card("市場 被擋：shell"), told = none.locator(".rule.no");
        assert.equal(await none.locator("button", { hasText: "看全部" }).count(), 1, "its text is still folded");
        assert.match(await told.innerText(), /這張不能直接放行[\s\S]*範圍太大（根目錄、家目錄或更上層[\s\S]*要讓它通過：在下面寫一條規則（例如 Read\(\/\/Users\/你\/資料夾\/\*\*\)[\s\S]*「不用問就能用」[\s\S]*按「忽略」/);
        await inSight(told);
        assert.equal(await none.locator("button", { hasText: /^(放行|allow)$/ }).count(), 0, "no button that could only be refused");
        const box = none.locator("textarea");
        assert.equal(await box.getAttribute("placeholder"), "寫一條規則，例如 Read(//資料夾/**)");
        await inSight(box);

        // What is no rule: why, in Chinese, on the card beside its buttons; it stays, and so does what was typed.
        await box.fill("Retry");
        await none.locator("button", { hasText: /^送出$/ }).click();
        const fail = none.locator(".fail");
        await fail.waitFor();
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。");
        await page.waitForTimeout(3500); // past a toast's 2.2 s and the page's next reading of the hub
        assert.equal(await fail.innerText(), "「Retry」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。", "still there");
        assert.equal(await none.locator("textarea").inputValue(), "Retry", "what was typed is still there to mend");
        await inSight(fail);
        assert.equal(await page.locator(".toast.show").count(), 0, "not said in a toast that goes away");
        assert.deepEqual(post().allow, ["WebSearch"], "nothing was allowed");
        // "allow" where there is none to allow: its own words, not the hub's English.
        await none.locator("textarea").fill("放行");
        await none.locator("button", { hasText: /^送出$/ }).click();
        await page.waitForFunction(() => [...document.querySelectorAll("article.need .fail")].some((f) => f.textContent!.startsWith("這張卡沒有可以直接放行的規則")));
        assert.equal(await fail.innerText(), "這張卡沒有可以直接放行的規則。請寫一條規則再送出，例如 Read(//Users/你/資料夾/**)。");
        assert.doesNotMatch(await none.innerText(), /no rule to allow|not a tool name/);
        assert.equal(await none.locator("textarea").inputValue(), "放行");

        // Rules that are not enough: the button is there, and the card says so.
        const short = card("市場 被擋：curl, jq");
        assert.match(await short.locator(".rule").innerText(), /Bash\(curl \*\)[\s\S]*Bash\(jq \*\)[\s\S]*只放行上面的還不夠：它的路徑裡有規則會當成萬用字元的符號/);

        // A folder to read: which one is said on the card, 放行 is a button, and pressed the card is gone for good.
        const read = card("市場 被擋：讀取 reports");
        assert.match(await read.locator(".rule").innerText(), /放行只開放它的指令讀取這個資料夾（不能寫入）：\s*\/Users\/u\/shared\/reports/);
        const allow = read.locator("button", { hasText: /^放行$/ });
        await inSight(allow);
        if (phone) assert.ok((await allow.boundingBox())!.height >= 44, "a finger high");
        await allow.click();
        await page.waitForFunction(() => ![...document.querySelectorAll("article.need .t")].some((x) => x.textContent!.includes("讀取 reports")));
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
