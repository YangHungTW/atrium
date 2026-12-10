// What holds the user's secrets is theirs alone: the hub's folder, its database and MCP file,
// Gmail's sign-in files; a connection's secret is in no log and no page; and connecting is not
// done through a tunnel on this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Connections, kinds, type Kind } from "../src/hub/connect.ts";
import { CONNECTORS_DIR, entryOf, lockHash } from "../src/hub/connectors.ts";
import { privateDataDir } from "../src/hub/perms.ts";
import { Store } from "../src/hub/store.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);

test("the hub's folder 0700, its database and MCP file 0600, each change said in one line; the rest left alone", () => {
  const dir = join(tmp("atrium-perm-"), "data");
  mkdirSync(dir, { mode: 0o755 });
  chmodSync(dir, 0o755);
  for (const f of ["atrium.sqlite", "atrium.sqlite-wal", "atrium.sqlite-shm", "mcp.json", "mcp.json.bak-20261209", "login.json", "notes.txt"]) { writeFileSync(join(dir, f), "{\"token\":\"CANARY-perm\"}"); chmodSync(join(dir, f), 0o644); }
  const lines: string[] = [];
  privateDataDir(dir, (l) => lines.push(l));
  assert.equal(mode(dir), "700");
  for (const f of ["atrium.sqlite", "atrium.sqlite-wal", "atrium.sqlite-shm", "mcp.json", "mcp.json.bak-20261209", "login.json"]) assert.equal(mode(join(dir, f)), "600", f);
  assert.equal(mode(join(dir, "notes.txt")), "644", "what holds no secret is left as it is");
  assert.equal(lines.length, 7);
  assert.ok(lines.every((l) => /could be read by others \(0(755|644)\): made 0(700|600)$/.test(l)), lines.join("\n"));
  assert.doesNotMatch(lines.join("\n"), /CANARY/);
  lines.length = 0;
  privateDataDir(dir, (l) => lines.push(l));
  assert.deepEqual(lines, [], "nothing to say the second time");
  // A folder that is not there yet is made 0700.
  const fresh = join(dir, "..", "fresh");
  privateDataDir(fresh);
  assert.equal(mode(fresh), "700");
});

test("the database: made 0600 when new, and an older one with its -wal and -shm made 0600 when opened", () => {
  const dir = tmp("atrium-perm-db-");
  const was = process.umask(0o022);
  try {
    const fresh = join(dir, "new.sqlite");
    new Store(fresh).close();
    assert.equal(mode(fresh), "600");

    const old = join(dir, "atrium.sqlite");
    const other = new DatabaseSync(old);
    other.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (x); INSERT INTO t VALUES (1);");
    for (const f of [old, `${old}-wal`, `${old}-shm`]) chmodSync(f, 0o644);
    const store = new Store(old);
    for (const f of [old, `${old}-wal`, `${old}-shm`]) assert.equal(mode(f), "600", f);
    store.close();
    other.close();
  } finally { process.umask(was); }
});

/** A connector "installed" from its lockfile, which is the test's own MCP server. */
function installFake(data: string, id: string, script: string): void {
  const entry = entryOf(id, data);
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, script);
  writeFileSync(join(data, "tools", id, ".lock-sha256"), `${lockHash(join(CONNECTORS_DIR, id))}\n`);
}

const SERVER = (extra: string) => `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
${extra}
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "gmail_get_profile", description: "Whose.", inputSchema: { type: "object" } },
    { name: "search", description: "Find.", inputSchema: { type: "object" } },
    { name: "fail", description: "Fails.", inputSchema: { type: "object" } },
  ] } });
  if (m.method === "tools/call") {
    if (m.params.name === "fail") {
      process.stderr.write("error: the API refused token " + (process.env.NOTION_TOKEN ?? "") + "\\n");
      return out({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: "API token " + (process.env.NOTION_TOKEN ?? "") + " is invalid" }] } });
    }
    return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "me@example.com" }] } });
  }
});
`;

test("Gmail: its token.json made 0644 by the connector is made 0600 again when it is tested, in one line that says nothing of what it holds", async () => {
  const home = tmp("atrium-perm-home-"), data = tmp("atrium-perm-data-"), account = join(home, ".gmail-mcp-family");
  mkdirSync(account);
  writeFileSync(join(account, "token.json"), JSON.stringify({ access_token: "ya29.CANARY-gmail", refresh_token: "1//CANARY-gmail" }));
  writeFileSync(join(account, "credentials.json"), JSON.stringify({ installed: { client_id: "x", client_secret: "CANARY-gmail-client" } }));
  chmodSync(join(account, "token.json"), 0o600);
  chmodSync(join(account, "credentials.json"), 0o600);
  installFake(data, "gmail", SERVER(""));
  const lines: string[] = [], kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const c = new Connections({ store, file: () => ({}), kinds: kinds(data, home), log: (l) => lines.push(l), callMs: 5000 });
  try {
    const added = await c.add({ source: "kind:gmail", fields: { dir: account } });
    assert.equal(added.error, undefined);
    assert.deepEqual(lines, [], "already private: nothing to say");

    // The connector wrote it again, readable by others.
    chmodSync(join(account, "token.json"), 0o644);
    await c.test(added.id);
    assert.equal(mode(join(account, "token.json")), "600");
    assert.equal(mode(join(account, "credentials.json")), "600");
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /^\[connection gmail-family\] .*\.gmail-mcp-family\/token\.json could be read by others \(0644\): made 0600$/);
    assert.doesNotMatch(lines.join("\n"), /CANARY|ya29|access_token/);

    // Started again for a call: credentials.json is looked at too.
    chmodSync(join(account, "credentials.json"), 0o640);
    c.close();
    assert.equal(await c.call("main", "gmail-family", "search", {}), "Refused: no connection \"gmail-family\" is open to your office. connections() lists what is.");
    c.update(added.id, { everyone: true, tools: ["search"] });
    assert.equal(await c.call("main", "gmail-family", "search", {}), "me@example.com");
    assert.equal(mode(join(account, "credentials.json")), "600");
    assert.match(lines.at(-1)!, /credentials\.json could be read by others \(0640\): made 0600$/);
  } finally { c.close(); }
});

