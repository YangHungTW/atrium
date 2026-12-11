// Signing a remote OAuth connection in at the hub's own callback: a ticket for the session that
// asks (POST /api/connections/oauth/ticket), /oauth/start on the callback's origin, the service,
// then /oauth/callback with the atrium_oauth cookie and the state. On this computer, and from
// another one through the NAS (https, the public name) with a session signed in by two-step
// verification. Every refusal exchanges nothing, and no token, code or state is said or logged.
import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Connections, offsiteOAuth, type Kind } from "../src/hub/connect.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { callbackUrls, OAuth } from "../src/hub/oauth.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tlsServer, type TlsServer } from "./tls.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const PORT = 4800, PUBLIC = "office.example.com", NAS = "::ffff:10.0.1.2", PHONE = "::ffff:10.0.1.47";
const DNS = { "mcp.example.com": "1.2.3.4", "auth.example.com": "5.6.7.8" };

/** What the fake authorization server saw: the token requests above all (none on a refusal). */
const as = { tokens: [] as Record<string, string>[], registrations: 0, challenges: new Map<string, string>(), serial: 0 };

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
  let text = "";
  for await (const c of req) text += c;
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const host = String(req.headers.host);
  if (host === "mcp.example.com" && url.pathname === "/.well-known/oauth-protected-resource/m/notes") return json(200, { resource: "https://mcp.example.com/m/notes", authorization_servers: ["https://auth.example.com/a"], scopes_supported: ["notes:read"] });
  if (host === "auth.example.com" && url.pathname === "/.well-known/oauth-authorization-server/a") {
    const base = "https://auth.example.com/a";
    return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, code_challenge_methods_supported: ["S256"] });
  }
  if (host === "auth.example.com" && url.pathname === "/a/register") { as.registrations++; return json(201, { client_id: `client-${as.registrations}` }); }
  if (host === "auth.example.com" && url.pathname === "/a/token") {
    const f = Object.fromEntries(new URLSearchParams(text));
    as.tokens.push(f);
    const challenge = as.challenges.get(f.code);
    if (!challenge || createHash("sha256").update(f.code_verifier ?? "").digest("base64url") !== challenge) return json(400, { error: "invalid_grant" });
    const n = ++as.serial;
    return json(200, { access_token: `at-CANARY-${n}`, refresh_token: `rt-CANARY-${n}`, token_type: "Bearer", expires_in: 3600, scope: "notes:read" });
  }
  res.writeHead(404); res.end();
}

let tls: TlsServer;
before(async () => { tls = await tlsServer(["mcp.example.com", "auth.example.com"], (q, s) => void handle(q, s)); });
after(() => tls.close());

interface Answer { status: number; headers: Record<string, string>; body: string; json: any }

/** One request to the hub as it would come: from an address, with a Host, cookies and headers. */
function ask(server: Server, q: { method?: string; path: string; from: string; host: string; cookie?: string; headers?: Record<string, string>; body?: unknown }): Promise<Answer> {
  return new Promise((done) => {
    const payload = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers: Record<string, string> = { host: q.host, ...(q.body === undefined ? {} : { "content-type": "application/json" }), ...(q.cookie ? { cookie: q.cookie } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(payload), { method: q.method ?? (q.body === undefined ? "GET" : "POST"), url: q.path, headers, socket: { remoteAddress: q.from } });
    const sent: Record<string, string> = {};
    const res = {
      headersSent: false, statusCode: 200,
      setHeader(name: string, value: string) { sent[name.toLowerCase()] = String(value); },
      appendHeader(name: string, value: string) { sent[name.toLowerCase()] = sent[name.toLowerCase()] ? `${sent[name.toLowerCase()]}\n${value}` : String(value); },
      writeHead(status: number, more: Record<string, string> = {}) { this.statusCode = status; this.headersSent = true; for (const [k, v] of Object.entries(more)) sent[k.toLowerCase()] = String(v); return this; },
      end(data?: string | Buffer) { const body = String(data ?? ""); let json: any; try { json = JSON.parse(body); } catch { json = undefined; } done({ status: this.statusCode, headers: sent, body, json }); },
    };
    server.emit("request", req, res);
  });
}

/** Where each request comes from: this computer, or another one through the NAS (https, the public name). */
const HERE = { from: "127.0.0.1", host: `127.0.0.1:${PORT}` };
const AWAY = { from: NAS, host: PUBLIC, headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } };

