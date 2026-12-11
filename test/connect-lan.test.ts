// Who may use a connection can be chosen from a device on this computer's own network, signed
// in and opening the hub by this computer's own address. A tunnel reaches the hub from the same
// network, so what came through one may only make a connection narrower: turn it off or on,
// disconnect it, take offices and tools away. Connecting, testing, signing in, dropping what
// signs a connection in, and what decides who is let in stay with this computer alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { FORWARD_HEADERS, Login, noUpdateFromNetwork, onOwnNetwork, ownHosts, plainAddress, proxiesOf, totp, unbase32, type OwnAddress } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, readMcpFile, type Kind } from "../src/hub/connect.ts";
import { TWO_STEP_FIRST, createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

const PORT = 4800;
/** This computer as the tests have it: one address on a home network, one on another, and itself. */
const OWN: OwnAddress[] = [
  { address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true },
  { address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false },
  { address: "192.168.64.1", netmask: "255.255.255.0", family: "IPv4", internal: false },
  { address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false },
];
const PHONE = "::ffff:10.0.1.47", TUNNEL = "::ffff:10.0.1.2", LAN_HOST = `10.0.1.3:${PORT}`, OUTSIDE_HOST = "office.example";
const LAN_URLS = ["http://10.0.1.3:4800/connect", "http://192.168.64.1:4800/connect"];
/** What signs the test's connection in: never to be seen in an answer. */
const TOKEN = "tok-very-secret-42";

function fakeMcp(): string {
  const file = join(tmp("atrium-lan-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "list_conversations", description: "List chats.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ok" }] } });
});
`);
  return file;
}

interface Ask { method?: string; path: string; from: string; host?: string; cookie?: string; headers?: Record<string, string>; body?: unknown }
/** One request as the hub would get it from `from`, without a network: where it comes from and what it names are the test's to say. */
function ask(server: Server, q: Ask): Promise<{ status: number; headers: Record<string, string>; json: any }> {
  return new Promise((done) => {
    const body = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers: Record<string, string> = { host: q.host ?? LAN_HOST, ...(q.body === undefined ? {} : { "content-type": "application/json" }), ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(body), { method: q.method ?? (q.body === undefined ? "GET" : "POST"), url: q.path, headers, socket: { remoteAddress: q.from } });
    const sent: Record<string, string> = {};
    const res = {
      headersSent: false, statusCode: 200,
      setHeader(name: string, value: string) { sent[name.toLowerCase()] = String(value); },
      writeHead(status: number, more: Record<string, string> = {}) { this.statusCode = status; this.headersSent = true; for (const [k, v] of Object.entries(more)) sent[k.toLowerCase()] = String(v); return this; },
      end(data?: string | Buffer) { let json: any; try { json = JSON.parse(String(data ?? "")); } catch { json = undefined; } done({ status: this.statusCode, headers: sent, json }); },
    };
    server.emit("request", req, res);
  });
}

async function office(proxies = new Set<string>()) {
  const dir = tmp("atrium-lan-"), script = fakeMcp();
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const trading = hub.saveOffice({ name: "Trading" });
  const kinds: Kind[] = [{ id: "line", label: "LINE", note: "", fields: [{ key: "token", label: "Token", secret: true }], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const line = await connections.add({ source: "kind:line", name: "line", fields: { token: TOKEN }, offices: [] });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  // Whether a request is from this computer is told by its address as ever: only the list of this computer's addresses is the test's.
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, "office.example"]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, interfaces: () => OWN, proxies });
  const grants = () => connections.list.find((c) => c.id === line.id)!.offices;
  const close = () => { connections.close(); store.close(); };
  return { hub, server, connections, login, line, trading, session, twoStep, grants, close };
}

test("an address is on this computer's own network when it shares a subnet with one of its addresses", () => {
  assert.equal(plainAddress("::ffff:10.0.1.47"), "10.0.1.47");
  assert.equal(plainAddress(" 10.0.1.47 "), "10.0.1.47");
  assert.equal(plainAddress("::1"), "::1");
  assert.equal(onOwnNetwork("10.0.1.47", OWN), true);
  assert.equal(onOwnNetwork("::ffff:10.0.1.47", OWN), true);
  assert.equal(onOwnNetwork("192.168.64.9", OWN), true);
  assert.equal(onOwnNetwork("10.0.2.47", OWN), false, "the next subnet is not this one");
  assert.equal(onOwnNetwork("203.0.113.5", OWN), false);
  // What is this computer itself is not a network of it: a tunnel that runs here comes in over loopback.
  assert.equal(onOwnNetwork("127.0.0.1", OWN), false);
  assert.equal(onOwnNetwork("fe80::2", OWN), false, "IPv4 only");
  assert.equal(onOwnNetwork(undefined, OWN), false);
  assert.equal(onOwnNetwork("10.0.1.999", OWN), false);
  // The subnet is counted from the mask the system gives, whatever its size.
  assert.equal(onOwnNetwork("172.16.9.9", [{ address: "172.16.1.1", netmask: "255.255.0.0", family: "IPv4", internal: false }]), true);
  assert.equal(onOwnNetwork("172.17.9.9", [{ address: "172.16.1.1", netmask: "255.255.0.0", family: "IPv4", internal: false }]), false);
  assert.equal(onOwnNetwork("172.16.1.2", [{ address: "172.16.1.1", netmask: "255.255.255.255", family: 4, internal: false }]), false);
  assert.equal(onOwnNetwork("8.8.8.8", [{ address: "172.16.1.1", netmask: "0.0.0.0", family: "IPv4", internal: false }]), false, "a mask of nothing lets nobody in");
  assert.deepEqual(ownHosts(OWN, 4800), ["10.0.1.3:4800", "192.168.64.1:4800"]);
  assert.deepEqual([...proxiesOf(" 10.0.1.2, ::ffff:10.0.1.9 ,")], ["10.0.1.2", "10.0.1.9"]);
  assert.deepEqual([...proxiesOf(undefined)], []);
});

test("from another computer who uses a connection is changed only signed in, straight to this computer's address, from its own network", () => {
  const ok = { signedIn: true, address: PHONE, host: LAN_HOST, headers: {}, port: PORT, own: OWN, proxies: new Set<string>() };
  assert.equal(noUpdateFromNetwork(ok), undefined);
  assert.equal(noUpdateFromNetwork({ ...ok, host: "192.168.64.1:4800", address: "192.168.64.7" }), undefined);
  assert.equal(noUpdateFromNetwork({ ...ok, signedIn: false }), "signin");
  for (const name of FORWARD_HEADERS) assert.equal(noUpdateFromNetwork({ ...ok, headers: { [name]: "x" } }), "proxy", name);
  assert.deepEqual(FORWARD_HEADERS, ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "forwarded", "cf-connecting-ip", "cf-ray"]);
  assert.equal(noUpdateFromNetwork({ ...ok, headers: { "x-forwarded-for": "" } }), "proxy", "an empty one is one as well");
  for (const host of ["office.example", "office.example:4800", "mac-mini.local:4800", "10.0.1.3", "10.0.1.3:4801", "10.0.1.47:4800", "127.0.0.1:4800", "localhost:4800", "", undefined]) assert.equal(noUpdateFromNetwork({ ...ok, host }), "proxy", String(host));
  assert.equal(noUpdateFromNetwork({ ...ok, address: TUNNEL, proxies: new Set(["10.0.1.2"]) }), "proxy");
  assert.equal(noUpdateFromNetwork({ ...ok, address: "203.0.113.5" }), "network");
  assert.equal(noUpdateFromNetwork({ ...ok, address: "10.0.2.47" }), "network");
  assert.equal(noUpdateFromNetwork({ ...ok, address: undefined }), "network");
  assert.equal(noUpdateFromNetwork({ ...ok, own: [] }), "proxy", "a computer with no address on a network is reached by none");
});

test("a signed-in device on the network ticks an office for a connection, and it is kept", async () => {
  const w = await office();
  try {
    const seen = await ask(w.server, { path: "/api/connections", from: PHONE, cookie: w.session });
    assert.equal(seen.status, 200);
    assert.equal(seen.json.local, false);
    assert.equal(seen.json.canUpdate, true);
    assert.equal(seen.json.noUpdate, null);
    assert.deepEqual(seen.json.lanUrls, ["http://10.0.1.3:4800/connect", "http://192.168.64.1:4800/connect"]);

    const r = await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.local, false, "the answer still says it is not this computer: its other buttons stay away");
    assert.equal(r.json.canUpdate, true);
    assert.deepEqual(w.grants(), [w.trading.id], "written");
    // Read again, as a page loaded again reads it.
    const again = await ask(w.server, { path: "/api/connections", from: PHONE, cookie: w.session });
    assert.deepEqual(again.json.connections[0].offices, [w.trading.id]);
    // Which tools are open and whether it is on are of the same kind.
    const off = await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, body: { id: w.line.id, enabled: false, tools: [] } });
    assert.equal(off.status, 200);
    assert.equal(off.json.connections[0].enabled, false);
    // A page of this very address may speak for it; a page of another site may not.
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, headers: { origin: `http://${LAN_HOST}` }, body: { id: w.line.id, enabled: true } })).status, 200);
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, headers: { origin: "http://evil.example" }, body: { id: w.line.id, offices: [] } })).status, 403);
    assert.deepEqual(w.grants(), [w.trading.id]);
  } finally { w.close(); }
});

