import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { SIGN_IN as HUB_SIGN_IN, agyAccount, checkAccount, claudeAccount, codexAccount } from "../src/hub/accounts.ts";
import { codexLimits } from "../src/adapters/codex.ts";
import { claudeLimit } from "../src/adapters/claude.ts";
import { demoAccount } from "../src/adapters/demo.ts";
import type { Account, AgentAdapter, AgentEvent, Limit, Platform } from "../src/core/types.ts";
// @ts-ignore: plain browser module, shared with the UI
import { SIGN_IN, current, explain, light, summary, windowName } from "../src/ui/accounts.js";
import { tmp } from "./repo.ts";

// ---- what the CLIs answer (shapes recorded from the real ones, personal fields made up) ----

const CLAUDE_IN = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: "someone@example.com", orgId: "org-123", orgName: "Someone's Organization", subscriptionType: "max", planTier: "max_20x", loginExpiresAt: 1794000000000 });
const CLAUDE_OUT = JSON.stringify({ loggedIn: false, authMethod: "none", apiProvider: "firstParty" });
const CODEX_READ = { account: { type: "chatgpt", email: "someone@example.com", planType: "plus", workspaceName: null }, requiresOpenaiAuth: true };
const CODEX_LIMITS = { rateLimits: { limitId: "codex", primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1794000000 }, secondary: { usedPercent: 2, windowDurationMins: 10080, resetsAt: 1794500000 }, credits: { hasCredits: false, unlimited: false, balance: "0" }, planType: "plus", rateLimitReachedType: null } };

test("claude auth status: signed in with the plan, signed out, and nothing personal kept", () => {
  const a = claudeAccount(CLAUDE_IN);
  assert.deepEqual(a, { state: "in", plan: "Claude Max", limits: [] });
  assert.doesNotMatch(JSON.stringify(a), /example\.com|org-123|Organization/);
  assert.deepEqual(claudeAccount(CLAUDE_OUT), { state: "out", limits: [] });
  // signed in without a subscription: the way it is signed in is the plan
  assert.equal(claudeAccount(JSON.stringify({ loggedIn: true, authMethod: "api_key" })).plan, "api_key");
});

test("claude auth status that is not the expected JSON is 'unknown', never a guess", () => {
  assert.deepEqual(claudeAccount("error: unknown command 'auth'\n"), { state: "unknown", detail: "error: unknown command 'auth'", limits: [] });
  assert.equal(claudeAccount("").state, "unknown");
  assert.equal(claudeAccount("{}").state, "unknown");
  assert.equal(claudeAccount('{"loggedIn":"yes"}').state, "unknown");
});

test("codex account/read: ChatGPT plan with both windows, signed out, API key, own provider", () => {
  const a = codexAccount(CODEX_READ, CODEX_LIMITS);
  assert.equal(a.state, "in");
  assert.equal(a.plan, "ChatGPT Plus");
  assert.deepEqual(a.limits, [
    { windowMins: 300, usedPercent: 0, state: "ok", resetsAt: 1794000000000 },
    { windowMins: 10080, usedPercent: 2, state: "ok", resetsAt: 1794500000000 },
  ]);
  assert.doesNotMatch(JSON.stringify(a), /example\.com/);
  assert.deepEqual(codexAccount({ account: null, requiresOpenaiAuth: true }), { state: "out", limits: [] });
  assert.deepEqual(codexAccount({ account: { type: "apiKey" }, requiresOpenaiAuth: true }), { state: "in", plan: "API key", limits: [] });
  assert.deepEqual(codexAccount({ account: null, requiresOpenaiAuth: false }), { state: "in", plan: "no sign-in needed", limits: [] });
  assert.equal(codexAccount(undefined).state, "out");
});

