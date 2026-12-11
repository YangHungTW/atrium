// "但我開手機的 line 沒看到 輸入 pin 的地方" (2026-12-07). LINE's own help (help.line.me 50001182):
// the screen to type the code shows when LINE is opened or started again on the main phone, not
// always by a notification, and the code lasts 3 minutes. So: a PIN that ran out can be made
// anew (the old Yomi ended first), another phone number can be signed in with (--phone), what
// LINE answers (410) is no longer lost in Yomi's DEBUG lines, and the hub's log says how each
// sign-in went, never with the PIN or a whole phone number. Yomi here is a stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Connections, LINE_410, LINE_410_ZH, kinds, linePhoneEnd, maskPhone, type Kind } from "../src/hub/connect.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

/** A line of the hub's log about a sign-in, its time (HH:MM:SS, this computer's) taken out; one without it is left as it is, to fail. */
const untimed = (l: string) => l.replace(/^(\[sign-in [^\]]+\]) \d\d:\d\d:\d\d /, "$1 ");
const PHONE = "+886912345678";
/** A data folder whose Yomi is `body`; each run writes its pid and arguments to runs.txt. */
function withYomi(body: string): { data: string; runs: () => { pid: number; args: string[] }[] } {
  const data = tmp("atrium-data-"), dir = join(data, "tools/yomi/node_modules/@rikaidev/yomi"), runs = join(data, "runs.txt");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.mjs"), `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(runs)}, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }) + "\\n");\n${body}\n`);
  return { data, runs: () => (existsSync(runs) ? readFileSync(runs, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
const until = async (ok: () => boolean, ms = 60_000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok(), "it did not get there"); };

/** The office's connections with LINE (and one LINE connection already made, for Sign in again). */
function lineOnly(data: string, hint?: () => Promise<{ phoneEnd?: string | null }>) {
  const log: string[] = [], raw: string[] = [];
  const kept = new Map<string, unknown>([["connections", [{ id: "c1", name: "line", source: "kind:line", fields: {}, everyone: false, offices: [], tools: [], enabled: true, known: [], createdAt: 1 }]]]);
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const line = kinds(data).find((k) => k.id === "line") as Kind;
  if (hint) line.signIn = { ...line.signIn!, hint };
  const c = new Connections({ store, file: () => ({}), kinds: [line], log: (l) => { raw.push(l); log.push(untimed(l)); } });
  return { c, log, raw, now: () => c.catalog[0].signIn!.now! };
}
const WAIT_WITH_PIN = `const pin = String(100000 + (process.pid % 900000));
console.log("[Yomi] Starting passwordless login.");
console.log("[Yomi] PIN: " + pin);
console.log("[Yomi] Enter this PIN in the LINE app on your primary phone, then approve the new device.");
setInterval(() => {}, 1000);`;

test("Make a new PIN: the Yomi under way is ended before a new one starts, the page never says it failed, and the new PIN replaces the old", async () => {
  const { data, runs } = withYomi(WAIT_WITH_PIN);
  const { c, log, now } = lineOnly(data);
  try {
    c.signIn({ id: "c1" });
    await until(() => Boolean(now().pin));
    const first = runs()[0], oldPin = now().pin;
    assert.equal(oldPin, String(100000 + (first.pid % 900000)));
    const renewing = c.renewSignIn({ id: "c1" });
    // At once: still running, saying what it does, never "failed" or "cancelled".
    assert.equal(now().state, "running");
    assert.equal(now().pin, undefined);
    assert.deepEqual(now().lines, ["Ending the old PIN and asking LINE for a new one…"]);
    await renewing;
    assert.ok(!alive(first.pid), "the old Yomi was ended first");
    await until(() => runs().length === 2);
    await until(() => Boolean(now().pin));
    assert.equal(now().state, "running");
    assert.equal(now().pin, String(100000 + (runs()[1].pid % 900000)));
    assert.notEqual(now().pin, oldPin);
    assert.ok(now().until! > Date.now() + 170_000, "3 minutes again");
    assert.deepEqual(runs()[1].args, runs()[0].args, "with what it was started with");
    assert.ok(log.includes("[sign-in LINE] new PIN asked: ending the sign-in under way first"), log.join("\n"));
    assert.ok(log.includes("[sign-in LINE] started again for a new PIN"));
    assert.equal(log.filter((l) => /PIN made/.test(l)).length, 2);
    assert.ok(!log.some((l) => /failed/.test(l)), "the old one's end is not logged as a failure");
    assert.ok(!log.join("\n").includes(oldPin!) && !log.join("\n").includes(now().pin!), "never the PIN");
    // Nothing under way: nothing to renew.
    c.cancelSignIn({ id: "c1" });
    await assert.rejects(c.renewSignIn({ id: "c1" }), /no sign-in is under way/);
  } finally { c.close(); }
});

test("another phone number: typed, Sign in again passes --phone; not typed, Yomi's own; the number is never on the page or in the log whole", async () => {
  const { data, runs } = withYomi(WAIT_WITH_PIN);
  const { c, log, now } = lineOnly(data);
  try {
    c.signIn({ id: "c1" });
    await until(() => runs().length === 1);
    assert.deepEqual(runs()[0].args, ["login"], "without a number typed: the one Yomi kept");
    c.cancelSignIn({ id: "c1" });
    c.signIn({ id: "c1", fields: { phone: ` ${PHONE} ` } });
    await until(() => runs().length === 2 && Boolean(now().pin));
    assert.deepEqual(runs()[1].args, ["login", "--phone", PHONE, "--region", "TW"]);
    const all = [...log, ...now().lines, JSON.stringify(c.catalog)].join("\n");
    assert.ok(!all.includes("912345678"), all);
    assert.ok(log.includes("[sign-in LINE] again (line): started, with another phone number (…678)"), log.join("\n"));
    c.cancelSignIn({ id: "c1" });
    // Only a +886 number, written whole: what is wrong is said and logged, the number not.
    c.cancelSignIn({ id: "c1" });
    c.signIn({ id: "c1", fields: { phone: "0912345678" } });
    await until(() => now().state === "failed");
    assert.equal(now().lines.at(-1), "the phone number is written with its country code: +8869…");
    assert.ok(!log.join("\n").includes("0912345678"));
  } finally { c.close(); }
});

test("LINE answers 410 (Yomi notes it only as DEBUG): 'LINE did not answer (410)' on the page at once, and in the hub's log in Chinese, once", async () => {
  const { data } = withYomi(`console.log("[Yomi] PIN: 482913");
const t = '[LINE] DEBUG transport.http_expected bytes=0 path="/acct/lp/lgn/sq/v1" status=410';
console.error(t); console.error(t);
console.error('[LINE] DEBUG transport.request path="/x" status=200');
setTimeout(() => { console.error("[Yomi] Login failed: request expired"); process.exit(1); }, 600);`);
  const { c, log, now } = lineOnly(data);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => now().warning === LINE_410);
    assert.equal(now().state, "running", "seen while it still runs");
    assert.equal(now().lines.filter((l) => l === LINE_410).length, 1, "once");
    assert.ok(!now().lines.some((l) => /DEBUG/.test(l)), "other DEBUG lines stay out");
    await until(() => now().state === "failed");
    assert.equal(now().lines.at(-1), "[Yomi] Login failed: request expired");
    assert.equal(log.filter((l) => l === `[sign-in LINE] ${LINE_410_ZH}`).length, 1, log.join("\n"));
    assert.deepEqual([LINE_410, LINE_410_ZH], ["LINE did not answer (410)", "LINE 沒有回應（410）"], "not said to mean more than LINE did not answer");
    assert.equal(now().warning, LINE_410, "kept once it ended, for the page to list");
    assert.ok(!log.join("\n").includes("482913"), "never the PIN");
  } finally { c.close(); }
});

test("the phone number Yomi kept: only its last 3 digits, from its file or else the Keychain (read only); none, or unreadable, said so", async () => {
  const dir = tmp("atrium-yomi-");
  assert.equal(await linePhoneEnd({ dir, keychain: async () => null }), null, "nothing kept");
  assert.equal(await linePhoneEnd({ dir, keychain: async () => { throw new Error("locked"); } }), undefined, "could not be read");
  assert.equal(await linePhoneEnd({ dir, keychain: async () => JSON.stringify({ line_phone: "+886911222850", line_auth_token: "x" }) }), "850");
  writeFileSync(join(dir, "line-credentials.json"), JSON.stringify({ line_phone: "+886933444555" }));
  let asked = 0;
  assert.equal(await linePhoneEnd({ dir, keychain: async () => { asked++; return null; } }), "555", "its own file first, as Yomi reads it");
  assert.equal(asked, 0);
  writeFileSync(join(dir, "line-credentials.json"), "not json");
  assert.equal(await linePhoneEnd({ dir }), undefined);
  assert.equal(maskPhone("signing in +886 912-345-678 now; PIN: 123456"), "signing in …678 now; PIN: 123456");
  // The catalog keeps only 3 digits, whatever a hint gives.
  const { c } = lineOnly(withYomi("").data, async () => ({ phoneEnd: "+886912345850" }));
  try {
    await c.refreshHints();
    assert.equal(c.catalog[0].signIn!.phoneEnd, "850");
    assert.equal(c.catalog[0].signIn!.device?.length ? true : false, true, "the name the phone lists this computer as");
  } finally { c.close(); }
});

/** One request as the hub would get it, without a network. */
function ask(server: Server, q: { path: string; from: string; host: string; cookie?: string }): Promise<{ status: number; body: string }> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from([]), { method: "GET", url: q.path, headers: { host: q.host, ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}) }, socket: { remoteAddress: q.from } });
    const res = { headersSent: false, statusCode: 200, setHeader() {}, writeHead(s: number) { this.statusCode = s; this.headersSent = true; return this; }, end(d?: string) { done({ status: this.statusCode, body: String(d ?? "") }); } };
    server.emit("request", req, res);
  });
}

