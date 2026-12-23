// What the browser tests (test/e2e-*.test.ts) share: a real hub in this process (fake agents, throwaway
// data, a port the system gives, so no two files meet and none is the office's 4800), the browser,
// signing in, opening the page, and how the page's parts are found.
//
// The browser is the office's own Playwright (data/tools/playwright of this install, found through
// git even from a worktree) driving Chrome, or its own Chromium.
//
// Environment:
//   ATRIUM_E2E_PAGE   the path of the page under test on the test hub (default /app). A page served
//                     at another path that keeps the same names is given the same tests unchanged;
//                     a path the hub does not serve fails every test that opens it.
//   ATRIUM_E2E=require, or CI set (not 0 or false): no Playwright on this computer is a failure.
//                     With neither, the tests are skipped and say how to make them run.
//   ATRIUM_PLAYWRIGHT a playwright-core folder to use instead; when set, it is the only place looked in.
import { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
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
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { git } from "../src/hub/git.ts";
import { tmp } from "./repo.ts";
import { MOVED, PARTS, TITLES } from "../src/hub/web/place.js";

/** The path of the page under test (ATRIUM_E2E_PAGE), /app unless said. */
export const PAGE = process.env.ATRIUM_E2E_PAGE || "/app";
/**
 * The pages a test of what both pages have is run on: the old page and the one written again in React,
 * each in its turn (or the one ATRIUM_E2E_PAGE names). Such a test is written `for (const PAGE of PAGES) test(...)`.
 */
export const PAGES = process.env.ATRIUM_E2E_PAGE ? [PAGE] : ["/app", "/app2"];
/**
 * Whether the page under test has these parts (tabs of src/hub/web/place.js, or "person": a person's
 * panel). The old page has them all. The new one has what it says is written again (MOVED): a test of
 * anything else is skipped there by name, "這一塊還沒搬到新畫面", and never passes without having looked.
 */
export function moved(t: TestContext, ...parts: string[]) {
  if (PAGE === "/app" || PAGE === "/app1") return true;
  const not = parts.filter((x) => !MOVED.includes(x));
  if (!not.length) return true;
  t.skip(`這一塊還沒搬到新畫面（${PAGE}）：${not.map((x) => TITLES[x] ?? PARTS[x] ?? (x === "person" ? "個人面板" : x)).join("、")}`);
  return false;
}

/** playwright-core of this install: the office's own copy, in the checkout this worktree belongs to; or ATRIUM_PLAYWRIGHT's, and then no other. */
function playwright(): any {
  const here = dirname(fileURLToPath(import.meta.url));
  const tries = [process.env.ATRIUM_PLAYWRIGHT];
  if (!process.env.ATRIUM_PLAYWRIGHT) {
    tries.push(join(here, "..", "data", "tools", "playwright", "node_modules", "playwright-core"));
    try {
      const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: here, encoding: "utf8" }).trim();
      tries.push(join(dirname(common), "data", "tools", "playwright", "node_modules", "playwright-core"));
    } catch {}
  }
  for (const p of tries) if (p && existsSync(join(p, "package.json"))) return createRequire(join(p, "package.json"))(resolve(p));
  return undefined;
}