test("not signed in, the same request is sent to sign in and changes nothing", async () => {
  const w = await office();
  try {
    const body = { id: w.line.id, offices: [w.trading.id] };
    const none = await ask(w.server, { path: "/api/connections/update", from: PHONE, body });
    assert.equal(none.status, 401);
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: "not-a-session", body })).status, 401);
    assert.equal((await ask(w.server, { path: "/api/connections", from: PHONE })).status, 401);
    const page = await ask(w.server, { path: "/connect", from: PHONE });
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, "/login");
    // Signed out, the session of before is none.
    w.login.signOut(w.session);
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, body })).status, 401);
    assert.deepEqual(w.grants(), []);
  } finally { w.close(); }
});

test("what came through a tunnel or a proxy may not, by any of the headers one adds", async () => {
  const w = await office();
  try {
    for (const name of FORWARD_HEADERS) {
      const headers = { [name]: name === "x-forwarded-proto" ? "https" : "198.51.100.7" };
      const r = await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, headers, body: { id: w.line.id, offices: [w.trading.id] } });
      assert.equal(r.status, 403, name);
      assert.equal(r.json.why, "proxy", name);
      assert.match(r.json.error, /more offices or tools is done on the office's own network or on the computer it runs on/, name);
      assert.deepEqual(r.json.where.lanUrls, LAN_URLS, name);
      assert.equal(r.json.where.localUrl, "http://127.0.0.1:4800/connect", name);
      const seen = await ask(w.server, { path: "/api/connections", from: PHONE, cookie: w.session, headers });
      assert.equal(seen.status, 200, name);
      assert.equal(seen.json.canUpdate, false, name);
      assert.equal(seen.json.noUpdate, "proxy", name);
      // Where it can be done instead is told to whoever is signed in.
      assert.deepEqual(seen.json.lanUrls, ["http://10.0.1.3:4800/connect", "http://192.168.64.1:4800/connect"], name);
    }
    assert.deepEqual(w.grants(), []);
  } finally { w.close(); }
});