/** A hub with one remote OAuth connection ("notes"), a LINE one, two-step verification bound and the office open. */
function office(t: TestContext) {
  const dir = tmp("atrium-oauth-cb-"), clock = { now: 1_800_000_000_000 };
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const logged: string[] = [];
  const log = (line: string) => void logged.push(line);
  t.mock.method(console, "log", (...a: unknown[]) => void logged.push(a.join(" ")));
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a.join(" ")));
  const callbacks = callbackUrls(PORT, PUBLIC);
  const secrets = new Secrets(dir);
  const oauth = new OAuth({ secrets, fetch: tls.fetch(DNS, log), log, now: () => clock.now, redirects: callbacks });
  const at = (id: string, source: string, more = {}) => ({ id, name: id, source, fields: {}, everyone: false, offices: [], tools: [], enabled: true, known: [], createdAt: 1, ...more });
  store.set("connections", [
    at("notes", "remote:notes", { remote: { url: "https://mcp.example.com/m/notes", transport: "http", oauth: {} }, authError: { kind: "missing", at: 1 } }),
    at("line", "kind:line"),
    at("keyed", "remote:keyed", { fields: { "header:Authorization": "Bearer x" }, remote: { url: "https://mcp.example.com/k", transport: "http" } }),
  ]);
  const line: Kind = { id: "line", label: "LINE", note: "", auth: "phone", category: "chat", fields: [], launch: () => ({ command: process.execPath, args: ["-e", ""] }) };
  const login = new Login(join(dir, "login.json"), () => clock.now);
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login, () => clock.now);
  const world = { publicCallback: true };
  const connections = new Connections({ store, file: () => ({}), kinds: [line], oauth, callMs: 5000, offsiteOAuth: () => offsiteOAuth({ open: login.open, proxies: true, publicCallback: world.publicCallback }) });
  const server = createHubHttpServer({ hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, PUBLIC]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, proxies: new Set(["10.0.1.2"]), oauth, callbacks, now: () => clock.now });
  t.after(() => { connections.close(); store.close(); });
  const away = `atrium_session=${login.signIn("secret-pass-123", { code: twoStep.code() })}`;
  const hereByPassword = `atrium_session=${login.signIn("secret-pass-123", { here: true })}`;
  return { dir, clock, server, login, connections, secrets, logged, away, hereByPassword, world, said: [] as string[] };
}

type Office = ReturnType<typeof office>;
type From = typeof HERE | typeof AWAY;

/** POST the ticket, then follow it to /oauth/start: the service's page and the atrium_oauth cookie set. */
async function begin(o: Office, from: From, cookie: string, id = "notes", extra: Record<string, unknown> = {}) {
  const ticket = await ask(o.server, { ...from, path: "/api/connections/oauth/ticket", cookie, body: { id, ...extra }, headers: { ...(from.headers ?? {}), origin: from === AWAY ? `https://${PUBLIC}` : `http://${HERE.host}` } });
  o.said.push(ticket.body);
  if (ticket.status !== 200) return { ticket };
  const start = new URL(ticket.json.start);
  const started = await ask(o.server, { ...from, path: start.pathname + start.search });
  // The 302 to the service's own sign-in page carries the state there, as OAuth has it: everything else of it is looked at.
  const { location: _toService, ...rest } = started.headers;
  o.said.push(started.body, JSON.stringify(rest));
  return { ticket, start, started, oauthCookie: /atrium_oauth=([^;]*)/.exec(started.headers["set-cookie"] ?? "")?.[1] };
}

