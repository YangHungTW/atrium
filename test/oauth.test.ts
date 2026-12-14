// OAuth for remote MCP servers: discovery, PKCE S256, registration, the answer on 127.0.0.1,
// renewal and revocation, against an authorization server of the test's own (HTTPS on this computer).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { bearerChallenge, callbackUrls, MAC_ONLY_SIGN_IN, OAuth, OAuthError, pkce } from "../src/hub/oauth.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { tlsServer, type TlsServer } from "./tls.ts";
import { tmp } from "./repo.ts";
import { Readable } from "node:stream";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { bindTwoStep } from "./two-step.ts";

const DNS = { "mcp.example.com": "1.2.3.4", "auth.example.com": "5.6.7.8" };

/** What the fake servers saw, and how they answer. */
const as = {
  tokens: [] as Record<string, string>[],
  registrations: [] as any[],
  revocations: [] as Record<string, string>[],
  challenges: new Map<string, string>(),
  serial: 0,
  /** The refresh token that is still good. */
  current: "",
  revokeStatus: 200,
  /** The access token the MCP server takes now, and every request any of the fake servers got. */
  access: "",
  requests: 0,
};

function form(text: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(text));
}

function metadata(v: string) {
  const base = `https://auth.example.com/${v}`;
  return {
    issuer: v === "wrongissuer" ? "https://evil.example.com/x" : base,
    authorization_endpoint: v === "httpauth" ? `http://auth.example.com/${v}/authorize` : `${base}/authorize`,
    token_endpoint: v === "meta169" ? "https://169.254.169.254/token" : v === "metamapped" ? "https://[::ffff:a00:102]/token" : `${base}/token`,
    registration_endpoint: `${base}/register`,
    revocation_endpoint: `${base}/revoke`,
    code_challenge_methods_supported: v === "nos256" ? ["plain"] : ["S256"],
  };
}

function issue(res: ServerResponse) {
  const n = ++as.serial;
  as.current = `rt-CANARY-${n}`;
  as.access = `at-CANARY-${n}`;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ access_token: `at-CANARY-${n}`, refresh_token: as.current, token_type: "Bearer", expires_in: 3600, scope: "mcp:read" }));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
  let text = "";
  for await (const c of req) text += c;
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const host = String(req.headers.host);
  as.requests++;
  // The MCP server itself: it takes only the access token issued last.
  if (host === "mcp.example.com" && url.pathname === "/m/good" && req.method === "POST") {
    if (req.headers.authorization !== `Bearer ${as.access}` || !as.access) {
      res.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/m/good"' });
      return void res.end();
    }
    const m = JSON.parse(text);
    if (m.id === undefined) { res.writeHead(202); return void res.end(); }
    const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "good", version: "0" } }
      : m.method === "tools/list" ? { tools: [{ name: "list_notes", description: "List notes.", inputSchema: { type: "object" } }] }
      : { content: [{ type: "text", text: "two notes" }] };
    return json(200, { jsonrpc: "2.0", id: m.id, result });
  }
  const prm = /^\/\.well-known\/oauth-protected-resource\/m\/([\w-]+)$/.exec(url.pathname);
  if (host === "mcp.example.com" && prm) return json(200, { resource: `https://mcp.example.com/m/${prm[1]}`, authorization_servers: [`https://auth.example.com/${prm[1]}`], scopes_supported: ["mcp:read"] });
  const meta = /^\/\.well-known\/oauth-authorization-server\/([\w-]+)$/.exec(url.pathname);
  if (host === "auth.example.com" && meta) return json(200, metadata(meta[1]));
  const ep = /^\/([\w-]+)\/(register|token|revoke)$/.exec(url.pathname);
  if (host === "auth.example.com" && ep && req.method === "POST") {
    if (ep[2] === "register") {
      const body = JSON.parse(text);
      // Like Vercel: a client only for a redirect back to this Mac.
      if (ep[1] === "localonly" && !String(body.redirect_uris?.[0]).startsWith("http://127.0.0.1")) return json(400, { error: "invalid_redirect_uri", error_description: "The provided redirect URIs are not approved for use by this authorization server." });
      as.registrations.push(body);
      return json(201, { client_id: `client-${as.registrations.length}`, redirect_uris: body.redirect_uris });
    }
    if (ep[2] === "revoke") { as.revocations.push(form(text)); res.writeHead(as.revokeStatus); return void res.end(); }
    const f = form(text);
    as.tokens.push(f);
    if (f.grant_type === "authorization_code") {
      const challenge = as.challenges.get(f.code);
      if (!challenge || createHash("sha256").update(f.code_verifier ?? "").digest("base64url") !== challenge) return json(400, { error: "invalid_grant", error_description: `bad verifier for ${f.code}` });
      return issue(res);
    }
    if (f.grant_type === "refresh_token") {
      if (f.refresh_token !== as.current) return json(400, { error: "invalid_grant", error_description: `unknown ${f.refresh_token}` });
      await new Promise((r) => setTimeout(r, 30));
      return issue(res);
    }
  }
  res.writeHead(404); res.end();
}

