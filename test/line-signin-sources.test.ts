// "我點了 line 的重新登入後，我的 line 不會有任何反應" (2026-12-07). Signing in to LINE stays with
// the Mac that runs Atrium; from anywhere else the hub refuses it (403) and says why and where to
// go, and logs it. On that Mac, whatever Yomi does (fails, crashes) is said on the page and in
// the hub's log, its last line once. Yomi here is a stand-in: no LINE account is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, type OwnAddress } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, kinds, type Kind, type SignInTo } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const PORT = 4800;
const OWN: OwnAddress[] = [
  { address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true },
  { address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false },
];
/** The phone on the home network, and the NAS that forwards the outside address to the hub. */
const PHONE = "::ffff:10.0.1.47", NAS = "::ffff:10.0.1.2";

/** A data folder whose Yomi is `body`, run as `yomi login`. */
function withYomi(body: string): string {
  const data = tmp("atrium-data-"), dir = join(data, "tools/yomi/node_modules/@rikaidev/yomi");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.mjs"), body);
  return data;
}
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
const until = async (ok: () => boolean, ms = 60_000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok(), "it did not get there"); };

/** A line of the hub's log about a sign-in, its time (HH:MM:SS, this computer's) taken out; one without it is left as it is, to fail. */
const untimed = (l: string) => l.replace(/^(\[sign-in [^\]]+\]) \d\d:\d\d:\d\d /, "$1 ");
/** What the hub writes to its log (stdout and stderr go to hub.log) while `fn` runs, sign-in lines without their time. */
async function logged<T>(fn: () => Promise<T>): Promise<{ out: T; log: string[] }> {
  const log: string[] = [], was = { log: console.log, error: console.error };
  console.log = console.error = (...a: unknown[]) => void log.push(untimed(a.join(" ")));
  try { return { out: await fn(), log }; } finally { console.log = was.log; console.error = was.error; }
}

interface Ask { path: string; from: string; host: string; cookie?: string; headers?: Record<string, string>; body?: unknown }
/** One request as the hub would get it from `from`, without a network. */
function ask(server: Server, q: Ask): Promise<{ status: number; json: any }> {
  return new Promise((done) => {
    const body = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers: Record<string, string> = { host: q.host, ...(q.body === undefined ? {} : { "content-type": "application/json" }), ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(body), { method: q.body === undefined ? "GET" : "POST", url: q.path, headers, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200,
      setHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer) { let json: any; try { json = JSON.parse(String(data ?? "")); } catch { json = undefined; } done({ status: this.statusCode, json }); },
    };
    server.emit("request", req, res);
  });
}

/** The office, its LINE sign-in a stand-in that counts how often it was started. */
function office(start: (input: Record<string, string>, to: SignInTo) => Promise<Record<string, string>>) {
  const dir = tmp("atrium-src-");
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const kind: Kind = { id: "line", label: "LINE", note: "", fields: [], launch: () => ({ command: process.execPath, args: ["-e", ""] }), signIn: { fields: [], again: () => ({}), start } };
  const connections = new Connections({ store, file: () => ({}), kinds: [kind] });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, "my-office.example"]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, interfaces: () => OWN, proxies: new Set(["10.0.1.2"]) });
  return { server, connections, session, close: () => { connections.close(); store.close(); } };
}