test("codex windows: warning from 80 percent, reached at 100, seconds become milliseconds", () => {
  const states = (primary: number, secondary: number) => codexLimits({ primary: { usedPercent: primary, windowDurationMins: 300 }, secondary: { usedPercent: secondary, windowDurationMins: 10080 } }).map((l) => l.state);
  assert.deepEqual(states(79.9, 80), ["ok", "warning"]);
  assert.deepEqual(states(99, 100), ["warning", "reached"]);
  assert.deepEqual(codexLimits({ primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 10 }, secondary: null }), [{ windowMins: 300, usedPercent: 5, state: "ok", resetsAt: 10_000 }]);
  // a window without a number says nothing
  assert.deepEqual(codexLimits({ primary: { windowDurationMins: 300 } }), []);
  assert.deepEqual(codexLimits(undefined), []);
});

test("claude rate_limit_event: the window, its state and when it starts over", () => {
  assert.deepEqual(claudeLimit({ status: "allowed", resetsAt: 1794000000, rateLimitType: "five_hour", overageStatus: "rejected" }), { windowMins: 300, state: "ok", resetsAt: 1794000000000 });
  assert.deepEqual(claudeLimit({ status: "allowed_warning", rateLimitType: "seven_day" }), { windowMins: 10080, state: "warning", resetsAt: undefined });
  assert.deepEqual(claudeLimit({ status: "rejected", rateLimitType: "seven_day_opus", resetsAt: 5 }), { windowMins: 10080, label: "opus", state: "reached", resetsAt: 5000 });
  assert.deepEqual(claudeLimit({ status: "allowed", rateLimitType: "overage" }), { label: "overage", state: "ok", resetsAt: undefined });
  // a status the adapter does not know is not turned into a state
  assert.equal(claudeLimit({ status: "throttled", rateLimitType: "five_hour" }), undefined);
  assert.equal(claudeLimit(undefined), undefined);
});

test("agy models: listed is signed in, the sign-in message is signed out, anything else unknown", () => {
  assert.deepEqual(agyAccount(0, "gemini-4-argon\ngemini-3.8-flash\n"), { state: "in", limits: [] });
  assert.deepEqual(agyAccount(1, "Error: Please sign in to view available models. Launch the CLI without arguments to sign in.\n"), { state: "out", limits: [] });
  assert.deepEqual(agyAccount(2, "warming up\nError: network unreachable\n"), { state: "unknown", detail: "Error: network unreachable", limits: [] });
  assert.deepEqual(agyAccount(null, ""), { state: "unknown", detail: "agy models exited with null", limits: [] });
});

// ---- checkAccount against stand-in CLIs ----------------------------------------------------

