import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { CODE_MS, Login } from "../src/hub/login.ts";
import { createHubHttpServer, hereOpener, hereUrl, openHereAtStart } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { bindTwoStep } from "./two-step.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "atrium-local-login-")), "login.json");
const DAY = 24 * 3600_000;

test("a one-time code signs this computer's browser in for 30 days, also after a restart, and the file holds only hashes", () => {
  const f = file();
  let now = 1_000_000;
  const l = new Login(f, () => now);
  assert.equal(l.someoneHere, false);
  const code = l.newCode();
  assert.equal(Buffer.from(code, "base64url").length, 32, "256 bits");
  const token = l.useCode(code)!;
  assert.ok(token);
  assert.equal(l.signedInHere(token), true);
  assert.equal(l.someoneHere, true);
  // The hub started again: the session is read back from the file.
  const again = new Login(f, () => now);
  assert.equal(again.signedInHere(token), true);
  assert.equal(again.someoneHere, true);
  const kept = readFileSync(f, "utf8");
  assert.ok(!kept.includes(token) && !kept.includes(code), "neither the cookie nor the code is written down");
  assert.equal(Object.keys(JSON.parse(kept).here).length, 1);
  assert.equal(statSync(f).mode & 0o777, 0o600);
  now += 30 * DAY - 1;
  assert.equal(again.signedInHere(token), true);
  now += 1;
  assert.equal(again.signedInHere(token), false, "30 days on, it no longer signs in");
  assert.equal(again.someoneHere, false);
});

test("a one-time code is used once, within 60 seconds, and only while it is the latest", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  const once = l.newCode();
  assert.ok(l.useCode(once));
  assert.equal(l.useCode(once), undefined, "a second use fails");

  const late = l.newCode();
  now += CODE_MS;
  assert.equal(CODE_MS, 60_000);
  assert.equal(l.useCode(late), undefined, "60 seconds on, it fails");

  const old = l.newCode(), fresh = l.newCode();
  assert.equal(l.useCode(old), undefined, "a new code ends the one before it");
  assert.equal(l.useCode("not the code"), undefined);
  assert.equal(l.useCode(undefined), undefined);
  assert.ok(l.useCode(fresh), "a wrong guess does not use up the right code");
});

test("over loopback the password signs in although the network is not open; a wrong one does not", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  assert.equal(l.signIn("correct horse", { here: true }), undefined, "no password set: nothing to sign in with");
  l.setPassword("correct horse");
  assert.equal(l.open, false);
  assert.equal(l.signIn("correct horse"), undefined, "from another computer it still needs the network open");
  assert.equal(l.signIn("wrong horse!!", { here: true }), undefined);
  const token = l.signIn("correct horse", { here: true })!;
  assert.ok(token);
  assert.equal(l.signedInHere(token), true);
  assert.equal(l.signedIn(token), false, "it is no session for another computer while the network is closed");
  // Five wrong passwords make loopback wait as well.
  for (let i = 0; i < 5; i++) assert.equal(l.signIn("guess number " + i, { here: true }), undefined);
  assert.equal(l.signIn("correct horse", { here: true }), undefined);
  now += 5 * 60_000 + 1;
  assert.ok(l.signIn("correct horse", { here: true }));
  // A new password signs out what the old one signed in; a code's session stays, it never knew the password.
  const byCode = l.useCode(l.newCode())!;
  l.setPassword("another horse");
  assert.equal(l.signedInHere(token), false);
  assert.equal(l.signedInHere(byCode), true);
});

test("a session of this computer's browser is no session for another computer, and signs out", () => {
  const l = new Login(file());
  l.setPassword("correct horse"); l.setOpen(true);
  const here = l.useCode(l.newCode())!;
  assert.equal(l.signedIn(here), false);
  assert.equal(l.signedInHere(undefined), false);
  assert.equal(l.signedInHere("something else"), false);
  l.signOut(here);
  assert.equal(l.signedInHere(here), false);
  assert.equal(l.someoneHere, false);
});

// ---- the hub's HTTP server: on this computer too, what decides needs a session -------------