/** The user signs in on the service's page: what the browser comes back to /oauth/callback with. */
function signsIn(page: string): { query: string; code: string; state: string; redirect: URL } {
  const u = new URL(page);
  const code = `code-CANARY-${as.challenges.size + 1}`;
  as.challenges.set(code, u.searchParams.get("code_challenge")!);
  const state = u.searchParams.get("state")!;
  return { query: `?code=${code}&state=${encodeURIComponent(state)}`, code, state, redirect: new URL(u.searchParams.get("redirect_uri")!) };
}

async function back(o: Office, from: From, query: string, oauthCookie: string | undefined): Promise<Answer> {
  const r = await ask(o.server, { ...from, path: `/oauth/callback${query}`, cookie: oauthCookie === undefined ? undefined : `atrium_oauth=${oauthCookie}` });
  o.said.push(r.body, JSON.stringify(r.headers));
  return r;
}

const notes = (o: Office) => o.connections.list.find((c) => c.id === "notes")!;

test("on this computer: ticket, /oauth/start, the service, /oauth/callback; the tokens kept 0600 and the connection signed in", async (t) => {
  const o = office(t), tokens = as.tokens.length;
  assert.equal(notes(o).signedIn, false);
  const b = await begin(o, HERE, o.hereByPassword);
  assert.equal(b.ticket.status, 200);
  assert.equal(b.start!.origin, `http://127.0.0.1:${PORT}`);
  assert.equal(b.started!.status, 302);
  const cookie = b.started!.headers["set-cookie"];
  assert.match(cookie, /^atrium_oauth=[\w-]{43}; Path=\/oauth\/callback; Max-Age=300; HttpOnly; SameSite=Lax$/, "no Secure on this computer's http");
  const page = b.started!.headers.location;
  assert.equal(new URL(page).origin + new URL(page).pathname, "https://auth.example.com/a/authorize");
  const answer = signsIn(page);
  assert.equal(answer.redirect.href, `http://127.0.0.1:${PORT}/oauth/callback`);
  const r = await back(o, HERE, answer.query, b.oauthCookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, "/connect");
  assert.match(r.headers["set-cookie"], /^atrium_oauth=; Path=\/oauth\/callback; Max-Age=0/, "the cookie is cleared");
  assert.equal(as.tokens.length, tokens + 1);
  assert.match(as.tokens.at(-1)!.code_verifier, /^[\w-]{43,}$/);
  assert.equal(statSync(o.secrets.path("notes")).mode & 0o777, 0o600);
  assert.match(o.secrets.read("notes")!.accessToken, /^at-CANARY-/);
  assert.equal(notes(o).signedIn, true);
  assert.equal(notes(o).authError, undefined, "the connection no longer says it is signed out");
});

test("begun on /app (back: app), the browser comes back to /app's settings; any other back, to the Connect page, never to an address sent in", async (t) => {
  for (const [extra, where] of [[{ back: "app" }, "/app#set"], [{ back: "https://evil.example/" }, "/connect"], [{ back: "/app#set" }, "/connect"], [{}, "/connect"]] as const) {
    const o = office(t);
    const b = await begin(o, HERE, o.hereByPassword, "notes", extra);
    assert.equal(b.ticket.status, 200);
    const r = await back(o, HERE, signsIn(b.started!.headers.location).query, b.oauthCookie);
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, where, JSON.stringify(extra));
  }
});

test("from another computer through the NAS (https, the public name), with a session of two-step verification: the same, and the cookie is Secure", async (t) => {
  const o = office(t), tokens = as.tokens.length;
  assert.equal(notes(o).offsite, "ok");
  const b = await begin(o, AWAY, o.away);
  assert.equal(b.ticket.status, 200, b.ticket.body);
  assert.equal(b.start!.origin, `https://${PUBLIC}`);
  assert.match(b.started!.headers["set-cookie"], /; HttpOnly; SameSite=Lax; Secure$/);
  const answer = signsIn(b.started!.headers.location);
  assert.equal(answer.redirect.href, `https://${PUBLIC}/oauth/callback`);
  const r = await back(o, AWAY, answer.query, b.oauthCookie);
  assert.equal(r.status, 302, r.body);
  assert.match(r.headers["set-cookie"], /Max-Age=0; HttpOnly; SameSite=Lax; Secure$/);
  assert.equal(as.tokens.length, tokens + 1);
  assert.equal(notes(o).signedIn, true);
});