test("opened by a name and not by this computer's address, it may not", async () => {
  const w = await office();
  try {
    for (const host of ["office.example", "office.example:4800", "mac-mini.local:4800", "10.0.1.3:4801", "10.0.1.47:4800"]) {
      const r = await ask(w.server, { path: "/api/connections/update", from: PHONE, host, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } });
      assert.equal(r.status, 403, host);
      const seen = await ask(w.server, { path: "/api/connections", from: PHONE, host, cookie: w.session });
      assert.equal(seen.json.canUpdate, false, host);
      assert.equal(seen.json.noUpdate, "proxy", host);
    }
    assert.deepEqual(w.grants(), []);
  } finally { w.close(); }
});

test("an address named in ATRIUM_PROXIES is the tunnel's, whatever it sends", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const r = await ask(w.server, { path: "/api/connections/update", from: TUNNEL, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } });
    assert.equal(r.status, 403);
    const seen = await ask(w.server, { path: "/api/connections", from: TUNNEL, cookie: w.session });
    assert.equal(seen.json.canUpdate, false);
    assert.equal(seen.json.noUpdate, "proxy");
    assert.deepEqual(w.grants(), []);
    // Another device of the same network is not it.
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } })).status, 200);
  } finally { w.close(); }
  assert.match(hubFile("server.ts"), /const PROXIES = proxiesOf\(process\.env\.ATRIUM_PROXIES\);/);
  assert.match(hubFile("server.ts"), /createHubHttpServer\(\{[^\n]*proxies: PROXIES/);
});

test("from outside this computer's networks it may not", async () => {
  const w = await office();
  try {
    for (const from of ["203.0.113.5", "::ffff:10.0.2.47", "2001:db8::7"]) {
      const r = await ask(w.server, { path: "/api/connections/update", from, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } });
      assert.equal(r.status, 403, from);
      const seen = await ask(w.server, { path: "/api/connections", from, cookie: w.session });
      assert.equal(seen.json.canUpdate, false, from);
      assert.equal(seen.json.noUpdate, "network", from);
    }
    assert.deepEqual(w.grants(), []);
  } finally { w.close(); }
});

test("connecting, testing, signing in, dropping a sign-in and who is let in stay with this computer alone", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const tries: [string, unknown][] = [
      ["/api/connections", { source: "kind:line", name: "another", fields: { token: "x" } }],
      ["/api/connections/remove", { id: w.line.id }],
      ["/api/connections/signin", { id: w.line.id }],
      ["/api/connections/signin-renew", { id: w.line.id }],
      ["/api/connections/test", { id: w.line.id }],
      // Nothing but the addresses that are open are open.
      ["/api/connections/update/", { id: w.line.id, offices: [w.trading.id] }],
      ["/api/connections/update/x", { id: w.line.id, offices: [w.trading.id] }],
      ["/api/connections/disconnect/x", { id: w.line.id }],
      ["/api/login/set", { open: false }],
      ["/api/login/set", { password: "another-pass-123" }],
      ["/api/office/list_colleagues", { agentId: "x", args: {} }],
      ["/api/office/use_connection", { agentId: "x", args: { connection: "line", tool: "list_conversations" } }],
    ];
    // From the office's own network and through the tunnel alike.
    for (const from of [{ from: PHONE }, { from: TUNNEL, host: OUTSIDE_HOST }]) {
      for (const [path, body] of tries) {
        const r = await ask(w.server, { path, ...from, cookie: w.session, body });
        assert.equal(r.status, 403, `${from.from} ${path}`);
        assert.equal(r.json.why, "local-only", path);
        assert.equal(r.json.error, "only on the computer the office runs on", path);
        assert.deepEqual(r.json.where.lanUrls, [], "nowhere but this computer");
        assert.equal(r.json.where.localUrl, "http://127.0.0.1:4800/connect");
        assert.equal(typeof r.json.where.computer, "string");
      }
    }
    assert.equal(w.connections.list.length, 1);
    assert.equal(w.connections.list[0].disconnected, undefined);
    assert.deepEqual(w.grants(), []);
    assert.equal(w.login.open, true);
    assert.ok(w.login.signedIn(w.session), "the password was not changed: the session stands");
  } finally { w.close(); }
});

