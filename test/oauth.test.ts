// OAuth for remote MCP servers: discovery, PKCE S256, registration, the answer on 127.0.0.1,
// renewal and revocation, against an authorization server of the test's own (HTTPS on this computer).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { bearerChallenge, OAuth, OAuthError, pkce } from "../src/hub/oauth.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { tlsServer, type TlsServer } from "./tls.ts";
import { tmp } from "./repo.ts";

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
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ access_token: `at-CANARY-${n}`, refresh_token: as.current, token_type: "Bearer", expires_in: 3600, scope: "mcp:read" }));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
  let text = "";
  for await (const c of req) text += c;
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const host = String(req.headers.host);
  const prm = /^\/\.well-known\/oauth-protected-resource\/m\/([\w-]+)$/.exec(url.pathname);
  if (host === "mcp.example.com" && prm) return json(200, { resource: `https://mcp.example.com/m/${prm[1]}`, authorization_servers: [`https://auth.example.com/${prm[1]}`], scopes_supported: ["mcp:read"] });
  const meta = /^\/\.well-known\/oauth-authorization-server\/([\w-]+)$/.exec(url.pathname);
  if (host === "auth.example.com" && meta) return json(200, metadata(meta[1]));
  const ep = /^\/([\w-]+)\/(register|token|revoke)$/.exec(url.pathname);
  if (host === "auth.example.com" && ep && req.method === "POST") {
    if (ep[2] === "register") {
      const body = JSON.parse(text);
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
