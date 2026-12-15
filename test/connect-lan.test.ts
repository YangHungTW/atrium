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
import { FORWARD_HEADERS, Login, plainAddress, proxiesOf, totp, unbase32 } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, readMcpFile, type Kind } from "../src/hub/connect.ts";
import { TWO_STEP_SETUP, createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

const PORT = 4800;
const PHONE = "::ffff:10.0.1.47", TUNNEL = "::ffff:10.0.1.2", LAN_HOST = `10.0.1.3:${PORT}`, OUTSIDE_HOST = "office.example";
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
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, "office.example"]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, proxies });
  const grants = () => connections.list.find((c) => c.id === line.id)!.offices;
  const close = () => { connections.close(); store.close(); };
  return { hub, server, connections, login, line, trading, session, twoStep, grants, close };
}

test("addresses as they come in, and the proxies named in ATRIUM_PROXIES", () => {
  assert.equal(plainAddress("::ffff:10.0.1.47"), "10.0.1.47");
  assert.equal(plainAddress(" 10.0.1.47 "), "10.0.1.47");
  assert.equal(plainAddress("::1"), "::1");
  assert.deepEqual([...proxiesOf(" 10.0.1.2, ::ffff:10.0.1.9 ,")], ["10.0.1.2", "10.0.1.9"]);
  assert.deepEqual([...proxiesOf(undefined)], []);
  assert.deepEqual(FORWARD_HEADERS, ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "forwarded", "cf-connecting-ip", "cf-ray"]);
});