export class Fake implements AgentAdapter {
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

/**
 * Claude Code's record of an employee's conversation, made up: the file the hub reads a person's whole
 * conversation from (src/hub/talk.ts), in the test hub's own home folder (never the user's ~/.claude).
 * `line()` makes one line as Claude Code writes it ("user" or "assistant", its content, and what else
 * the line says); `add()` puts lines at the end of the file, as a conversation going on does. `NOTE`:
 * how the office's notes around a worker's message begin, so that a message is told as the office's.
 */
export function record(hub: Hub, home: string, employeeId: string) {
  const session = hub.snapshot().employees.find((e) => e.id === employeeId)?.session;
  assert.ok(session, "the employee has a conversation (Claude Code's are known from their start)");
  const dir = join(home, ".claude", "projects", "-made-up"), path = join(dir, `${session}.jsonl`);
  mkdirSync(dir, { recursive: true });
  let n = 0;
  const started = Date.now() - 600_000;
  const line = (type: "user" | "assistant", content: unknown, more: object = {}) => `${JSON.stringify({ parentUuid: null, isSidechain: false, type, message: { role: type, content }, uuid: `line-${++n}`, timestamp: new Date(started + n * 1000).toISOString(), ...more })}\n`;
  return { path, line, add: (...lines: string[]) => appendFileSync(path, lines.join("")), NOTE: "You are Sora, an engineer in the Atrium office, running on Claude Code.\nColleagues:\n- Mio (Claude Code, manager)\nWork in /work/shop." };
}

/** A small MCP server for a connection: it says its tools after `listMs` (a restart is seen going), reads mail, could send it. */
export function mcpServer(dir: string, listMs: number): string {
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
export async function office(opts: { liveTerm?: boolean; noKai?: boolean; conns?: boolean; google?: boolean; desk?: boolean; stale?: { now: boolean }; refused?: boolean; gh?: (args: string[], cwd: string) => { ok: boolean; out: string; err: string }; verifyBranches?: boolean } = {}) {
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
  const hub = new Hub({ store, uploads, projectsRoot: projects, worktreeRoot: join(dir, "wt"), postsRoot: join(dir, "posts"), docsRoot: join(dir, "docs"), hubUrl: "http://x", officeScript: "/dev/null", claudeHome: join(dir, "home"), ...(opts.gh ? { gh: opts.gh } : {}), ...(opts.verifyBranches ? { verifyBranches: true } : {}), createAdapter: (p) => { const a = new Fake(p, menuAttach); adapters.push(a); return a; } });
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
    // A minute for the server to answer, not the few seconds it needs alone: with every test file running
    // at once, a program can wait some ten seconds before macOS lets it start. No test here waits this out.
    connections = new Connections({ store, file: () => ({}), kinds, callMs: 60_000 });
    await connections.add({ source: "kind:mail", name: "mail", everyone: true });
    await connections.add({ source: "kind:broken", name: "broken", everyone: true });
  }
  const server = createHubHttpServer({ hub, login, uploads, terminals, hosts, hubUrl: `http://127.0.0.1:${port}`, port, connections, callbacks: opts.google ? callbackUrls(port, undefined) : undefined, ...(opts.stale ? { isStale: () => opts.stale!.now } : {}) });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(url.slice(7));
  return { hub, shop, url, store, terminals, adapters, dir, connections, record: (employeeId: string) => record(hub, join(dir, "home"), employeeId), close: () => { terminals.closeAll(); connections?.close(); return new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }); } };
}

let sharedChrome: Promise<any> | undefined;
after(async () => { if (sharedChrome) await (await sharedChrome).close().catch(() => {}); });

/** Whether a computer without a browser fails the tests: asked for (ATRIUM_E2E=require), or a CI's run (CI set, not 0 or false). */
const mustRun = () => process.env.ATRIUM_E2E === "require" || !["", "0", "false"].includes((process.env.CI ?? "").toLowerCase());

/**
 * The browser every test of a file shares, or undefined once the test is skipped: there is no Playwright here
 * and nothing says the tests must run. Where they must (see mustRun), that is a failure, not a skip.
 */
export async function browser(t: TestContext) {
  const pw = playwright();
  if (!pw) {
    const where = process.env.ATRIUM_PLAYWRIGHT ? `ATRIUM_PLAYWRIGHT=${process.env.ATRIUM_PLAYWRIGHT}` : "data/tools/playwright";
    if (mustRun()) throw new Error(`找不到 Playwright（${where}），瀏覽器測試不能跑，而這裡要求一定要跑（ATRIUM_E2E=require 或 CI）。no Playwright for the browser tests: start the hub once (npm start installs it), or set ATRIUM_PLAYWRIGHT to a playwright-core folder`);
    t.skip(`這台電腦找不到 Playwright（${where}），瀏覽器測試沒有跑。要讓它真的跑：先用 npm start 啟動 hub 一次（它會把 Playwright 裝進 data/tools/playwright），或把 ATRIUM_PLAYWRIGHT 設成 playwright-core 的資料夾；加上 ATRIUM_E2E=require（或 CI=1）時，找不到就算失敗而不是跳過。`);
    return undefined;
  }
  sharedChrome ??= pw.chromium.launch({ channel: "chrome" }).catch(() => pw.chromium.launch());
  return await sharedChrome;
}

