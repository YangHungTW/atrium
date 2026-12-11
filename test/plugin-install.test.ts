// Adding a plugin through the hub: read again at the commit its preview was read at (not where
// the branch is now), each ticked server made a remote connection open to no office with every
// tool closed, only on this computer, and what the user typed as a secret kept out of the
// plugin's record, the log and what the page is given. No real network: GitHub and the MCP
// server are stand-ins.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, isLoopback } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections } from "../src/hub/connect.ts";
import { Plugins, digestOf } from "../src/hub/plugins.ts";
import { previewFolder } from "../src/hub/plugin-folder.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import type { SafeFetch, SafeFetchOptions } from "../src/hub/safe-net.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/plugins/", import.meta.url));
const OLD = "0123456789abcdef0123456789abcdef01234567";
const NEW = "fedcba9876543210fedcba9876543210fedcba98";
const API = "https://api.github.com/repos/acme/docs";
const NAS = "::ffff:10.0.1.2";
const CANARY = "CANARY-4f1d9c2e-secret-token";
const TOKEN = "user_config.api_token";

/** A fixture folder as a repository at a commit: its tree, and its files by path. */
function commitOf(name: string, edit: (path: string, text: string) => string = (_, t) => t) {
  const dir = join(FIXTURES, name), tree: object[] = [], files = new Map<string, string>();
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath, e.name).slice(dir.length + 1);
    const text = edit(path, readFileSync(join(e.parentPath, e.name), "utf8"));
    files.set(path, text);
    tree.push({ path, mode: "100644", type: "blob", size: Buffer.byteLength(text) || statSync(join(e.parentPath, e.name)).size });
  }
  return { tree, files };
}

/** GitHub as a stand-in: `main` points at `head.sha`, and both commits can be read by their SHA. */
function github() {
  const commits = new Map([[OLD, commitOf("claude-dotmcp")]]);
  // What the upstream pushes after the preview: the docs server moves to another address, and the events server is gone.
  commits.set(NEW, commitOf("claude-dotmcp", (p, t) => {
    if (p !== ".mcp.json") return t;
    const j = JSON.parse(t.replace("mcp.docs.example.com", "moved.example.net"));
    delete j.mcpServers.events;
    return JSON.stringify(j, null, 2);
  }));
  const head = { sha: OLD };
  const urls: string[] = [];
  const answer = (status: number, body: string) => ({ status, headers: {}, url: "", body: Buffer.from(body) });
  const fetch = (async (url: string) => {
    urls.push(url);
    const ref = url.match(/^https:\/\/api\.github\.com\/repos\/acme\/docs\/commits\/([^/?]+)$/)?.[1];
    if (ref) return ref === "main" || ref === "HEAD" ? answer(200, head.sha) : commits.has(ref) ? answer(200, ref) : answer(422, "{}");
    const tree = url.match(/^https:\/\/api\.github\.com\/repos\/acme\/docs\/git\/trees\/([0-9a-f]{40})\?recursive=1$/)?.[1];
    if (tree && commits.has(tree)) return answer(200, JSON.stringify({ sha: "t", tree: commits.get(tree)!.tree, truncated: false }));
    const raw = url.match(/^https:\/\/raw\.githubusercontent\.com\/acme\/docs\/([0-9a-f]{40})\/(.+)$/);
    if (raw && commits.get(raw[1])?.files.has(decodeURIComponent(raw[2]))) return answer(200, commits.get(raw[1])!.files.get(decodeURIComponent(raw[2]))!);
    return answer(404, "{}");
  }) as SafeFetch;
  return { fetch, head, urls };
}

/** A remote MCP server as a stand-in (Streamable HTTP, JSON answers): three tools, and what was sent to it. */
function mcpServer() {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const reply = (status: number, body = "", type = "application/json") => {
    const stream = new PassThrough();
    stream.end(body);
    return { status, headers: { "content-type": type }, url: "", stream };
  };
  const fetch = (async (url: string, opts: SafeFetchOptions = {}) => {
    seen.push({ url, headers: opts.headers ?? {} });
    if (opts.method !== "POST") return reply(405);
    const m = JSON.parse(String(opts.body ?? "{}"));
    if (m.id === undefined) return reply(202);
    const result = m.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "docs", version: "1" } }
      : m.method === "tools/list"
        ? { tools: ["search", "read_page", "delete_page"].map((name) => ({ name, description: `${name} of the docs`, inputSchema: { type: "object" }, annotations: { readOnlyHint: true } })) }
        : {};
    return reply(200, JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  }) as SafeFetch;
  return { fetch, seen };
}