let tls: TlsServer;
before(async () => { tls = await tlsServer(["mcp.example.com", "auth.example.com"], (q, s) => void handle(q, s)); });
after(() => tls.close());

/** An OAuth whose log is a hub.log of the test's, and whose requests reach the fake servers. */
function world(now = () => Date.now()) {
  const dir = tmp("atrium-oauth-"), hubLog = join(dir, "hub.log");
  writeFileSync(hubLog, "");
  const log = (line: string) => appendFileSync(hubLog, `${line}\n`);
  const secrets = new Secrets(dir);
  return { dir, hubLog, log, secrets, oauth: new OAuth({ secrets, fetch: tls.fetch(DNS, log), log, now }) };
}

/**
 * The user's browser: it is shown the sign-in page, signs in (the code is code-CANARY-<n>), and
 * goes to the redirect URI. A wrong state is sent first, which must be refused with nothing exchanged.
 */
function browser(seen: { page?: URL; wrong?: number; tokensAtWrong?: number }) {
  return (page: string) => {
    void (async () => {
      const u = new URL(page);
      seen.page = u;
      const code = `code-CANARY-${as.challenges.size + 1}`;
      as.challenges.set(code, u.searchParams.get("code_challenge")!);
      const back = new URL(u.searchParams.get("redirect_uri")!);
      const before = as.tokens.length;
      seen.wrong = (await fetch(`${back.href}?code=${code}&state=not-this-one`)).status;
      seen.tokensAtWrong = as.tokens.length - before;
      await fetch(`${back.href}?code=${code}&state=${u.searchParams.get("state")}`);
    })();
  };
}

test("PKCE and state: a verifier of at least 43 characters and its S256 challenge; a Bearer challenge read", () => {
  const { verifier, challenge } = pkce();
  assert.ok(verifier.length >= 43 && /^[A-Za-z0-9_-]+$/.test(verifier));
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
  assert.notEqual(pkce().verifier, verifier);
  assert.deepEqual(bearerChallenge('Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/m/good", scope="a b"'), { error: "invalid_token", resource_metadata: "https://mcp.example.com/.well-known/oauth-protected-resource/m/good", scope: "a b" });
  assert.deepEqual(bearerChallenge("Basic realm=x"), {});
});

