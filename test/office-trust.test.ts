// Which offices' leads hand work to each other without the user passing it on: projects' teams
// alone, atrium and pi-atrium until the user says otherwise. A post (it reads mail, chat, web
// pages) or a group is never one. Trusting is done on this computer; taking trust away, anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DEFAULT_TRUST, Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { mergeSettings, loadSettings } from "../src/hub/settings.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

const PORT = 4800, HERE = `127.0.0.1:${PORT}`, LAN_HOST = `10.0.1.3:${PORT}`, NAS = "::ffff:10.0.1.20";

interface Ask { path: string; from: string; host?: string; cookie?: string; headers?: Record<string, string>; body?: unknown }
/** One request as the hub would get it from `from`, without a network. */
function ask(server: Server, q: Ask): Promise<{ status: number; json: any }> {
  return new Promise((done) => {
    const body = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers: Record<string, string> = { host: q.host ?? HERE, ...(q.body === undefined ? {} : { "content-type": "application/json" }), ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(body), { method: q.body === undefined ? "GET" : "POST", url: q.path, headers, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200,
      setHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer) { let json: any; try { json = JSON.parse(String(data ?? "")); } catch { json = undefined; } done({ status: this.statusCode, json }); },
    };
    server.emit("request", req, res);
  });
}

/** The user's offices as they are: three projects' teams, three posts in a group, and the main office. */
async function office() {
  const dir = tmp("atrium-trust-"), root = join(dir, "projects");
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) mkdirSync(join(root, p), { recursive: true });
  const store = new Store(":memory:"), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: root, postsRoot: join(dir, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Ines" });
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) await hub.giveToTeam(desk.id, p, "look at it");
  for (const p of ["信箱", "LINE", "市場"]) assert.match(hub.createPost(desk.id, p, `Keep ${p} for me.`, "助理"), /Made the post/);
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set([HERE, `localhost:${PORT}`]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, mcpPath: join(dir, "mcp.json") });
  const id = (name: string) => hub.offices.find((o) => o.name === name)!.id;
  return { hub, server, session, id, close: () => store.close() };
}

const view = async (server: Server) => (await ask(server, { path: "/api/settings", from: "127.0.0.1" })).json.trust;
const row = (trust: any, name: string) => trust.offices.find((o: any) => o.name === name);

test("by default atrium and pi-atrium are trusted, yxr-nas is not; posts, their group and the main office cannot be ticked, with why", async () => {
  const { hub, server, id, close } = await office();
  try {
    assert.deepEqual(DEFAULT_TRUST, ["atrium", "pi-atrium"]);
    const trust = await view(server);
    assert.deepEqual([trust.custom, trust.perThread, trust.perHour], [false, 6, 10]);
    assert.deepEqual(trust.offices.map((o: any) => [o.name, o.kind, o.trustable, o.trusted, o.why]).sort(), [
      ["LINE", "post", false, false, "post"],
      ["Main", "office", false, false, "office"],
      ["atrium", "team", true, true, undefined],
      ["pi-atrium", "team", true, true, undefined],
      ["yxr-nas", "team", true, false, undefined],
      ["信箱", "post", false, false, "post"],
      ["助理", "group", false, false, "group"],
      ["市場", "post", false, false, "post"],
    ].sort());
    assert.equal(row(trust, "atrium").id, id("atrium"));
    assert.equal("why" in row(trust, "atrium"), false, "a team has no why");
    assert.deepEqual([hub.trusted(id("atrium")), hub.trusted(id("pi-atrium")), hub.trusted(id("yxr-nas")), hub.trusted(id("信箱")), hub.trusted("nope")], [true, true, false, false, false]);
  } finally { close(); }
});

test("a post or a group cannot be trusted: the mail and LINE posts are refused, and nothing changes", async () => {
  const { hub, server, id, close } = await office();
  try {
    for (const name of ["信箱", "LINE", "市場"]) {
      assert.throws(() => hub.updateSettings({ officeTrust: [id("atrium"), id(name)] }), new RegExp(`only an office of projects can be trusted: ${name} is a post`));
      const r = await ask(server, { path: "/api/settings", from: "127.0.0.1", body: { officeTrust: [id(name)] } });
      assert.equal(r.status, 400, name);
      assert.match(r.json.error, /only an office of projects can be trusted/);
    }
    assert.throws(() => hub.updateSettings({ officeTrust: [id("助理")] }), /助理 is a group/);
    assert.throws(() => hub.updateSettings({ officeTrust: ["main"] }), /Main is an office of no project/);
    assert.throws(() => hub.updateSettings({ officeTrust: ["gone"] }), /no office gone/);
    assert.equal(hub.settings.officeTrust, undefined, "nothing was kept");
    assert.equal(hub.trusted(id("信箱")), false);
  } finally { close(); }
});