test("through the tunnel, signed in: off and on, narrower and disconnected; never wider, never reconnected", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    w.connections.update(w.line.id, { offices: [w.trading.id, "main"] });
    const out = (body: unknown, path = "/api/connections/update") => ask(w.server, { path, from: TUNNEL, host: OUTSIDE_HOST, cookie: w.session, headers: { "x-forwarded-for": "203.0.113.7", "x-forwarded-proto": "https" }, body });
    const now = () => w.connections.list.find((c) => c.id === w.line.id)!;

    for (const body of [{ id: w.line.id, enabled: false }, { id: w.line.id, enabled: true }, { id: w.line.id, offices: [w.trading.id] }, { id: w.line.id, tools: [] }]) {
      const r = await out(body);
      assert.equal(r.status, 200, JSON.stringify(body));
      assert.equal(r.json.canUpdate, false, "the page still says it cannot be opened wider from here");
    }
    assert.deepEqual([now().enabled, now().offices, now().tools], [true, [w.trading.id], []]);
    // Every office to some: narrower too.
    w.connections.update(w.line.id, { everyone: true });
    assert.equal((await out({ id: w.line.id, everyone: false })).status, 200);
    assert.equal(now().everyone, false);

    const wider: unknown[] = [{ id: w.line.id, offices: [w.trading.id, "main"] }, { id: w.line.id, everyone: true }, { id: w.line.id, tools: ["list_conversations"] }, { id: w.line.id, enabled: false, offices: [], tools: ["list_conversations"] }];
    for (const body of wider) {
      const r = await out(body);
      assert.equal(r.status, 403, JSON.stringify(body));
      assert.equal(r.json.why, "proxy");
      assert.match(r.json.error, /Opening a connection to more offices or tools is done on the office's own network or on the computer it runs on/);
      assert.deepEqual(r.json.where.lanUrls, LAN_URLS);
      assert.equal(r.json.where.localUrl, "http://127.0.0.1:4800/connect");
    }
    assert.deepEqual([now().enabled, now().everyone, now().offices, now().tools], [true, false, [w.trading.id], []], "a refused change changes nothing, not even its narrower part");

    const gone = await out({ id: w.line.id }, "/api/connections/disconnect");
    assert.equal(gone.status, 200);
    assert.deepEqual([now().enabled, now().everyone, now().offices, now().disconnected?.offices], [false, false, [], [w.trading.id]]);
    assert.deepEqual(w.connections.for(w.trading.id), []);

    const back = await out({ id: w.line.id }, "/api/connections/reconnect");
    assert.equal(back.status, 403);
    assert.equal(back.json.why, "proxy");
    assert.match(back.json.error, /Reconnecting opens a connection again: that is done on the office's own network or on the computer it runs on/);
    assert.deepEqual(back.json.where.lanUrls, LAN_URLS);
    assert.ok(now().disconnected, "still disconnected");

    // From another network straight, the same, and it is said so.
    const far = await ask(w.server, { path: "/api/connections/reconnect", from: "203.0.113.5", cookie: w.session, body: { id: w.line.id } });
    assert.deepEqual([far.status, far.json.why], [403, "network"]);
    // Not signed in, nothing at all.
    assert.equal((await ask(w.server, { path: "/api/connections/disconnect", from: TUNNEL, host: OUTSIDE_HOST, body: { id: w.line.id } })).status, 401);
  } finally { w.close(); }
});

test("on the office's own network, signed in: disconnected and reconnected to exactly whom it was open to", async () => {
  const w = await office();
  try {
    const lan = (path: string, body: unknown) => ask(w.server, { path, from: PHONE, cookie: w.session, body });
    assert.equal((await lan("/api/connections/update", { id: w.line.id, offices: [w.trading.id, "main"], tools: ["list_conversations"] })).status, 200);
    const before = structuredClone(w.connections.list[0]);

    const gone = await lan("/api/connections/disconnect", { id: w.line.id });
    assert.equal(gone.status, 200);
    assert.deepEqual([gone.json.connections[0].enabled, gone.json.connections[0].offices], [false, []]);
    assert.deepEqual([w.connections.for(w.trading.id), w.connections.for("main")], [[], []]);
    // Ticked open while disconnected: no, it is reconnected.
    const ticked = await lan("/api/connections/update", { id: w.line.id, offices: [w.trading.id] });
    assert.equal(ticked.status, 400);
    assert.match(ticked.json.error, /reconnect it first/);

    const back = await lan("/api/connections/reconnect", { id: w.line.id });
    assert.equal(back.status, 200);
    const after = w.connections.list[0];
    assert.deepEqual([after.everyone, after.offices, after.tools, after.enabled, after.disconnected], [before.everyone, before.offices, before.tools, true, undefined]);
    assert.equal(w.connections.for(w.trading.id).length, 1);
    assert.equal((await lan("/api/connections/reconnect", { id: w.line.id })).status, 400, "only what is disconnected is reconnected");
  } finally { w.close(); }
});