/** An executable script standing in for a vendor's CLI; OPENPLAN_<NAME>_BIN points the hub at it. */
function fakeCli(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!${process.execPath}\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A stand-in `codex app-server`: answers from `answers`, and notes each method it was asked in a file. */
const fakeCodex = (dir: string, name: string, answers: Record<string, unknown>, asked: string) => fakeCli(dir, name, `
const fs = require("node:fs");
const answers = ${JSON.stringify(answers)};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  fs.appendFileSync(${JSON.stringify(asked)}, m.method + "\\n");
  const a = answers[m.method];
  process.stdout.write(JSON.stringify(a === undefined ? { id: m.id, error: { code: -32600, message: "codex account authentication required to read rate limits" } } : { id: m.id, result: a }) + "\\n");
});`);

async function withBins<T>(bins: Partial<Record<"CLAUDE" | "CODEX" | "AGY", string>>, fn: () => Promise<T>): Promise<T> {
  const keys = Object.keys(bins).map((k) => `OPENPLAN_${k}_BIN`);
  const before = keys.map((k) => process.env[k]);
  Object.entries(bins).forEach(([k, v]) => (process.env[`OPENPLAN_${k}_BIN`] = v));
  try { return await fn(); } finally {
    keys.forEach((k, i) => (before[i] === undefined ? delete process.env[k] : (process.env[k] = before[i])));
  }
}

test("checkAccount asks each CLI and reports what it said", async () => {
  const dir = tmp("openplan-cli-");
  const asked = join(dir, "asked.txt");
  const bins = {
    CLAUDE: fakeCli(dir, "claude", `if (process.argv.slice(2).join(" ") !== "auth status") process.exit(64); console.log(${JSON.stringify(CLAUDE_IN)});`),
    AGY: fakeCli(dir, "agy", `if (process.argv[2] !== "models") process.exit(64); console.log("gemini-4-argon");`),
    CODEX: fakeCodex(dir, "codex", { initialize: {}, "account/read": CODEX_READ, "account/rateLimits/read": CODEX_LIMITS }, asked),
  };
  const before = Date.now();
  const [claude, codex, agy] = await withBins(bins, () => Promise.all((["claude", "codex", "agy"] as Platform[]).map(checkAccount)));
  assert.deepEqual({ ...claude, checkedAt: 0 }, { platform: "claude", checkedAt: 0, state: "in", plan: "Claude Max", limits: [] });
  assert.deepEqual({ ...agy, checkedAt: 0 }, { platform: "agy", checkedAt: 0, state: "in", limits: [] });
  assert.equal(codex.plan, "ChatGPT Plus");
  assert.deepEqual(codex.limits.map((l) => [l.windowMins, l.usedPercent]), [[300, 0], [10080, 2]]);
  assert.ok(codex.checkedAt >= before && codex.checkedAt <= Date.now());
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n"), ["initialize", "account/read", "account/rateLimits/read"]);
});

test("checkAccount: signed-out CLIs are 'out', and a signed-out Codex is not asked for limits", async () => {
  const dir = tmp("openplan-cli-");
  const asked = join(dir, "asked.txt");
  const bins = {
    CLAUDE: fakeCli(dir, "claude", `console.log(${JSON.stringify(CLAUDE_OUT)}); process.exit(1);`),
    AGY: fakeCli(dir, "agy", `console.error("Error: Please sign in to view available models. Launch the CLI without arguments to sign in."); process.exit(1);`),
    CODEX: fakeCodex(dir, "codex", { initialize: {}, "account/read": { account: null, requiresOpenaiAuth: true } }, asked),
  };
  const accounts = await withBins(bins, () => Promise.all((["claude", "codex", "agy"] as Platform[]).map(checkAccount)));
  assert.deepEqual(accounts.map((a) => a.state), ["out", "out", "out"]);
  assert.deepEqual(readFileSync(asked, "utf8").trim().split("\n"), ["initialize", "account/read"]);
});

test("checkAccount: an account whose limits cannot be read is still signed in", async () => {
  const dir = tmp("openplan-cli-");
  // no answer for account/rateLimits/read: the stand-in refuses it, as Codex does for an API key
  const CODEX = fakeCodex(dir, "codex", { initialize: {}, "account/read": { account: { type: "apiKey" }, requiresOpenaiAuth: true } }, join(dir, "asked.txt"));
  const a = await withBins({ CODEX }, () => checkAccount("codex"));
  assert.deepEqual({ ...a, checkedAt: 0 }, { platform: "codex", checkedAt: 0, state: "in", plan: "API key", limits: [] });
});

test("checkAccount: a CLI that is not installed is 'missing'; one that breaks is 'unknown' with what it said", async () => {
  const dir = tmp("openplan-cli-");
  const nowhere = join(dir, "not-installed");
  const missing = await withBins({ CLAUDE: nowhere, CODEX: nowhere, AGY: nowhere }, () => Promise.all((["claude", "codex", "agy"] as Platform[]).map(checkAccount)));
  assert.deepEqual(missing.map((a) => a.state), ["missing", "missing", "missing"]);

  const broken = {
    CLAUDE: fakeCli(dir, "claude", `console.log("error: unknown command 'auth'"); process.exit(1);`),
    AGY: fakeCli(dir, "agy", `console.error("Error: network unreachable"); process.exit(2);`),
    CODEX: fakeCli(dir, "codex", `process.exit(3);`),
  };
  const [claude, codex, agy] = await withBins(broken, () => Promise.all((["claude", "codex", "agy"] as Platform[]).map(checkAccount)));
  assert.deepEqual([claude.state, claude.detail], ["unknown", "error: unknown command 'auth'"]);
  assert.deepEqual([agy.state, agy.detail], ["unknown", "Error: network unreachable"]);
  assert.equal(codex.state, "unknown");
  assert.match(codex.detail ?? "", /exited/);
});

// ---- the hub -------------------------------------------------------------------------------

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() {}
  async interrupt() {}
  answer() {}
  async stop() {}
}

