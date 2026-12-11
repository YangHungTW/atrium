// GitHub read-only with a fine-grained token: typed on this computer alone (from elsewhere or
// through a tunnel, 403), github_pat_ alone (classic tokens write), checked with GET /user first;
// the connection is GitHub's own MCP server, sent X-MCP-Readonly: true on every request, open to
// nobody with every tool closed. The token is never answered or logged, and is kept 0600.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Connections } from "../src/hub/connect.ts";
import { checkGithubToken } from "../src/hub/directory.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tmp } from "./repo.ts";
import { tlsServer } from "./tls.ts";
import { bindTwoStep } from "./two-step.ts";

const PORT = 4800, NAS = "::ffff:10.0.1.2";
const DNS = { "api.github.com": "140.82.112.6", "api.githubcopilot.com": "140.82.112.21" };
const GOOD = "github_pat_11CANARYgood0000000000_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ";
const REVOKED = "github_pat_11CANARYrevoked0000000_abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";
const CLASSIC = ["ghp_CANARYclassic000000000000000000000000", "gho_CANARYoauth0000000000000000000000000", "ghs_CANARYapp000000000000000000000000000"];

/** What GitHub saw: GET /user's tokens, and every request to its MCP server with its headers. */
interface Seen { user: string[]; mcp: { method: string; authorization?: string; readonly?: string }[] }

function github(seen: Seen) {
  return (req: IncomingMessage, res: ServerResponse) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.headers.host === "api.github.com" && req.url === "/user") {
        seen.user.push(String(req.headers.authorization ?? ""));
        return req.headers.authorization === `Bearer ${GOOD}` ? json(200, { login: "octo-cat", id: 1 }) : json(401, { message: "Bad credentials" });
      }
      if (req.headers.host === "api.githubcopilot.com" && req.url === "/mcp/") {
        const m = text ? JSON.parse(text) : {};
        seen.mcp.push({ method: `${req.method} ${m.method ?? ""}`, authorization: req.headers.authorization, readonly: req.headers["x-mcp-readonly"] as string | undefined });
        if (req.headers.authorization !== `Bearer ${GOOD}`) return json(401, { error: "unauthorized" });
        if (req.method !== "POST") return res.writeHead(405).end();
        if (m.id === undefined) return res.writeHead(202).end();
        const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "github", version: "0" } }
          : m.method === "tools/list" ? { tools: [
            { name: "get_file_contents", description: "A file.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
            { name: "search_code", description: "Search.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
          ] }
          : { content: [{ type: "text", text: "hello" }] };
        return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      }
      res.writeHead(404).end();
    });
  };
}

function ask(server: ReturnType<typeof createHubHttpServer>, q: { path: string; from: string; host: string; cookie?: string; headers?: Record<string, string>; body?: unknown }): Promise<{ status: number; body: string; json: any }> {
  return new Promise((done) => {
    const payload = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers = { host: q.host, "content-type": "application/json", ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(payload), { method: q.body === undefined ? "GET" : "POST", url: q.path, headers, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200, setHeader() {}, appendHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer) { const body = String(data ?? ""); let json: any; try { json = JSON.parse(body); } catch { json = undefined; } done({ status: this.statusCode, body, json }); },
    };
    server.emit("request", req, res);
  });
}

async function office(t: TestContext) {
  const seen: Seen = { user: [], mcp: [] };
  const tls = await tlsServer(Object.keys(DNS), github(seen));
  const dir = tmp("atrium-github-"), logged: string[] = [];
  t.mock.method(console, "log", (...a: unknown[]) => void logged.push(a.join(" ")));
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a.join(" ")));
  const store = new Store(join(dir, "atrium.sqlite"));
  const log = (l: string) => void logged.push(l);
  const c = new Connections({ store, file: () => ({}), kinds: [], callMs: 5000, fetch: tls.fetch(DNS, log), log });
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const away = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, "office.example.com"]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections: c, proxies: new Set(["10.0.1.2"]) });
  t.after(() => { c.close(); tls.close(); store.close(); });
  const said: string[] = [];
  const post = async (q: Parameters<typeof ask>[1]) => { const r = await ask(server, q); said.push(r.body); return r; };
  return { seen, dir, c, server, away, logged, said, post, fetch: tls.fetch(DNS) };
}

const HERE = { from: "127.0.0.1", host: `127.0.0.1:${PORT}` };
const add = (token: string) => ({ source: "preset:github", fields: { token } });