test("who would lose a connection is read from anywhere signed in, and never with what signs it in", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const mailbox = w.hub.saveOffice({ name: "信箱", standing: true, goal: "讀信" });
    w.connections.update(w.line.id, { offices: [mailbox.id] });
    const morning = w.hub.saveRoutine({ name: "早上看信", text: "讀今天的信", at: "08:00", office: mailbox.id }).id;
    w.hub.saveRoutine({ name: "盤前", text: "看盤", at: "08:30", office: w.trading.id });
    const path = `/api/connections/impact?id=${w.line.id}`;
    for (const q of [{ from: "127.0.0.1", host: `127.0.0.1:${PORT}` }, { from: PHONE, cookie: w.session }, { from: TUNNEL, host: OUTSIDE_HOST, cookie: w.session, headers: { "x-forwarded-for": "203.0.113.7" } }]) {
      const r = await ask(w.server, { path, ...q });
      assert.equal(r.status, 200, q.from);
      assert.deepEqual(r.json.offices, [{ id: mailbox.id, name: "信箱", kind: "post" }]);
      assert.deepEqual(r.json.routines.map((x: any) => [x.id, x.name, x.officeId, x.officeName, x.lastUsed]), [[morning, "早上看信", mailbox.id, "信箱", null]]);
      assert.doesNotMatch(JSON.stringify(r.json), new RegExp(TOKEN));
      assert.doesNotMatch(JSON.stringify(r.json), /"fields"|token/i);
    }
    w.connections.update(w.line.id, { everyone: true });
    const all = await ask(w.server, { path, from: PHONE, cookie: w.session });
    assert.deepEqual(all.json.offices.map((o: any) => o.name).sort(), ["Main", "Trading", "信箱"]);
    assert.deepEqual(all.json.routines.map((x: any) => x.name).sort(), ["早上看信", "盤前"]);
    assert.equal((await ask(w.server, { path, from: PHONE })).status, 401, "signed in first");
    assert.equal((await ask(w.server, { path: "/api/connections/impact?id=nope", from: PHONE, cookie: w.session })).status, 404);
  } finally { w.close(); }
});

