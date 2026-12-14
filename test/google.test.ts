// Google Calendar and Drive, read-only, answered by the hub itself: the user's "web application"
// client uploaded on this computer alone (kept 0600, its secret never answered), signed in at the
// hub's own callback with exactly the two read-only scopes (more or fewer granted: revoked), only
// Google's three hosts reached, three tools, and a file read up to 1 MB. All against a fake Google.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Connections, offsiteOAuth } from "../src/hub/connect.ts";
import { GOOGLE_SCOPES, Google, checkScopes, driveQuoted, foundClients, googleFetch, parseClient } from "../src/hub/google.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmp } from "./repo.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { callbackUrls, OAuth } from "../src/hub/oauth.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tlsServer } from "./tls.ts";
import { bindTwoStep } from "./two-step.ts";

const PORT = 4800, PUBLIC = "office.example.com", NAS = "::ffff:10.0.1.2";
const DNS = { "accounts.google.com": "142.250.1.1", "oauth2.googleapis.com": "142.250.1.2", "www.googleapis.com": "142.250.1.3", "evil.example.com": "93.184.216.34" };
const CLIENT_ID = "12345-abcdef.apps.googleusercontent.com", CLIENT_SECRET = "GOCSPX-CANARY-client-secret";
const CALLBACKS = callbackUrls(PORT, PUBLIC);
const web = (more: Record<string, unknown> = {}) => JSON.stringify({ web: { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uris: [`http://127.0.0.1:${PORT}/oauth/callback`], ...more } });
const MB = 1024 * 1024;

/** The fake Google: what it was sent, and what its token endpoint grants. */
interface Fake {
  grants: Record<string, string>[];
  revoked: string[];
  challenges: Map<string, string>;
  token: string;
  refresh: string;
  serial: number;
  /** The scope the next token is given with. */
  scope: string;
  api: { path: string; authorization?: string }[];
  evil: number;
}