test("signing in: discovered, registered (no client secret), S256 in the page, the answer only on 127.0.0.1 and only with its state, the code exchanged with its verifier and resource", async () => {
  const w = world(), seen: Parameters<typeof browser>[0] = {};
  let address: AddressInfo | undefined;
  const regs = as.registrations.length, tokens = as.tokens.length;
  const got = await w.oauth.signIn("conn1", { url: "https://mcp.example.com/m/good", open: browser(seen), listening: (a) => { address = a; } });
  assert.equal(address!.address, "127.0.0.1", "the answer is awaited on this computer only");
  assert.equal(address!.family, "IPv4");

  const page = seen.page!;
  assert.equal(page.origin + page.pathname, "https://auth.example.com/good/authorize");
  assert.equal(page.searchParams.get("code_challenge_method"), "S256");
  assert.match(page.searchParams.get("code_challenge")!, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(Buffer.from(page.searchParams.get("state")!, "base64url").length >= 16, "state of at least 128 bits");
  assert.equal(page.searchParams.get("resource"), "https://mcp.example.com/m/good");
  assert.equal(page.searchParams.get("scope"), "mcp:read");
  assert.equal(page.searchParams.get("redirect_uri"), `http://127.0.0.1:${address!.port}/callback`);

  assert.equal(seen.wrong, 400, "a wrong state is refused");
  assert.equal(seen.tokensAtWrong, 0, "and nothing was exchanged for it");
  assert.equal(as.registrations.length, regs + 1);
  assert.deepEqual(as.registrations.at(-1).redirect_uris, [page.searchParams.get("redirect_uri")]);
  assert.equal(as.registrations.at(-1).token_endpoint_auth_method, "none");

  assert.equal(as.tokens.length, tokens + 1);
  const exchange = as.tokens.at(-1)!;
  assert.equal(exchange.grant_type, "authorization_code");
  assert.match(exchange.code_verifier, /^[A-Za-z0-9_-]{43,}$/);
  assert.equal(exchange.resource, "https://mcp.example.com/m/good");
  assert.equal(exchange.client_id, `client-${as.registrations.length}`);

  const kept = w.secrets.read("conn1")!;
  assert.match(kept.accessToken, /^at-CANARY-/);
  assert.match(String(kept.refreshToken), /^rt-CANARY-/);
  assert.equal(got.issuer, "https://auth.example.com/good");
  assert.equal(JSON.stringify(got).includes("CANARY"), false, "what it resolves with holds no token");

  // The callback port is closed once answered.
  await assert.rejects(fetch(page.searchParams.get("redirect_uri")!));
});

test("a client id the user typed in is used instead of registering one", async () => {
  const w = world(), regs = as.registrations.length, seen: Parameters<typeof browser>[0] = {};
  await w.oauth.signIn("typed", { url: "https://mcp.example.com/m/good", clientId: "my-own-client", open: browser(seen) });
  assert.equal(as.registrations.length, regs);
  assert.equal(seen.page!.searchParams.get("client_id"), "my-own-client");
  assert.equal(as.tokens.at(-1)!.client_id, "my-own-client");
});

test("refused before anything is opened: no S256, another issuer, an authorization page not on https, a token endpoint inside the network", async () => {
  const w = world();
  const tokens = as.tokens.length;
  let opened = 0;
  const open = () => { opened++; };
  await assert.rejects(w.oauth.signIn("x", { url: "https://mcp.example.com/m/nos256", open }), /PKCE S256/);
  await assert.rejects(w.oauth.signIn("x", { url: "https://mcp.example.com/m/wrongissuer", open }), /another issuer/);
  await assert.rejects(w.oauth.signIn("x", { url: "https://mcp.example.com/m/httpauth", open }), /authorization_endpoint .* refused: only https/);
  await assert.rejects(w.oauth.signIn("x", { url: "https://mcp.example.com/m/meta169", open }), /token_endpoint .*refused: 169\.254\.169\.254 is a private/);
  await assert.rejects(w.oauth.signIn("x", { url: "https://mcp.example.com/m/metamapped", open }), /token_endpoint .*refused: ::ffff:a00:102 is a private/);
  assert.equal(opened, 0, "the user was never sent to sign in");
  assert.equal(as.tokens.length, tokens, "no token was asked for");
});

test("the sign-in can be cancelled, and runs out", async () => {
  const w = world(), stop = new AbortController();
  let address: AddressInfo | undefined;
  const p = w.oauth.signIn("c", { url: "https://mcp.example.com/m/good", open: () => stop.abort(), signal: stop.signal, listening: (a) => { address = a; } });
  await assert.rejects(p, (e: any) => e instanceof OAuthError && e.why === "cancelled");
  await assert.rejects(fetch(`http://127.0.0.1:${address!.port}/callback`), "the port is closed");
  await assert.rejects(w.oauth.signIn("t", { url: "https://mcp.example.com/m/good", open: () => {}, timeoutMs: 200 }), (e: any) => e instanceof OAuthError && e.why === "timeout");
});

test("renewing: a minute before it runs out, or once for many 401s at the same time; the rotated refresh token kept; only to the origin it is for", async () => {
  let clock = Date.now();
  const w = world(() => clock), seen: Parameters<typeof browser>[0] = {};
  await w.oauth.signIn("r", { url: "https://mcp.example.com/m/good", open: browser(seen) });
  const first = w.secrets.read("r")!;
  assert.deepEqual(await w.oauth.headers("r", "https://mcp.example.com/m/good"), { authorization: `Bearer ${first.accessToken}` });
  await assert.rejects(w.oauth.headers("r", "https://other.example.com/m/good"), /not sent/);

  // Two requests answered 401 at the same time: one renewal.
  const refreshes = () => as.tokens.filter((t) => t.grant_type === "refresh_token").length;
  const before = refreshes();
  const [a, b] = await Promise.all([w.oauth.renew("r", first.accessToken), w.oauth.renew("r", first.accessToken)]);
  assert.equal(refreshes(), before + 1, "renewed once");
  assert.equal(a.accessToken, b.accessToken);
  assert.notEqual(a.accessToken, first.accessToken);
  // A third that saw the old token: given the new one, not renewed again.
  assert.equal((await w.oauth.renew("r", first.accessToken)).accessToken, a.accessToken);
  assert.equal(refreshes(), before + 1);
  const second = w.secrets.read("r")!;
  assert.notEqual(second.refreshToken, first.refreshToken, "the rotated refresh token is what is kept");
  assert.equal(second.refreshToken, as.current);
  assert.equal(as.tokens.at(-1)!.resource, "https://mcp.example.com/m/good");

  // 30 seconds before it runs out: renewed before it is used.
  clock = second.expiresAt! - 30_000;
  const h = await w.oauth.headers("r", "https://mcp.example.com/m/good");
  assert.equal(refreshes(), before + 2);
  assert.equal(h.authorization, `Bearer ${w.secrets.read("r")!.accessToken}`);
});

test("a refresh token the server no longer takes (invalid_grant): expired, to sign in again", async () => {
  const w = world(), seen: Parameters<typeof browser>[0] = {};
  await w.oauth.signIn("e", { url: "https://mcp.example.com/m/good", open: browser(seen) });
  as.current = "revoked-elsewhere";
  const err = await w.oauth.renew("e").catch((e) => e);
  assert.ok(err instanceof OAuthError);
  assert.equal(err.why, "expired");
  assert.match(err.message, /token refresh failed/, "what connect.ts reads as an expired sign-in");
});

test("revoking: the refresh token and then the access token at the server, and forgotten here even when it fails", async () => {
  const w = world(), seen: Parameters<typeof browser>[0] = {};
  await w.oauth.signIn("v", { url: "https://mcp.example.com/m/good", open: browser(seen) });
  const kept = w.secrets.read("v")!;
  as.revocations = [];
  const done = await w.oauth.revoke("v");
  assert.equal(done.revoked, true);
  assert.deepEqual(as.revocations.map((r) => [r.token_type_hint, r.token]), [["refresh_token", kept.refreshToken], ["access_token", kept.accessToken]]);
  assert.equal(w.secrets.read("v"), undefined);
  assert.equal(existsSync(w.secrets.path("v")), false);

  await w.oauth.signIn("v2", { url: "https://mcp.example.com/m/good", open: browser({}) });
  as.revokeStatus = 500;
  try {
    const failed = await w.oauth.revoke("v2");
    assert.equal(failed.revoked, false);
    assert.match(failed.said, /did not confirm/);
    assert.equal(w.secrets.read("v2"), undefined, "forgotten here all the same");
  } finally { as.revokeStatus = 200; }
});

test("hub.log after signing in, renewing and a failed renewal holds no token, code or verifier", async () => {
  const w = world(), seen: Parameters<typeof browser>[0] = {};
  await w.oauth.signIn("l", { url: "https://mcp.example.com/m/good", open: browser(seen) });
  const kept = w.secrets.read("l")!;
  await w.oauth.renew("l", kept.accessToken);
  as.current = "gone";
  await w.oauth.renew("l").catch((e) => w.log(`[connection l] ${e.message}`));
  await w.oauth.signIn("l2", { url: "https://mcp.example.com/m/meta169", open: () => {} }).catch((e) => w.log(`[connection l2] ${e.message}`));
  await w.oauth.revoke("l");
  const text = readFileSync(w.hubLog, "utf8");
  assert.ok(text.split("\n").length > 6, "the steps are logged");
  assert.match(text, /signed in at https:\/\/auth\.example\.com\/good/);
  assert.doesNotMatch(text, /CANARY/);
  assert.doesNotMatch(text, /code_verifier|state=/);
});

// ---- OAuth in connections: signed in, renewed, revoked, on this computer only ------------------

const PORT = 4800;
/** A NAS on the home network, signed in to the office. */
const NAS = "::ffff:10.0.1.20";

/** One request to the hub as it would come from `from`, without a network. */
function ask(server: any, q: { path: string; from: string; cookie?: string; body?: unknown }): Promise<{ status: number; json: any; text: string }> {
  return new Promise((done) => {
    const body = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const local = q.from === "127.0.0.1";
    const headers = { host: local ? `127.0.0.1:${PORT}` : `10.0.1.3:${PORT}`, "content-type": "application/json", ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}) };
    const req = Object.assign(Readable.from(body), { method: q.body === undefined ? "GET" : "POST", url: q.path, headers, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200, setHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer) { const text = String(data ?? ""); let json: any; try { json = JSON.parse(text); } catch { json = undefined; } done({ status: this.statusCode, json, text }); },
    };
    server.emit("request", req, res);
  });
}