test("this computer itself does as before, signed in to nothing", async () => {
  const w = await office();
  try {
    const host = `127.0.0.1:${PORT}`;
    for (const from of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const seen = await ask(w.server, { path: "/api/connections", from, host });
      assert.equal(seen.status, 200, from);
      assert.equal(seen.json.local, true, from);
      assert.equal(seen.json.canUpdate, true, from);
      assert.equal(seen.json.noUpdate, null, from);
      assert.equal(seen.json.localUrl, `http://127.0.0.1:${PORT}/connect`);
    }
    const r = await ask(w.server, { path: "/api/connections/update", from: "127.0.0.1", host, body: { id: w.line.id, offices: [w.trading.id] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.local, true);
    assert.deepEqual(w.grants(), [w.trading.id]);
    // Through a tunnel on this computer (its headers) it is not this computer: deciding is refused as proxy, and nothing changes.
    const tunnel = await ask(w.server, { path: "/api/connections/update", from: "127.0.0.1", host, headers: { "x-forwarded-proto": "https" }, body: { id: w.line.id, offices: [] } });
    assert.equal(tunnel.status, 403);
    assert.equal(tunnel.json.why, "proxy");
    assert.deepEqual(w.grants(), [w.trading.id]);
    assert.equal((await ask(w.server, { path: "/api/connections/test", from: "127.0.0.1", host, body: { id: w.line.id } })).status, 200);
    assert.equal((await ask(w.server, { path: "/api/login/set", from: "127.0.0.1", host, body: {} })).status, 200);
    // A host that is not one of its names is refused as ever, also this computer's address on the network.
    assert.equal((await ask(w.server, { path: "/api/connections", from: "127.0.0.1", host: LAN_HOST })).status, 403);
    // Disconnecting and connecting are this computer's as before.
    assert.equal((await ask(w.server, { path: "/api/connections/remove", from: "127.0.0.1", host, body: { id: w.line.id } })).status, 200);
    assert.equal(w.connections.list.length, 0);
    const made = await ask(w.server, { path: "/api/connections", from: "127.0.0.1", host, body: { source: "kind:line", name: "again", fields: { token: "another" } } });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(w.connections.list.length, 1);
  } finally { w.close(); }
});

test("the page says beside the boxes why they cannot be ticked wider and where they can, in both languages", () => {
  const html = hubFile("connect.html");
  // Beside the boxes of who may use it, whenever it cannot be opened wider: not only after a tap.
  assert.match(html, /h\("h3", \{\}, "Who may use it"\),\n[^\n]*\n[^\n]*\n\s*: !can \? h\("div", \{ class: "note warn small whynot" \}, whyNot\(\)\) : null,/);
  assert.match(html, /const can = D\.canUpdate \?\? D\.local, canManage = D\.local, gone = Boolean\(c\.disconnected\);/);
  // What is ticked can be unticked from anywhere; only what is not ticked waits for the home network or the Mac.
  assert.match(html, /const box = \(on\) => !gone && \(can \|\| on\);/);
  // It wraps: an address is long for a phone.
  assert.match(html, /\.note \{[^}]*overflow-wrap: anywhere/);
  // What can be done from where is said where the page begins, to whoever is not on the Mac.
  assert.match(html, /D\.local \? null : places\(\),/);
  // Testing and deleting are this computer's: drawn off anywhere else, with why.
  assert.match(html, /canManage \? h\("div", \{ class: "row" \},\n\s*h\("button", \{ class: "small", disabled: busy === c\.id, onclick: \(\) => act\(c\.id, \(\) => api\("\/api\/connections\/test"/);
  assert.match(html, /: h\("div", \{ class: "row" \}, offButtons\(\["Test", "Delete with its sign-in"\], whyOnlyThere\(\)\)\)/);
  assert.match(html, /D\.local && !full \? h\("div", \{ class: "row" \}, inputs/);

  const whyNot = new Function("D", "tr", `${html.match(/^function whyNot\(\) \{[\s\S]*?^\}/m)?.[0] ?? ""}; return whyNot();`) as (D: unknown, tr: (s: string) => string) => string;
  const lan = ["http://10.0.1.3:4800/connect"], computer = "mac-mini";
  const texts = [
    whyNot({ noUpdate: "proxy", lanUrls: lan, computer }, (s) => s),
    whyNot({ noUpdate: "proxy", lanUrls: [], computer }, (s) => s),
    whyNot({ noUpdate: "network", lanUrls: lan, computer }, (s) => s),
    whyNot({ noUpdate: "network", lanUrls: [], computer }, (s) => s),
  ];
  assert.equal(texts[0], "From this address you can untick offices and tools, not tick more. Opening it wider is done on your home network at http://10.0.1.3:4800/connect, or on the computer the office runs on (mac-mini).");
  assert.match(texts[2], /^This device is not on the office's own network: here you can untick.*at http:\/\/10\.0\.1\.3:4800\/connect, or on the computer the office runs on \(mac-mini\)\.$/);
  I18N.lang = "zh-TW";
  for (const text of texts) {
    const out = I18N.tr(text);
    assert.notEqual(out, text, text);
    assert.match(out, /mac-mini/, text);
    assert.match(out, /擴大開放/, text);
    assert.match(out, /取消勾選/, text);
  }
  assert.match(I18N.tr(texts[0]), /區網 http:\/\/10\.0\.1\.3:4800\/connect/);
  assert.match(I18N.tr(texts[2]), /http:\/\/10\.0\.1\.3:4800\/connect/);
  I18N.lang = "en";
  for (const text of texts) assert.equal(I18N.tr(text), text);
});

test("signing in from another computer gives a week's cookie, and one that travels over HTTPS only whenever it came through the NAS", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    // Each sign-in with a backup code of its own: two-step verification is bound, and a code signs in once.
    const signIn = (q: Omit<Ask, "path" | "body">) => ask(o.server, { ...q, path: "/api/login", body: { password: "secret-pass-123", code: o.twoStep.backup.pop() } });
    // Through the NAS, from outside: Secure although nothing says HTTPS (the NAS's address is enough).
    const outside = await signIn({ from: TUNNEL, host: OUTSIDE_HOST });
    assert.equal(outside.status, 200);
    assert.match(outside.headers["set-cookie"], /^atrium_session=[\w-]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800; Secure$/);
    // From an address of no proxy but with a forwarding header: Secure too, whatever the header says of the scheme.
    const forwarded = await signIn({ from: PHONE, headers: { "x-forwarded-for": "203.0.113.5", "x-forwarded-proto": "http" } });
    assert.match(forwarded.headers["set-cookie"], /Max-Age=604800; Secure$/);
    // Straight from a phone on this network, over plain http: a week, and not Secure (it could not be sent back).
    const lan = await signIn({ from: PHONE });
    assert.match(lan.headers["set-cookie"], /^atrium_session=[\w-]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800$/);
    // Signing out through the NAS clears it the same way.
    const out = await ask(o.server, { path: "/api/login/out", body: {}, from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session });
    assert.match(out.headers["set-cookie"], /^atrium_session=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0; Secure$/);
  } finally { o.close(); }
});

const HERE = `127.0.0.1:${PORT}`;

test("two-step verification is bound on this computer alone: from another computer, signed in or not, binding, unbinding and the password answer 403", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    for (const path of ["/api/login/two-step/start", "/api/login/two-step/finish", "/api/login/two-step/drop", "/api/login/set"]) {
      for (const q of [{ from: PHONE, cookie: o.session }, { from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session }, { from: PHONE }]) {
        const r = await ask(o.server, { ...q, path, body: { code: "123456", password: "taken-over-123", open: false } });
        assert.equal(r.status, 403, `${path} from ${q.from}${q.cookie ? ", signed in" : ""}`);
        assert.equal(r.json.why, "local-only");
      }
    }
    assert.equal(o.login.twoStep, true, "still bound");
    assert.equal(o.login.wanted, true, "still open");
    assert.ok(o.login.signIn("secret-pass-123", { here: true }), "the password is as it was");
    // Through a tunnel or forwarder on this computer either: it would come in as loopback.
    const tunnelled = await ask(o.server, { path: "/api/login/two-step/start", from: "127.0.0.1", host: HERE, headers: { "x-forwarded-for": "203.0.113.5" }, body: {} });
    assert.equal(tunnelled.status, 403);
    assert.equal(tunnelled.json.why, "proxy");

    // On this computer: a secret, a wrong code refused, the right one binds and gives 10 backup codes, once.
    const started = await ask(o.server, { path: "/api/login/two-step/start", from: "127.0.0.1", host: HERE, body: {} });
    assert.equal(started.status, 200);
    assert.match(started.json.uri, /^otpauth:\/\/totp\/Atrium%3A[^?]+\?secret=[A-Z2-7]{32}&issuer=Atrium/);
    const key = unbase32(started.json.secret), now = totp(key, Date.now());
    const wrong = await ask(o.server, { path: "/api/login/two-step/finish", from: "127.0.0.1", host: HERE, body: { code: now === "000000" ? "111111" : "000000" } });
    assert.equal(wrong.status, 400);
    const bound = await ask(o.server, { path: "/api/login/two-step/finish", from: "127.0.0.1", host: HERE, body: { code: now } });
    assert.equal(bound.status, 200);
    assert.equal(bound.json.backup.length, 10);
    assert.equal(bound.json.twoStep, true);
    assert.equal(o.login.signedIn(o.session), false, "who signed in before the new binding is signed out");

    // From another computer now: the password alone is refused, with the app's code it signs in, and that code only once.
    const signIn = (code?: string) => ask(o.server, { path: "/api/login", from: TUNNEL, host: OUTSIDE_HOST, body: { password: "secret-pass-123", code } });
    const alone = await signIn();
    assert.equal(alone.status, 401);
    assert.equal(alone.json.error, "wrong password or code");
    const code = totp(key, Date.now() + 30_000);
    assert.equal((await signIn(code)).status, 200);
    assert.equal((await signIn(code)).status, 401, "the same code a second time is refused");
    assert.equal((await signIn(bound.json.backup[0])).status, 200, "a backup code signs in");
    assert.equal((await signIn(bound.json.backup[0])).status, 401, "once");

    // Unbinding is this computer's too.
    assert.equal((await ask(o.server, { path: "/api/login/two-step/drop", from: "127.0.0.1", host: HERE, body: {} })).status, 200);
    assert.equal(o.login.twoStep, false);
  } finally { o.close(); }
});

test("opened with a password but two-step verification not bound: other computers cannot sign in at all, and the sign-in page says why and what to do", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    o.login.dropTwoStep();
    assert.equal(o.login.open, false);
    for (const from of [TUNNEL, PHONE]) {
      const signIn = await ask(o.server, { path: "/api/login", from, host: from === TUNNEL ? OUTSIDE_HOST : LAN_HOST, body: { password: "secret-pass-123", code: o.twoStep.backup[0] } });
      assert.equal(signIn.status, 403, "not even the password and an old backup code");
      assert.equal(signIn.json.why, "two-step");
      assert.equal(signIn.json.error, TWO_STEP_FIRST);
      assert.equal(signIn.headers["set-cookie"], undefined);
    }
    assert.equal((await ask(o.server, { path: "/api/state", from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session })).status, 403, "nor does a session of before");
    assert.equal((await ask(o.server, { path: "/api/login", from: TUNNEL, host: OUTSIDE_HOST })).json.why, "two-step", "what the page asks to know why");
    // The page itself, and what it loads, are answered; any other page sends to it.
    assert.equal((await ask(o.server, { path: "/login", from: TUNNEL, host: OUTSIDE_HOST })).status, 200);
    assert.equal((await ask(o.server, { path: "/i18n.js", from: TUNNEL, host: OUTSIDE_HOST })).status, 200);
    const page = await ask(o.server, { path: "/connect", from: TUNNEL, host: OUTSIDE_HOST });
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, "/login");
    // Closed to the network, nothing is answered at all, as before.
    o.login.setOpen(false);
    assert.equal((await ask(o.server, { path: "/login", from: TUNNEL, host: OUTSIDE_HOST })).status, 403);
  } finally { o.close(); }
});

test("the sign-in page: other computers type the app's code too; unbound, why and the steps to take on the Mac, in both languages and on a phone", () => {
  const page = readFileSync(fileURLToPath(new URL("../src/hub/login.html", import.meta.url)), "utf8");
  assert.match(page, /<input id="code" type="text" inputmode="numeric" autocomplete="one-time-code"/);
  assert.match(page, /if \(view\.remote && view\.why === "two-step"\) \{/);
  const steps = [...page.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]);
  assert.equal(steps.length, 4);
  assert.match(steps[0], /Mac that runs Atrium/);
  // As wide as the page is, at most 360px: inside a 390px phone with its 16px margins, and long words wrap.
  assert.match(page, /main \{ width: 100%; max-width: 360px;/);
  assert.match(page, /#todo \{[^}]*overflow-wrap: anywhere;/);
  const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)();
  I18N.lang = "zh-TW";
  const why = /tr\("(Other computers cannot sign in yet:[^"]+)"\)/.exec(page)![1];
  for (const t of [...steps, why, "6-digit code from the app, or a backup code", "wrong password or code", TWO_STEP_FIRST]) assert.notEqual(I18N.tr(t), t, t);
});

test("the Connect page's data says, of every service and connection, its category, how it signs in and why it cannot be done from elsewhere; connecting and signing in from elsewhere are still refused", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    for (const q of [{ from: "127.0.0.1", host: HERE }, { from: PHONE, cookie: o.session }, { from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session }]) {
      const r = await ask(o.server, { ...q, path: "/api/connections" });
      assert.equal(r.status, 200, q.from);
      assert.ok(r.json.catalog.length && r.json.connections.length);
      for (const x of [...r.json.catalog, ...r.json.connections]) {
        assert.ok(["mail", "calendar-files", "docs", "code", "chat", "other"].includes(x.category), `${q.from}: ${x.source} category`);
        assert.ok(["oauth", "token", "phone", "none"].includes(x.auth), `${q.from}: ${x.source} auth`);
        assert.ok(x.offsite === "ok" || (typeof x.offsite.why === "string" && typeof x.offsite.how === "string"), `${q.from}: ${x.source} offsite`);
      }
      // The test's service runs a program on the Mac: that is said, not "ok".
      assert.match(r.json.connections[0].offsite.why, /runs a program on the Mac/);
    }
    // What it says changes nothing of who may do what: connecting and signing in from elsewhere are refused as before.
    for (const path of ["/api/connections", "/api/connections/signin", "/api/connections/remote"]) {
      for (const q of [{ from: PHONE, cookie: o.session }, { from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session }]) {
        const r = await ask(o.server, { ...q, path, body: { source: "kind:line", fields: { token: "x" } } });
        assert.equal(r.status, 403, `${path} from ${q.from}`);
        assert.equal(r.json.why, "local-only");
      }
    }
    assert.equal(o.connections.list.length, 1, "nothing was added");
  } finally { o.close(); }
});