test("the Connect page's data on this Mac has the last 3 digits for the checks, never the number; from another device the Keychain is not even read", async () => {
  const dir = tmp("atrium-src-");
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  let read = 0;
  const kind: Kind = { id: "line", label: "LINE", note: "", fields: [], launch: () => ({ command: process.execPath }), signIn: { fields: [], again: () => ({}), start: () => new Promise(() => {}), hint: async () => { read++; return { phoneEnd: "+886912345850" }; } } };
  const connections = new Connections({ store, file: () => ({}), kinds: [kind] });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const server = createHubHttpServer({ hub, login, uploads, hosts: new Set(["127.0.0.1:4800"]), hubUrl: "http://127.0.0.1:4800", port: 4800, connections, interfaces: () => [{ address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false }] });
  try {
    const here = await ask(server, { path: "/api/connections", from: "127.0.0.1", host: "127.0.0.1:4800" });
    assert.equal(here.status, 200);
    assert.equal(JSON.parse(here.body).catalog[0].signIn.phoneEnd, "850");
    assert.ok(!here.body.includes("912345"), "never the number");
    assert.equal(read, 1);
    await ask(server, { path: "/api/connections", from: "127.0.0.1", host: "127.0.0.1:4800" });
    assert.equal(read, 1, "read again only after a while, not on every look");
    const phone = await ask(server, { path: "/api/connections", from: "::ffff:10.0.1.47", host: "10.0.1.3:4800", cookie: session });
    assert.equal(phone.status, 200);
    assert.equal(read, 1, "another device does not make the hub read it");
  } finally { connections.close(); store.close(); }
});