/** A hub of the test's: a remote connection to the MCP server above, its sign-in with OAuth, and the page's API. */
async function office(extraKinds: Kind[] = []) {
  const w = world(), dir = w.dir;
  const store = new Store(join(dir, "atrium.sqlite"));
  const connections = new Connections({ store, file: () => ({}), kinds: extraKinds, callMs: 5000, fetch: tls.fetch(DNS, w.log), log: w.log, oauth: w.oauth });
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections });
  as.access = "";
  const id = await connections.addRemote({ name: "notes", url: "https://mcp.example.com/m/good", transport: "http", oauth: { scopes: ["mcp:read"] } });
  const view = () => connections.list.find((c) => c.id === id)!;
  return { ...w, store, connections, server, session, id, view, close: () => { connections.close(); store.close(); } };
}

/** Sign in from the page (on this computer), the browser of the test's doing the rest; until it says how it ended. */
async function signIn(o: Awaited<ReturnType<typeof office>>, open = browser({})) {
  const r = await ask(o.server, { path: "/api/connections/signin", from: "127.0.0.1", body: { id: o.id } });
  assert.equal(r.status, 200, r.text);
  // The page is given the sign-in page to open: the test's browser opens it.
  for (let i = 0; i < 100 && !o.view().signInNow?.url; i++) await new Promise((x) => setTimeout(x, 10));
  open(o.view().signInNow!.url!);
  for (let i = 0; i < 300 && o.view().signInNow?.state === "running"; i++) await new Promise((x) => setTimeout(x, 10));
  return o.view();
}

