// Signing in to a remote MCP server by OAuth 2.1, the way the MCP authorization spec asks:
// where to sign in is found from the server itself (RFC 9728, then RFC 8414 or OpenID Connect
// discovery), the hub registers itself as a client (RFC 7591) unless the user typed one in, the
// user signs in in their browser on this computer with PKCE S256, and the answer comes back to a
// port on 127.0.0.1 only. Tokens are kept with Secrets (a 0600 file), renewed before they run
// out or when the server says 401 (one renewal at a time), sent only to the server they were
// issued for, and revoked on the server before they are forgotten here. Every request goes
// through safeFetch: no metadata, registration or token endpoint inside this computer's network.
// Nothing here writes a token, a code or a verifier to the log.
//
// The hub's own callback (/oauth/callback, on this computer or at its public name through the NAS)
// signs in in two halves: begin() keeps what the answer must match (the state, once, for
// SIGN_IN_MS; the verifier; the connection, the redirect URI, and the hashes of the session that
// began it and of its atrium_oauth cookie) and gives the page to open; finish() takes the answer
// only when all of it matches, and only then exchanges the code.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { isIP, type AddressInfo } from "node:net";
import { redactUrl, safeFetch as defaultFetch, staticUrlProblem, type SafeFetch } from "./safe-net.ts";
import type { OAuthSecret, Secrets } from "./secrets.ts";

/** Why signing in or renewing did not work: `expired` means the user must sign in again. */
/** What a service that lets a sign-in come back to the Mac alone is refused with. */
export const MAC_ONLY_SIGN_IN = "this service lets a sign-in come back only to the Mac that runs Atrium (localhost), not to the office's public address";

export class OAuthError extends Error {
  readonly why: "expired" | "timeout" | "cancelled" | "error";
  constructor(message: string, why: OAuthError["why"] = "error") { super(message); this.why = why; }
}

/** Where and how a server's sign-in is done, found from the server itself. */
export interface Discovery {
  /** The MCP server the tokens are for (RFC 8707 `resource`): only its origin is sent them. */
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  scopes?: string[];
  /** false: the authorization server is not sent `resource` (RFC 8707), which it does not know (Google). */
  sendsResource?: false;
}

/** The sign-in may wait this long for the browser to come back. */
export const SIGN_IN_MS = 5 * 60_000;
/** A token this close to running out is renewed before it is used. */
export const RENEW_BEFORE_MS = 60_000;
const SMALL = 256 * 1024;

const b64url = (b: Buffer) => b.toString("base64url");

/** A PKCE pair: a verifier of 43 characters (32 random bytes) and its S256 challenge. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

/** The parameters of a WWW-Authenticate: Bearer header (resource_metadata, scope, error). */
export function bearerChallenge(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header || !/^\s*bearer\b/i.test(header)) return out;
  for (const m of header.matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : m[3];
  return out;
}

/** "https://a.example/x/" and "https://a.example/x" are the same issuer. */
const same = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/** The well-known address under a URL's origin, with its path after it (RFC 8414 §3, RFC 9728 §3). */
function wellKnown(url: URL, name: string): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}/.well-known/${name}${path}`;
}

/** An error field of an OAuth answer, if it is one of the short codes the spec names: never its description, which may echo what was sent. */
const errorCode = (body: any) => (typeof body?.error === "string" && /^[\w.-]{1,64}$/.test(body.error) ? body.error : undefined);

/**
 * The redirect URIs the hub's own callback may be given: this computer's two names for itself on
 * `port`, and its public name, the first of ATRIUM_HOSTS (`hosts`) that is a name (not an address,
 * not this computer's, not .local) as https://<name>/oauth/callback. None public when there is none.
 */
export function callbackUrls(port: number, hosts: string | undefined): string[] {
  const local = [`http://127.0.0.1:${port}/oauth/callback`, `http://localhost:${port}/oauth/callback`];
  for (const raw of (hosts ?? "").split(",")) {
    const host = raw.trim().toLowerCase(), name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (!host || !/^[a-z0-9.-]+(:\d+)?$/.test(host) || isIP(name) || name === "localhost" || name.endsWith(".local") || !name.includes(".")) continue;
    return [...local, `https://${host}/oauth/callback`];
  }
  return local;
}