/** A hub on loopback with the default localAuth ("session"), and what it opened this computer's browser at. */
async function serve(t: { after: (fn: () => Promise<void> | void) => void }) {
  const data = mkdtempSync(join(tmpdir(), "atrium-local-server-"));
  const store = new Store(join(data, "atrium.sqlite"));
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null" });
  const login = new Login(join(data, "login.json"));
  const uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hosts = new Set<string>(), opened: string[] = [];
  const server = createHubHttpServer({ hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", openHere: (url) => void opened.push(url) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const ask = (method: string, path: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) => fetch(base + path, {
    method,
    headers: { ...(opts.body === undefined ? {} : { "content-type": "application/json" }), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  return { hub, login, port, opened, ask, data };
}

/** What decides, each as a page or a program on this computer would ask it. */
const DECIDING: [string, string, unknown?][] = [
  ["POST", "/api/plan", { planId: "nope", approved: true }],
  ["POST", "/api/needs/answer", { id: "nope", text: "approve" }],
  ["POST", "/api/land", { planId: "nope" }],
  ["POST", "/api/pr/merge", { planId: "nope" }],
  ["POST", "/api/settings", { language: "zh-TW" }],
  ["POST", "/api/login/set", { password: "a password for the test" }],
  ["POST", "/api/term/in", { stream: "nope", data: "bHMK" }],
  ["POST", "/api/connections", { source: "kind:nope" }],
  ["POST", "/api/hub/restart", {}],
  ["POST", "/api/instruct", { text: "do it" }],
  ["DELETE", "/api/uploads/nope"],
  ["GET", "/api/term/nope"],
  ["GET", "/api/uploads/nope"],
];

test("from this computer without a session, what decides is refused with why \"here\", and nothing changes", async (t) => {
  const { hub, login, ask } = await serve(t);
  for (const [method, path, body] of DECIDING) {
    const r = await ask(method, path, { body });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal((await r.json() as any).why, "here", `${method} ${path}`);
  }
  assert.equal(hub.settings.language, "en", "the settings are as they were");
  assert.equal(login.hasPassword, false, "no password was set");
  assert.equal(hub.snapshot().tasks.length, 0, "no instruction was given");
  // A cookie that signs nothing in is no session.
  const r = await ask("POST", "/api/settings", { body: { language: "zh-TW" }, cookie: "atrium_here_1=made-up; atrium_session=made-up" });
  assert.equal(r.status, 401);
});

test("the agents' office tools, what only reads and the pages are as before", async (t) => {
  const { ask } = await serve(t);
  for (const path of ["/", "/login", "/api/state", "/api/needs", "/api/settings", "/api/record", "/api/handoffs", "/api/login", "/i18n.js"]) {
    assert.equal((await ask("GET", path)).status, 200, path);
  }
  const tool = await ask("POST", "/api/office/read_skill", { body: { agentId: "nobody", args: { name: "nothing" } } });
  assert.equal(tool.status, 200);
  assert.equal((await (await ask("GET", "/api/login")).json() as any).signedIn, false);
});

test("through a tunnel on this computer nothing is read either: the state, the connections, the sign-in and the pages answer 403 proxy; straight, and the panel and the agents, as before", async (t) => {
  const { ask } = await serve(t);
  const reads = ["/api/state", "/api/connections", "/api/login", "/", "/api/needs", "/login", "/i18n.js", "/oauth/callback?state=x&code=y"];
  for (const via of [{ "x-forwarded-for": "203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-proto": "https" }]) {
    for (const path of reads) {
      const r = await ask("GET", path, { headers: via });
      assert.equal(r.status, 403, `${path} ${JSON.stringify(via)}`);
      const body = await r.json() as any;
      assert.equal(body.why, "proxy", path);
      assert.ok(!("employees" in body) && !("tasks" in body) && !("needs" in body), `${path}: nothing of the office is in the answer`);
    }
  }
  // Straight from this computer: as before. The Herdr panel reads /api/needs, an agent posts to /api/office/*.
  for (const path of ["/api/state", "/api/connections", "/api/login", "/", "/api/needs"]) assert.equal((await ask("GET", path)).status, 200, path);
  const tool = await ask("POST", "/api/office/read_skill", { body: { agentId: "nobody", args: { name: "nothing" } } });
  assert.equal(tool.status, 200);
});

test("the agents' office tools are not used through a tunnel on this computer: 403 proxy, and the tool is never reached; straight, as before", async (t) => {
  const { hub, ask } = await serve(t);
  const reached: string[] = [];
  t.mock.method(hub, "listColleagues", (id: string) => { reached.push(id); return []; });
  for (const via of [{ "x-forwarded-for": "203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-proto": "https" }, { "x-forwarded-host": "office.example" }]) {
    const r = await ask("POST", "/api/office/list_colleagues", { body: { agentId: "somebody", args: {} }, headers: via });
    assert.equal(r.status, 403, JSON.stringify(via));
    assert.equal((await r.json() as any).why, "proxy");
  }
  assert.deepEqual(reached, [], "the tool was never reached");
  // How an agent calls it (office-mcp.ts: ATRIUM_HUB_URL, 127.0.0.1, content-type only): as before.
  const straight = await ask("POST", "/api/office/list_colleagues", { body: { agentId: "somebody", args: {} } });
  assert.equal(straight.status, 200);
  assert.deepEqual(reached, ["somebody"]);
});

test("a one-time code opens this computer's browser and signs it in; then what decides goes through", async (t) => {
  const { hub, login, port, opened, ask } = await serve(t);
  const asked = await ask("POST", "/api/login/here");
  assert.equal(asked.status, 202);
  const said = await asked.text();
  assert.equal(opened.length, 1);
  const [, code] = /^http:\/\/127\.0\.0\.1:\d+\/login#here=([\w-]+)$/.exec(opened[0]) ?? assert.fail(opened[0]);
  assert.ok(!said.includes(code), "the answer never holds the code: only the browser opened at it does");
  assert.equal((await ask("POST", "/api/login/here")).status, 429, "not opened again at once");
  assert.equal(opened.length, 1);

  assert.equal((await ask("POST", "/api/login/here/use", { body: { code: "not it" } })).status, 401);
  const used = await ask("POST", "/api/login/here/use", { body: { code } });
  assert.equal(used.status, 200);
  const set = used.headers.get("set-cookie") ?? "";
  assert.match(set, new RegExp(`^atrium_here_${port}=[\\w-]+; HttpOnly; SameSite=Strict; Path=/; Max-Age=\\d+$`));
  const cookie = set.split(";")[0];
  const again = await ask("POST", "/api/login/here/use", { body: { code } });
  assert.equal(again.status, 401, "a code signs in once");
  assert.equal((await again.json() as any).why, "code");

  for (const [method, path, body] of DECIDING) {
    if (path === "/api/hub/restart" || path === "/api/login/set") continue;
    assert.notEqual((await ask(method, path, { body, cookie })).status, 401, `${method} ${path}`);
  }
  assert.equal(hub.settings.language, "zh-TW", "the settings changed");
  assert.equal((await ask("POST", "/api/login/set", { body: { password: "a password for the test" }, cookie })).status, 200);
  assert.equal(login.hasPassword, true);
  assert.equal((await (await ask("GET", "/api/login", { cookie })).json() as any).signedIn, true);

  // Signed out, the cookie no longer signs in.
  const out = await ask("POST", "/api/login/out", { cookie });
  assert.match(out.headers.get("set-cookie") ?? "", new RegExp(`atrium_here_${port}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`));
  assert.equal((await ask("POST", "/api/settings", { body: { language: "en" }, cookie })).status, 401);
});

test("over loopback the password signs in too, also with the network closed", async (t) => {
  const { hub, login, ask } = await serve(t);
  login.setPassword("correct horse");
  assert.equal((await ask("POST", "/api/login", { body: { password: "wrong horse!!" } })).status, 401);
  const r = await ask("POST", "/api/login", { body: { password: "correct horse" } });
  assert.equal(r.status, 200);
  const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  assert.match(cookie, /^atrium_session=/);
  assert.equal((await ask("POST", "/api/settings", { body: { language: "zh-TW" }, cookie })).status, 200);
  assert.equal(hub.settings.language, "zh-TW");
});

test("through a tunnel or proxy on this computer: connecting and a code are refused as proxy, and the browser's cookie is no session", async (t) => {
  const { login, port, opened, ask } = await serve(t);
  const via = { "x-forwarded-for": "203.0.113.9" };
  for (const [path, body] of [["/api/connections", { source: "kind:nope" }], ["/api/plugins/preview", { path: "/tmp" }], ["/api/login/here", {}], ["/api/login/here/use", { code: "x" }]] as const) {
    const r = await ask("POST", path, { body, headers: via });
    assert.equal(r.status, 403, path);
    assert.equal((await r.json() as any).why, "proxy", path);
  }
  assert.equal(opened.length, 0);
  const cookie = `atrium_here_${port}=${login.useCode(login.newCode())}`;
  assert.equal((await ask("POST", "/api/settings", { body: { language: "zh-TW" }, cookie })).status, 200, "straight, it signs in");
  const through = await ask("POST", "/api/settings", { body: { language: "en" }, cookie, headers: via });
  assert.equal(through.status, 403, "through a proxy, it does not");
  assert.equal((await through.json() as any).why, "proxy");
});

test("the password does not sign in through a tunnel on this computer: 403 proxy, no cookie, no wrong guess counted, and its session would not count either", async (t) => {
  const { login, ask, data } = await serve(t);
  login.setPassword("correct horse battery");
  const here = () => JSON.parse(readFileSync(join(data, "login.json"), "utf8")).tries?.owner?.here;
  for (const via of [{ "x-forwarded-for": "203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-proto": "https" }]) {
    for (const password of ["correct horse battery", "a wrong guess!!"]) {
      const r = await ask("POST", "/api/login", { body: { password }, headers: via });
      assert.equal(r.status, 403, JSON.stringify(via));
      assert.equal((await r.json() as any).why, "proxy");
      assert.equal(r.headers.get("set-cookie"), null, "no cookie");
    }
  }
  assert.equal(here(), undefined, "no wrong guess was counted for this computer");
  assert.equal(login.mustWait({ here: true }), 0);
  // A password session made on this computer itself does not make a tunnel this computer.
  const ok = await ask("POST", "/api/login", { body: { password: "correct horse battery" } });
  assert.equal(ok.status, 200, "straight, the password signs in as before");
  const cookie = /atrium_session=[^;]+/.exec(ok.headers.get("set-cookie") ?? "")?.[0] ?? assert.fail("a session cookie");
  assert.match(ok.headers.get("set-cookie")!, /Max-Age=/);
  assert.equal((await ask("POST", "/api/settings", { body: { language: "zh-TW" }, cookie })).status, 200, "straight, the session decides");
  assert.equal((await (await ask("GET", "/api/login", { cookie })).json() as any).signedIn, true);
  for (const via of [{ "x-forwarded-for": "203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-proto": "https" }]) {
    const r = await ask("POST", "/api/settings", { body: { language: "en" }, cookie, headers: via });
    assert.equal(r.status, 403, JSON.stringify(via));
    assert.equal((await r.json() as any).why, "proxy");
    const seen = await ask("GET", "/api/login", { cookie, headers: via });
    assert.equal(seen.status, 403, "not even asked whether it is signed in through it");
    assert.equal((await seen.json() as any).why, "proxy");
  }
});

// ---- when the hub starts: this computer's browser opened with a code (ATRIUM_LOGIN_OPEN) ----

test("the hub starts with no browser here signed in: one is opened at /login with the code after #, and the log never holds it", () => {
  const l = new Login(file()), opened: string[] = [], logged: string[] = [];
  assert.equal(openHereAtStart(l, 4801, (url) => void opened.push(url), (line) => void logged.push(line)), true);
  assert.equal(opened.length, 1);
  const [, code] = /^http:\/\/127\.0\.0\.1:4801\/login#here=([\w-]{43})$/.exec(opened[0]) ?? assert.fail(opened[0]);
  assert.equal(opened[0].indexOf(code), opened[0].indexOf("#") + "#here=".length, "the code is only after #");
  assert.equal(logged.length, 1);
  assert.ok(!logged.join("\n").includes(code), "the log says a browser was opened, not with what");
  assert.equal(hereUrl(4800, "abc"), "http://127.0.0.1:4800/login#here=abc");
  // The code it was opened with signs it in; once one is signed in, the next start opens nothing.
  assert.ok(l.useCode(code));
  assert.equal(openHereAtStart(l, 4801, (url) => void opened.push(url), () => {}), false);
  assert.equal(opened.length, 1);
  assert.equal(openHereAtStart(new Login(file()), 4801, undefined, () => {}), false, "none: nothing is opened");
});

test("ATRIUM_LOGIN_OPEN: open (the default) runs open with the URL, none opens nothing, file: writes the URL to a file only the user reads", () => {
  const ran: [string, string[]][] = [];
  const run = (f: string, args: string[]) => void ran.push([f, args]);
  for (const setting of [undefined, "", "open", " open "]) {
    hereOpener(setting, run)!("http://127.0.0.1:4800/login#here=x");
  }
  assert.deepEqual(ran, Array(4).fill(["/usr/bin/open", ["http://127.0.0.1:4800/login#here=x"]]), "the URL is one argument, no shell");
  assert.equal(hereOpener("none", run), undefined);
  assert.equal(ran.length, 4, "none ran nothing");

  const to = join(mkdtempSync(join(tmpdir(), "atrium-login-open-")), "here-url.txt");
  hereOpener(`file:${to}`, run)!("http://127.0.0.1:4801/login#here=y");
  assert.equal(readFileSync(to, "utf8"), "http://127.0.0.1:4801/login#here=y\n");
  assert.equal(statSync(to).mode & 0o777, 0o600);
  assert.equal(ran.length, 4, "file: opens no browser");
  for (const bad of ["file:", "file:relative/path.txt", "chrome", "file"]) assert.throws(() => hereOpener(bad, run), /ATRIUM_LOGIN_OPEN is open, none or file:<absolute path>/, bad);
});

test("from outside, five wrong passwords answer 429, the right one too, while this computer's /api/login still signs in", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "atrium-lockout-"));
  const store = new Store(join(data, "atrium.sqlite"));
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null" });
  const login = new Login(join(data, "login.json"));
  login.setPassword("correct horse"); login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hosts = new Set<string>();
  // One login, reached as another computer would (every request through the NAS) and as this one.
  const away = createHubHttpServer({ hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => false });
  const here = createHubHttpServer({ hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0" });
  const base = async (s: typeof away) => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r())); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
  const awayBase = await base(away), hereBase = await base(here);
  hosts.add(hereBase.slice("http://".length));
  t.after(() => new Promise<void>((r) => { let n = 2; const done = () => { if (--n === 0) { store.close(); r(); } }; for (const s of [away, here]) { s.close(done); s.closeAllConnections(); } }));
  const signIn = (b: string, password: string, code?: string) => fetch(`${b}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password, code }) });

  for (let i = 0; i < 5; i++) assert.equal((await signIn(awayBase, "guess number " + i, twoStep.backup[i])).status, 401);
  const refused = await signIn(awayBase, "correct horse", twoStep.code());
  assert.equal(refused.status, 429, "while it waits, the right password is refused as a wrong one would be");
  assert.equal((await refused.json() as any).error, "too many wrong passwords: wait 5 min");
  assert.equal(refused.headers.get("set-cookie"), null, "and no session is given");
  const signed = await signIn(hereBase, "correct horse");
  assert.equal(signed.status, 200, "this computer signs in all the same");
  assert.match(signed.headers.get("set-cookie") ?? "", /^atrium_session=/);
  assert.equal((await signIn(awayBase, "correct horse", twoStep.backup[5])).status, 429, "signing in here does not end the wait outside");
});

test("opened but two-step verification not bound yet: the switch is on and says it waits for two-step verification, not that only this computer can", () => {
  const page = readFileSync(join(import.meta.dirname, "../src/hub/office.html"), "utf8");
  const line = /h\("span", \{ class: "grow" \}, l\.open \? [^\n]*/.exec(page)?.[0] ?? assert.fail("the switch's words");
  const said = (l: { open: boolean; wanted: boolean; hasPassword: boolean }) => new Function("l", `return (${line.replace(/^h\("span", \{ class: "grow" \}, /, "").replace(/\),$/, "")});`)(l) as string;
  const waiting = said({ open: false, wanted: true, hasPassword: true });
  assert.match(waiting, /two-step verification/);
  assert.equal(said({ open: false, wanted: false, hasPassword: true }), "Only this computer can open the office");
  assert.equal(said({ open: true, wanted: true, hasPassword: true }), "Computers on this network can open the office, with the password");
  const i18n = readFileSync(join(import.meta.dirname, "../src/hub/i18n.js"), "utf8");
  assert.ok(i18n.includes(`${JSON.stringify(waiting)}: "已開放，但要先在下面綁定兩步驟驗證，其他電腦才能登入"`), "said in Chinese too");
});