test("every refusal exchanges nothing: the cookie missing or another, the state or the ticket used again or run out, another host, http, not the NAS, a tunnel here, a session of this computer, no such connection, not OAuth, offsite not ok", async (t) => {
  const o = office(t);
  const none = async (what: string, run: () => Promise<Answer | undefined>, status?: number) => {
    const before = as.tokens.length;
    const r = await run();
    if (r && status !== undefined) assert.equal(r.status, status, `${what}: ${r.body}`);
    if (r) assert.ok(r.status >= 400, `${what}: refused (${r.status})`);
    assert.equal(as.tokens.length, before, `${what}: nothing exchanged`);
    assert.equal(notes(o).signedIn, false, `${what}: not signed in`);
  };
  // The answer: without the cookie, with another one, after 5 minutes and a second.
  for (const [what, cookie] of [["no cookie", undefined], ["another cookie", "made-up"]] as const) {
    const b = await begin(o, AWAY, o.away);
    await none(what, () => back(o, AWAY, signsIn(b.started!.headers.location).query, cookie), 400);
  }
  {
    const b = await begin(o, AWAY, o.away);
    o.clock.now += 5 * 60_000 + 1000;
    await none("the state ran out", () => back(o, AWAY, signsIn(b.started!.headers.location).query, b.oauthCookie), 400);
  }
  // The state used again: the first answer signs in, the same one again is refused.
  {
    const b = await begin(o, HERE, o.hereByPassword);
    const answer = signsIn(b.started!.headers.location);
    assert.equal((await back(o, HERE, answer.query, b.oauthCookie)).status, 302);
    o.secrets.remove("notes");
    await none("the state again", () => back(o, HERE, answer.query, b.oauthCookie), 400);
    const other = await begin(o, HERE, o.hereByPassword);
    await none("the state again, with a new sign-in's cookie", () => back(o, HERE, answer.query, other.oauthCookie), 400);
  }
  // The ticket used again, or after 60 seconds and one.
  {
    const ticket = await ask(o.server, { ...AWAY, path: "/api/connections/oauth/ticket", cookie: o.away, body: { id: "notes" } });
    const start = new URL(ticket.json.start);
    assert.equal((await ask(o.server, { ...AWAY, path: start.pathname + start.search })).status, 302);
    await none("the ticket again", () => ask(o.server, { ...AWAY, path: start.pathname + start.search }), 400);
    const late = new URL((await ask(o.server, { ...AWAY, path: "/api/connections/oauth/ticket", cookie: o.away, body: { id: "notes" } })).json.start);
    o.clock.now += 60_001;
    await none("the ticket ran out", () => ask(o.server, { ...AWAY, path: late.pathname + late.search }), 400);
  }
  // Not through the NAS as it must be: another host, http, another address, a tunnel on this computer.
  for (const [what, from, status] of [
    ["another host", { ...AWAY, host: "evil.example", headers: { ...AWAY.headers, "x-forwarded-host": "evil.example" } }, 403],
    ["X-Forwarded-Proto http", { ...AWAY, headers: { ...AWAY.headers, "x-forwarded-proto": "http" } }, 403],
    ["not from the NAS", { ...AWAY, from: PHONE }, 403],
    ["a tunnel on this computer", { ...HERE, headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } }, 403],
  ] as const) {
    await none(`${what}: ticket`, () => ask(o.server, { ...from, path: "/api/connections/oauth/ticket", cookie: from.from === HERE.from ? o.hereByPassword : o.away, body: { id: "notes" } }), status);
    // The answer refused the same way, even with a sign-in under way and its cookie.
    const b = await begin(o, AWAY, o.away);
    await none(`${what}: callback`, () => back(o, from as From, signsIn(b.started!.headers.location).query, b.oauthCookie));
    const ticket = new URL((await ask(o.server, { ...AWAY, path: "/api/connections/oauth/ticket", cookie: o.away, body: { id: "notes" } })).json.start);
    await none(`${what}: start`, () => ask(o.server, { ...from, path: ticket.pathname + ticket.search }));
  }
  // Sessions of this computer (the password alone, a one-time code) from elsewhere: no session there.
  const byCode = `atrium_session=${o.login.useCode(o.login.newCode())}`;
  for (const [what, cookie] of [["here-password", o.hereByPassword], ["here-code", byCode], ["none", ""]] as const) {
    await none(`a session of ${what} from elsewhere`, () => ask(o.server, { ...AWAY, path: "/api/connections/oauth/ticket", cookie: cookie || undefined, body: { id: "notes" } }), 401);
  }
  // What is signed in: no such connection, not OAuth, offsite not ok.
  await none("no such connection", async () => (await begin(o, AWAY, o.away, "nope")).ticket, 404);
  await none("LINE (not OAuth)", async () => (await begin(o, AWAY, o.away, "line")).ticket, 400);
  await none("a key typed in (not OAuth)", async () => (await begin(o, AWAY, o.away, "keyed")).ticket, 400);
  o.world.publicCallback = false;
  assert.notEqual(notes(o).offsite, "ok");
  await none("offsite not ok", async () => (await begin(o, AWAY, o.away)).ticket, 403);
  // A ticket given while it was ok, taken after it no longer is.
  o.world.publicCallback = true;
  const late = new URL((await ask(o.server, { ...AWAY, path: "/api/connections/oauth/ticket", cookie: o.away, body: { id: "notes" } })).json.start);
  o.world.publicCallback = false;
  await none("offsite no longer ok at /oauth/start", () => ask(o.server, { ...AWAY, path: late.pathname + late.search }), 400);
  // Every refusal is a line of the log, with its reason.
  assert.ok(o.logged.filter((l) => l.startsWith("oauth: refused")).length >= 20, o.logged.join("\n"));
});