/** How many begun sign-ins may wait at once (each for SIGN_IN_MS); past that the oldest is dropped. */
const PENDING_MAX = 50;

/** A sign-in begun at the hub's own callback, waiting for its answer: kept here only, never sent anywhere. */
interface Pending {
  connectionId: string;
  redirect: string;
  session: string;
  cookie: string;
  verifier: string;
  found: Discovery;
  client: { id: string; secret?: string };
  /** A provider's own: what the token's scope must be exactly (else it is revoked at once). */
  exactScopes?: string[];
  at: number;
}

export interface BeginOptions {
  connectionId: string;
  /** The MCP server's URL, its 401's WWW-Authenticate, a client the user typed in, and the scopes to ask for when the server does not say. */
  url: string;
  challenge?: string;
  clientId?: string;
  clientSecret?: string;
  scopes?: string[];
  /** One of callbackUrls(): where the service sends the browser back. */
  redirect: string;
  /** The session that begins it, and the atrium_oauth cookie set with it: only their hashes are kept. */
  session: string;
  cookie: string;
  /**
   * A service whose sign-in is written in the hub (Google): its endpoints and the user's client
   * instead of discovering and registering, what else the page is asked, and the exact scopes the
   * token must have.
   */
  provider?: { found: Discovery; client: { id: string; secret?: string }; params?: Record<string, string>; exactScopes?: string[] };
}

export interface FinishOptions {
  state: string;
  code: string;
  /** What the browser that came back holds: the session and the atrium_oauth cookie. */
  session: string;
  cookie: string;
  /** The callback it came back to. */
  redirect: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

export interface OAuthDeps {
  secrets: Secrets;
  /** The redirect URIs begin() takes (callbackUrls()); none: the hub's own callback is not used. */
  redirects?: string[];
  fetch?: SafeFetch;
  /** The hub's log: steps and addresses only. */
  log?: (line: string) => void;
  now?: () => number;
}

export interface SignInOptions {
  /** The MCP server's URL. */
  url: string;
  /** Its 401's WWW-Authenticate, when there was one. */
  challenge?: string;
  /** A client the user registered and typed in: used instead of registering one. */
  clientId?: string;
  clientSecret?: string;
  /** What to ask for when the server does not say (a plugin's scopes). */
  scopes?: string[];
  /** Opens the sign-in page in the user's browser, on this computer. */
  open(url: string): void;
  say?(line: string): void;
  /** Where the answer is awaited (for the page and the tests): always on 127.0.0.1. */
  listening?(address: AddressInfo): void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class OAuth {
  #deps: OAuthDeps;
  #fetch: SafeFetch;
  #renewing = new Map<string, Promise<OAuthSecret>>();
  /** Sign-ins begun at the hub's own callback, by the hash of their state. */
  #pending = new Map<string, Pending>();

  constructor(deps: OAuthDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? defaultFetch;
  }

  #log(line: string): void {
    this.#deps.log?.(`[oauth] ${line}`);
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** JSON from a URL that was checked (safeFetch checks it again, and every redirect). */
  async #json(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; body: any; headers: Record<string, unknown> }> {
    const res = await this.#fetch(url, { ...init, headers: { accept: "application/json", ...(init.headers ?? {}) }, maxBytes: SMALL, timeoutMs: 30_000 });
    let body: any;
    try { body = JSON.parse(res.body.toString("utf8")); } catch { body = undefined; }
    return { status: res.status, body, headers: res.headers };
  }