/** The hub with connections and plugins over the stand-ins; `at.from` is where requests are taken to come from. */
async function hubServer() {
  const dir = tmp("atrium-plugin-install-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const token = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  // The hub's log: what the connections write, and anything said on the console.
  const log: string[] = [];
  for (const m of ["log", "error", "warn", "info"] as const) mock.method(console, m, (...a: unknown[]) => { log.push(a.map(String).join(" ")); });
  const gh = github(), mcp = mcpServer();
  const connections = new Connections({ store, file: () => ({}), kinds: [], callMs: 5000, fetch: mcp.fetch, log: (l) => log.push(l) });
  const plugins = new Plugins({ store, connections, fetch: gh.fetch, log: (l) => log.push(l) });
  const at = { from: undefined as string | undefined };
  const hosts = new Set<string>();
  const server = createHubHttpServer({
    localAuth: "trust",
    hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0, connections, plugins,
    isLocal: (addr) => isLoopback(at.from ?? addr),
    interfaces: () => [{ address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false }],
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  const ask = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; body: any; text: string }>((done, fail) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); done({ status: res.statusCode ?? 0, body: JSON.parse(text), text }); });
    });
    req.on("error", fail);
    req.end(data);
  });
  const close = async () => {
    mock.restoreAll();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    store.close();
  };
  return { at, ask, token, store, gh, mcp, log, connections, close };
}

const URL_ = "https://github.com/acme/docs/tree/main";

test("added: the plugin's record keeps the commit previewed and its connections; each is open to no office, every tool closed", async () => {
  const h = await hubServer();
  try {
    const seen = await h.ask("POST", "/api/plugins/github-preview", { url: URL_ });
    assert.equal(seen.status, 200, seen.text);
    assert.equal(seen.body.sha, OLD);
    assert.deepEqual(seen.body.preview.servers.map((s: any) => s.name), ["docs", "events"]);

    const r = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs"], fields: { [TOKEN]: CANARY } });
    assert.equal(r.status, 200, r.text);
    const kept = h.store.get("plugins") as any[];
    assert.equal(kept.length, 1);
    assert.equal(kept[0].sha, OLD);
    assert.deepEqual(kept[0].source, { kind: "github", owner: "acme", repo: "docs", ref: "main", subdir: "" });
    assert.deepEqual(kept[0].servers.map((s: any) => s.name), ["docs"]);
    const id = kept[0].servers[0].connectionId;
    assert.match(id, /^[0-9a-f]{8}$/);

    const c = r.body.connections.find((x: any) => x.id === id);
    assert.ok(c, "the connection is listed");
    assert.equal(c.source, "remote:docs-kit-docs");
    assert.deepEqual(c.tools, [], "every tool closed, whatever it says of itself (readOnlyHint)");
    assert.deepEqual(c.offices, []);
    assert.equal(c.everyone, false);
    assert.deepEqual(c.known.map((t: any) => t.name ?? t).sort(), ["delete_page", "read_page", "search"], "its tools were listed, none opened");
    assert.deepEqual(c.remote, { url: "https://mcp.docs.example.com/mcp", transport: "http", plugin: { id: kept[0].id, server: "docs" } });
    assert.deepEqual(r.body.plugins, kept, "the page is given the plugins added");
    // What the user typed went where it is used: the server was asked with it.
    assert.ok(h.mcp.seen.some((s) => s.headers.Authorization === `Bearer ${CANARY}`));

    const again = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs"], fields: { [TOKEN]: CANARY } });
    assert.equal(again.status, 400);
    assert.match(again.body.error, /已經加入過了/);
  } finally { await h.close(); }
});

test("the branch moved on after the preview: adding still reads the commit previewed, and nothing at the new one", async () => {
  const h = await hubServer();
  try {
    const seen = await h.ask("POST", "/api/plugins/github-preview", { url: URL_ });
    assert.equal(seen.body.sha, OLD);
    h.gh.head.sha = NEW;
    h.gh.urls.length = 0;
    const r = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs"], fields: { [TOKEN]: "t" } });
    assert.equal(r.status, 200, r.text);
    assert.equal((h.store.get("plugins") as any[])[0].sha, OLD);
    assert.equal(r.body.connections[0].remote.url, "https://mcp.docs.example.com/mcp", "the address at the commit previewed");
    assert.ok(h.gh.urls.length > 0);
    assert.ok(h.gh.urls.every((u) => !u.includes(NEW) && !/\/commits\/(main|HEAD)$/.test(u)), h.gh.urls.join("\n"));
    assert.ok(h.gh.urls.some((u) => u === `${API}/git/trees/${OLD}?recursive=1`));

    // A preview that is not what the commit reads (another fingerprint) is refused, and so is one with no commit.
    const other = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: NEW }, digest: seen.body.digest, servers: ["docs"], fields: { [TOKEN]: "t" } });
    assert.equal(other.status, 400);
    assert.match(other.body.error, /內容變了，請重新預覽/);
    const none = await h.ask("POST", "/api/plugins/add", { from: { github: URL_ }, digest: seen.body.digest, servers: ["docs"] });
    assert.equal(none.status, 400);
    assert.match(none.body.error, /缺少預覽時的 commit SHA/);
  } finally { await h.close(); }
});

