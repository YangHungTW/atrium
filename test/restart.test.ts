// Restarting the hub from a page: it ends, and launchd starts it again. Who may ask is the rule
// of who may change a connection's users: this computer, or a device on its own network that is
// signed in and opens the hub by this computer's own address; nothing that came through a tunnel.
// Work it would stop is listed first, and the hub ends only once the answer has been sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer, launchdLabel, type Boot } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const PORT = 4800;
const HERE = "127.0.0.1", PHONE = "::ffff:10.0.1.47", TUNNEL = "::ffff:10.0.1.2", AFAR = "::ffff:203.0.113.9";
const LAN_HOST = `10.0.1.3:${PORT}`, LOCAL_HOST = `127.0.0.1:${PORT}`, PUBLIC_HOST = "office.example";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

interface Ask { method?: string; path: string; from: string; host?: string; cookie?: string; headers?: Record<string, string>; body?: unknown }
/** One request as the hub would get it from `from`, without a network. Resolves once the answer is sent (and its send callback has run). */
function ask(server: Server, q: Ask): Promise<{ status: number; json: any }> {
  return new Promise((done) => {
    const body = q.body === undefined ? [] : [Buffer.from(JSON.stringify(q.body))];
    const headers: Record<string, string> = { host: q.host ?? LAN_HOST, ...(q.body === undefined ? {} : { "content-type": "application/json" }), ...(q.cookie ? { cookie: `atrium_session=${q.cookie}` } : {}), ...(q.headers ?? {}) };
    const req = Object.assign(Readable.from(body), { method: q.method ?? (q.body === undefined ? "GET" : "POST"), url: q.path, headers, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200,
      setHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer, sent?: () => void) {
        let json: any; try { json = JSON.parse(String(data ?? "")); } catch { json = undefined; }
        sent?.();
        done({ status: this.statusCode, json });
      },
    };
    server.emit("request", req, res);
  });
}

