// GET /api/state, asked for every few seconds: only what the pages draw (office.html, /m, the Herdr
// board), tagged with an ETag so that what did not change comes back as 304 with nothing in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() {}
}

const tick = () => new Promise((r) => setTimeout(r, 30));

/** An office with a plan under way (its item given to Mika) and a request of the user's, served as from this computer or from afar. */
async function office(t: { after(fn: () => Promise<void>): void }, local: boolean) {
  const data = tmp("atrium-state-slim-"), root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  hub.updateSettings({ independentChecks: false, taskTimeoutMin: 0 });
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: join(root, "shop"), name: "Mika" });
  hub.submitPlan(m.id, "Cart", [{ id: "w1", to: "Mika", title: "Cart button", body: "ITEM-BODY-NOT-ON-THE-PAGE", accept: ["ACCEPT-NOT-ON-THE-PAGE"] }], "npm test");
  hub.resolvePlan(hub.snapshot().plans[0].id, true);
  await tick();
  const asked = hub.instruct("Make the cart button blue");
  const login = new Login(join(data, "login.json"));
  login.setPassword("secret-pass");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => local });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const get = (headers: Record<string, string> = {}) => fetch(`${base}/api/state`, { headers });
  const signIn = async () => {
    const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "secret-pass", code: twoStep.backup.pop() }) });
    assert.equal(r.status, 200);
    return (r.headers.get("set-cookie") ?? "").split(";")[0];
  };
  return { hub, asked, get, signIn };
}

test("/api/state holds what the pages read and not the rest: no user-less bodies, no gate runs, no item bodies", async (t) => {
  const { hub, asked, get } = await office(t, true);
  const res = await get();
  assert.equal(res.status, 200);
  const text = await res.text(), state = JSON.parse(text);
  assert.deepEqual(Object.keys(state).sort(), ["employees", "faces", "hub", "offices", "plans", "questions", "tasks"]);
  for (const gone of ["type", "permissions", "meetings", "spend", "accounts", "said", "pending"]) assert.ok(!(gone in state), gone);

  // Every person, every office and every task, done ones too, as many as the hub holds.
  const s = JSON.parse(JSON.stringify(hub.snapshot()));
  assert.deepEqual(state.employees, s.employees);
  assert.deepEqual(state.offices, s.offices);
  assert.equal(state.tasks.length, s.tasks.length);
  assert.ok(state.tasks.length >= 2);

  // The user's own words keep their body (the page draws it); what was given to a worker does not.
  const own = state.tasks.find((x: any) => x.id === asked.id);
  assert.equal(own.body, asked.body);
  assert.match(own.body, /^# (Instruction|Request) from the user\n/);
  const work = state.tasks.find((x: any) => x.itemId === "w1");
  assert.ok(work, "the worker's task is there");
  assert.ok(!("body" in work) && !("cwd" in work));
  for (const key of ["id", "title", "status", "assigneeId", "assigneeName", "assigneeRole", "createdBy", "createdAt", "updatedAt", "planId", "itemId"]) assert.ok(key in work, `task.${key}`);

  // A plan: what the lists and the stage line show, and its items' heads.
  const plan = state.plans[0];
  assert.deepEqual(Object.keys(plan).filter((k) => plan[k] !== undefined).sort(), ["createdAt", "id", "items", "proposedBy", "stageIndex", "stages", "status", "title", "updatedAt", "waitingFor"]);
  assert.deepEqual(plan.stages.map((x: any) => x.kind), ["approve", "implement", "gate", "pr"]);
  assert.deepEqual(Object.keys(plan.items[0]).sort(), ["id", "kind", "status", "taskId", "title", "to"]);
  assert.equal(plan.items[0].taskId, work.id);
  for (const gone of ["ITEM-BODY-NOT-ON-THE-PAGE", "ACCEPT-NOT-ON-THE-PAGE", "npm test"]) assert.ok(!text.includes(gone), gone);
  assert.ok(hub.snapshot().plans[0].items[0].body, "the hub keeps all of it: the review page reads it from /api/review/<id>");
});

test("signed in, the ETag of the last answer gets 304 with nothing in it; a change gets 200 and another ETag", async (t) => {
  const { hub, get, signIn } = await office(t, false);
  const cookie = await signIn();
  const first = await get({ cookie });
  assert.equal(first.status, 200);
  const etag = first.headers.get("etag")!;
  assert.match(etag, /^"[\w-]+"$/, "a strong ETag");
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  await first.text();

  const same = await get({ cookie, "if-none-match": etag });
  assert.equal(same.status, 304);
  assert.equal(same.headers.get("etag"), etag);
  assert.equal(await same.text(), "");
  assert.equal((await get({ cookie, "if-none-match": `"something-else", ${etag}` })).status, 304, "one of a list");

  hub.instruct("And make it round");
  const changed = await get({ cookie, "if-none-match": etag });
  assert.equal(changed.status, 200);
  const next = changed.headers.get("etag")!;
  assert.notEqual(next, etag);
  assert.ok((await changed.json()).tasks.some((x: any) => /And make it round/.test(x.body ?? "")));
  assert.equal((await get({ cookie, "if-none-match": next })).status, 304);
});

test("not signed in, /api/state is 401 with or without an ETag: an ETag is not a way in", async (t) => {
  const { get, signIn } = await office(t, false);
  const etag = (await get({ cookie: await signIn() })).headers.get("etag")!;
  for (const headers of [{}, { "if-none-match": etag }, { "if-none-match": "*" }, { "if-none-match": etag, cookie: "atrium_session=made-up" }]) {
    const r = await get(headers);
    assert.equal(r.status, 401, JSON.stringify(headers));
    assert.equal(r.headers.get("etag"), null);
    assert.equal((await r.json() as any).error, "sign in first");
  }
});