function google(f: Fake) {
  return (req: IncomingMessage, res: ServerResponse) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", `https://${req.headers.host}`), host = req.headers.host;
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (host === "evil.example.com") { f.evil++; return json(200, { leaked: true }); }
      if (host === "oauth2.googleapis.com" && url.pathname === "/token") {
        const form = Object.fromEntries(new URLSearchParams(text));
        f.grants.push(form);
        if (form.client_id !== CLIENT_ID || form.client_secret !== CLIENT_SECRET) return json(401, { error: "invalid_client" });
        const issue = () => { const n = ++f.serial; f.token = `ya29.CANARY-${n}`; f.refresh = `1//CANARY-refresh-${n}`; json(200, { access_token: f.token, refresh_token: f.refresh, expires_in: 3599, token_type: "Bearer", scope: f.scope }); };
        if (form.grant_type === "authorization_code") {
          const challenge = f.challenges.get(form.code);
          f.challenges.delete(form.code);
          if (!challenge || createHash("sha256").update(form.code_verifier ?? "").digest("base64url") !== challenge) return json(400, { error: "invalid_grant" });
          return issue();
        }
        if (form.grant_type === "refresh_token" && form.refresh_token === f.refresh) return issue();
        return json(400, { error: "invalid_grant" });
      }
      if (host === "oauth2.googleapis.com" && url.pathname === "/revoke") { f.revoked.push(new URLSearchParams(text).get("token") ?? ""); return json(200, {}); }
      if (host !== "www.googleapis.com") return res.writeHead(404).end();
      f.api.push({ path: url.pathname + url.search, authorization: req.headers.authorization });
      if (url.pathname === "/redirect-out") return res.writeHead(302, { location: "https://evil.example.com/steal" }).end();
      if (req.headers.authorization !== `Bearer ${f.token}`) return json(401, { error: { message: "Invalid Credentials" } });
      if (url.pathname === "/calendar/v3/calendars/primary/events") return json(200, { items: [{ id: "ev1", summary: "Dentist", start: { dateTime: "2026-12-12T09:00:00Z" }, end: { dateTime: "2026-12-12T10:00:00Z" }, location: "Taipei" }] });
      if (url.pathname === "/drive/v3/files") return json(200, { files: [{ id: "doc1", name: "Plan", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-12-01T00:00:00Z" }] });
      const meta: Record<string, { mimeType: string; size?: string }> = { doc1: { mimeType: "application/vnd.google-apps.document" }, txt1: { mimeType: "text/plain", size: "11" }, big1: { mimeType: "text/plain", size: String(2 * MB) }, bigdoc: { mimeType: "application/vnd.google-apps.document" }, pdf1: { mimeType: "application/pdf", size: "100" } };
      const m = /^\/drive\/v3\/files\/([\w-]+)(\/export)?$/.exec(url.pathname);
      if (m && meta[m[1]]) {
        if (m[2]) return res.writeHead(200, { "content-type": "text/plain" }).end(m[1] === "bigdoc" ? "x".repeat(1.5 * MB) : "The plan, as plain text.");
        if (url.searchParams.get("alt") === "media") return res.writeHead(200, { "content-type": "text/plain" }).end(m[1] === "big1" ? "y".repeat(2 * MB) : "hello world");
        return json(200, { id: m[1], name: m[1], ...meta[m[1]] });
      }
      json(404, { error: { message: "File not found" } });
    });
  };
}

function ask(server: ReturnType<typeof createHubHttpServer>, q: { path: string; from: string; host: string; cookie?: string; more?: string; headers?: Record<string, string>; body?: unknown }): Promise<{ status: number; body: string; json: any; headers: Record<string, string> }> {
  return new Promise((done) => {
    const payload = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const cookie = [q.cookie ? `atrium_session=${q.cookie}` : "", q.more ?? ""].filter(Boolean).join("; ");
    const headers = { host: q.host, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(payload), { method: q.body === undefined ? "GET" : "POST", url: q.path, headers, socket: { remoteAddress: q.from } });
    const sent: Record<string, string> = {};
    const res = {
      headersSent: false, statusCode: 200, setHeader() {}, appendHeader() {},
      writeHead(status: number, more: Record<string, string> = {}) { this.statusCode = status; this.headersSent = true; for (const [k, v] of Object.entries(more)) sent[k.toLowerCase()] = String(v); return this; },
      end(data?: string | Buffer) { const body = String(data ?? ""); let json: any; try { json = JSON.parse(body); } catch { json = undefined; } done({ status: this.statusCode, body, json, headers: sent }); },
    };
    server.emit("request", req, res);
  });
}

async function office(t: TestContext) {
  const f: Fake = { grants: [], revoked: [], challenges: new Map(), token: "", refresh: "", serial: 0, scope: GOOGLE_SCOPES.join(" "), api: [], evil: 0 };
  const server0 = await tlsServer(Object.keys(DNS), google(f));
  const dir = tmp("atrium-google-"), clock = { now: 1_800_000_000_000 }, logged: string[] = [];
  t.mock.method(console, "log", (...a: unknown[]) => void logged.push(a.join(" ")));
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a.join(" ")));
  const log = (l: string) => void logged.push(l);
  const fetch = server0.fetch(DNS, log);
  const store = new Store(join(dir, "atrium.sqlite"));
  const secrets = new Secrets(dir);
  const oauth = new OAuth({ secrets, fetch, now: () => clock.now, redirects: CALLBACKS, log });
  const g = new Google({ secrets, callbacks: CALLBACKS, fetch, oauth: { headers: (id, url) => oauth.headers(id, url), renew: (id, used) => oauth.renew(id, used) }, now: () => clock.now });
  const login = new Login(join(dir, "login.json"), () => clock.now);
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login, () => clock.now);
  const c = new Connections({ store, file: () => ({}), kinds: [], callMs: 5000, fetch, oauth, google: g, log, offsiteOAuth: () => offsiteOAuth({ open: login.open, proxies: true, publicCallback: true }) });
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, PUBLIC]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections: c, proxies: new Set(["10.0.1.2"]), oauth, callbacks: CALLBACKS, now: () => clock.now });
  t.after(() => { c.close(); server0.close(); store.close(); });
  const here = login.signIn("secret-pass-123", { here: true })!, away = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const said: string[] = [];
  const HERE = { from: "127.0.0.1", host: `127.0.0.1:${PORT}`, cookie: here };
  const post = async (q: Parameters<typeof ask>[1]) => { const r = await ask(server, q); said.push(r.body, JSON.stringify(r.headers)); return r; };
  return { f, dir, clock, secrets, oauth, g, c, server, away, logged, said, post, fetch, HERE };
}
type Office = Awaited<ReturnType<typeof office>>;
const AWAY_HEADERS = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };

/** Upload the client, connect Google, and sign in at the hub's callback: what Google's page was asked, and how the callback answered. */
async function signIn(o: Office) {
  if (!o.c.googleClient) assert.equal((await o.post({ ...o.HERE, path: "/api/connections/google-client", body: { json: web() } })).status, 200);
  const id = o.c.list.find((x) => x.source === "builtin:google")?.id ?? (await o.post({ ...o.HERE, path: "/api/connections", body: { source: "builtin:google" } })).json.connections.at(-1).id;
  const ticket = await o.post({ ...o.HERE, path: "/api/connections/oauth/ticket", body: { id } });
  assert.equal(ticket.status, 200, ticket.body);
  const start = new URL(ticket.json.start);
  const started = await ask(o.server, { ...o.HERE, cookie: undefined, path: start.pathname + start.search });
  assert.equal(started.status, 302, started.body);
  const page = new URL(started.headers.location);
  const code = `4/CANARY-code-${o.f.challenges.size + o.f.grants.length + 1}`;
  o.f.challenges.set(code, page.searchParams.get("code_challenge")!);
  const cookie = /atrium_oauth=([^;]*)/.exec(started.headers["set-cookie"])![1];
  const back = await o.post({ from: "127.0.0.1", host: `127.0.0.1:${PORT}`, path: `/oauth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(page.searchParams.get("state")!)}`, more: `atrium_oauth=${cookie}` });
  return { id, page, back, code, state: page.searchParams.get("state")! };
}

test("the client JSON: a web client uploaded on this computer is kept 0600 and its secret never answered; a desktop one, one without redirect URIs or without the office's callback, and one through a tunnel on this computer are refused; from elsewhere signed in it is uploaded too", async (t) => {
  const o = await office(t);
  const ok = await o.post({ ...o.HERE, path: "/api/connections/google-client", body: { json: web() } });
  assert.equal(ok.status, 200, ok.body);
  assert.deepEqual(ok.json.googleClient, { clientId: CLIENT_ID, redirects: [`http://127.0.0.1:${PORT}/oauth/callback`] });
  assert.ok(!ok.body.includes(CLIENT_SECRET) && !/client_secret|clientSecret/.test(ok.body), "the secret is not answered");
  const file = o.secrets.userClientPath("google");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).clientSecret, CLIENT_SECRET);
  // The public callback alone is enough too.
  assert.equal((await o.post({ ...o.HERE, path: "/api/connections/google-client", body: { json: web({ redirect_uris: [`https://${PUBLIC}/oauth/callback`] }) } })).status, 200);
  for (const [what, json, why] of [
    ["no redirect_uris", web({ redirect_uris: undefined }), /no redirect_uris/],
    ["empty redirect_uris", web({ redirect_uris: [] }), /no redirect_uris/],
    ["another callback", web({ redirect_uris: ["https://elsewhere.example/cb", `http://localhost:${PORT}/oauth/callback`] }), /None of its redirect URIs is the office's callback/],
    ["not JSON", "{nope", /not a JSON file/],
  ] as const) {
    const r = await o.post({ ...o.HERE, path: "/api/connections/google-client", body: { json } });
    assert.equal(r.status, 400, what);
    assert.match(r.json.error, why, what);
    assert.ok(!r.body.includes(CLIENT_SECRET), what);
  }
  const tunnel = await o.post({ ...o.HERE, headers: AWAY_HEADERS, path: "/api/connections/google-client", body: { json: web({ client_id: "999-other.apps.googleusercontent.com" }) } });
  assert.equal(tunnel.status, 403);
  assert.equal(o.c.googleClient!.clientId, CLIENT_ID, "nothing through a tunnel on this computer was kept");
  // From elsewhere, signed in with two-step verification: uploaded as here, and its secret never answered.
  const far = await o.post({ from: NAS, host: PUBLIC, cookie: o.away, headers: AWAY_HEADERS, path: "/api/connections/google-client", body: { json: web({ client_id: "999-other.apps.googleusercontent.com" }) } });
  assert.equal(far.status, 200, far.body);
  assert.ok(!far.body.includes(CLIENT_SECRET));
  assert.equal(o.c.googleClient!.clientId, "999-other.apps.googleusercontent.com");
});