const tick = () => new Promise((r) => setTimeout(r, 20));
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A hub open to its network, with a signed-in phone; `label`: the launchd job it runs as (none: started by hand). */
function office(label: string | null = "com.example.atrium.hub", boot?: Boot) {
  const dir = tmp("atrium-restart-");
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const adapters: Fake[] = [];
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", turnsSurviveRestart: true, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0, independentChecks: false });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const session = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const stops: number[] = [];
  const server = createHubHttpServer({
    localAuth: "trust",
    hub, login, uploads, hosts: new Set([LOCAL_HOST, `localhost:${PORT}`, PUBLIC_HOST]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT,
    proxies: new Set(["10.0.1.2"]), isLocal: (a) => a === HERE, isStale: () => false, boot,
    restart: { label: label ?? undefined, stop: () => { stops.push(Date.now()); } },
  });
  return { hub, adapters, server, session, stops, dir };
}
const restart = (w: ReturnType<typeof office>, q: Partial<Ask> & { from: string }) => ask(w.server, { path: "/api/hub/restart", body: {}, ...q });

test("who may restart the hub: this computer, or any device signed in, wherever it comes from; nothing through a tunnel on this computer", async () => {
  const cases: [string, Partial<Ask> & { from: string }, number, string | null][] = [
    ["this computer", { from: HERE, host: LOCAL_HOST }, 202, null],
    ["a phone at home, signed in, by this computer's address", { from: PHONE, host: LAN_HOST, cookie: "SESSION" }, 202, null],
    ["a phone at home, not signed in", { from: PHONE, host: LAN_HOST }, 401, "signin"],
    ["signed in, through the NAS (its address)", { from: TUNNEL, host: LAN_HOST, cookie: "SESSION" }, 202, null],
    ["signed in, by the public name", { from: PHONE, host: PUBLIC_HOST, cookie: "SESSION" }, 202, null],
    ["signed in, with forwarding headers", { from: PHONE, host: LAN_HOST, cookie: "SESSION", headers: { "cf-connecting-ip": "203.0.113.9" } }, 202, null],
    ["signed in, from another network", { from: AFAR, host: LAN_HOST, cookie: "SESSION" }, 202, null],
    ["not signed in, from another network", { from: AFAR, host: LAN_HOST }, 401, "signin"],
    ["this computer, but through a local tunnel by the public name", { from: HERE, host: PUBLIC_HOST }, 403, "proxy"],
    ["this computer, but with forwarding headers", { from: HERE, host: LOCAL_HOST, headers: { "x-forwarded-for": "203.0.113.9" } }, 403, "proxy"],
  ];
  for (const [what, q, status, why] of cases) {
    const w = office();
    const cookie = q.cookie ? w.session : undefined;
    const view = await ask(w.server, { path: "/api/hub/restart", from: q.from, host: q.host, cookie, headers: q.headers });
    if (q.from === HERE && why === "proxy") {
      // Through a tunnel on this computer nothing is read, the restart's view neither.
      assert.equal(view.status, 403, what);
      assert.equal(view.json.why, "proxy", what);
    } else if (status !== 401) {
      assert.equal(view.status, 200, what);
      assert.equal(view.json.can, why === null, what);
      assert.equal(view.json.why, why, what);
    } else assert.equal(view.status, 401, what);
    const r = await restart(w, { ...q, cookie });
    assert.equal(r.status, status, what);
    if (status !== 202) assert.equal(r.json.why ?? (status === 401 ? "signin" : undefined), why, what);
    await tick();
    assert.equal(w.stops.length, status === 202 ? 1 : 0, `${what}: ${status === 202 ? "ends once the answer is sent" : "does not end"}`);
  }
});

test("a restart under way is not asked twice", async () => {
  const w = office();
  assert.equal((await restart(w, { from: HERE, host: LOCAL_HOST })).status, 202);
  const again = await restart(w, { from: HERE, host: LOCAL_HOST });
  assert.equal(again.status, 409);
  assert.equal(again.json.why, "restarting");
  const view = await ask(w.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.deepEqual([view.json.can, view.json.why], [false, "restarting"]);
  await tick();
  assert.equal(w.stops.length, 1);
});

test("a hub that launchd does not run is not restarted from a page: nothing would start it again", async () => {
  const w = office(null);
  const view = await ask(w.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.deepEqual([view.json.can, view.json.why, view.json.label], [false, "not-launchd", null]);
  const r = await restart(w, { from: HERE, host: LOCAL_HOST, body: { force: true } });
  assert.equal(r.status, 409);
  assert.equal(r.json.why, "not-launchd");
  await tick();
  assert.equal(w.stops.length, 0);
  // Which job the hub runs as: the label given, else launchd's own; a shell's "0" or an app's is none.
  assert.equal(launchdLabel({ XPC_SERVICE_NAME: "com.example.atrium.hub" }), "com.example.atrium.hub");
  assert.equal(launchdLabel({ ATRIUM_LAUNCHD_LABEL: "com.test.hub", XPC_SERVICE_NAME: "0" }), "com.test.hub");
  assert.equal(launchdLabel({ XPC_SERVICE_NAME: "0" }), undefined);
  assert.equal(launchdLabel({ XPC_SERVICE_NAME: "application.com.apple.Terminal.123" }), undefined);
  assert.equal(launchdLabel({}), undefined);
});

test("work a restart would stop is listed, and it restarts over it only when asked to with force", async () => {
  const w = office();
  const dir = tmp("atrium-restart-work-");
  const m = await w.hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  const a = await w.hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  const [, mika] = w.adapters;
  w.hub.submitPlan(m.id, "Ship it", [{ id: "t1", to: "Mika", title: "Write ok.txt", body: "Write it", accept: ["ok.txt exists"] }], "sleep 5");
  const plan = w.hub.snapshot().plans[0];
  w.hub.resolvePlan(plan.id, true);
  await tick();
  // A turn under way is listed as one that is taken up again; nothing blocks yet.
  let view = await ask(w.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.equal(view.json.can, true);
  assert.deepEqual(view.json.impact.running.map((t: any) => [t.employee, t.resumes]), [["Mika", true]]);
  assert.deepEqual(view.json.impact.blocking, []);
  assert.equal(view.json.impact.terminals, 0);
  assert.deepEqual(view.json.impact.signingIn, []);

  // The work is done and the gate runs: that is stopped by a restart and run again from the start.
  w.hub.reportDone(a.id, "ok.txt written"); mika.finish();
  await until(() => plan.status === "gating");
  view = await ask(w.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.deepEqual(view.json.impact.gates.map((g: any) => g.title), ["Ship it"]);
  assert.deepEqual(view.json.impact.blocking, ["gate: Ship it"]);
  const refused = await restart(w, { from: HERE, host: LOCAL_HOST });
  assert.equal(refused.status, 409);
  assert.equal(refused.json.why, "busy");
  assert.deepEqual(refused.json.blocking, ["gate: Ship it"]);
  await tick();
  assert.equal(w.stops.length, 0, "not ended");
  const forced = await restart(w, { from: HERE, host: LOCAL_HOST, body: { force: true } });
  assert.equal(forced.status, 202);
  await tick();
  assert.equal(w.stops.length, 1);
  await w.hub.shutdown();
});

test("a meeting being held is listed and blocks without force", async () => {
  const w = office();
  const dir = tmp("atrium-restart-meet-");
  const m = await w.hub.hire({ platform: "codex", cwd: dir, role: "manager", name: "Nadia" });
  await w.hub.hire({ platform: "claude", cwd: dir, name: "Mika" });
  await w.hub.hire({ platform: "claude", cwd: dir, name: "Ren" });
  assert.match(w.hub.conveneMeeting(m.id, "How to restart", "Propose a way."), /Meeting convened with Mika, Ren/);
  const view = await ask(w.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.deepEqual(view.json.impact.meetings.map((x: any) => [x.topic, x.status]), [["How to restart", "collecting"]]);
  assert.deepEqual(view.json.impact.blocking, ["meeting: How to restart"]);
  assert.equal((await restart(w, { from: HERE, host: LOCAL_HOST })).status, 409);
});

test("the state says which run of the hub this is: another start, another bootId", async () => {
  const one = office(), two = office();
  const a = await ask(one.server, { path: "/api/state", from: HERE, host: LOCAL_HOST });
  const b = await ask(two.server, { path: "/api/state", from: HERE, host: LOCAL_HOST });
  for (const s of [a, b]) {
    assert.match(s.json.hub.bootId, /^[0-9a-f-]{36}$/);
    assert.equal(s.json.hub.pid, process.pid);
    assert.ok(s.json.hub.startedAt > 0 && s.json.hub.startedAt <= Date.now());
  }
  assert.notEqual(a.json.hub.bootId, b.json.hub.bootId);
  // The restart's own view and its answer name the same run.
  const view = await ask(one.server, { path: "/api/hub/restart", from: HERE, host: LOCAL_HOST });
  assert.equal(view.json.bootId, a.json.hub.bootId);
  assert.equal((await restart(one, { from: HERE, host: LOCAL_HOST })).json.bootId, a.json.hub.bootId);
});

test("the hub never runs the restart script or launchctl itself; it ends and launchd starts it again", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(src, /restart-hub\.sh|launchctl/);
  assert.match(src, /async function stop\(\)[\s\S]*?terminals\.closeAll\(\);[\s\S]*?connections\.close\(\);[\s\S]*?await hub\.shutdown\(\);[\s\S]*?server\.close\(\);[\s\S]*?unlock\(\);[\s\S]*?process\.exit\(0\);/);
  assert.match(src, /restart: \{ label: launchdLabel\(\), stop \}/);
});

test("restart-hub.sh takes the hub to be up when it answers at all ('/' sends the browser on to /app), and waits a minute for it", () => {
  const sh = readFileSync(new URL("../scripts/restart-hub.sh", import.meta.url), "utf8");
  assert.match(sh, /case "\$\(curl [^)]*"\$hub\/"\)" in 2\?\?\|3\?\?\)/);
  assert.match(sh, /while \[ \$i -lt 120 \]; do/, "120 tries of half a second");
  assert.doesNotMatch(sh, /= "200" \]/);
});