  /**
   * Find where the server's sign-in is done: its protected resource metadata (named by its 401,
   * or at the well-known address), then its authorization server's metadata, whose issuer must
   * be the one named. Every endpoint is to be https and outside this computer's network, and
   * PKCE S256 is required.
   */
  async discover(mcpUrl: string, challenge?: string, scopes?: string[]): Promise<Discovery> {
    const mcp = new URL(mcpUrl);
    const said = bearerChallenge(challenge);
    let resource = `${mcp.origin}${mcp.pathname}`.replace(/\/+$/, "") || mcp.origin;
    let issuer = mcp.origin, resourceScopes: string[] | undefined;
    const candidates = said.resource_metadata ? [new URL(said.resource_metadata, mcp).href] : [wellKnown(mcp, "oauth-protected-resource"), `${mcp.origin}/.well-known/oauth-protected-resource`];
    let found = false;
    for (const at of [...new Set(candidates)]) {
      const r = await this.#json(at).catch((err) => { if (said.resource_metadata) throw err; return undefined; });
      if (!r || r.status !== 200 || !r.body) continue;
      const named = String(r.body.resource ?? "");
      // Metadata of another server's is not taken for this one's (RFC 9728 §3.3).
      if (!named || new URL(named, mcp).origin !== mcp.origin) throw new OAuthError(`the server's metadata (${redactUrl(at)}) is for another resource`);
      resource = named;
      if (Array.isArray(r.body.authorization_servers) && typeof r.body.authorization_servers[0] === "string") issuer = r.body.authorization_servers[0];
      if (Array.isArray(r.body.scopes_supported)) resourceScopes = r.body.scopes_supported.map(String);
      found = true;
      break;
    }
    if (!found) this.#log(`${redactUrl(mcp)} publishes no resource metadata: its own origin is taken as the authorization server`);
    const issuerProblem = staticUrlProblem(issuer);
    if (issuerProblem) throw new OAuthError(`the authorization server ${redactUrl(issuer)} is refused: ${issuerProblem}`);
    const iss = new URL(issuer);
    const path = iss.pathname.replace(/\/+$/, "");
    let meta: any;
    for (const at of [wellKnown(iss, "oauth-authorization-server"), wellKnown(iss, "openid-configuration"), `${iss.origin}${path}/.well-known/openid-configuration`]) {
      const r = await this.#json(at).catch(() => undefined);
      if (r?.status === 200 && r.body && typeof r.body === "object") { meta = r.body; break; }
    }
    if (!meta) throw new OAuthError(`${redactUrl(issuer)} publishes no authorization server metadata`);
    if (typeof meta.issuer !== "string" || !same(meta.issuer, issuer)) throw new OAuthError(`the authorization server's metadata names another issuer than ${redactUrl(issuer)}: refused`);
    const methods = Array.isArray(meta.code_challenge_methods_supported) ? meta.code_challenge_methods_supported : [];
    if (!methods.includes("S256")) throw new OAuthError(`${redactUrl(issuer)} does not say it supports PKCE S256: refused`);
    const endpoint = (key: string, required: boolean): string | undefined => {
      const v = meta[key];
      if (v === undefined && !required) return undefined;
      if (typeof v !== "string") throw new OAuthError(`${redactUrl(issuer)} names no ${key}`);
      const problem = staticUrlProblem(v);
      if (problem) throw new OAuthError(`${key} ${redactUrl(v)} is refused: ${problem}`);
      return v;
    };
    const scopeList = said.scope ? said.scope.split(/\s+/).filter(Boolean) : resourceScopes?.length ? resourceScopes : scopes;
    return {
      resource,
      issuer,
      authorizationEndpoint: endpoint("authorization_endpoint", true)!,
      tokenEndpoint: endpoint("token_endpoint", true)!,
      registrationEndpoint: endpoint("registration_endpoint", false),
      revocationEndpoint: endpoint("revocation_endpoint", false),
      scopes: scopeList?.length ? scopeList : undefined,
    };
  }