/** Signs the page's browser in to the test hub with the office's password. */
export async function signIn(page: any, o: { url: string }) {
  const r = await page.request.post(`${o.url}/api/login`, { headers: { origin: o.url }, data: { password: PASSWORD } });
  assert.equal(r.status(), 200, await r.text());
}

/**
 * Opens an address in the page, as page.goto does, and fails when the hub does not serve it: a page path
 * (ATRIUM_E2E_PAGE) that is not there is said at once, not found out by every wait running to its end.
 * (Going to another #part of the page already open asks the hub nothing, and has no answer to look at.)
 */
export async function go(page: any, url: string, opts?: object) {
  const r = await page.goto(url, opts);
  if (r && !r.ok()) throw new Error(`${new URL(url).pathname} 回了 ${r.status()}：測試 hub 沒有這個頁面（ATRIUM_E2E_PAGE=${PAGE}）`);
  return r;
}

// ---- waiting: for what is to happen, never for a length of time ----
/**
 * Until something of the hub's own (it runs in this process) is so. It is looked at every few
 * milliseconds, which is how the look is paced and not what is waited for; past `ms` it fails and says what.
 */
export async function until(so: () => unknown, what: string | (() => string), ms = 10_000) {
  const said = () => (typeof what === "string" ? what : what());
  for (const end = Date.now() + ms; ;) {
    const is = so();
    // A promise is always something: taken for "it is so", nothing would be waited for and nothing looked at.
    if (is && typeof (is as { then?: unknown }).then === "function") {
      (is as Promise<unknown>).catch(() => {});
      throw new Error(`${said()}: until() 的條件回了 Promise，會立刻被當成成立。要問瀏覽器的事（async 的條件）改用 soon()。 until() was given a condition that answers a promise: use soon() for what is asked of the browser`);
    }
    if (is) return;
    if (Date.now() > end) throw new Error(`${said()}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
/**
 * Until something of the page's is so: the condition asks the browser, so it is awaited each time it is
 * looked at (until() is for what the hub itself has, and asks nothing of the browser). Past `ms` it fails and says what.
 */
export async function soon(so: () => Promise<unknown>, what: string | (() => string), ms = 10_000) {
  for (const end = Date.now() + ms; !(await so());) {
    if (Date.now() > end) throw new Error(`${typeof what === "string" ? what : what()}: not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
/** The page has drawn what it has: two frames of its own. */
export const frames = (page: any) => page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
/**
 * The page has read the hub and drawn what it read: the mark at the top says LIVE (連線中… before). After
 * this, a thing that is not on the page is not there, rather than not drawn yet.
 */
export async function hasRead(page: any) {
  await page.getByText("LIVE", { exact: true }).first().waitFor({ state: "attached" });
  await frames(page);
}
/**
 * The page reads the hub again, once `poke` made the hub say something changed, and has drawn it: what is
 * looked at after this has been through one more reading and drawing of the page.
 */
export async function readsAgain(page: any, poke: () => unknown, part: "state" | "needs" | "reports" = "state") {
  // What is written down while waiting changes nothing of the wait: it is only said when the wait fails (see notRead).
  const began = Date.now(), seen: string[] = [], at = () => `+${Date.now() - began}`, path = (x: any) => { try { return new URL(x.url()).pathname; } catch { return String(x.url()); } }, ours = (x: any) => path(x).startsWith("/api/");
  const asked = (q: any) => { if (ours(q)) seen.push(`${at()} asked ${path(q)}`); }, answered = (r: any) => { if (ours(r)) seen.push(`${at()} ${r.status()} ${path(r)}`); };
  const lost = (q: any) => { if (ours(q)) seen.push(`${at()} failed ${path(q)} ${q.failure()?.errorText ?? ""}`); }, ended = (q: any) => { if (/^\/api\/(live|term\/)/.test(path(q))) seen.push(`${at()} ended ${path(q)}`); };
  // How long this process (the test and its hub are one) went without a turn: a long gap is the hub not answering anybody, not the page not asking.
  let last = Date.now(), gap = 0, poked = -1;
  const beat = setInterval(() => { const now = Date.now(); gap = Math.max(gap, now - last - 100); last = now; }, 100);
  page.on("request", asked); page.on("response", answered); page.on("requestfailed", lost); page.on("requestfinished", ended);
  try {
    const got = page.waitForResponse((r: any) => new URL(r.url()).pathname === `/api/${part}`);
    got.catch(() => {});
    await poke();
    poked = Date.now() - began;
    await (await got).finished();
    await frames(page);
  } catch (e) {
    if ((e as Error)?.name === "TimeoutError") (e as Error).message += await notRead(page, part, { began, seen, gap, poked });
    throw e;
  } finally { clearInterval(beat); page.off("request", asked); page.off("response", answered); page.off("requestfailed", lost); page.off("requestfinished", ended); }
}
/**
 * The hub's own answer to a request of the page that a test holds back to change (inside `route(...)`): `route.fetch()`, asked again
 * when the asking itself failed, three times at most. A request that is held back and then given no answer leaves the page waiting
 * for it for good, and it asks the hub nothing more: its next reading waits for this one. The asking fails when the hub closes a
 * line it kept open that stood idle (5 seconds) just as the request goes out on it, which happens when this process has had no turn
 * for a while (every test file running at once): a browser asks again by itself then, `route.fetch()` does not. Each failure is said
 * in the test's output. After the third the request is cut, so the page says it could not reach the hub, and the error is thrown.
 */
export async function answerOf(route: any) {
  for (let n = 1; ; n++) {
    try { return await route.fetch(); } catch (e) {
      console.log(`[e2e] route.fetch of ${new URL(route.request().url()).pathname} failed, try ${n}: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300)}`);
      if (n >= 3) { await route.abort().catch(() => {}); throw e; }
    }
  }
}
/**
 * What is added to the error when readsAgain waited in vain: whether the page was in sight and says LIVE, what it asked of the hub
 * meanwhile and what came of each, whether its lines (/api/live, a terminal's) ended, how long this process stood still, and how long
 * after the wait gave up the page did read (looked for for 40 seconds more: the page reads by itself every 30 while its line is live).
 */
async function notRead(page: any, part: string, w: { began: number; seen: string[]; gap: number; poked: number }): Promise<string> {
  const gaveUp = Date.now() - w.began;
  const now = await page.evaluate(() => ({ hidden: document.hidden, visibility: document.visibilityState, focus: document.hasFocus(), live: !!document.body?.innerText.includes("LIVE"), lines: (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((x) => /\/api\/(live|term\/)/.test(x.name)).map((x) => `${new URL(x.name).pathname} from ${Math.round(x.startTime)} to ${Math.round(x.responseEnd)} of ${Math.round(performance.now())}`) })).catch((x: unknown) => `the page could not be asked: ${String(x).slice(0, 200)}`);
  const later = await page.waitForResponse((r: any) => new URL(r.url()).pathname === `/api/${part}`, { timeout: 40_000 }).then(() => `${Date.now() - w.began - gaveUp} ms after the wait gave up`, () => "not in 40 s more either");
  return `\nreadsAgain: /api/${part} was not answered to the page in ${gaveUp} ms (what was to make the hub say so took ${w.poked} ms; -1: it had not come back).`
    + `\n  it was answered ${later}.\n  the page: ${JSON.stringify(now)}\n  this process stood still for ${w.gap} ms at most.\n  what the page asked of the hub: ${w.seen.join("; ") || "nothing"}`;
}
/**
 * Counts what the page asks of the hub, from now on (the streams it keeps open, /api/live and a terminal's,
 * are not questions). `answered()`: everything it asked has been answered and drawn, and it asked nothing
 * more while drawing: a view that reads several things and draws after each has come to rest.
 */
export function asks(page: any) {
  const open = new Set<any>();
  page.on("request", (q: any) => {
    if (q.resourceType() === "eventsource") return;
    // A new document: what the one before it still asked dies with it, answered or not.
    if (q.isNavigationRequest() && q.frame() === page.mainFrame()) open.clear();
    open.add(q);
  });
  for (const over of ["requestfinished", "requestfailed"]) page.on(over, (q: unknown) => open.delete(q));
  const still = () => `the page's questions answered (still open: ${[...open].map((q) => `${q.method()} ${new URL(q.url()).pathname}`).join(", ")})`;
  return {
    async answered() {
      do { await until(() => open.size === 0, still, 30_000); await frames(page); } while (open.size);
    },
  };
}
/**
 * The page's own clock is moved on by `ms`, and every timer of the page due in that time runs now (its 3 s
 * heartbeat, its clocks, a toast's end): nobody waits. For a page opened after `page.clock.install()`.
 */
export const passes = (page: any, ms: number) => page.clock.runFor(ms);
/**
 * Whatever the page asked of the hub before now has left the browser and been seen by the test: the page
 * asks one more thing and is answered. For "nothing was sent": a send from before would have been seen first.
 */
export const roundTrip = (page: any) => page.evaluate(() => fetch("/api/state", { cache: "no-store" }).then((r) => r.status));

// ---- how the page is found ----
// By what a person, or a screen reader, is told: a part's name (aria-label), a heading, a button's words,
// the text itself. Never by how the page is written (its classes and ids), so that a page written another
// way that keeps these names passes the same tests. Where nothing of the kind names a thing, the selector
// that is left says why beside it.
/** The bar at the side (wide) and the tabs at the bottom (a phone): each is on the page at every width, one of them hidden. */
export const sideBar = (page: any) => page.getByRole("navigation", { name: "主選單", includeHidden: true });
export const tabBar = (page: any) => page.getByRole("navigation", { name: "分頁", includeHidden: true });
/** The three columns: the floor (a tab's own view), what is opened (wide: the middle; narrower: a sheet), and what waits on the user. */
export const floorOf = (page: any) => page.getByRole("region", { name: "主欄" });
export const focusOf = (page: any) => page.getByRole("region", { name: "詳情", includeHidden: true });
export const rightOf = (page: any) => page.getByRole("complementary", { name: /^(待辦|等你的事)$/, includeHidden: true });
/** The list of the reports on the new page (reports.js), inside `l` (a column): there once the reports are written again, with reports in it or the line that says there are none. */
export const reportsOf = (l: any) => l.locator(".reports");
/** The cards of 待辦 that can be seen: a card is an article, named by its title. */
export const needCards = (page: any) => page.getByRole("article").filter({ visible: true });
/** One row of 設定, by its label. */
export const setRow = (page: any, name: string | RegExp) => page.getByRole("group", { name, exact: true });
/**
 * How a line that says what came of a press went: well ("ok") or not ("bad"). The page says it by the line's
 * colour alone (no word and no role tells the two apart), so this reads the class that colours it.
 */
export const toneOf = (l: any) => l.evaluate((e: Element) => (e.classList.contains("bad") ? "bad" : e.classList.contains("ok") ? "ok" : ""));
/**
 * On the page written again a person's panel opens at their terminal, live, where the screen is not a phone's ("person" in MOVED):
 * 對話, in the row under the panel's head, is their conversation. A test of the conversation presses it once the person is pressed
 * (on a phone it is the view already, and pressing it changes nothing). Without "person", and on the old page, there is no such row
 * and nothing is pressed.
 */
export async function toTalk(page: any) {
  if (!MOVED.includes("person") || !new URL(page.url()).pathname.startsWith("/app2")) return;
  await focusOf(page).getByRole("group", { name: "檢視" }).getByRole("button", { name: "對話", exact: true }).click();
}
/**
 * A terminal the office can show for every agent it has so far (a shell that says back what it gets). The agents of these tests
 * have none as they are made, and the office answers 404 to a page that asks for one, which the browser writes down as an error
 * of the page: a test that opens a person's panel where it is wide, and lets no error by, gives them one first.
 */
export function withTerminals(o: { adapters: Fake[] }) {
  for (const a of o.adapters) a.attach = () => ({ argv: ["/bin/sh", "-c", "exec cat"], env: {} });
}
/** Nothing wider than the screen. */
export const noSideways = (page: any) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
