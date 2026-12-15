// Pressing Land as the Herdr panel does (POST /api/needs/answer) and as the review page does
// (POST /api/land), on a plan whose branch moved after its gate passed: plan f8b48a52, gated on
// b8f0170 and fast-forwarded to bb24db1. What comes back is said, and the refusal is written to the
// log, so that "I pressed it and it failed" can be looked into. Nothing lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Login, SESSION_COOKIE } from "../src/hub/login.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { commitAll, git, headOf } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_opts: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer(_id: string, _d: Decision) {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

async function movedAfterGate(t: import("node:test").TestContext) {
  const root = makeRepo(), data = mkdtempSync(join(tmpdir(), "atrium-landhttp-"));
  const store = new Store(join(data, "atrium.sqlite"));
  const adapters: FakeAdapter[] = [];
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-wt-"), createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false, language: "zh-TW" });
  const m = await hub.hire({ platform: "codex", cwd: root, role: "manager", name: "Yuna" });
  const w = await hub.hire({ platform: "claude", cwd: root, name: "Tomas" });
  hub.submitPlan(m.id, "連線方案乙・第一段", [{ id: "c1", to: "Tomas", title: "c1", body: "x", accept: ["ok"] }], "true");
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  writeFileSync(join(w.worktree!, "README.md"), "# c1\n");
  hub.reportDone(w.id, "done");
  adapters[1].finish();
  for (const end = Date.now() + 60_000; plan.status !== "done";) {
    if (Date.now() > end) throw new Error("the gate did not finish");
    await new Promise((r) => setTimeout(r, 20));
  }
  const gated = headOf(root, `refs/heads/${plan.branch}`);
  const wt = tmp("atrium-ff-");
  git(root, ["worktree", "add", "-q", wt, plan.branch!]);
  writeFileSync(join(wt, "late.txt"), "c1\n");
  commitAll(wt, "c1 after the gate");
  git(root, ["worktree", "remove", "--force", wt]);
  const tip = headOf(root, `refs/heads/${plan.branch}`);

  const login = new Login(join(data, "login.json"));
  login.setPassword("correct horse battery");
  const cookie = `${SESSION_COOKIE}=${login.signIn("correct horse battery", { here: true })}`;
  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(data, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const post = async (path: string, body: unknown, c?: string, extra: Record<string, string> = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}), ...extra }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as { error?: string; why?: string; ok?: boolean; task?: string } };
  };
  const get = async (path: string, c?: string) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: c ? { cookie: c } : {} });
    return { status: r.status, body: await r.json() as any };
  };
  // What the hub writes to its log (stdout and stderr go to data/hub.log).
  const logged: string[] = [];
  t.mock.method(console, "log", (...a: unknown[]) => void logged.push(a.join(" ")));
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a.join(" ")));
  return { hub, root, plan, gated, tip, cookie, post, get, logged, adapters, m, w };
}

test("the Herdr panel's press (no sign-in) is refused with 401 why here, and the refusal is in the log", async (t) => {
  const { plan, root, post, logged } = await movedAfterGate(t);
  const before = headOf(root);
  const r = await post("/api/needs/answer", { id: `land:${plan.id}`, text: "land" });
  assert.equal(r.status, 401);
  assert.equal(r.body.why, "here");
  assert.equal(r.body.error, "sign in on this computer first: open the office here, or sign in with the password");
  assert.ok(logged.some((l) => l === "refused POST /api/needs/answer from this computer: not signed in (why: here)"), logged.join("\n"));
  assert.equal(headOf(root), before);
  assert.equal(plan.landed, undefined);
});

