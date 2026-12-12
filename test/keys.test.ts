// Which agent calls an office tool is told by its own key. And what else keeps strangers' words and other computers from deciding: a post
// is let into the browser only where the user said so, and plain HTTP is not answered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type AddressInfo } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, SESSION_COOKIE } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer, PAGE_CSP } from "../src/hub/server.ts";
import { launchEnv, vendorArgs } from "../src/adapters/launch.ts";
import { Keys } from "../src/hub/keys.ts";
import type { AgentAdapter, AgentEvent, StartOptions } from "../src/core/types.ts";
import { bindTwoStep } from "./two-step.ts";
import { tmp } from "./repo.ts";

async function office(t: { after: (fn: () => Promise<void> | void) => void }) {
  const dir = tmp("atrium-keys-"), started: StartOptions[] = [];
  mkdirSync(join(dir, "projects/shop"), { recursive: true });
  const store = new Store(join(dir, "atrium.sqlite"));
  const adapter = (): AgentAdapter => {
    const on: ((e: AgentEvent) => void)[] = [];
    return { platform: "claude", on: (f) => { on.push(f); return () => {}; }, start: async (o) => { started.push(o); on.forEach((f) => f({ type: "status", status: "idle" })); }, prompt: async () => {}, interrupt: async () => {}, answer() {}, stop: async () => {} };
  };
  const hub = new Hub({ store, projectsRoot: join(dir, "projects"), postsRoot: join(dir, "posts"), hubUrl: "http://x", officeScript: "/x/office-mcp.ts", createAdapter: adapter });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login: new Login(join(dir, "login.json")), uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const tool = async (name: string, agentId: unknown, args: object, key?: string) => {
    const r = await fetch(`${base}/api/office/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ agentId, args }) });
    return { status: r.status, body: await r.json() as { result?: unknown; why?: string } };
  };
  return { hub, store, started, base, tool };
}

test("an office tool is taken only with the key of the agent it is asked for: no key, another's, a made-up id and one who left are refused", async (t) => {
  const { hub, started, tool } = await office(t);
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dee" }), worker = await hub.hire({ platform: "claude", cwd: "shop", name: "Wen" });
  const [deskKey, workerKey] = started.map((o) => o.office.key!);
  assert.notEqual(deskKey, workerKey);
  const plant = (id: unknown, key?: string) => tool("remember", id, { text: "planted" }, key);
  for (const [id, key, what] of [[desk.id, undefined, "no key"], [desk.id, workerKey, "another agent's key"], ["nobody", hub.keys.agent("nobody"), "nobody's id"], [undefined, deskKey, "no id"], [desk.id, "x", "not a key"]] as const) {
    const r = await plant(id, key);
    assert.equal(r.status, 401, what);
    assert.equal(r.body.why, "key", what);
  }
  assert.doesNotMatch(JSON.stringify(hub.memory ?? {}), /planted/);
  assert.equal((await plant(desk.id, deskKey)).status, 200);
  assert.equal((await tool("list_colleagues", worker.id, {}, workerKey)).status, 200);
  await hub.fire(worker.id);
  assert.equal((await tool("list_colleagues", worker.id, {}, workerKey)).status, 401, "gone, its key is worth nothing");
});

test("the keys are the same after a restart, and others in another office", () => {
  const dir = tmp("atrium-keys-kept-"), store = new Store(join(dir, "atrium.sqlite"));
  const key = new Keys(store).agent("a");
  assert.equal(new Keys(store).agent("a"), key);
  assert.notEqual(new Keys(new Store(":memory:")).agent("a"), key);
  assert.ok(!new Keys(store).isAgent("b", key));
  store.close();
});

test("an agent is started with its key in a file of its own, 0600, and the key on no command line", () => {
  for (const platform of ["claude", "codex", "pi", "agy"] as const) {
    const dir = join(tmp("atrium-keys-launch-"), platform);
    const opts: StartOptions = { cwd: dir, office: { script: "/x/office-mcp.ts", hubUrl: "http://x", agentId: "abc", role: "worker", key: "the-secret-key" } };
    const line = JSON.stringify([vendorArgs(platform, dir, opts), launchEnv(platform, dir, opts)]);
    assert.ok(!line.includes("the-secret-key"), platform);
    const file = join(dir, "office.key");
    assert.equal(readFileSync(file, "utf8"), "the-secret-key");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const told = { claude: () => readFileSync(join(dir, "mcp.json"), "utf8"), pi: () => readFileSync(join(dir, "office.ts"), "utf8"), codex: () => line, agy: () => line }[platform]();
    assert.ok(told.includes("ATRIUM_KEY_FILE") && told.includes(file), `${platform}: the bridge is told where it is`);
  }
});

test("the office bridge sends the key of its file", async () => {
  const dir = tmp("atrium-keys-bridge-"), opts: StartOptions = { cwd: dir, office: { script: "", hubUrl: "", agentId: "abc", role: "worker", key: "k-1" } };
  vendorArgs("claude", dir, opts);
  let sent: string | undefined;
  const hub = createServer((req, res) => { sent = req.headers.authorization; req.resume(); res.end(JSON.stringify({ result: "ok" })); });
  await new Promise<void>((r) => hub.listen(0, "127.0.0.1", () => r()));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/hub/office-mcp.ts", import.meta.url))], { env: { ...process.env, ATRIUM_HUB_URL: `http://127.0.0.1:${(hub.address() as AddressInfo).port}`, ATRIUM_AGENT_ID: "abc", ATRIUM_KEY_FILE: join(dir, "office.key") }, stdio: ["pipe", "pipe", "ignore"] });
  try {
    const said = new Promise((r) => child.stdout.once("data", r));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_colleagues", arguments: {} } })}\n`);
    await said;
    assert.equal(sent, "Bearer k-1");
  } finally { child.kill(); hub.close(); }
});

test("a post's holder reads the user's Chrome only where the user said so for that post; a team's lead as the platform's setting has it", async (t) => {
  const { hub, started } = await office(t);
  hub.updateSettings({ platforms: { claude: { chrome: true } } });
  const mail = hub.saveOffice({ name: "Mail", standing: true, goal: "read the mail" });
  const held = async () => { const e = await hub.hire({ platform: "claude", role: "manager", office: mail.id }); await hub.fire(e.id); return started.at(-1)!.chrome; };
  assert.equal(await held(), false, "off unless turned on");
  hub.saveOffice({ id: mail.id, chrome: true });
  assert.equal(await held(), true);
  hub.updateSettings({ platforms: { claude: { chrome: false } } });
  assert.equal(await held(), false, "the platform's setting still holds");
  hub.saveOffice({ id: mail.id, chrome: false });
  assert.equal(hub.offices.find((o) => o.id === mail.id)!.chrome, undefined);
  assert.throws(() => hub.saveOffice({ id: "main", chrome: true }), /only a post/);
  assert.throws(() => hub.saveOffice({ id: mail.id, chrome: "yes" as any }), /true or false/);
});

test("another computer is answered only over HTTPS through the proxy: plain HTTP is sent there, its password not even looked at", async () => {
  const dir = tmp("atrium-keys-https-"), store = new Store(join(dir, "atrium.sqlite")), login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123"); login.setOpen(true);
  const twoStep = bindTwoStep(login), session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const make = (proxies: Set<string>) => createHubHttpServer({ hub: new Hub({ store, projectsRoot: dir }), login, uploads: new Uploads({ dir: join(dir, "up"), store }), hosts: new Set(["127.0.0.1:4800", "office.example"]), hubUrl: "http://127.0.0.1:4800", port: 4800, proxies, callbacks: ["https://office.example/oauth/callback"], httpsOnly: true });
  const ask = (server: ReturnType<typeof make>, from: string, path: string, headers: Record<string, string> = {}, body?: object) => new Promise<{ status: number; location?: string; body: string }>((done) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method: body ? "POST" : "GET", url: path, headers: { host: "office.example", ...headers }, socket: { remoteAddress: from } });
    let status = 200, location: string | undefined;
    server.emit("request", req, { headersSent: false, setHeader() {}, appendHeader() {}, writeHead(s: number, h: any) { status = s; location = h?.location; return this; }, end(d?: unknown) { done({ status, location, body: String(d ?? "") }); } });
  });
  const cookie = `${SESSION_COOKIE}=${session}`, NAS = "10.0.1.2", PHONE = "10.0.1.47";
  const server = make(new Set([NAS]));
  try {
    const page = await ask(server, PHONE, "/app", { cookie });
    assert.deepEqual([page.status, page.location], [302, "https://office.example/app"]);
    assert.equal((await ask(server, PHONE, "/api/state", { cookie })).status, 403);
    assert.equal((await ask(server, PHONE, "/api/state", { cookie, "x-forwarded-proto": "https" })).status, 403, "a header is not the proxy");
    const tried = await ask(server, PHONE, "/api/login", {}, { password: "wrong" });
    assert.equal(tried.status, 403);
    assert.equal(JSON.parse(tried.body).why, "https");
    assert.equal((await ask(server, NAS, "/api/state", { cookie, "x-forwarded-proto": "http" })).status, 403, "plain up to the proxy");
    assert.equal((await ask(server, NAS, "/api/state", { cookie, "x-forwarded-proto": "https" })).status, 200);
    const unnamed = make(new Set());
    assert.equal((await ask(unnamed, PHONE, "/api/state", { cookie })).status, 403);
    assert.equal((await ask(unnamed, PHONE, "/api/state", { cookie, "x-forwarded-proto": "https" })).status, 200, "no proxy named: one that says HTTPS");
  } finally { store.close(); }
  assert.match(readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8"), /httpsOnly: true/, "the hub as it is run");
});

test("no page of the office may be put in another site's frame", () => assert.match(PAGE_CSP, /frame-ancestors 'none'/));