test("the hub's log: every sign-in line at its local time; Yomi's transport lines kept (the PIN and a whole number masked); Cancel logged with how it stood, and what happened kept", async () => {
  const { data } = withYomi(`console.log("[Yomi] PIN: 482913");
console.error('[LINE] DEBUG transport.request path="/acct/lp/lgn/sq/v1" phone="${PHONE}" pin=482913 status=200');
setTimeout(() => console.error('[LINE] DEBUG transport.http_expected bytes=0 path="/acct/lp/lgn/sq/v1" status=410'), 200);
setInterval(() => {}, 1000);`);
  const { c, log, raw, now } = lineOnly(data);
  try {
    const from = new Date().toLocaleTimeString("en-GB", { hour12: false });
    c.signIn({ id: "c1" });
    await until(() => now().warning === LINE_410);
    await new Promise((r) => setTimeout(r, 1100));
    c.cancelSignIn({ id: "c1" });
    const to = new Date().toLocaleTimeString("en-GB", { hour12: false });
    for (const l of raw) {
      const at = /^\[sign-in LINE\] (\d\d:\d\d:\d\d) /.exec(l)?.[1];
      assert.ok(at, l);
      assert.ok(at! >= from && at! <= to, `${at} is this computer's time now (${from}–${to})`);
    }
    assert.ok(log.includes('[sign-in LINE] [LINE] DEBUG transport.http_expected bytes=0 path="/acct/lp/lgn/sq/v1" status=410'), log.join("\n"));
    const request = log.find((l) => /transport\.request/.test(l))!;
    assert.equal(request, '[sign-in LINE] [LINE] DEBUG transport.request path="/acct/lp/lgn/sq/v1" phone="…678" pin=[redacted] status=200');
    assert.ok(!raw.join("\n").includes("482913") && !raw.join("\n").includes("912345678"), raw.join("\n"));
    assert.match(log.find((l) => /cancelled by user/.test(l))!, /^\[sign-in LINE\] cancelled by user after [1-9]\d*s, PIN shown, LINE did not answer \(410\) before$/);
    // Kept as it ended, to be looked into: what it said, why, and the 410; pressing Cancel again changes nothing.
    const ended = structuredClone(now());
    assert.deepEqual([ended.state, ended.why, ended.warning], ["failed", "cancelled", LINE_410]);
    assert.ok(ended.lines.includes(LINE_410) && ended.lines.includes("[Yomi] PIN: 482913"));
    c.cancelSignIn({ id: "c1" });
    assert.deepEqual(now(), ended);
    assert.equal(log.filter((l) => /cancelled by user/.test(l)).length, 1, "only a sign-in under way is cancelled");
  } finally { c.close(); }
});