/** A request to the hub with the headers given (Host among them), as a browser or a tunnel would send it. */
function ask(port: number, path: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; json: any }> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...headers } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => { let json: any; try { json = JSON.parse(text); } catch { json = text; } done({ status: res.statusCode ?? 0, json }); });
    });
    req.on("error", fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function hubServer(connections: Connections, dir: string, store: Store, extraHosts: string[] = []) {
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0, connections, isLocal: () => true, interfaces: () => [] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  // The hub knows the port it was started on: the test's server is made again on that port.
  await new Promise<void>((r) => server.close(() => r()));
  const real = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads, hosts, hubUrl: `http://127.0.0.1:${port}`, port, connections, isLocal: () => true, interfaces: () => [] });
  await new Promise<void>((r) => real.listen(port, "127.0.0.1", () => r()));
  for (const h of [`127.0.0.1:${port}`, `localhost:${port}`, ...extraHosts]) hosts.add(h);
  return { port, close: () => new Promise<void>((r) => { real.closeAllConnections(); real.close(() => r()); }) };
}

test("Notion's secret (ntn_CANARY_x9) through connecting, testing and a failed call: in neither hub.log nor GET /api/connections", async () => {
  const dir = tmp("atrium-perm-canary-"), data = join(dir, "data"), hubLog = join(dir, "hub.log");
  mkdirSync(data);
  writeFileSync(hubLog, "");
  installFake(data, "notion", SERVER(`process.stderr.write("warn: starting with " + process.env.NOTION_TOKEN + "\\n");`));
  const log = (line: string) => appendFileSync(hubLog, `${line}\n`);
  const store = new Store(join(dir, "atrium.sqlite"));
  const c = new Connections({ store, file: () => ({}), kinds: kinds(data, tmp("atrium-perm-home-")), log, callMs: 5000 });
  const w = await hubServer(c, dir, store);
  try {
    const made = await ask(w.port, "/api/connections", { host: `127.0.0.1:${w.port}` }, { source: "kind:notion", fields: { token: "ntn_CANARY_x9" }, everyone: true });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const id = made.json.connections[0].id;
    assert.equal((await ask(w.port, "/api/connections/test", { host: `127.0.0.1:${w.port}` }, { id })).status, 200);
    c.update(id, { tools: ["search", "fail"] });
    const failed = await c.call("main", "notion", "fail", {}, ({ connection, text }) => log(`[connection ${connection}] failed: ${text}`));
    assert.match(failed, /^notion reported an error: API token \[redacted\] is invalid$/, "what the agent reads holds no secret either");
    const page = await ask(w.port, "/api/connections", { host: `127.0.0.1:${w.port}` }, undefined);
    assert.equal(page.status, 200);
    assert.doesNotMatch(JSON.stringify(page.json), /CANARY/);
    await new Promise((r) => setTimeout(r, 100));
    const text = readFileSync(hubLog, "utf8");
    assert.match(text, /\[connection notion\] (warn|error)/, "the service's lines were logged");
    assert.doesNotMatch(text, /CANARY/);
  } finally { c.close(); await w.close(); store.close(); }
});

test("connecting through a tunnel on this computer (a forwarding header, or a host not its own name) is refused", async () => {
  const dir = tmp("atrium-perm-tunnel-"), script = join(dir, "server.mjs");
  writeFileSync(script, SERVER(""));
  const store = new Store(join(dir, "atrium.sqlite"));
  const fake: Kind = { id: "fake", label: "Fake", note: "", fields: [], signIn: { fields: [], again: () => ({}), start: async () => ({}) }, launch: () => ({ command: process.execPath, args: [script] }) };
  const c = new Connections({ store, file: () => ({}), kinds: [fake], callMs: 5000 });
  const w = await hubServer(c, dir, store, ["office.example"]);
  try {
    const here = { host: `127.0.0.1:${w.port}` };
    for (const headers of [{ ...here, "x-forwarded-for": "203.0.113.7" }, { ...here, forwarded: "for=203.0.113.7" }, { ...here, "cf-connecting-ip": "203.0.113.7" }, { host: "office.example" }]) {
      for (const path of ["/api/connections", "/api/connections/signin", "/api/connections/test", "/api/connections/remove"]) {
        const r = await ask(w.port, path, headers, { source: "kind:fake", id: "x" });
        assert.equal(r.status, 403, `${path} ${JSON.stringify(headers)}`);
        assert.equal(r.json.why, "proxy");
      }
    }
    assert.equal(c.list.length, 0, "nothing was connected");
    // This computer itself, by any of its names: as before.
    for (const host of [`127.0.0.1:${w.port}`, `localhost:${w.port}`]) assert.equal((await ask(w.port, "/api/connections", { host }, undefined)).status, 200, host);
    const made = await ask(w.port, "/api/connections", here, { source: "kind:fake" });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(c.list.length, 1);
  } finally { c.close(); await w.close(); store.close(); }
});