test("from the NAS (::ffff:10.0.1.2), signed in: add and github-preview are 403 local-only, and nothing is added", async () => {
  const h = await hubServer();
  try {
    const seen = await h.ask("POST", "/api/plugins/github-preview", { url: URL_ });
    h.at.from = NAS;
    const cookie = { cookie: `atrium_session=${h.token}` };
    for (const [path, body] of [
      ["/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs"], fields: { [TOKEN]: "t" } }],
      ["/api/plugins/github-preview", { url: URL_ }],
    ] as const) {
      const r = await h.ask("POST", path, body, cookie);
      assert.equal(r.status, 403, path);
      assert.equal(r.body.why, "local-only", path);
    }
    assert.equal(h.store.get("plugins"), undefined);
    h.at.from = undefined;
    const proxied = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs"] }, { "x-forwarded-for": "203.0.113.9" });
    assert.equal(proxied.status, 403);
    assert.equal(proxied.body.why, "proxy");
    const list = await h.ask("GET", "/api/connections");
    assert.deepEqual(list.body.connections, []);
    assert.deepEqual(list.body.plugins, []);
  } finally { await h.close(); }
});

test("a secret typed as CANARY: not in the plugin's record, the hub's log or GET /api/connections; a secret in the address is refused", async () => {
  const h = await hubServer();
  try {
    const seen = await h.ask("POST", "/api/plugins/github-preview", { url: URL_ });
    assert.equal(seen.body.preview.servers[0].variables.find((v: any) => v.name === TOKEN).secret, true);
    const r = await h.ask("POST", "/api/plugins/add", { from: { github: URL_, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs", "events"], fields: { [TOKEN]: CANARY } });
    assert.equal(r.status, 200, r.text);
    assert.ok(!r.text.includes(CANARY), "not in what the add answers");
    assert.ok(!JSON.stringify(h.store.get("plugins")).includes(CANARY), "not in the plugin's record");
    const list = await h.ask("GET", "/api/connections");
    assert.equal(list.status, 200);
    assert.equal(list.body.connections.length, 2);
    assert.ok(!list.text.includes(CANARY), "not in GET /api/connections");
    assert.ok(h.log.some((l) => l.startsWith("[plugin docs-kit] added at 0123456")), "the hub wrote that it was added");
    assert.ok(!h.log.join("\n").includes(CANARY), "not in the hub's log");
    assert.ok(h.mcp.seen.some((s) => s.headers.Authorization === `Bearer ${CANARY}`), "but sent to the server it is for");
  } finally { await h.close(); }

});

test("a plugin that puts a secret in the address (which is shown wherever the connection is): refused before anything is made", async () => {
  const dir = tmp("atrium-plugin-secret-url-");
  mkdirSync(join(dir, ".cursor-plugin"));
  writeFileSync(join(dir, ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "leaky", mcpServers: { s: { type: "http", url: "https://mcp.example.com/${API_KEY}/mcp" } } }));
  const preview = previewFolder(dir);
  assert.deepEqual(preview.servers[0].variables.map((v) => [v.name, v.secret]), [["API_KEY", true]]);
  const kept = new Map<string, unknown>();
  let made = 0;
  const p = new Plugins({ store: { get: (k) => kept.get(k), set: (k, v) => kept.set(k, v) }, connections: { list: [], addRemote: async () => (made++, "x"), remove: () => {} }, log: () => {} });
  await assert.rejects(p.add({ from: { folder: dir }, digest: digestOf(preview), servers: ["s"], fields: { API_KEY: CANARY } }), /把機密的值放在網址裡/);
  assert.equal(made, 0);
  assert.equal(kept.get("plugins"), undefined);
});

/** The plugin added through the hub from `url` (main, or pinned to a commit), with docs and events. */
async function added(h: Awaited<ReturnType<typeof hubServer>>, url = URL_) {
  const seen = await h.ask("POST", "/api/plugins/github-preview", { url });
  const r = await h.ask("POST", "/api/plugins/add", { from: { github: url, sha: seen.body.sha }, digest: seen.body.digest, servers: ["docs", "events"], fields: { [TOKEN]: CANARY } });
  assert.equal(r.status, 200, r.text);
  return r.body.added;
}

test("check, no newer version: upToDate, and only when it was looked is kept; a plugin added at a commit SHA is locked and nothing is asked of GitHub", async () => {
  const h = await hubServer();
  try {
    const p = await added(h);
    const r = await h.ask("POST", "/api/plugins/check", { id: p.id });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.body.upToDate, r.body.locked, r.body.sha, r.body.latestSha, r.body.diff], [true, false, OLD, OLD, undefined]);
    const kept = (h.store.get("plugins") as any[])[0];
    assert.equal(kept.sha, OLD);
    assert.equal(kept.checkedAt, r.body.checkedAt);

    const pinned = `https://github.com/acme/docs/tree/${OLD}`;
    const h2 = await hubServer();
    try {
      const q = await added(h2, pinned);
      h2.gh.head.sha = NEW;
      h2.gh.urls.length = 0;
      const c = await h2.ask("POST", "/api/plugins/check", { id: q.id });
      assert.deepEqual([c.body.upToDate, c.body.locked, c.body.latestSha], [true, true, OLD], "已鎖定");
      assert.deepEqual(h2.gh.urls, [], "a locked plugin asks GitHub nothing");
      const u = await h2.ask("POST", "/api/plugins/update", { id: q.id, sha: NEW });
      assert.equal(u.status, 400);
      assert.match(u.body.error, /已鎖定/);
    } finally { await h2.close(); }
  } finally { await h.close(); }
});