test("a remote server that says 401: not signed in, said on the page; signed in from this computer, its tokens kept by OAuth alone (not in atrium.sqlite, not in the store)", async () => {
  const o = await office();
  try {
    let c = o.view();
    assert.deepEqual([c.authError?.kind, c.signedIn, c.known.length], ["missing", false, 0], "its 401 says it is not signed in here");
    const page = await ask(o.server, { path: "/api/connections", from: "127.0.0.1" });
    assert.equal(page.json.connections[0].signedIn, false);

    c = await signIn(o);
    assert.equal(c.signInNow?.state, "done", JSON.stringify(c.signInNow));
    assert.deepEqual([c.signedIn, c.authError, c.known.map((t) => t.name), c.tools], [true, undefined, ["list_notes"], []]);
    const page2 = (await ask(o.server, { path: "/api/connections", from: "127.0.0.1" })).text;
    assert.doesNotMatch(page2, /CANARY/);

    const secret = o.secrets.read(o.id)!;
    assert.match(secret.accessToken, /^at-CANARY-/);
    assert.ok(existsSync(o.secrets.path(o.id)));
    const db = readFileSync(join(o.dir, "atrium.sqlite"));
    for (const t of [secret.accessToken, secret.refreshToken!]) {
      assert.equal(db.includes(Buffer.from(t)), false, `${t} is not in atrium.sqlite`);
      assert.equal(JSON.stringify(o.store.get("connections")).includes(t), false, `${t} is not in the store`);
    }
    o.connections.update(o.id, { everyone: true, tools: ["list_notes"] });
    assert.match(await o.connections.call("main", "notes", "list_notes", {}), /two notes/);
  } finally { o.close(); }
});

test("a token that ran out is renewed by itself and the call asked once more; a renewal refused says the sign-in ran out; revoked, oauth.json is gone and it shows signed out", async () => {
  const o = await office();
  try {
    await signIn(o);
    o.connections.update(o.id, { everyone: true, tools: ["list_notes"] });
    assert.match(await o.connections.call("main", "notes", "list_notes", {}), /two notes/);

    // The server no longer takes the token it gave: 401, renewed with the refresh token, asked again.
    const was = o.secrets.read(o.id)!.accessToken, refreshes = as.tokens.filter((t) => t.grant_type === "refresh_token").length;
    as.access = "at-gone";
    o.connections.close();
    // The next token issued is the one the server takes.
    const next = as.serial + 1;
    const out = await o.connections.call("main", "notes", "list_notes", {});
    assert.match(out, /two notes/, out);
    assert.equal(as.tokens.filter((t) => t.grant_type === "refresh_token").length, refreshes + 1, "renewed once");
    assert.equal(o.secrets.read(o.id)!.accessToken, `at-CANARY-${next}`);
    assert.notEqual(o.secrets.read(o.id)!.accessToken, was);
    assert.equal(o.view().authError, undefined);

    // Renewal refused (the refresh token is no longer good): the sign-in ran out, said on the page in the user's words.
    as.access = "at-gone-again";
    as.current = "rt-not-this";
    o.connections.close();
    assert.match(await o.connections.call("main", "notes", "list_notes", {}), /401/);
    assert.equal(o.view().authError?.kind, "expired");

    // Signed in again, then revoked from this computer: the tokens kept here are deleted, the connection stays, signed out.
    await signIn(o);
    assert.equal(o.view().signedIn, true);
    const revocations = as.revocations.length;
    const r = await ask(o.server, { path: "/api/connections/revoke", from: "127.0.0.1", body: { id: o.id } });
    assert.equal(r.status, 200, r.text);
    assert.equal(as.revocations.length, revocations + 2, "the refresh token, then the access token");
    assert.equal(existsSync(o.secrets.path(o.id)), false, "oauth.json is deleted");
    const after = r.json.connections.find((c: any) => c.id === o.id);
    assert.deepEqual([after.signedIn, after.authError.kind], [false, "missing"]);
    assert.match(await o.connections.call("main", "notes", "list_notes", {}), /401/);

    // Deleting one that is signed in revokes its sign-in first.
    await signIn(o);
    const before = as.revocations.length;
    await o.connections.remove(o.id);
    assert.equal(as.revocations.length, before + 2);
    assert.equal(existsSync(o.secrets.path(o.id)), false);
  } finally { o.close(); }
});