test("the MCP file as the hub reads it (mcp.json, PATH added to each command): a command with no env of the user's signs in with nothing; a key in env or headers is a token", async () => {
  const dir = tmp("atrium-mcpfile-");
  const file = join(dir, "mcp.json");
  writeFileSync(file, JSON.stringify({
    mcpServers: {
      plain: { command: "npx", args: ["-y", "some-mcp"] },
      keyed: { command: "npx", args: ["-y", "keyed-mcp"], env: { API_KEY: "sk-x" } },
      headed: { type: "http", url: "https://mcp.example.com/h", headers: { Authorization: "Bearer x" } },
      open: { type: "http", url: "https://mcp.example.com/o" },
    },
    postServers: { quiet: { command: "uvx", args: ["quiet-mcp"] } },
  }));
  // What the hub runs: PATH is given to every command, also to one whose env the user left out.
  const read = () => { const f = readMcpFile(file, "/opt/homebrew/bin:/usr/bin:/bin"); return { ...f.everyone, ...f.posts }; };
  assert.deepEqual((read().plain as any).env, { PATH: "/opt/homebrew/bin:/usr/bin:/bin" });
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const at = (name: string) => ({ id: name, name, source: `file:${name}`, fields: {}, everyone: false, offices: [], tools: [], enabled: true, known: [], createdAt: 1 });
  store.set("connections", ["plain", "keyed", "headed", "open", "quiet"].map(at));
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const connections = new Connections({ store, file: read as () => Record<string, any>, kinds: [], callMs: 5000 });
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads, hosts: new Set([`127.0.0.1:${PORT}`]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, interfaces: () => OWN });
  try {
    const r = await ask(server, { path: "/api/connections", from: "127.0.0.1", host: `127.0.0.1:${PORT}` });
    assert.equal(r.status, 200);
    const want = { plain: "none", keyed: "token", headed: "token", open: "none", quiet: "none" };
    for (const side of ["catalog", "connections"] as const) {
      const of = (name: string) => r.json[side].find((x: any) => x.source === `file:${name}`) ?? assert.fail(`${side}: file:${name}`);
      for (const [name, auth] of Object.entries(want)) {
        const x = of(name);
        assert.equal(x.auth, auth, `${side}: ${name}`);
        assert.equal(x.category, "other", `${side}: ${name}`);
        assert.notEqual(x.offsite, "ok", `${side}: ${name}`);
      }
      // A command runs a program on the Mac; that is what it says, key or not.
      assert.match(of("plain").offsite.why, /MCP file/);
    }
  } finally { connections.close(); store.close(); }
});