test("officeTrust: a list of ids made unique, at most 50; null goes back to the default; anything else is refused", () => {
  const base = loadSettings(undefined);
  assert.deepEqual(mergeSettings(base, { officeTrust: ["a", " b ", "a"] }).officeTrust, ["a", "b"]);
  assert.equal(mergeSettings(mergeSettings(base, { officeTrust: ["a"] }), { officeTrust: null }).officeTrust, undefined);
  assert.deepEqual(mergeSettings(base, { officeTrust: [] }).officeTrust, [], "an empty list trusts nobody");
  for (const bad of ["a", 3, {}, [1], [""], ["a", null]]) assert.throws(() => mergeSettings(base, { officeTrust: bad }), /officeTrust must be a list of office ids/, JSON.stringify(bad));
  assert.throws(() => mergeSettings(base, { officeTrust: Array.from({ length: 51 }, (_, i) => `o${i}`) }), /at most 50/);
  assert.deepEqual(loadSettings(mergeSettings(base, { officeTrust: ["a"] })).officeTrust, ["a"], "kept as stored");
});

test("trusting is done from anywhere signed in: from the NAS too; through a proxy on this computer it is 403; null is the default again", async () => {
  const { hub, server, session, id, close } = await office();
  try {
    const atrium = id("atrium"), pi = id("pi-atrium"), nas = id("yxr-nas");
    // On this computer, but through a proxy (its headers, or another host): refused, as proxy, like everything that decides through one.
    for (const q of [{ headers: { "x-forwarded-for": "203.0.113.9" } }, { host: `localhost:${PORT}`, headers: { "x-forwarded-host": "office.example" } }]) {
      const r = await ask(server, { path: "/api/settings", from: "127.0.0.1", body: { officeTrust: [atrium, pi, nas] }, ...q });
      assert.equal(r.status, 403, JSON.stringify(q));
      assert.equal(r.json.why, "proxy");
    }
    assert.equal(hub.settings.officeTrust, undefined, "nothing changed");
    // Not signed in from the NAS: nothing.
    assert.equal((await ask(server, { path: "/api/settings", from: NAS, host: LAN_HOST, body: { officeTrust: [atrium, nas] } })).status, 401);

    // From the NAS, signed in: yxr-nas is trusted, pi-atrium taken away.
    const far = await ask(server, { path: "/api/settings", from: NAS, host: LAN_HOST, cookie: session, body: { officeTrust: [atrium, nas] } });
    assert.equal(far.status, 200);
    assert.deepEqual(far.json.settings.officeTrust, [atrium, nas]);
    assert.deepEqual([far.json.trust.custom, row(far.json.trust, "yxr-nas").trusted, row(far.json.trust, "pi-atrium").trusted, row(far.json.trust, "atrium").trusted], [true, true, false, true]);
    // Back to the default, from the NAS as well.
    const reset = await ask(server, { path: "/api/settings", from: NAS, host: LAN_HOST, cookie: session, body: { officeTrust: null } });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.settings.officeTrust, undefined);
    assert.deepEqual([reset.json.trust.custom, row(reset.json.trust, "atrium").trusted, row(reset.json.trust, "pi-atrium").trusted, row(reset.json.trust, "yxr-nas").trusted], [false, true, true, false]);
    // On this computer the same.
    const on = await ask(server, { path: "/api/settings", from: "127.0.0.1", body: { officeTrust: [atrium, nas] } });
    assert.equal(on.status, 200);
    assert.deepEqual([row(on.json.trust, "yxr-nas").trusted, row(on.json.trust, "pi-atrium").trusted], [true, false]);
  } finally { close(); }
});

test("a ticked office stays trusted only while it is a project's team; the default goes by name", async () => {
  const { hub, id, close } = await office();
  try {
    hub.updateSettings({ officeTrust: [id("yxr-nas")] });
    assert.deepEqual([hub.trusted(id("yxr-nas")), hub.trusted(id("atrium"))], [true, false], "the list replaces the default");
    hub.saveOffice({ id: id("atrium"), name: "Atrium-Old" });
    hub.updateSettings({ officeTrust: null });
    assert.equal(hub.trusted(id("Atrium-Old")), false, "by default only a team named atrium or pi-atrium");
    hub.saveOffice({ id: id("Atrium-Old"), name: "ATRIUM" });
    assert.equal(hub.trusted(id("ATRIUM")), true, "the name is matched without case");
  } finally { close(); }
});

test("an office of projects the user made can be trusted too; one with no project cannot", () => {
  const store = new Store(":memory:"), root = tmp("atrium-own-trust-");
  for (const p of ["shop", "blog"]) mkdirSync(join(root, p), { recursive: true });
  const hub = new Hub({ store, projectsRoot: root, postsRoot: join(root, ".posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => { throw new Error("no agents here"); } } as any);
  const shop = hub.saveOffice({ name: "shop", projects: ["shop"] }), blog = hub.saveOffice({ name: "blog", projects: ["blog"] }), empty = hub.saveOffice({ name: "empty" });
  hub.updateSettings({ officeTrust: [shop.id, blog.id] });
  assert.deepEqual([hub.trusted(shop.id), hub.trusted(blog.id)], [true, true]);
  assert.throws(() => hub.updateSettings({ officeTrust: [empty.id] }), /empty is an office of no project/);
});