test("a signed-in device on the network ticks an office for a connection, and it is kept", async () => {
  const w = await office();
  try {
    const seen = await ask(w.server, { path: "/api/connections", from: PHONE, cookie: w.session });
    assert.equal(seen.status, 200);
    assert.equal(seen.json.local, false);
    for (const gone of ["canUpdate", "noUpdate", "lanUrls", "computer"]) assert.equal(gone in seen.json, false, gone);
    // Only the Mac's own loopback address, for what a service lets come back there alone (Vercel, a desktop Google client): nothing of the network.
    assert.match(seen.json.localUrl, /^http:\/\/127\.0\.0\.1:\d+$/);

    const r = await ask(w.server, { path: "/api/connections/update", from: PHONE, cookie: w.session, body: { id: w.line.id, offices: [w.trading.id] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.local, false);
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

test("signed in, from anywhere: through the NAS, with any forwarding header, by any name, from another network: opened wider, and kept", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const ways: Omit<Ask, "path" | "body" | "cookie">[] = [
      ...FORWARD_HEADERS.map((name) => ({ from: PHONE, headers: { [name]: name === "x-forwarded-proto" ? "https" : "198.51.100.7" } })),
      ...["office.example", "office.example:4800", "mac-mini.local:4800", "10.0.1.3:4801"].map((host) => ({ from: PHONE, host })),
      { from: TUNNEL, host: OUTSIDE_HOST },
      ...["203.0.113.5", "::ffff:10.0.2.47", "2001:db8::7"].map((from) => ({ from })),
    ];
    for (const q of ways) {
      w.connections.update(w.line.id, { offices: [] });
      const r = await ask(w.server, { ...q, path: "/api/connections/update", cookie: w.session, body: { id: w.line.id, offices: [w.trading.id], tools: ["list_conversations"] } });
      assert.equal(r.status, 200, JSON.stringify(q));
      assert.deepEqual(w.grants(), [w.trading.id], JSON.stringify(q));
    }
    // Not signed in, from anywhere: nothing.
    w.connections.update(w.line.id, { offices: [] });
    assert.equal((await ask(w.server, { path: "/api/connections/update", from: TUNNEL, host: OUTSIDE_HOST, body: { id: w.line.id, offices: [w.trading.id] } })).status, 401);
    assert.deepEqual(w.grants(), []);
  } finally { w.close(); }
  assert.match(hubFile("server.ts"), /const PROXIES = proxiesOf\(process\.env\.ATRIUM_PROXIES\);/);
  assert.match(hubFile("server.ts"), /createHubHttpServer\(\{[^\n]*proxies: PROXIES/);
});

test("signed in from elsewhere: connecting, testing, deleting and the password are done too; only the agents' own office tools stay with this computer", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const out = (path: string, body: unknown) => ask(w.server, { path, from: TUNNEL, host: OUTSIDE_HOST, cookie: w.session, body });
    // The agents' own tools: never from another computer.
    for (const path of ["/api/office/list_colleagues", "/api/office/use_connection"]) {
      const r = await out(path, { agentId: "x", args: { connection: "line", tool: "list_conversations" } });
      assert.equal(r.status, 403, path);
      assert.equal(r.json.why, "local-only", path);
    }
    const made = await out("/api/connections", { source: "kind:line", name: "another", fields: { token: "x" } });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(w.connections.list.length, 2);
    const another = w.connections.list.find((c) => c.name === "another")!;
    assert.equal((await out("/api/connections/test", { id: another.id })).status, 200);
    assert.equal((await out("/api/connections/remove", { id: another.id })).status, 200);
    assert.equal(w.connections.list.length, 1);
    // The password too; a new one signs everyone out, this session as well.
    const set = await out("/api/login/set", { password: "another-pass-123" });
    assert.equal(set.status, 200);
    assert.equal(w.login.signedIn(w.session), false);
    assert.ok(w.login.signIn("another-pass-123", { here: true }));
  } finally { w.close(); }
});

test("through the tunnel, signed in: off and on, narrower and wider, disconnected and reconnected", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    w.connections.update(w.line.id, { offices: [w.trading.id, "main"] });
    const out = (body: unknown, path = "/api/connections/update") => ask(w.server, { path, from: TUNNEL, host: OUTSIDE_HOST, cookie: w.session, headers: { "x-forwarded-for": "203.0.113.7", "x-forwarded-proto": "https" }, body });
    const now = () => w.connections.list.find((c) => c.id === w.line.id)!;
    for (const body of [{ id: w.line.id, enabled: false }, { id: w.line.id, enabled: true }, { id: w.line.id, offices: [w.trading.id] }, { id: w.line.id, tools: [] }]) {
      assert.equal((await out(body)).status, 200, JSON.stringify(body));
    }
    assert.deepEqual([now().enabled, now().offices, now().tools], [true, [w.trading.id], []]);
    for (const body of [{ id: w.line.id, offices: [w.trading.id, "main"] }, { id: w.line.id, tools: ["list_conversations"] }, { id: w.line.id, everyone: true }]) {
      assert.equal((await out(body)).status, 200, JSON.stringify(body));
    }
    assert.deepEqual([now().everyone, now().offices, now().tools], [true, [w.trading.id, "main"], ["list_conversations"]]);
    w.connections.update(w.line.id, { everyone: false });
    assert.equal((await out({ id: w.line.id }, "/api/connections/disconnect")).status, 200);
    assert.deepEqual([now().enabled, now().offices, now().disconnected?.offices], [false, [], [w.trading.id, "main"]]);
    assert.equal((await out({ id: w.line.id }, "/api/connections/reconnect")).status, 200);
    assert.deepEqual([now().enabled, now().offices, now().disconnected], [true, [w.trading.id, "main"], undefined]);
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

test("restart by force, signed in: from this network and from outside; off or disconnected it is 400 with why in Chinese; not signed in 401; through a tunnel on this computer 403", async () => {
  const w = await office(proxiesOf("10.0.1.2"));
  try {
    const restart = (q: Omit<Ask, "path" | "body">) => ask(w.server, { ...q, path: "/api/connections/restart", body: { id: w.line.id } });
    const lan = await restart({ from: PHONE, cookie: w.session });
    assert.equal(lan.status, 200, JSON.stringify(lan.json));
    assert.equal(lan.json.local, false);
    const one = lan.json.connections.find((c: any) => c.id === w.line.id);
    assert.deepEqual([one.error, one.known.map((t: any) => t.name)], [undefined, ["list_conversations"]]);
    assert.ok(one.checkedAt);
    assert.doesNotMatch(JSON.stringify(lan.json), new RegExp(TOKEN));
    const outside = await restart({ from: TUNNEL, host: OUTSIDE_HOST, cookie: w.session, headers: { "x-forwarded-for": "203.0.113.7", "x-forwarded-proto": "https" } });
    assert.equal(outside.status, 200);
    assert.ok(outside.json.connections[0].checkedAt >= one.checkedAt);

    // Not signed in, from anywhere: nothing restarts.
    const before = w.connections.list[0].checkedAt;
    assert.equal((await restart({ from: PHONE })).status, 401);
    assert.equal((await restart({ from: TUNNEL, host: OUTSIDE_HOST, headers: { "x-forwarded-for": "203.0.113.7" } })).status, 401);
    // A page of another site may not speak for a signed-in one.
    assert.equal((await restart({ from: PHONE, cookie: w.session, headers: { origin: "http://evil.example" } })).status, 403);
    assert.equal(w.connections.list[0].checkedAt, before);

    // Off, and then disconnected: refused with why, said in Chinese on the page.
    I18N.lang = "zh-TW";
    w.connections.update(w.line.id, { enabled: false });
    const off = await restart({ from: PHONE, cookie: w.session });
    assert.equal(off.status, 400);
    assert.equal(off.json.error, "line is turned off: turn it on first");
    assert.equal(I18N.tr(off.json.error), "line 關著：請先打開。");
    w.connections.update(w.line.id, { enabled: true });
    w.connections.disconnect(w.line.id);
    const gone = await restart({ from: PHONE, cookie: w.session });
    assert.equal(gone.status, 400);
    assert.equal(I18N.tr(gone.json.error), "line 已中斷：請先按「恢復連線」。");
    assert.equal((await ask(w.server, { path: "/api/connections/restart", from: PHONE, cookie: w.session, body: { id: "nope" } })).status, 400);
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
    assert.equal((await ask(w.server, { path: "/api/connections/restart", from: "127.0.0.1", host, body: { id: w.line.id } })).status, 200);
    const restartTunnel = await ask(w.server, { path: "/api/connections/restart", from: "127.0.0.1", host, headers: { "x-forwarded-for": "203.0.113.7" }, body: { id: w.line.id } });
    assert.deepEqual([restartTunnel.status, restartTunnel.json.why], [403, "proxy"]);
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

test("two-step verification may be bound again or dropped from another computer signed in; the binding session stays, everyone else is signed out", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    const out = (path: string, body: unknown, cookie?: string) => ask(o.server, { path, from: TUNNEL, host: OUTSIDE_HOST, cookie, body });
    // Not signed in: nothing.
    for (const path of ["/api/login/two-step/start", "/api/login/two-step/finish", "/api/login/two-step/drop", "/api/login/set"]) assert.equal((await out(path, { code: "123456", open: false })).status, 401, path);
    // Through a tunnel on this computer: refused, it would come in as loopback.
    const tunnelled = await ask(o.server, { path: "/api/login/two-step/start", from: "127.0.0.1", host: HERE, headers: { "x-forwarded-for": "203.0.113.5" }, body: {} });
    assert.deepEqual([tunnelled.status, tunnelled.json.why], [403, "proxy"]);

    const other = o.login.signIn("secret-pass-123", { code: o.twoStep.code() })!;
    const started = await out("/api/login/two-step/start", {}, o.session);
    assert.equal(started.status, 200);
    assert.match(started.json.uri, /^otpauth:\/\/totp\/Atrium%3A[^?]+\?secret=[A-Z2-7]{32}&issuer=Atrium/);
    const key = unbase32(started.json.secret), now = totp(key, Date.now());
    assert.equal((await out("/api/login/two-step/finish", { code: now === "000000" ? "111111" : "000000" }, o.session)).status, 400);
    const bound = await out("/api/login/two-step/finish", { code: now }, o.session);
    assert.equal(bound.status, 200);
    assert.equal(bound.json.backup.length, 10);
    assert.equal(bound.json.twoStep, true);
    assert.equal(o.login.signedIn(o.session), true, "whoever bound it goes on");
    assert.equal(o.login.signedIn(other), false, "everyone else elsewhere is signed out");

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

    // Dropping it from elsewhere too.
    assert.equal((await out("/api/login/two-step/drop", {}, o.session)).status, 200);
    assert.equal(o.login.twoStep, false);
  } finally { o.close(); }
});

test("opened with a password but two-step verification not bound: the password alone signs in from elsewhere, and that session may only bind it", async () => {
  const o = await office(proxiesOf("10.0.1.2"));
  try {
    o.login.dropTwoStep();
    assert.equal(o.login.open, false);
    assert.equal(o.login.waitsForTwoStep, true);
    const out = (q: Omit<Ask, "from" | "host">) => ask(o.server, { from: TUNNEL, host: OUTSIDE_HOST, ...q });
    // The page and what it loads; any other page sends to it; what the page asks to know is answered.
    assert.equal((await out({ path: "/login" })).status, 200);
    assert.equal((await out({ path: "/i18n.js" })).status, 200);
    const page = await out({ path: "/connect" });
    assert.deepEqual([page.status, page.headers.location], [302, "/login"]);
    const view = await out({ path: "/api/login" });
    assert.equal(view.status, 200);
    assert.deepEqual([view.json.remote, view.json.twoStep, view.json.setup], [true, false, false]);
    // Not signed in, nothing else.
    assert.deepEqual([(await out({ path: "/api/state" })).status, (await out({ path: "/api/login/two-step/start", body: {} })).status], [401, 401]);
    assert.equal((await out({ path: "/api/login", body: { password: "wrong-pass-1234" } })).status, 401);
    // A page of another site may not speak for it.
    assert.equal((await out({ path: "/api/login", headers: { origin: "https://evil.example" }, body: { password: "secret-pass-123" } })).status, 403);

    const first = await out({ path: "/api/login", body: { password: "secret-pass-123" } });
    assert.equal(first.status, 200);
    assert.equal(first.json.setup, true);
    assert.match(first.headers["set-cookie"], /^atrium_session=[\w-]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800; Secure$/);
    const mine = /atrium_session=([\w-]+)/.exec(first.headers["set-cookie"])![1];
    const theirs = /atrium_session=([\w-]+)/.exec((await out({ path: "/api/login", body: { password: "secret-pass-123" } })).headers["set-cookie"])![1];
    assert.equal((await out({ path: "/api/login", cookie: mine })).json.setup, true);
    // That session does nothing but bind it.
    for (const q of [{ path: "/api/state" }, { path: "/api/connections" }, { path: "/api/connections/update", body: { id: o.line.id, offices: [o.trading.id] } }, { path: "/api/login/set", body: { open: false } }, { path: "/api/office/list_colleagues", body: { agentId: "x", args: {} } }]) {
      const r = await out({ ...q, cookie: mine });
      assert.equal(r.status, 403, q.path);
      assert.equal(r.json.why, "two-step-first", q.path);
      assert.equal(r.json.error, TWO_STEP_SETUP, q.path);
    }
    assert.deepEqual(o.grants(), []);
    const started = await out({ path: "/api/login/two-step/start", cookie: mine, body: {} });
    assert.equal(started.status, 200);
    const bound = await out({ path: "/api/login/two-step/finish", cookie: mine, body: { code: totp(unbase32(started.json.secret), Date.now()) } });
    assert.equal(bound.status, 200);
    assert.equal(bound.json.backup.length, 10);
    assert.equal(o.login.open, true);
    // Bound: the session that bound it is a full one now; the other one is signed out.
    assert.equal((await out({ path: "/api/state", cookie: mine })).status, 200);
    assert.equal((await out({ path: "/api/state", cookie: theirs })).status, 401);
    // Signing out works in setup too.
    o.login.dropTwoStep();
    const again = /atrium_session=([\w-]+)/.exec((await out({ path: "/api/login", body: { password: "secret-pass-123" } })).headers["set-cookie"])![1];
    assert.equal((await out({ path: "/api/login/out", cookie: again, body: {} })).status, 200);
    assert.equal(o.login.inSetup(again), false);
    // Closed to the network, nothing is answered at all, as before.
    o.login.setOpen(false);
    assert.equal((await out({ path: "/login" })).status, 403);
  } finally { o.close(); }
});

test("the office's own hub (twoStepFirst): until two-step verification is bound, this computer too goes to the sign-in page and decides nothing else", async () => {
  const dir = tmp("atrium-first-");
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const server = createHubHttpServer({ hub, login, twoStepFirst: true, uploads, hosts: new Set([HERE]), hubUrl: `http://${HERE}`, port: PORT });
  try {
    const here = login.useCode(login.newCode())!;
    const q = (path: string, body?: unknown) => ask(server, { path, from: "127.0.0.1", host: HERE, headers: { cookie: `atrium_here_${PORT}=${here}` }, body });
    for (const path of ["/", "/app", "/review/p1"]) {
      const r = await q(path);
      assert.deepEqual([r.status, r.headers.location], [302, `/login?next=${encodeURIComponent(path)}`], path);
    }
    assert.equal((await q("/login")).status, 200);
    assert.equal((await q("/api/login")).json.setup, true);
    const refused = await q("/api/instruct", { text: "hi" });
    assert.deepEqual([refused.status, refused.json.why], [403, "two-step-first"]);
    // Reading and the agents' own tools are not deciding: they are answered.
    assert.equal((await q("/api/state")).status, 200);
    // The password, then binding.
    assert.equal((await q("/api/login/set", { password: "secret-pass-123" })).status, 200);
    const started = await q("/api/login/two-step/start", {});
    assert.equal(started.status, 200);
    assert.equal((await q("/api/login/two-step/finish", { code: totp(unbase32(started.json.secret), Date.now()) })).status, 200);
    assert.equal((await q("/api/login")).json.setup, false);
    assert.equal((await q("/app")).status, 200);
    assert.notEqual((await q("/api/instruct", { text: "hi" })).status, 403, "deciding is let through now");
  } finally { store.close(); }
  // Only the office's own hub asks for it.
  assert.match(hubFile("server.ts"), /createHubHttpServer\(\{ hub, login, twoStepFirst: true,/);
});

test("the sign-in page: other computers type the app's code too; before it is bound, the password alone and then setting it up, in both languages and on a phone", () => {
  const page = readFileSync(fileURLToPath(new URL("../src/hub/login.html", import.meta.url)), "utf8");
  assert.match(page, /<input id="code" type="text" inputmode="numeric" autocomplete="one-time-code"/);
  assert.match(page, /if \(view\.remote && view\.twoStep === false\) \{/);
  assert.ok(!page.includes('id="todo"'), "no steps to take on the Mac any more");
  for (const id of ["setup", "set-pw", "newpw", "bind", "uri", "secret", "bindcode", "backup", "codes", "done"]) assert.match(page, new RegExp(`id="${id}"`), id);
  // As wide as the page is, at most 360px: inside a 390px phone with its 16px margins, and long words wrap.
  assert.match(page, /main \{ width: 100%; max-width: 360px;/);
  assert.match(page, /#setup code, #setup pre \{[^}]*overflow-wrap: anywhere;/);
  const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)();
  I18N.lang = "zh-TW";
  const steps = [...page.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]);
  assert.equal(steps.length, 2);
  const texts = [...page.matchAll(/tr\("([^"]+)"\)/g)].map((m) => m[1]);
  for (const t of [...steps, ...texts, "6-digit code from the app, or a backup code", "wrong password or code", TWO_STEP_SETUP]) assert.notEqual(I18N.tr(t), t, t);
});

test("the Connect page's data says, of every service and connection, its category, how it signs in and whether it can be signed in from elsewhere; connecting from elsewhere is done too", async () => {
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
      assert.match(r.json.connections[0].offsite.why, /runs a program on the Mac/);
    }
    const r = await ask(o.server, { from: TUNNEL, host: OUTSIDE_HOST, cookie: o.session, path: "/api/connections", body: { source: "kind:line", name: "from-afar", fields: { token: "x" } } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(o.connections.list.length, 2);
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
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads, hosts: new Set([`127.0.0.1:${PORT}`]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections });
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