test("a session of this computer (the password alone, or a one-time code) is no session from another computer: through the NAS or on the network it answers 401", async () => {
  const w = await office(new Set(["10.0.1.2"]));
  try {
    const byPassword = w.login.signIn("secret-pass-123", { here: true })!;
    const byCode = w.login.useCode(w.login.newCode())!;
    assert.equal(w.login.passedTwoStep(w.session), true, "the session signed in from elsewhere with the app's code");
    const via = (from: string) => from === TUNNEL ? { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } : undefined;
    for (const [from, host] of [[TUNNEL, OUTSIDE_HOST], [PHONE, LAN_HOST]] as const) {
      for (const [what, token] of [["here-password", byPassword], ["here-code", byCode]] as const) {
        for (const path of ["/api/state", "/api/connections"]) {
          const r = await ask(w.server, { path, from, host, cookie: token, headers: via(from) });
          assert.equal(r.status, 401, `${what} from ${from} ${path}`);
        }
        const update = await ask(w.server, { path: "/api/connections/update", from, host, cookie: token, headers: via(from), body: { id: w.line.id, offices: [] } });
        assert.equal(update.status, 401, `${what} from ${from}: nothing is changed with it`);
      }
      // The session signed in with two-step verification goes on as before.
      assert.equal((await ask(w.server, { path: "/api/state", from, host, cookie: w.session, headers: via(from) })).status, 200, `two-step from ${from}`);
    }
  } finally { w.close(); }
});