  /**
   * Sign a connection in: the page opened in the user's browser, the answer taken on a port of
   * 127.0.0.1 (once, with the state it was sent with), the code exchanged with its verifier, the
   * tokens kept for `connectionId`. Resolves with what was kept, minus the tokens themselves.
   */
  async signIn(connectionId: string, opts: SignInOptions): Promise<{ issuer: string; scope?: string; expiresAt?: number }> {
    const found = await this.discover(opts.url, opts.challenge, opts.scopes);
    const { verifier, challenge } = pkce();
    const state = b64url(randomBytes(32));
    const waited = this.#callback(state, opts);
    let redirect: string;
    try { redirect = await waited.ready; } catch (err) { waited.close(); throw err; }
    try {
      const client = opts.clientId ? { id: opts.clientId, secret: opts.clientSecret } : await this.#register(found, redirect);
      const page = new URL(found.authorizationEndpoint);
      for (const [k, v] of Object.entries({ response_type: "code", client_id: client.id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state, resource: found.resource, ...(found.scopes ? { scope: found.scopes.join(" ") } : {}) })) page.searchParams.set(k, v);
      opts.say?.("Sign in on the service's page in your browser, and allow what it asks.");
      this.#log(`sign-in started at ${redactUrl(found.issuer)}`);
      opts.open(page.href);
      const code = await waited.code;
      const t = await this.#token(found, client, { grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });
      if (typeof t.access_token !== "string" || !t.access_token) throw new OAuthError("the authorization server gave no access token");
      const secret: OAuthSecret = {
        accessToken: t.access_token,
        refreshToken: typeof t.refresh_token === "string" ? t.refresh_token : undefined,
        tokenType: typeof t.token_type === "string" ? t.token_type : "Bearer",
        expiresAt: Number(t.expires_in) > 0 ? this.#now() + Number(t.expires_in) * 1000 : undefined,
        scope: typeof t.scope === "string" ? t.scope : found.scopes?.join(" "),
        clientId: client.id,
        clientSecret: client.secret,
        resource: found.resource,
        issuer: found.issuer,
        tokenEndpoint: found.tokenEndpoint,
        revocationEndpoint: found.revocationEndpoint,
      };
      this.#deps.secrets.write(connectionId, secret);
      this.#log(`signed in at ${redactUrl(found.issuer)}`);
      return { issuer: found.issuer, scope: secret.scope, expiresAt: secret.expiresAt };
    } finally {
      waited.close();
    }
  }