test("signed in, Land on a branch moved after its gate is refused by the guard with 400, naming both commits, and logged", async (t) => {
  const { plan, root, gated, tip, cookie, post, logged } = await movedAfterGate(t);
  const before = headOf(root);
  for (const [path, body] of [["/api/land", { planId: plan.id }], ["/api/needs/answer", { id: `land:${plan.id}`, text: "land" }]] as const) {
    const r = await post(path, body, cookie);
    assert.equal(r.status, 400, path);
    assert.match(r.body.error ?? "", new RegExp(`^沒有合併到你的 checkout：\\n- 在 .*，關卡通過的是 ${gated.slice(0, 8)}，不是要送出去的 ${tip.slice(0, 8)}。請在它上面重跑關卡。$`), path);
  }
  const lines = logged.filter((l) => l.startsWith(`land: plan ${plan.id.slice(0, 8)} (${plan.branch}) refused: 沒有合併到你的 checkout：`));
  assert.equal(lines.length, 2, logged.join("\n"));
  assert.ok(lines.every((l) => !l.includes("\n") && l.includes(tip.slice(0, 8))), "one line each, with the commit that would go out");
  assert.equal(headOf(root), before, "nothing landed");
  assert.equal(plan.landed, undefined);
});

test("POST /api/resolve and POST /api/needs/answer (resolve) enforce decides() auth, viaProxy 403, and reject duplicates with 400", async (t) => {
  const { hub, root, plan, cookie, post, get, adapters, m } = await movedAfterGate(t);
  // Drain the plan-finished notification on Yuna so she is idle before receiving the resolve task.
  while (m.currentTaskId) adapters[0].finish();
  // Make the checkout conflict with plan.branch on README.md.
  writeFileSync(join(root, "README.md"), "# Checkout moved ahead\n");
  commitAll(root, "checkout conflict");

  // 1. Unauthenticated local requests are rejected with 401.
  const noAuthResolve = await post("/api/resolve", { planId: plan.id });
  assert.equal(noAuthResolve.status, 401);
  assert.equal(noAuthResolve.body.why, "here");
  const noAuthAnswer = await post("/api/needs/answer", { id: `land:${plan.id}`, text: "resolve" });
  assert.equal(noAuthAnswer.status, 401);

  // 2. Requests arriving via proxy (viaProxy) are rejected with 403 even with a local cookie.
  const proxiedResolve = await post("/api/resolve", { planId: plan.id }, cookie, { "x-forwarded-for": "203.0.113.7" });
  assert.equal(proxiedResolve.status, 403);
  const proxiedAnswer = await post("/api/needs/answer", { id: `land:${plan.id}`, text: "resolve" }, cookie, { "x-forwarded-for": "203.0.113.7" });
  assert.equal(proxiedAnswer.status, 403);

  // 3. GET /api/review/<id> reports conflicts, canResolve: true, canLand: false.
  const beforeRev = await get(`/api/review/${plan.id}`, cookie);
  assert.equal(beforeRev.status, 200);
  assert.equal(beforeRev.body.canLand, false);
  assert.equal(beforeRev.body.canResolve, true);
  assert.deepEqual(beforeRev.body.whole[0].conflicts, ["README.md"]);
  assert.match(beforeRev.body.landBlocked, /README\.md/);

  // 4. Signed-in POST /api/resolve dispatches task (200); duplicate POST /api/resolve & /api/needs/answer return 400.
  const ok = await post("/api/resolve", { planId: plan.id }, cookie);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.ok(ok.body.task);

  const dup1 = await post("/api/resolve", { planId: plan.id }, cookie);
  assert.equal(dup1.status, 400);
  assert.match(dup1.body.error ?? "", /already being resolved/);
  const dup2 = await post("/api/needs/answer", { id: `land:${plan.id}`, text: "resolve" }, cookie);
  assert.equal(dup2.status, 400);

  const busyRev = await get(`/api/review/${plan.id}`, cookie);
  assert.equal(busyRev.status, 200);
  assert.equal(busyRev.body.canResolve, false);
  assert.equal(busyRev.body.resolving.by, "Yuna");

  // 5. After manager ends turn without fixing, POST /api/needs/answer with "解衝突" succeeds (200).
  hub.reportDone(m.id, "done");
  adapters[0].finish();
  const zhAnswer = await post("/api/needs/answer", { id: `land:${plan.id}`, text: "解衝突" }, cookie);
  assert.equal(zhAnswer.status, 200);
  assert.ok(hub.resolvingPlanOf(plan.id));
});