test("from a NAS on the home network, signed in to the office: revoking is done as here, the service asked to end it and the token deleted", async () => {
  const o = await office();
  try {
    await signIn(o);
    const revocations = as.revocations.length;
    const r = await ask(o.server, { path: "/api/connections/revoke", from: NAS, cookie: o.session, body: { id: o.id } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(as.revocations.length > revocations, "the service was asked to end it");
    assert.ok(!existsSync(o.secrets.path(o.id)), "the token is deleted");
    assert.deepEqual([r.json.local, r.json.connections[0].signedIn], [false, false]);
    // Not signed in to the office: nothing.
    assert.equal((await ask(o.server, { path: "/api/connections/revoke", from: NAS, body: { id: o.id } })).status, 401);
  } finally { o.close(); }
});

test("a sign-in under way is shown with its address here and to a page signed in from elsewhere alike", async () => {
  let release!: () => void;
  const waiting = new Promise<void>((r) => { release = r; });
  const kind: Kind = {
    id: "mail", label: "Mail", note: "", fields: [], launch: () => ({ command: "never" }),
    signIn: { fields: [], again: () => ({}), start: async (_a, to) => { to.open("https://auth.example.com/good/authorize?state=CANARY-state&client_id=x"); await waiting; throw new Error("stopped"); } },
  };
  const o = await office([kind]);
  try {
    o.connections.signIn({ source: "kind:mail" });
    // The remote one's sign-in, its browser not yet back.
    const r = await ask(o.server, { path: "/api/connections/signin", from: "127.0.0.1", body: { id: o.id } });
    assert.equal(r.status, 200);
    for (let i = 0; i < 100 && !o.view().signInNow?.url; i++) await new Promise((x) => setTimeout(x, 10));
    const here = await ask(o.server, { path: "/api/connections", from: "127.0.0.1" });
    assert.match(here.json.catalog.find((x: any) => x.source === "kind:mail").signIn.now.url, /^https:\/\/auth\.example\.com\/good\/authorize/);
    assert.match(here.json.connections[0].signInNow.url, /^https:\/\/auth\.example\.com\/good\/authorize/);

    // Signed in from elsewhere, the page there is told the same: it may finish the sign-in itself.
    const far = await ask(o.server, { path: "/api/connections", from: NAS, cookie: o.session });
    assert.equal(far.status, 200);
    const mail = far.json.catalog.find((x: any) => x.source === "kind:mail");
    assert.equal(mail.signIn.now.state, "running");
    assert.match(mail.signIn.now.url, /^https:\/\/auth\.example\.com\/good\/authorize/);
    assert.match(far.json.connections[0].signInNow.url, /^https:\/\/auth\.example\.com\/good\/authorize/);
    // Not signed in, nothing at all.
    assert.equal((await ask(o.server, { path: "/api/connections", from: NAS })).status, 401);
  } finally {
    release();
    o.connections.cancelSignIn({ id: o.id });
    o.connections.cancelSignIn({ source: "kind:mail" });
    o.close();
  }
});

// ---- the hub's own callback: begin, then finish (on this computer or through the NAS) ----

const HERE_CB = "http://127.0.0.1:4800/oauth/callback", PUBLIC_CB = "https://office.example.com/oauth/callback";

/** An OAuth that takes the hub's own callbacks, on a clock of the test's. */
function halves(clock = { now: 1_000_000 }) {
  const w = world(() => clock.now);
  const oauth = new OAuth({ secrets: w.secrets, fetch: tls.fetch(DNS, w.log), log: w.log, now: () => clock.now, redirects: callbackUrls(4800, "office.example.com") });
  return { ...w, oauth, clock };
}

/** The service's page as the browser is shown it: the user signs in, and comes back with a code (code-CANARY-<n>) and the state. */
function signsIn(page: string): { code: string; state: string; redirect: string } {
  const u = new URL(page);
  const code = `code-CANARY-${as.challenges.size + 1}`;
  as.challenges.set(code, u.searchParams.get("code_challenge")!);
  return { code, state: u.searchParams.get("state")!, redirect: u.searchParams.get("redirect_uri")! };
}

const begun = (oauth: OAuth, redirect = PUBLIC_CB, id = "notion") => oauth.begin({ connectionId: id, url: "https://mcp.example.com/m/good", redirect, session: "session-CANARY", cookie: "cookie-CANARY" });

test("callbackUrls: this computer's two names, and https at the first name of ATRIUM_HOSTS; none public without one", () => {
  assert.deepEqual(callbackUrls(4800, "office.example.com"), ["http://127.0.0.1:4800/oauth/callback", "http://localhost:4800/oauth/callback", "https://office.example.com/oauth/callback"]);
  assert.deepEqual(callbackUrls(4801, " 10.0.1.3:4801, mac.local:4801 ,Office.Example.com"), ["http://127.0.0.1:4801/oauth/callback", "http://localhost:4801/oauth/callback", "https://office.example.com/oauth/callback"], "addresses and .local are skipped, the name is lower case");
  assert.deepEqual(callbackUrls(4800, undefined), ["http://127.0.0.1:4800/oauth/callback", "http://localhost:4800/oauth/callback"]);
  assert.deepEqual(callbackUrls(4800, "[::1]:4800, 127.0.0.1, localhost"), ["http://127.0.0.1:4800/oauth/callback", "http://localhost:4800/oauth/callback"]);
});

test("begin and finish: S256 and a state of 256 bits in the page, the answer taken with the same session and cookie, the code exchanged with its verifier", async () => {
  const w = halves(), tokens = as.tokens.length;
  const { page } = await begun(w.oauth);
  const u = new URL(page);
  assert.equal(u.origin + u.pathname, "https://auth.example.com/good/authorize");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(Buffer.from(u.searchParams.get("state")!, "base64url").length, 32, "a state of 256 bits");
  assert.equal(u.searchParams.get("redirect_uri"), PUBLIC_CB);
  assert.equal(as.tokens.length, tokens, "nothing is exchanged before the answer");
  const back = signsIn(page);
  const got = await w.oauth.finish({ ...back, session: "session-CANARY", cookie: "cookie-CANARY" });
  assert.equal(got.connectionId, "notion");
  assert.equal(got.issuer, "https://auth.example.com/good");
  const exchange = as.tokens.at(-1)!;
  assert.equal(exchange.grant_type, "authorization_code");
  assert.match(exchange.code_verifier, /^[A-Za-z0-9_-]{43,}$/, "the token request carries the verifier");
  assert.equal(exchange.redirect_uri, PUBLIC_CB);
  assert.equal(exchange.code_verifier.length > 0 && !page.includes(exchange.code_verifier), true, "the verifier was never in the page");
  assert.match(w.secrets.read("notion")!.accessToken, /^at-CANARY-/);
});

test("finish refuses, and exchanges nothing: the state again, after 5 minutes and a second, another cookie, another session, another callback", async () => {
  const w = halves();
  const answer = async (change: (b: { code: string; state: string; redirect: string; session: string; cookie: string }) => void, redirect = PUBLIC_CB) => {
    const back = { ...signsIn((await begun(w.oauth, redirect)).page), session: "session-CANARY", cookie: "cookie-CANARY" };
    change(back);
    return back;
  };
  const refused = async (back: Parameters<OAuth["finish"]>[0], what: string) => {
    const before = as.tokens.length;
    await assert.rejects(w.oauth.finish(back), (e: any) => e instanceof OAuthError && !/CANARY/.test(e.message), what);
    assert.equal(as.tokens.length, before, `${what}: nothing exchanged`);
  };
  // Taken once: a second answer with the same state is refused.
  const once = await answer(() => {});
  await w.oauth.finish(once);
  await refused(once, "the state again");
  // 5 minutes are given; a second more is too late (and the state is gone after that).
  const late = await answer(() => { w.clock.now += 5 * 60_000 + 1000; });
  await refused(late, "5 minutes and a second on");
  const onTime = await answer(() => { w.clock.now += 5 * 60_000; });
  await w.oauth.finish(onTime);
  for (const [what, change] of [
    ["another cookie", (b: any) => { b.cookie = "cookie-other"; }],
    ["no cookie", (b: any) => { b.cookie = ""; }],
    ["another session", (b: any) => { b.session = "session-other"; }],
    ["another callback", (b: any) => { b.redirect = HERE_CB; }],
    ["another state", (b: any) => { b.state = "state-made-up"; }],
  ] as const) {
    const back = await answer(change);
    await refused(back, what);
    // And it does not wait for a better try: the state was taken.
    if (what !== "another state") await refused({ ...back, cookie: "cookie-CANARY", session: "session-CANARY", redirect: PUBLIC_CB }, `${what}, then right`);
  }
});

test("begin refuses a redirect URI not of the office's own callbacks, before anything is asked of the service", async () => {
  const w = halves(), requests = as.requests;
  for (const redirect of ["https://evil.example/oauth/callback", "http://127.0.0.1:4801/oauth/callback", "https://office.example.com/callback", `${PUBLIC_CB}?x=1`, "http://office.example.com/oauth/callback"]) {
    await assert.rejects(begun(w.oauth, redirect), /not one of the office's own callback addresses/, redirect);
  }
  const none = new OAuth({ secrets: w.secrets, fetch: tls.fetch(DNS, w.log), log: w.log });
  await assert.rejects(begun(none, HERE_CB), /not one of the office's own callback addresses/, "an OAuth given no callbacks takes none");
  assert.equal(as.requests, requests, "the service was asked nothing");
});

test("registering: once for an authorization server and a redirect URI, then that client again, also after a restart; kept 0600", async () => {
  const w = halves(), regs = as.registrations.length;
  const first = new URL((await begun(w.oauth)).page).searchParams.get("client_id");
  const second = new URL((await begun(w.oauth, PUBLIC_CB, "notion-2")).page).searchParams.get("client_id");
  assert.equal(as.registrations.length, regs + 1, "registered once");
  assert.equal(second, first);
  assert.deepEqual(as.registrations.at(-1).redirect_uris, [PUBLIC_CB]);
  const restarted = new OAuth({ secrets: new Secrets(w.dir), fetch: tls.fetch(DNS, w.log), log: w.log, redirects: callbackUrls(4800, "office.example.com") });
  assert.equal(new URL((await begun(restarted)).page).searchParams.get("client_id"), first, "kept across a restart");
  assert.equal(as.registrations.length, regs + 1);
  const here = new URL((await begun(w.oauth, HERE_CB)).page).searchParams.get("client_id");
  assert.equal(as.registrations.length, regs + 2, "another redirect URI is registered for");
  assert.notEqual(here, first);
  const files = readdirSync(join(w.dir, "connections", ".clients"));
  assert.equal(files.length, 2);
  for (const f of files) assert.equal(statSync(join(w.dir, "connections", ".clients", f)).mode & 0o777, 0o600, f);
  assert.equal(statSync(join(w.dir, "connections", ".clients")).mode & 0o777, 0o700);
});

test("what begin and finish say, resolve with and write to the log holds no token, code or state", async () => {
  const w = halves();
  const said: string[] = [];
  const { page } = await begun(w.oauth);
  const back = signsIn(page);
  said.push(JSON.stringify(await w.oauth.finish({ ...back, session: "session-CANARY", cookie: "cookie-CANARY" })));
  const again = signsIn((await begun(w.oauth)).page);
  for (const wrong of [{ ...again, session: "session-CANARY", cookie: "nope" }, { ...back, session: "session-CANARY", cookie: "cookie-CANARY" }]) {
    try { await w.oauth.finish(wrong); } catch (e: any) { said.push(e.message); }
  }
  const all = `${readFileSync(w.hubLog, "utf8")}\n${said.join("\n")}`;
  assert.match(all, /sign-in begun at|signed in at|refused/, "the log says what was done");
  const kept = w.secrets.read("notion")!;
  for (const secret of [kept.accessToken, String(kept.refreshToken), back.code, back.state, again.code, again.state, "session-CANARY", "cookie-CANARY"]) {
    assert.ok(secret && !all.includes(secret), `${secret.slice(0, 12)}… is not in the log or what was said`);
  }
  assert.doesNotMatch(all, /at-CANARY|rt-CANARY|code-CANARY/);
});

test("a service that lets a sign-in come back to the Mac alone (Vercel): refused from the public address with why, begun on the Mac", async () => {
  const w = halves();
  const at = (redirect: string) => w.oauth.begin({ connectionId: "vercel", url: "https://mcp.example.com/m/localonly", redirect, session: "session-CANARY", cookie: "cookie-CANARY" });
  await assert.rejects(at(PUBLIC_CB), (err: any) => err.message.startsWith(MAC_ONLY_SIGN_IN) && /400 invalid_redirect_uri/.test(err.message));
  const { page } = await at(HERE_CB);
  assert.equal(new URL(page).searchParams.get("redirect_uri"), HERE_CB);
});