  /**
   * Begin signing a connection in at the hub's own callback: discovered, registered (once for this
   * authorization server and redirect URI, then that client again), and kept until finish(). Gives
   * the page to open in the browser. A redirect URI not of callbackUrls() is refused first.
   */
  async begin(opts: BeginOptions): Promise<{ page: string }> {
    if (!(this.#deps.redirects ?? []).includes(opts.redirect)) throw new OAuthError("that is not one of the office's own callback addresses");
    if (!opts.session || !opts.cookie) throw new OAuthError("a sign-in is begun by a session, with its cookie");
    const found = opts.provider?.found ?? await this.discover(opts.url, opts.challenge, opts.scopes);
    const client = opts.provider?.client ?? (opts.clientId ? { id: opts.clientId, secret: opts.clientSecret } : await this.#clientFor(found, opts.redirect));
    const { verifier, challenge } = pkce();
    const state = b64url(randomBytes(32)), now = this.#now();
    for (const [key, p] of this.#pending) if (now - p.at > SIGN_IN_MS) this.#pending.delete(key);
    while (this.#pending.size >= PENDING_MAX) this.#pending.delete(this.#pending.keys().next().value!);
    this.#pending.set(sha(state), { connectionId: opts.connectionId, redirect: opts.redirect, session: sha(opts.session), cookie: sha(opts.cookie), verifier, found, client, exactScopes: opts.provider?.exactScopes, at: now });
    const page = new URL(found.authorizationEndpoint);
    const asked = { ...opts.provider?.params, response_type: "code", client_id: client.id, redirect_uri: opts.redirect, code_challenge: challenge, code_challenge_method: "S256", state, ...(found.sendsResource === false ? {} : { resource: found.resource }), ...(found.scopes ? { scope: found.scopes.join(" ") } : {}) };
    for (const [k, v] of Object.entries(asked)) page.searchParams.set(k, v);
    this.#log(`sign-in begun at ${redactUrl(found.issuer)} for ${redactUrl(opts.redirect)}`);
    return { page: page.href };
  }

  /**
   * Finish a sign-in begun with begin(): its state is taken once, within SIGN_IN_MS, and only by
   * the same session and atrium_oauth cookie at the same callback. Anything else is refused before
   * the code is exchanged. The tokens are kept with Secrets; what it resolves with holds none.
   */
  async finish(opts: FinishOptions): Promise<{ connectionId: string; issuer: string; scope?: string; expiresAt?: number }> {
    const key = sha(String(opts.state ?? "")), p = this.#pending.get(key);
    // Taken once, whatever comes of it: a state is never tried twice.
    this.#pending.delete(key);
    const refuse = (why: string): never => {
      this.#log(`sign-in answer refused: ${why}`);
      throw new OAuthError("this is not a sign-in the office began, or it ran out: begin it again");
    };
    if (!p) return refuse("no sign-in waits with that state");
    if (this.#now() - p.at > SIGN_IN_MS) return refuse("it ran out");
    if (!opts.cookie || !sameHash(sha(opts.cookie), p.cookie)) return refuse("not the browser that began it (cookie)");
    if (!opts.session || !sameHash(sha(opts.session), p.session)) return refuse("not the session that began it");
    if (opts.redirect !== p.redirect) return refuse("another callback");
    if (!opts.code) return refuse("no code");
    const t = await this.#token(p.found, p.client, { grant_type: "authorization_code", code: opts.code, redirect_uri: p.redirect, code_verifier: p.verifier });
    if (typeof t.access_token !== "string" || !t.access_token) throw new OAuthError("the authorization server gave no access token");
    const secret: OAuthSecret = {
      accessToken: t.access_token,
      refreshToken: typeof t.refresh_token === "string" ? t.refresh_token : undefined,
      tokenType: typeof t.token_type === "string" ? t.token_type : "Bearer",
      expiresAt: Number(t.expires_in) > 0 ? this.#now() + Number(t.expires_in) * 1000 : undefined,
      scope: typeof t.scope === "string" ? t.scope : p.found.scopes?.join(" "),
      clientId: p.client.id,
      clientSecret: p.client.secret,
      resource: p.found.resource,
      issuer: p.found.issuer,
      tokenEndpoint: p.found.tokenEndpoint,
      revocationEndpoint: p.found.revocationEndpoint,
      ...(p.found.sendsResource === false ? { sendsResource: false } : {}),
    };
    if (p.exactScopes) {
      // Allowed more (or less) than was asked: those tokens are revoked at once and never kept.
      const granted = new Set(String(t.scope ?? "").split(/\s+/).filter(Boolean));
      if (granted.size !== p.exactScopes.length || !p.exactScopes.every((x) => granted.has(x))) {
        const { revoked } = await this.#revokeTokens(secret);
        this.#log(`sign-in refused: the token's scope is not the one asked for; ${revoked ? "revoked at the service" : "revoking it was not confirmed"}`);
        throw new OAuthError(`the service allowed other permissions than the office asked for (${p.exactScopes.join(", ")} alone): the sign-in was ${revoked ? "revoked" : "not kept (revoking it was not confirmed)"}; sign in again`);
      }
    }
    this.#deps.secrets.write(p.connectionId, secret);
    this.#log(`signed in at ${redactUrl(p.found.issuer)}`);
    return { connectionId: p.connectionId, issuer: p.found.issuer, scope: secret.scope, expiresAt: secret.expiresAt };
  }

  /** The client registered at this authorization server for this redirect URI: the one kept, or one registered now and kept. */
  async #clientFor(found: Discovery, redirect: string): Promise<{ id: string; secret?: string }> {
    const kept = this.#deps.secrets.readClient(found.issuer, redirect);
    if (kept) return { id: kept.clientId, secret: kept.clientSecret };
    const client = await this.#register(found, redirect);
    this.#deps.secrets.writeClient({ issuer: found.issuer, redirect, clientId: client.id, ...(client.secret ? { clientSecret: client.secret } : {}) });
    return client;
  }

  /** Register the hub as a public client of the authorization server (RFC 7591), for this sign-in's redirect. */
  async #register(found: Discovery, redirect: string): Promise<{ id: string; secret?: string }> {
    if (!found.registrationEndpoint) throw new OAuthError(`${redactUrl(found.issuer)} does not register clients itself: register one there and type its client id`);
    const r = await this.#json(found.registrationEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Atrium", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    });
    // Some services (Vercel, Dropbox) register a client only for a redirect back to the Mac itself.
    const local = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(redirect);
    if (!local && ["invalid_redirect_uri", "registration_not_supported"].includes(errorCode(r.body) ?? "")) throw new OAuthError(`${MAC_ONLY_SIGN_IN} (${r.status} ${errorCode(r.body)})`);
    if (r.status < 200 || r.status >= 300 || typeof r.body?.client_id !== "string") throw new OAuthError(`the authorization server did not register the office (${r.status}${errorCode(r.body) ? ` ${errorCode(r.body)}` : ""})`);
    this.#log(`registered as a client at ${redactUrl(found.issuer)}`);
    return { id: r.body.client_id, secret: typeof r.body.client_secret === "string" ? r.body.client_secret : undefined };
  }

  /** A token request (code or refresh), with the resource the token is for (RFC 8707). */
  async #token(found: Pick<Discovery, "tokenEndpoint" | "resource" | "sendsResource">, client: { id: string; secret?: string }, form: Record<string, string>): Promise<any> {
    const body = new URLSearchParams({ ...form, client_id: client.id, ...(found.sendsResource === false ? {} : { resource: found.resource }), ...(client.secret ? { client_secret: client.secret } : {}) });
    const r = await this.#json(found.tokenEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString() });
    if (r.status === 200 && r.body && typeof r.body === "object") return r.body;
    const code = errorCode(r.body);
    if (code === "invalid_grant") throw new OAuthError("token refresh failed: the sign-in has expired or was revoked (invalid_grant); sign in again", "expired");
    throw new OAuthError(`the authorization server refused the token request (${r.status}${code ? ` ${code}` : ""})`);
  }

  /**
   * Wait for the browser to come back to 127.0.0.1: only with this sign-in's state, only once,
   * for at most timeoutMs, and stopped by the signal. `ready` gives the redirect URI.
   */
  #callback(state: string, opts: SignInOptions): { ready: Promise<string>; code: Promise<string>; close(): void } {
    let server: Server | undefined, timer: NodeJS.Timeout | undefined, taken = false;
    let settle!: { done: (code: string) => void; fail: (err: Error) => void };
    const code = new Promise<string>((done, fail) => { settle = { done, fail }; });
    code.catch(() => {});
    const close = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      server?.closeAllConnections?.();
      server?.close();
    };
    const finish = (err: Error | undefined, value?: string) => { close(); if (err) settle.fail(err); else settle.done(value!); };
    const onAbort = () => finish(new OAuthError("the sign-in was cancelled", "cancelled"));
    const ready = new Promise<string>((done, fail) => {
      if (opts.signal?.aborted) return fail(new OAuthError("the sign-in was cancelled", "cancelled"));
      server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const page = (status: number, text: string) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(`<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:40px">${text}</body>`); };
        if (url.pathname !== "/callback") return page(404, "Not here.");
        // Another sign-in's answer, or someone else's: refused, and nothing is exchanged.
        if (taken || url.searchParams.get("state") !== state) return page(400, "This is not the sign-in the office started.");
        taken = true;
        const got = url.searchParams.get("code");
        if (!got) {
          page(200, "The service did not sign you in. You can close this tab.");
          const e = errorCode({ error: url.searchParams.get("error") });
          return finish(new OAuthError(`the service did not sign in${e ? ` (${e})` : ""}`, e === "access_denied" ? "cancelled" : "error"));
        }
        page(200, "Signed in. You can close this tab and go back to the office.");
        finish(undefined, got);
      });
      server.on("error", (err) => { fail(err); finish(err); });
      // This computer only: never an address another computer could send the answer to.
      server.listen(0, "127.0.0.1", () => {
        const address = server!.address() as AddressInfo;
        opts.listening?.(address);
        done(`http://127.0.0.1:${address.port}/callback`);
      });
      const ms = opts.timeoutMs ?? SIGN_IN_MS;
      timer = setTimeout(() => finish(new OAuthError(`nobody signed in within ${Math.round(ms / 60_000) || 1} minutes`, "timeout")), ms);
      timer.unref?.();
      opts.signal?.addEventListener("abort", onAbort, { once: true });
    });
    return { ready, code, close };
  }

  /** Whether a connection has a sign-in kept here (its tokens are not read out). */
  signedIn(connectionId: string): boolean {
    try { return Boolean(this.#deps.secrets.read(connectionId)); } catch { return false; }
  }

  /**
   * The Authorization header for a request to `url`: the connection's token, renewed first when
   * it runs out within a minute. Only for the server it was issued for: another origin gets none.
   */
  async headers(connectionId: string, url: string): Promise<Record<string, string>> {
    let s = this.#deps.secrets.read(connectionId);
    if (!s) throw new OAuthError("not signed in", "expired");
    if (typeof s.resource !== "string" || new URL(url).origin !== new URL(s.resource).origin) throw new OAuthError(`the sign-in is for ${redactUrl(String(s.resource))}, not ${redactUrl(url)}: not sent`);
    if (s.expiresAt !== undefined && s.expiresAt - this.#now() < RENEW_BEFORE_MS) s = await this.renew(connectionId, s.accessToken);
    return { authorization: `Bearer ${s.accessToken}` };
  }

  /**
   * Renew a connection's tokens (it ran out, or the server said 401 to `used`). One renewal at a
   * time: whoever asks meanwhile gets the same one, and a token already replaced is not renewed
   * again. A rotated refresh token is kept; invalid_grant means the user must sign in again.
   */
  renew(connectionId: string, used?: string): Promise<OAuthSecret> {
    const under = this.#renewing.get(connectionId);
    if (under) return under;
    const p = (async () => {
      const s = this.#deps.secrets.read(connectionId);
      if (!s) throw new OAuthError("not signed in", "expired");
      if (used !== undefined && s.accessToken !== used) return s;
      if (!s.refreshToken || typeof s.tokenEndpoint !== "string" || typeof s.resource !== "string" || !s.clientId) throw new OAuthError("token refresh failed: the sign-in cannot be renewed; sign in again", "expired");
      try {
        const t = await this.#token({ tokenEndpoint: s.tokenEndpoint, resource: s.resource, sendsResource: s.sendsResource === false ? false : undefined }, { id: s.clientId, secret: s.clientSecret }, { grant_type: "refresh_token", refresh_token: s.refreshToken });
        if (typeof t.access_token !== "string" || !t.access_token) throw new OAuthError("token refresh failed: no access token came back");
        const next: OAuthSecret = {
          ...s,
          accessToken: t.access_token,
          refreshToken: typeof t.refresh_token === "string" && t.refresh_token ? t.refresh_token : s.refreshToken,
          expiresAt: Number(t.expires_in) > 0 ? this.#now() + Number(t.expires_in) * 1000 : undefined,
          scope: typeof t.scope === "string" ? t.scope : s.scope,
        };
        this.#deps.secrets.write(connectionId, next);
        this.#log(`renewed the sign-in at ${redactUrl(String(s.issuer ?? s.tokenEndpoint))}`);
        return next;
      } catch (err: any) {
        this.#log(`renewing the sign-in failed: ${err?.message ?? err}`);
        throw err;
      }
    })().finally(() => this.#renewing.delete(connectionId));
    this.#renewing.set(connectionId, p);
    return p;
  }

  /**
   * Sign out: the refresh token then the access token revoked at the server (RFC 7009) when it
   * offers that, and the tokens forgotten here whatever it answered. Says what was done.
   */
  async revoke(connectionId: string): Promise<{ revoked: boolean; said: string }> {
    const s = this.#deps.secrets.read(connectionId);
    if (!s) return { revoked: false, said: "there was no sign-in to revoke" };
    let revoked = false, said: string;
    try {
      if (typeof s.revocationEndpoint !== "string") said = "the service offers no revocation: the sign-in was only forgotten on this computer";
      else {
        const done = await this.#revokeTokens(s);
        revoked = done.revoked;
        said = revoked ? "revoked at the service and forgotten on this computer" : `the service did not confirm revoking ${done.failed.join(", ")}: the sign-in was forgotten on this computer`;
      }
    } finally {
      this.#deps.secrets.remove(connectionId);
    }
    this.#log(said);
    return { revoked, said };
  }

  /** Ask the service to end these tokens (RFC 7009): the refresh token, then the access token. Says which it did not confirm. */
  async #revokeTokens(s: OAuthSecret): Promise<{ revoked: boolean; failed: string[] }> {
    if (typeof s.revocationEndpoint !== "string") return { revoked: false, failed: ["(no revocation endpoint)"] };
    const failed: string[] = [];
    for (const [token, hint] of [[s.refreshToken, "refresh_token"], [s.accessToken, "access_token"]] as const) {
      if (!token) continue;
      const body = new URLSearchParams({ token, token_type_hint: hint, client_id: String(s.clientId ?? ""), ...(s.clientSecret ? { client_secret: s.clientSecret } : {}) });
      const r = await this.#fetch(s.revocationEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString(), maxBytes: SMALL, timeoutMs: 30_000 }).catch((err) => ({ status: 0, err }));
      if (r.status !== 200) failed.push(`${hint} (${r.status || "not reached"})`);
    }
    return { revoked: !failed.length, failed };
  }
}