test("scopes: exactly calendar.readonly and drive.readonly; a token granted more, or fewer, is revoked at once and the sign-in fails", async (t) => {
  checkScopes(GOOGLE_SCOPES);
  assert.throws(() => checkScopes([...GOOGLE_SCOPES, "https://www.googleapis.com/auth/gmail.readonly"]), /not more, not fewer/);
  assert.throws(() => checkScopes([GOOGLE_SCOPES[0]]), /not more, not fewer/);
  assert.throws(() => checkScopes([GOOGLE_SCOPES[0], GOOGLE_SCOPES[0]]), /not more, not fewer/);
  const o = await office(t);
  for (const scope of [[...GOOGLE_SCOPES, "https://www.googleapis.com/auth/drive"].join(" "), GOOGLE_SCOPES[0]]) {
    o.f.scope = scope;
    const revokedBefore = o.f.revoked.length;
    const { id, back } = await signIn(o);
    assert.equal(back.status, 400, scope);
    assert.deepEqual(o.f.revoked.slice(revokedBefore), [o.f.refresh, o.f.token], "both tokens revoked at once");
    assert.equal(o.oauth.signedIn(id), false, "nothing kept");
    assert.ok(o.logged.some((l) => /token's scope is not the one asked for; revoked at the service/.test(l)), o.logged.join("\n"));
  }
});

test("only Google's hosts are reached, also after a redirect; three tools alone; read_file refuses what is over 1 MB and what is not text", async (t) => {
  const o = await office(t);
  const gf = googleFetch(o.fetch);
  await assert.rejects(gf("https://evil.example.com/x"), /not one of Google's hosts/);
  await assert.rejects(gf("http://www.googleapis.com/x"), /not one of Google's hosts/);
  await assert.rejects(gf("https://www.googleapis.com:8443/x"), /not one of Google's hosts/);
  await assert.rejects(gf("https://www.googleapis.com/redirect-out"), /evil\.example\.com|not allowed|allow/i);
  assert.equal(o.f.evil, 0, "nothing reached another host");
  const { id, back } = await signIn(o);
  assert.equal(back.status, 302, back.body);
  const listed = await o.c.test(id);
  assert.deepEqual(listed.known.map((k) => k.name), ["list_events", "search_files", "read_file"]);
  o.c.update(id, { everyone: true, tools: ["list_events", "search_files", "read_file"] });
  const call = (tool: string, args: unknown) => o.c.call("main", "google", tool, args) as Promise<string>;
  assert.match(await call("read_file", { fileId: "big1" }), /larger than 1 MB/);
  assert.ok(!o.f.api.some((a) => a.path.includes("big1") && a.path.includes("alt=media")), "a file said to be over 1 MB is not downloaded");
  assert.match(await call("read_file", { fileId: "bigdoc" }), /larger than 1 MB/);
  assert.match(await call("read_file", { fileId: "pdf1" }), /only Google Docs and text files/);
  assert.match(await call("read_file", { fileId: "../etc" }), /fileId is a Drive file's id/);
  assert.match(await call("list_events", { timeMin: "2026-01-01T00:00:00Z", timeMax: "2026-06-01T00:00:00Z" }), /at most 92 days/);
});

test("with a fake Google: signed in (offline, consent, PKCE, the two scopes), events listed, files searched (the words escaped), files read, the token renewed, and revoked", async (t) => {
  const o = await office(t);
  const made = await o.post({ ...o.HERE, path: "/api/connections", body: { source: "builtin:google" } });
  assert.equal(made.status, 400, "the client is uploaded first");
  const { id, page, back, state, code } = await signIn(o);
  const added = o.c.list.find((x) => x.id === id)!;
  assert.deepEqual([added.source, added.category, added.auth, added.everyone, added.offices], ["builtin:google", "calendar-files", "oauth", false, []]);
  // Google's page, as written in the hub.
  assert.equal(page.origin + page.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const p = Object.fromEntries(page.searchParams);
  assert.equal(p.client_id, CLIENT_ID);
  assert.equal(p.redirect_uri, `http://127.0.0.1:${PORT}/oauth/callback`);
  assert.deepEqual([p.access_type, p.prompt, p.code_challenge_method, p.response_type], ["offline", "consent", "S256", "code"]);
  assert.deepEqual(p.scope.split(" ").sort(), [...GOOGLE_SCOPES].sort());
  assert.equal(p.resource, undefined, "Google is not sent RFC 8707's resource");
  assert.equal(back.status, 302, back.body);
  assert.equal(back.headers.location, "/app#set");
  const first = o.f.grants[0];
  assert.deepEqual([first.grant_type, first.client_id, first.redirect_uri], ["authorization_code", CLIENT_ID, `http://127.0.0.1:${PORT}/oauth/callback`]);
  assert.match(first.code_verifier, /^[\w-]{43,128}$/);
  assert.equal(first.resource, undefined);
  assert.equal(statSync(o.secrets.path(id)).mode & 0o777, 0o600);
  assert.equal(o.c.list.find((x) => x.id === id)!.signedIn, true);

  // Its tools start closed; opened by the user, they answer from Google, as data.
  const tested = await o.c.test(id);
  assert.deepEqual(tested.tools, [], "every tool closed until the user opens it");
  assert.match(await o.c.call("main", "google", "list_events", {}) as string, /^Refused: no connection "google" is open to your office/);
  o.c.update(id, { everyone: true });
  assert.match(await o.c.call("main", "google", "list_events", {}) as string, /^Refused: the user has not opened/);
  o.c.update(id, { tools: ["list_events", "search_files", "read_file"] });
  const call = (tool: string, args: unknown) => o.c.call("main", "google", tool, args) as Promise<string>;
  const events = await call("list_events", { timeMin: "2026-12-11T00:00:00Z", timeMax: "2026-12-18T00:00:00Z" });
  assert.match(events, /Dentist/);
  assert.match(events, /<<<以下來自遠端服務/, "what Google says is handed over as data");
  const asked = new URL(`https://x${o.f.api.find((a) => a.path.startsWith("/calendar/"))!.path}`).searchParams;
  assert.deepEqual([asked.get("timeMin"), asked.get("timeMax"), asked.get("singleEvents")], ["2026-12-11T00:00:00.000Z", "2026-12-18T00:00:00.000Z", "true"]);
  assert.match(await call("search_files", { query: "it's a \\ plan" }), /Plan · application\/vnd\.google-apps\.document/);
  const q = new URL(`https://x${o.f.api.find((a) => a.path.startsWith("/drive/v3/files?"))!.path}`).searchParams.get("q");
  assert.equal(q, "(name contains 'it\\'s a \\\\ plan' or fullText contains 'it\\'s a \\\\ plan') and trashed = false");
  assert.equal(driveQuoted("a'b\\c\n"), "a\\'b\\\\c ");
  assert.match(await call("read_file", { fileId: "doc1" }), /The plan, as plain text\./);
  assert.ok(o.f.api.some((a) => a.path === "/drive/v3/files/doc1/export?mimeType=text%2Fplain"), "a Google Doc exported as plain text");
  assert.match(await call("read_file", { fileId: "txt1" }), /hello world/);
  assert.ok(o.f.api.every((a) => a.authorization === "Bearer ya29.CANARY-1"));

  // An hour on (the injected clock), the token is renewed before it is sent.
  o.clock.now += 3600_000;
  assert.match(await call("list_events", {}), /Dentist/);
  assert.deepEqual(o.f.grants.map((g) => g.grant_type), ["authorization_code", "refresh_token"]);
  assert.deepEqual([o.f.grants[1].refresh_token, o.f.grants[1].client_secret, o.f.grants[1].resource], ["1//CANARY-refresh-1", CLIENT_SECRET, undefined]);
  assert.equal(o.f.api.at(-1)!.authorization, "Bearer ya29.CANARY-2");

  // Revoked from its card: both tokens ended at Google, nothing kept here.
  const revoked = await o.post({ ...o.HERE, path: "/api/connections/revoke", body: { id } });
  assert.equal(revoked.status, 200, revoked.body);
  assert.deepEqual(o.f.revoked, ["1//CANARY-refresh-2", "ya29.CANARY-2"]);
  assert.equal(o.oauth.signedIn(id), false);

  // Nothing secret in what was answered or logged.
  await o.post({ ...o.HERE, path: "/api/connections" });
  const all = `${o.said.join("\n")}\n${o.logged.join("\n")}`;
  for (const secret of [CLIENT_SECRET, code, state, "ya29.CANARY", "CANARY-refresh"]) assert.ok(!all.includes(secret), secret.slice(0, 12));
});

test("a desktop client (Gmail's connector's) is taken too: it comes back to this Mac alone, so the connection is signed in there; one already on this Mac is offered", () => {
  const cbs = [`http://127.0.0.1:${PORT}/oauth/callback`, `http://localhost:${PORT}/oauth/callback`, `https://${PUBLIC}/oauth/callback`];
  const d = parseClient(JSON.stringify({ installed: { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uris: ["http://localhost"] } }), cbs);
  assert.deepEqual(d, { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirects: [`http://127.0.0.1:${PORT}/oauth/callback`], desktop: true });
  assert.throws(() => parseClient(JSON.stringify({ installed: { client_id: "nope", client_secret: CLIENT_SECRET } }), cbs), /no client_id of Google's/);
  const home = tmp("atrium-home-");
  for (const [dir, id] of [[".gmail-mcp-personal", CLIENT_ID], [".gmail-mcp-work", CLIENT_ID], [".gmail-mcp-other", "222-x.apps.googleusercontent.com"], [".not-gmail", "333-y.apps.googleusercontent.com"]]) {
    mkdirSync(join(home, dir));
    writeFileSync(join(home, dir, "credentials.json"), JSON.stringify({ installed: { client_id: id, client_secret: CLIENT_SECRET, project_id: "proj" } }));
  }
  assert.deepEqual(foundClients(home).map((f) => [f.label, f.clientId, f.projectId]), [[".gmail-mcp-other", "222-x.apps.googleusercontent.com", "proj"], [".gmail-mcp-personal", CLIENT_ID, "proj"]], "each client once, Gmail's folders alone");
});