test("from elsewhere, with a session of two-step verification, adding, removing and typing a key are let through: each answered on its own merits, never refused as this computer's alone", async (t) => {
  const o = office(t);
  for (const [path, body] of [
    ["/api/connections", { source: "kind:line", name: "again" }],
    ["/api/connections", { source: "remote", name: "x", url: "https://mcp.example.com/x", fields: { "header:Authorization": "Bearer y" } }],
    ["/api/connections/remove", { id: "notes" }],
    ["/api/connections/signin", { id: "notes" }],
    ["/api/connections/remote", { name: "x", url: "https://mcp.example.com/x" }],
  ] as const) {
    const r = await ask(o.server, { ...AWAY, path, cookie: o.away, body });
    assert.notEqual(r.json?.why, "local-only", `${path} ${JSON.stringify(body)}`);
    assert.notEqual(r.status, 401, `${path}: signed in`);
  }
  assert.ok(!o.connections.list.some((c) => c.id === "notes"), "removed from elsewhere");
  // Not signed in: nothing.
  assert.equal((await ask(o.server, { ...AWAY, path: "/api/connections/remove", body: { id: "x" } })).status, 401);
});

test("what is answered and logged along the way holds no token, code or state", async (t) => {
  const o = office(t);
  const seen: string[] = [];
  for (const from of [HERE, AWAY] as const) {
    const b = await begin(o, from, from === AWAY ? o.away : o.hereByPassword);
    const answer = signsIn(b.started!.headers.location);
    seen.push(answer.code, answer.state);
    await back(o, from, answer.query, "made-up");
    await back(o, from, answer.query, b.oauthCookie);
    await back(o, from, answer.query, b.oauthCookie);
    const kept = o.secrets.read("notes")!;
    seen.push(kept.accessToken, String(kept.refreshToken));
    o.secrets.remove("notes");
  }
  const all = `${o.logged.join("\n")}\n${o.said.join("\n")}`;
  assert.match(all, /oauth: ticket|oauth: refused/);
  for (const secret of seen) assert.ok(secret && !all.includes(secret) && !all.includes(encodeURIComponent(secret)), `${secret.slice(0, 14)}… is neither answered nor logged`);
  assert.doesNotMatch(all, /at-CANARY|rt-CANARY|code-CANARY/);
});