test("Sign in again from this Mac, the home network and outside (through the NAS): only this Mac starts it; the others get 403 with why and where, and it is logged", async () => {
  let started = 0;
  const w = office(() => { started++; return new Promise(() => {}); });
  try {
    const body = { source: "kind:line" };
    const { out: lan, log: lanLog } = await logged(() => ask(w.server, { path: "/api/connections/signin", from: PHONE, host: `10.0.1.3:${PORT}`, cookie: w.session, body }));
    const { out: wan, log: wanLog } = await logged(() => ask(w.server, { path: "/api/connections/signin", from: NAS, host: "my-office.example", cookie: w.session, body, headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": "my-office.example" } }));
    for (const [r, log, from] of [[lan, lanLog, PHONE], [wan, wanLog, NAS]] as const) {
      assert.equal(r.status, 403, from);
      assert.deepEqual([r.json.error, r.json.why, r.json.localUrl], ["only on the computer the office runs on", "local-only", "http://127.0.0.1:4800/connect"], from);
      assert.deepEqual([r.json.where.lanUrls, r.json.where.localUrl], [[], "http://127.0.0.1:4800/connect"], from);
      assert.deepEqual(log, [`refused POST /api/connections/signin from ${from}: only on this computer`], from);
    }
    assert.equal(started, 0, "nothing was started from afar: Yomi was never called");
    // The page from afar knows before anything is pressed: not this computer.
    const seen = await ask(w.server, { path: "/api/connections", from: NAS, host: "my-office.example", cookie: w.session, headers: { "x-forwarded-for": "203.0.113.9" } });
    assert.deepEqual([seen.status, seen.json.local, seen.json.localUrl], [200, false, "http://127.0.0.1:4800/connect"]);

    const { out: here, log } = await logged(() => ask(w.server, { path: "/api/connections/signin", from: "127.0.0.1", host: `127.0.0.1:${PORT}`, body }));
    assert.equal(here.status, 200);
    await until(() => started === 1);
    assert.equal(here.json.catalog[0].signIn.now.state, "running", "the page is told at once that it is under way");
    assert.deepEqual(log, ["[sign-in LINE] started"]);
    // Pressed again while it runs: refused with its reason, on the page and in the log.
    const { out: twice, log: twiceLog } = await logged(() => ask(w.server, { path: "/api/connections/signin", from: "127.0.0.1", host: `127.0.0.1:${PORT}`, body }));
    assert.deepEqual([twice.status, twice.json.error], [400, "a sign-in to LINE is under way"]);
    assert.deepEqual(twiceLog, ["[sign-in] refused: a sign-in to LINE is under way"]);
  } finally { w.close(); }
});

function lineOnly(data: string) {
  const log: string[] = [];
  const store = { get: () => undefined, set: () => {} };
  const line = kinds(data).find((k) => k.id === "line") as Kind;
  const c = new Connections({ store, file: () => ({}), kinds: [line], log: (l) => log.push(untimed(l)) });
  return { c, log, now: () => c.catalog[0].signIn!.now! };
}

test("Yomi says it failed: the page has its reason once (the last line not twice), Try again starts afresh, and the hub's log has it, never the PIN", async () => {
  const data = withYomi(`console.log("[Yomi] PIN: 639443");
console.error("[Yomi] service error: PIN verification failed or timed out");
console.error("[Yomi] Login failed: PIN verification failed or timed out");
process.exit(1);`);
  const { c, log, now } = lineOnly(data);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => now().state === "failed");
    const lines = now().lines;
    assert.equal(lines.at(-1), "[Yomi] Login failed: PIN verification failed or timed out");
    assert.notEqual(lines.at(-2), lines.at(-1), "the last line is not said twice");
    assert.equal(lines.filter((l) => l === lines.at(-1)).length, 1);
    assert.equal(now().why, "timeout");
    assert.equal(log.length, 4, log.join("\n"));
    assert.equal(log[0], "[sign-in LINE] started");
    assert.match(log[1], /^\[sign-in LINE\] Yomi starts with bin\/yomi-shims first on its PATH/, "said once, that Yomi's keychain writes go through the shim");
    assert.match(log[2], /^\[sign-in LINE\] PIN made, valid until \d\d:\d\d:\d\d$/);
    assert.equal(log[3], "[sign-in LINE] failed (timeout): [Yomi] Login failed: PIN verification failed or timed out");
    assert.ok(!log.join("\n").includes("639443"), "the PIN is not kept in the log");
    c.signIn({ source: "kind:line" });
    assert.equal(now().state, "running", "it can be tried again");
    await until(() => now().state === "failed");
  } finally { c.close(); }
});

test("Yomi crashes (an exception): the page says the error itself, not Node's version or the stack; it can be tried again; the log has it", async () => {
  const data = withYomi(`console.log("[Yomi] Starting passwordless login.");\nthrow new Error("keychain is locked");`);
  const { c, log, now } = lineOnly(data);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => now().state === "failed");
    assert.equal(now().why, "error");
    assert.equal(now().lines.at(-1), "Error: keychain is locked");
    assert.ok(!now().lines.some((l) => /^Node\.js v|^at /.test(l)), now().lines.join("\n"));
    assert.equal(log.at(-1), "[sign-in LINE] failed (error): Error: keychain is locked");
    c.signIn({ source: "kind:line" });
    assert.equal(now().state, "running");
    await until(() => now().state === "failed");
  } finally { c.close(); }
});

test("an exception of the office's own while starting it (a bad phone number) is said on the page and logged too", async () => {
  const { c, log, now } = lineOnly(withYomi(""));
  try {
    c.signIn({ source: "kind:line", fields: { phone: "0912" } });
    await until(() => now().state === "failed");
    assert.deepEqual([now().why, now().lines.at(-1)], ["error", "the phone number is written with its country code: +8869…"]);
    assert.equal(log.at(-1), "[sign-in LINE] failed (error): the phone number is written with its country code: +8869…");
  } finally { c.close(); }
});