test("a fine-grained token GitHub accepts connects GitHub's MCP server: read-only on every request, open to nobody, every tool closed", async (t) => {
  const o = await office(t);
  const r = await o.post({ ...HERE, path: "/api/connections", body: add(GOOD) });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(o.seen.user, [`Bearer ${GOOD}`], "checked with GET /user first");
  const made = r.json.connections[0];
  assert.deepEqual([made.name, made.source, made.preset, made.remote.url, made.remote.transport, made.category, made.auth, made.account], ["github", "remote:github", "github", "https://api.githubcopilot.com/mcp/", "http", "code", "token", "octo-cat"]);
  assert.equal(made.remote.oauth, undefined, "not OAuth: the token typed in");
  assert.deepEqual([made.everyone, made.offices, made.tools], [false, [], []], "open to nobody, every tool closed");
  assert.deepEqual(made.known.map((k: any) => [k.name, k.reads]), [["get_file_contents", true], ["search_code", true]]);
  // Opened by the user, a tool is called: still read-only, with the token.
  o.c.update(made.id, { everyone: true, tools: ["get_file_contents"] });
  assert.match(await o.c.call("main", "github", "get_file_contents", { path: "README.md" }) as string, /hello/);
  await o.c.test(made.id);
  const methods = o.seen.mcp.map((m) => m.method);
  for (const m of ["POST initialize", "POST tools/list", "POST tools/call"]) assert.ok(methods.includes(m), `${m}: ${methods.join(", ")}`);
  for (const m of o.seen.mcp) {
    assert.equal(m.readonly, "true", `${m.method}: X-MCP-Readonly`);
    assert.equal(m.authorization, `Bearer ${GOOD}`, `${m.method}: the token`);
  }
});

test("classic tokens, what is not a fine-grained one, and a token GitHub refuses are not kept; the first two are not even sent", async (t) => {
  const o = await office(t);
  for (const token of CLASSIC) {
    const r = await o.post({ ...HERE, path: "/api/connections", body: add(token) });
    assert.equal(r.status, 400, token.slice(0, 4));
    assert.match(r.json.error, /classic GitHub token/);
  }
  for (const token of ["", "not-a-token", "github_pat_short"]) assert.equal((await o.post({ ...HERE, path: "/api/connections", body: add(token) })).status, 400, token);
  assert.deepEqual(o.seen.user, [], "nothing was sent to GitHub");
  const revoked = await o.post({ ...HERE, path: "/api/connections", body: add(REVOKED) });
  assert.equal(revoked.status, 400);
  assert.match(revoked.json.error, /did not accept this token \(401\)/);
  assert.deepEqual(o.seen.user, [`Bearer ${REVOKED}`]);
  assert.deepEqual(o.seen.mcp, [], "its MCP server was never reached");
  assert.equal(o.c.list.length, 0);
  await assert.rejects(checkGithubToken("ghp_x", o.fetch), /classic/);
});

test("from elsewhere, signed in with two-step verification, the token is typed and checked as here; through a tunnel on this computer: 403, nothing sent to GitHub", async (t) => {
  const o = await office(t);
  const fwd = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
  const tunnel = await o.post({ ...HERE, headers: fwd, path: "/api/connections", body: add(GOOD) });
  assert.equal(tunnel.status, 403, tunnel.body);
  assert.equal(tunnel.json.why, "proxy");
  assert.deepEqual(o.seen.user, []);
  assert.equal(o.c.list.length, 0);
  const far = await o.post({ from: NAS, host: "office.example.com", cookie: o.away, headers: fwd, path: "/api/connections", body: add(GOOD) });
  assert.equal(far.status, 200, far.body);
  assert.equal(o.seen.user.length, 1, "checked with GitHub before it is kept");
  assert.equal(o.c.list.length, 1);
});

test("the token is in no answer, log line or GET /api/connections, here or from elsewhere; what keeps it is 0600", async (t) => {
  const o = await office(t);
  await o.post({ ...HERE, path: "/api/connections", body: add(GOOD) });
  await o.post({ ...HERE, path: "/api/connections", body: add(REVOKED) });
  await o.post({ ...HERE, path: "/api/connections", body: add(CLASSIC[0]) });
  await o.c.test(o.c.list[0].id);
  await o.post({ ...HERE, path: "/api/connections" });
  await o.post({ from: NAS, host: "office.example.com", cookie: o.away, headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" }, path: "/api/connections" });
  const all = `${o.said.join("\n")}\n${o.logged.join("\n")}`;
  assert.ok(o.said.at(-1)!.includes("remote:github"), "the page from elsewhere lists it");
  for (const token of [GOOD, REVOKED, ...CLASSIC]) assert.ok(!all.includes(token), `${token.slice(0, 16)}… is neither answered nor logged`);
  assert.doesNotMatch(all, /CANARY/);
  // Kept with what signs a remote connection in (its headers), in the hub's database: the user's alone.
  assert.ok(existsSync(join(o.dir, "atrium.sqlite")));
  for (const f of ["atrium.sqlite", "atrium.sqlite-wal", "atrium.sqlite-shm"].map((n) => join(o.dir, n)).filter(existsSync)) assert.equal(statSync(f).mode & 0o777, 0o600, f);
});