function makeHub(checkAccount?: (p: Platform) => Promise<Account>, opts: { projectsRoot?: string; maxWorkers?: number } = {}) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({ ...opts, store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", checkAccount, createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.on((e) => events.push(e));
  const accountEvents = () => events.flatMap((e) => (e.type === "account" ? [e.account] : []));
  return { hub, adapters, events, accountEvents };
}
const project = () => { const dir = join(tmp("openplan-acct-"), "proj"); mkdirSync(dir); return dir; };
const signedIn = (platform: Platform, more: Partial<Account> = {}): Account => ({ platform, state: "in", limits: [], checkedAt: 1000, ...more });
const FIVE_H: Limit = { windowMins: 300, state: "ok", resetsAt: 9_000_000_000_000 };

test("refreshAccounts stores what the checks say, tells the UI and puts it in the snapshot", async () => {
  const { hub, accountEvents } = makeHub(async (p) => signedIn(p, p === "codex" ? { plan: "ChatGPT Plus", limits: [{ windowMins: 300, usedPercent: 37, state: "ok" }] } : {}));
  assert.deepEqual(hub.snapshot().accounts, []);
  const accounts = await hub.refreshAccounts();
  assert.deepEqual(accounts.map((a) => a.platform), ["claude", "codex", "agy"]);
  assert.deepEqual(hub.snapshot().accounts, accounts);
  assert.equal(accountEvents().length, 3);
  const codex = accounts[1];
  assert.equal(codex.limitsAt, codex.checkedAt, "limits that came with the check are as old as the check");
  assert.equal(accounts[0].limitsAt, undefined);
  // one platform alone
  await hub.refreshAccounts(["agy"]);
  assert.deepEqual(accountEvents().map((a) => a.platform), ["claude", "codex", "agy", "agy"]);
});

test("a check that throws leaves the account 'unknown' with the reason", async () => {
  const { hub } = makeHub(async (p) => { if (p === "agy") throw new Error("boom"); return signedIn(p); });
  const accounts = await hub.refreshAccounts();
  assert.deepEqual(accounts.map((a) => a.state), ["in", "in", "unknown"]);
  assert.equal(accounts[2].detail, "boom");
});

test("a refresh asked for while one is running waits for that one", async () => {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { hub } = makeHub(async (p) => { calls++; await gate; return signedIn(p); });
  const first = hub.refreshAccounts(["codex"]);
  const second = hub.refreshAccounts(["codex"]);
  release();
  assert.deepEqual((await first).map((a) => a.state), ["in"]);
  assert.deepEqual((await second).map((a) => a.state), ["in"]);
  assert.equal(calls, 1);
  await hub.refreshAccounts(["codex"]);
  assert.equal(calls, 2, "once it is over, the next refresh asks again");
});

test("without a check the hub knows no accounts and ignores what agents say about limits", async () => {
  const { hub, adapters, accountEvents } = makeHub();
  assert.deepEqual(await hub.refreshAccounts(), []);
  await hub.hire({ platform: "claude", cwd: project() });
  adapters[0].events.emit({ type: "limits", limits: [FIVE_H] });
  assert.deepEqual(hub.snapshot().accounts, []);
  assert.deepEqual(accountEvents(), []);
});

test("limits a running agent hears replace what was known of those windows, and only those", async () => {
  const week: Limit = { windowMins: 10080, usedPercent: 86, state: "warning" };
  const { hub, adapters, accountEvents } = makeHub(async (p) => signedIn(p, p === "codex" ? { limits: [{ windowMins: 300, usedPercent: 10, state: "ok" }, week] } : {}));
  await hub.refreshAccounts();
  await hub.hire({ platform: "codex", cwd: project() });
  const seen = accountEvents().length;
  adapters[0].events.emit({ type: "limits", limits: [{ windowMins: 300, usedPercent: 100, state: "reached" }] });
  const codex = hub.snapshot().accounts.find((a) => a.platform === "codex")!;
  assert.deepEqual(codex.limits, [{ windowMins: 300, usedPercent: 100, state: "reached" }, week]);
  assert.ok(codex.limitsAt! > codex.checkedAt);
  assert.equal(accountEvents().length, seen + 1);
  // the same again changes nothing and is not announced
  adapters[0].events.emit({ type: "limits", limits: [{ windowMins: 300, usedPercent: 100, state: "reached" }] });
  assert.equal(accountEvents().length, seen + 1);
  // another vendor's account is untouched
  assert.deepEqual(hub.snapshot().accounts.find((a) => a.platform === "claude")!.limits, []);
});

test("a check that cannot ask about limits keeps what an agent heard, until the account is signed out", async () => {
  let state: Account["state"] = "in";
  const { hub, adapters } = makeHub(async (p) => signedIn(p, { state, checkedAt: Date.now() }));
  await hub.refreshAccounts();
  await hub.hire({ platform: "claude", cwd: project() });
  adapters[0].events.emit({ type: "limits", limits: [FIVE_H] });
  const heardAt = hub.snapshot().accounts[0].limitsAt;
  const [again] = await hub.refreshAccounts(["claude"]);
  assert.deepEqual(again.limits, [FIVE_H]);
  assert.equal(again.limitsAt, heardAt);
  state = "out";
  const [out] = await hub.refreshAccounts(["claude"]);
  assert.deepEqual([out.state, out.limits, out.limitsAt], ["out", [], undefined]);
});

test("an agent that is being answered is signed in, whatever the last check said", async () => {
  const { hub, adapters } = makeHub(async (p) => signedIn(p, { state: "unknown", detail: "claude auth status did not answer in 20s" }));
  await hub.refreshAccounts();
  await hub.hire({ platform: "claude", cwd: project() });
  adapters[0].events.emit({ type: "limits", limits: [FIVE_H] });
  const claude = hub.snapshot().accounts[0];
  assert.deepEqual([claude.state, claude.detail, claude.limits], ["in", undefined, [FIVE_H]]);
});

// ---- hiring goes by the account ------------------------------------------------------------

test("hiring on a signed-out or missing CLI is refused with what to do, and nobody is hired", async () => {
  const states: Partial<Record<Platform, Account["state"]>> = { codex: "out", agy: "missing" };
  const { hub, adapters } = makeHub(async (p) => signedIn(p, { state: states[p] ?? "in" }));
  await hub.refreshAccounts();
  const cwd = project();
  await assert.rejects(hub.hire({ platform: "codex", cwd }), /Codex is not signed in on this machine\. Sign in from a terminal \(codex login\), then hire again\./);
  await assert.rejects(hub.hire({ platform: "agy", cwd }), /The agy command was not found/);
  await assert.rejects(hub.hire({ platform: "codex", cwd, role: "manager" }), /not signed in/);
  assert.deepEqual([hub.snapshot().employees.length, adapters.length], [0, 0]);
  assert.equal((await hub.hire({ platform: "claude", cwd })).status, "idle");
});

test("before refusing, the hub asks the CLI again: signing in is enough, no button to press", async () => {
  let state: Account["state"] = "out", calls = 0;
  const { hub } = makeHub(async (p) => { calls++; return signedIn(p, { state }); });
  await hub.refreshAccounts(["codex"]);
  state = "in"; // the user ran `codex login` in a terminal
  assert.equal((await hub.hire({ platform: "codex", cwd: project() })).platform, "codex");
  assert.equal(calls, 2);
  // signed in as last checked: hired without asking again
  await hub.hire({ platform: "codex", cwd: project() });
  assert.equal(calls, 2);
});

test("a hire before the first check waits for it; a check that failed holds nobody back", async () => {
  let calls = 0;
  const first = makeHub(async (p) => { calls++; return signedIn(p, { state: "out" }); });
  await assert.rejects(first.hub.hire({ platform: "claude", cwd: project() }), /not signed in/);
  assert.equal(calls, 1, "that answer is fresh: it is not asked for twice");
  const doubt = makeHub(async (p) => signedIn(p, { state: "unknown", detail: "codex app-server did not answer in 20s" }));
  assert.equal((await doubt.hub.hire({ platform: "codex", cwd: project() })).status, "idle");
});

/** A projects root with one project in it, and a hub whose Codex account has used up `limit`. */
function quotaOffice(limit: Limit, others: Partial<Record<Platform, Partial<Account>>> = {}) {
  const root = tmp("openplan-acct-root-");
  mkdirSync(join(root, "shop"));
  const office = makeHub(async (p) => signedIn(p, p === "codex" ? { limits: [limit] } : others[p] ?? {}), { projectsRoot: root });
  return { ...office, root };
}

test("the manager is kept off an account whose window is used up and told where it can hire", async () => {
  const until = Date.now() + 3_600_000;
  const { hub } = quotaOffice({ windowMins: 300, usedPercent: 100, state: "reached", resetsAt: until });
  await hub.refreshAccounts();
  const boss = await hub.hire({ platform: "claude", role: "manager" });
  const said = await hub.hireWorker(boss.id, "codex", "shop", "Otto");
  assert.match(said, /^Cannot hire on Codex: Codex's account has used up the five-hour limit, which starts over \S+.*\. Hire on another platform instead: claude \(Claude Code\) or agy \(Antigravity\)\.$/);
  assert.equal(hub.snapshot().employees.length, 1);
  assert.match(await hub.hireWorker(boss.id, "agy", "shop", "Otto"), /^Hired Otto \(Antigravity\)/);
  // the user knows their own account (credits, a reset they bought): their hire is not held back by a window
  assert.equal((await hub.hire({ platform: "codex", cwd: "shop" })).platform, "codex");
});

test("the refusal names only platforms that can work, and says so when none can", async () => {
  const { hub } = quotaOffice({ windowMins: 10080, label: "opus", usedPercent: 100, state: "reached" }, { agy: { state: "out" } });
  await hub.refreshAccounts();
  const boss = await hub.hire({ platform: "claude", role: "manager" });
  const said = await hub.hireWorker(boss.id, "codex", "shop");
  assert.match(said, /used up the weekly opus limit\. Hire on another platform instead: claude \(Claude Code\)\.$/);
  assert.match(await hub.hireWorker(boss.id, "agy", "shop"), /^Cannot hire on Antigravity: Antigravity is not signed in.*\(agy\).*Hire on another platform instead: claude \(Claude Code\)\.$/);

  const alone = quotaOffice({ windowMins: 300, state: "reached" }, { agy: { state: "missing" }, claude: { limits: [{ windowMins: 300, state: "reached" }] } });
  await alone.hub.refreshAccounts();
  const lead = await alone.hub.hire({ platform: "claude", role: "manager" });
  assert.match(await alone.hub.hireWorker(lead.id, "codex", "shop"), /No other platform can take work now either: tell the user with ask_user\.$/);
});

test("a window that has started over, or is only nearly used up, holds nobody back", async () => {
  const over = quotaOffice({ windowMins: 300, usedPercent: 100, state: "reached", resetsAt: Date.now() - 1000 });
  await over.hub.refreshAccounts();
  const boss = await over.hub.hire({ platform: "claude", role: "manager" });
  assert.match(await over.hub.hireWorker(boss.id, "codex", "shop"), /^Hired /);
  const low = quotaOffice({ windowMins: 10080, usedPercent: 86, state: "warning" });
  await low.hub.refreshAccounts();
  const lead = await low.hub.hire({ platform: "claude", role: "manager" });
  assert.match(await low.hub.hireWorker(lead.id, "codex", "shop"), /^Hired /);
});

test("asking the account first does not let two hires at once slip past the office's size", async () => {
  const root = tmp("openplan-acct-root-");
  mkdirSync(join(root, "shop")); mkdirSync(join(root, "blog"));
  const { hub } = makeHub(async (p) => { await new Promise((r) => setTimeout(r, 5)); return signedIn(p); }, { projectsRoot: root, maxWorkers: 1 });
  const boss = await hub.hire({ platform: "claude", role: "manager" });
  const said = await Promise.all([hub.hireWorker(boss.id, "codex", "shop"), hub.hireWorker(boss.id, "agy", "blog")]);
  assert.deepEqual(said.map((s) => /^Hired /.test(s)).sort(), [false, true]);
  assert.match(said.find((s) => !/^Hired /.test(s))!, /The office is full/);
  // and two managers at once are still one
  const two = makeHub(async (p) => { await new Promise((r) => setTimeout(r, 5)); return signedIn(p); }, { projectsRoot: root });
  const res = await Promise.allSettled([two.hub.hire({ platform: "claude", role: "manager" }), two.hub.hire({ platform: "codex", role: "manager" })]);
  assert.deepEqual(res.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
});

test("the hub and the UI name the same sign-in commands", () => {
  assert.deepEqual(HUB_SIGN_IN, SIGN_IN);
});

// ---- how the UI words it -------------------------------------------------------------------

const NOW = Date.parse("2026-11-13T10:00:00");
const acct = (more: Partial<Account> = {}): Account => ({ platform: "codex", state: "in", limits: [], checkedAt: NOW, ...more });

test("the light: green signed in, amber nearly used up, red signed out or used up, off when unknown", () => {
  assert.equal(light(undefined, NOW), "off");
  assert.equal(light(acct({ state: "missing" }), NOW), "off");
  assert.equal(light(acct({ state: "unknown" }), NOW), "off");
  assert.equal(light(acct({ state: "out" }), NOW), "stop");
  assert.equal(light(acct(), NOW), "ok");
  assert.equal(light(acct({ limits: [{ windowMins: 300, state: "ok" }, { windowMins: 10080, state: "warning" }] }), NOW), "low");
  assert.equal(light(acct({ limits: [{ windowMins: 300, state: "reached" }, { windowMins: 10080, state: "warning" }] }), NOW), "stop");
});

test("a limit whose window has started over no longer counts", () => {
  const a = acct({ limits: [{ windowMins: 300, usedPercent: 100, state: "reached", resetsAt: NOW - 1 }, { windowMins: 10080, usedPercent: 12, state: "ok", resetsAt: NOW + 1 }] });
  assert.deepEqual(current(a, NOW).map((l: Limit) => l.windowMins), [10080]);
  assert.equal(light(a, NOW), "ok");
  assert.equal(summary(a, NOW), "week 12% used");
  assert.equal(light(a, NOW - 2), "stop");
});

test("the few words next to the light", () => {
  assert.equal(summary(undefined, NOW), "checking…");
  assert.equal(summary(acct({ state: "out" }), NOW), "signed out");
  assert.equal(summary(acct({ state: "missing" }), NOW), "not installed");
  assert.equal(summary(acct({ state: "unknown" }), NOW), "could not check");
  assert.equal(summary(acct(), NOW), "signed in");
  assert.equal(summary(acct({ plan: "ChatGPT Plus", limits: [{ windowMins: 300, usedPercent: 36.6, state: "ok" }, { windowMins: 10080, usedPercent: 86, state: "warning" }] }), NOW), "ChatGPT Plus · 5h 37% · week 86% used");
  // a vendor that gives a state but no number
  assert.equal(summary(acct({ platform: "claude", plan: "Claude Max", limits: [{ windowMins: 300, state: "ok" }] }), NOW), "Claude Max · 5h ok");
  assert.equal(summary(acct({ platform: "claude", limits: [{ windowMins: 10080, label: "opus", state: "reached" }] }), NOW), "week opus used up");
  assert.equal(summary(acct({ platform: "claude", limits: [{ windowMins: 300, state: "warning" }] }), NOW), "5h nearly used up");
});

test("a window is named by its length and the vendor's own name for it", () => {
  assert.deepEqual([300, 10080, 4320, 90, undefined].map((windowMins) => windowName({ windowMins })), ["5h", "week", "3d", "90min", "limit"]);
  assert.equal(windowName({ windowMins: 10080, label: "opus" }), "week opus");
  assert.equal(windowName({ label: "overage" }), "overage");
});

test("the tooltip says what to do when signed out or not installed, and never signs in itself", () => {
  const out = explain(acct({ state: "out" }), "Codex", NOW);
  assert.match(out, /not signed in on this machine/);
  assert.ok(out.includes(`  ${SIGN_IN.codex}\n`));
  assert.match(out, /does not sign in for you/);
  assert.deepEqual(SIGN_IN, { claude: "claude auth login", codex: "codex login", agy: "agy" });
  assert.match(explain(acct({ platform: "agy", state: "missing" }), "Antigravity", NOW), /agy command was not found.*OPENPLAN_AGY_BIN/);
  assert.match(explain(acct({ state: "unknown", detail: "codex app-server did not answer in 20s" }), "Codex", NOW), /Could not tell whether Codex is signed in: codex app-server did not answer in 20s\./);
  assert.match(explain(undefined, "Codex", NOW), /Asking the Codex CLI/);
});

test("the tooltip lists each window, when it starts over, and why a vendor shows none", () => {
  const text = explain(acct({ plan: "ChatGPT Plus", limitsAt: NOW, limits: [
    { windowMins: 300, usedPercent: 100, state: "reached", resetsAt: NOW + 3_600_000 },
    { windowMins: 10080, usedPercent: 86, state: "warning", resetsAt: NOW + 3 * 86_400_000 },
  ] }), "Codex", NOW).split("\n");
  assert.equal(text[0], "Codex is signed in (ChatGPT Plus).");
  assert.match(text[1], /^5h window: 100% used, starts over \S+.* \(no more work on this account until then\)$/);
  assert.match(text[2], /^week window: 86% used, starts over \S+/);
  assert.doesNotMatch(text[2], /no more work/);
  assert.match(text[3], /^Limits as of .*Checked /);

  assert.match(explain(acct({ platform: "claude", plan: "Claude Max" }), "Claude Code", NOW), /only while one of its agents is working/);
  assert.match(explain(acct({ platform: "agy" }), "Antigravity", NOW), /does not say how much of its limits is used/);
  assert.match(explain(acct(), "Codex", NOW), /No usage limits reported/);
  assert.match(explain(acct({ platform: "claude", limits: [{ windowMins: 300, state: "ok" }] }), "Claude Code", NOW), /5h window: within the limit/);
});

test("the demo accounts are signed in, one of them with a window nearly used up", async () => {
  const accounts = await Promise.all((["claude", "codex", "agy"] as Platform[]).map(demoAccount));
  assert.deepEqual(accounts.map((a) => a.state), ["in", "in", "in"]);
  assert.deepEqual(accounts.map((a) => light(a)), ["ok", "low", "ok"]);
});