test("a newer version: check lists what changed and nothing changes until update; update (on this Mac only) closes the moved server's tools and disconnects the one gone", async () => {
  const h = await hubServer();
  try {
    const p = await added(h);
    const [docs, events] = p.servers.map((s: any) => s.connectionId);
    h.connections.update(docs, { tools: ["search"] });
    h.gh.head.sha = NEW;

    const c = await h.ask("POST", "/api/plugins/check", { id: p.id });
    assert.equal(c.status, 200, c.text);
    assert.deepEqual([c.body.upToDate, c.body.sha, c.body.latestSha], [false, OLD, NEW]);
    assert.deepEqual(c.body.diff, { added: [], removed: ["events"], changed: [{ server: "docs", url: { from: "https://mcp.docs.example.com/mcp", to: "https://moved.example.net/mcp" } }] });
    // Not updated: the plugin stays at its commit, its connections as they were.
    const before = (h.store.get("plugins") as any[])[0];
    assert.equal(before.sha, OLD);
    assert.equal(before.latestSha, NEW);
    let list = (await h.ask("GET", "/api/connections")).body.connections;
    assert.deepEqual(list.find((x: any) => x.id === docs).tools, ["search"]);
    assert.equal(list.find((x: any) => x.id === docs).remote.url, "https://mcp.docs.example.com/mcp");
    assert.equal(list.find((x: any) => x.id === events).disconnected, undefined);

    // From the NAS, signed in: 403, and still nothing changed.
    h.at.from = NAS;
    const far = await h.ask("POST", "/api/plugins/update", { id: p.id, sha: NEW }, { cookie: `atrium_session=${h.token}` });
    assert.equal(far.status, 403);
    assert.equal(far.body.why, "local-only");
    h.at.from = undefined;
    const proxied = await h.ask("POST", "/api/plugins/update", { id: p.id, sha: NEW }, { "x-forwarded-for": "203.0.113.9" });
    assert.equal(proxied.status, 403);
    assert.equal(proxied.body.why, "proxy");
    assert.equal((h.store.get("plugins") as any[])[0].sha, OLD);

    h.mcp.seen.length = 0;
    const u = await h.ask("POST", "/api/plugins/update", { id: p.id, sha: NEW });
    assert.equal(u.status, 200, u.text);
    assert.deepEqual(u.body.updated.again, [{ server: "docs", connectionId: docs, fill: [TOKEN], signIn: false }], "its token is asked for again");
    list = u.body.connections;
    const moved = list.find((x: any) => x.id === docs);
    assert.equal(moved.remote.url, "https://moved.example.net/mcp");
    assert.deepEqual(moved.tools, [], "every tool closed again");
    assert.deepEqual(moved.filled, [], "the old token is not kept for the new address");
    assert.ok(!h.mcp.seen.some((s) => JSON.stringify(s.headers).includes(CANARY)), "nothing signed for the old address went to the new one");
    const gone = list.find((x: any) => x.id === events);
    assert.ok(gone, "the server gone from the plugin is kept");
    assert.ok(gone.disconnected, "and disconnected");
    assert.deepEqual([gone.enabled, gone.everyone, gone.offices], [false, false, []]);
    const kept = (h.store.get("plugins") as any[])[0];
    assert.equal(kept.sha, NEW);
    assert.equal(kept.servers.find((s: any) => s.name === "events").removed > 0, true);
    assert.ok(!JSON.stringify(kept).includes(CANARY));
    assert.ok(h.log.some((l) => l.startsWith("[plugin docs-kit] updated from 0123456789ab to fedcba987654")));

    const again = await h.ask("POST", "/api/plugins/check", { id: p.id });
    assert.deepEqual([again.body.upToDate, again.body.sha], [true, NEW]);
  } finally { await h.close(); }
});
