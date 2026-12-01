// The front desk: the user says what they want and names no team; the desk gives it to the
// project's team, which is made and staffed for it and let go, after a handover, when quiet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { tryGit } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  stopped = false;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.stopped = true; this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const tick = () => new Promise((r) => setTimeout(r, 20));

function company() {
  const root = tmp("openplan-projects-");
  for (const p of ["shop", "blog"]) mkdirSync(join(root, p), { recursive: true });
  const adapters: Fake[] = [], gh: string[][] = [];
  const hub = new Hub({
    store: new Store(":memory:"), projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
    gh: (args) => { gh.push(args); return { ok: true, out: "https://github.com/me/site", err: "" }; },
  });
  hub.updateSettings({ independentChecks: false });
  return { hub, adapters, root, gh };
}

test("front desk: a request names no team; the desk gives it to the project's team, made and staffed for it", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.equal(adapters[0].started!.readOnly, true);
  assert.equal(adapters[0].started!.space, "Front desk");
  await assert.rejects(hub.hire({ platform: "claude", role: "desk" }), /already a front desk: Dana/);

  const t = hub.instruct("the shop's cart loses items");
  assert.equal(t.assigneeId, desk.id);
  await tick();
  assert.match(adapters[0].prompts[0], /You are Dana, the front desk of Openplan[\s\S]*# Request from the user\nthe shop's cart loses items/);

  const list = hub.deskProjects(desk.id) as any;
  assert.deepEqual(list.projects.map((p: any) => [p.name, p.team]).sort(), [["blog", null], ["shop", null]]);

  assert.match(await hub.giveToTeam(desk.id, "nope", "x"), /No such project/);
  const said = await hub.giveToTeam(desk.id, "shop", "the shop's cart loses items; cause first, then the fix");
  assert.match(said, /Given to the team of shop: its lead \S+ was hired for it/);
  const office = hub.offices.find((o) => o.name === "shop")!;
  assert.equal(office.team, true);
  const lead = hub.managerOf(office.id)!;
  assert.equal(lead.officeId, office.id);
  await tick();
  assert.match(adapters[1].prompts[0], /the lead of the team for the project \S+shop in Openplan[\s\S]*Requests reach you from the front desk[\s\S]*# Request from the user \(through the front desk\)\nthe shop's cart loses items; cause first/);
  assert.equal((hub.deskProjects(desk.id) as any).projects.find((p: any) => p.name === "shop").team.lead, lead.name);

  // The desk stays the one the user talks to; a team is reached by naming it.
  assert.equal(hub.instruct("and the blog?").assigneeId, desk.id);
  assert.equal(hub.instruct("more", office.id).assigneeId, lead.id);
  // A second request for the same project goes to the team that is there.
  assert.match(await hub.giveToTeam(desk.id, "shop", "one more thing"), /its lead \S+ plans it/);
  assert.equal(hub.offices.filter((o) => o.team).length, 1);
});

test("front desk: a new project is a git repository with a first commit; GitHub only when asked", async () => {
  const { hub, root, gh } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  assert.match(hub.createProject(desk.id, "../x"), /A project's name is its folder's name/);
  assert.match(hub.createProject(desk.id, "shop"), /already exists/);
  assert.match(hub.createProject(desk.id, "site"), /not on GitHub/);
  assert.ok(existsSync(join(root, "site", "README.md")));
  assert.equal(tryGit(join(root, "site"), ["rev-list", "--count", "HEAD"]).out.trim(), "1");
  assert.equal(gh.length, 0);
  assert.match(hub.createProject(desk.id, "site2", true), /its private GitHub repository/);
  assert.deepEqual(gh[0].slice(0, 4), ["repo", "create", "site2", "--private"]);
  const m = await hub.hire({ platform: "claude", role: "manager" });
  assert.match(hub.createProject(m.id, "nope"), /Only the front desk/);
});

test("a plan in one project with a gate starts without the user when the setting says so; any other waits", async () => {
  const { hub } = company();
  const m = await hub.hire({ platform: "claude", role: "manager" });
  assert.match(await hub.hireWorker(m.id, "claude", "shop", "Wim"), /Hired Wim/);
  const item = [{ id: "t1", to: "Wim", title: "x", body: "x", accept: ["ok"] }];
  assert.match(hub.submitPlan(m.id, "Asked", item, "true"), /Plan submitted to the user/);
  hub.updateSettings({ autoApprove: true });
  assert.match(hub.submitPlan(m.id, "Bare", item), /waits for their approval because it has no gate/);
  assert.match(hub.submitPlan(m.id, "Proved", item, "true"), /Plan started: it stays in one project/);
  assert.deepEqual(hub.snapshot().plans.map((p) => [p.title, p.status]).sort(), [["Asked", "proposed"], ["Bare", "proposed"], ["Proved", "running"]]);
});

test("a quiet team hands over and is let go; the next lead of the project reads the handover", async () => {
  const { hub, adapters } = company();
  hub.updateSettings({ teamIdleMin: 10, taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  const office = hub.offices.find((o) => o.name === "shop")!, lead = hub.managerOf(office.id)!;
  assert.match(await hub.hireWorker(lead.id, "claude", "shop", "Wim"), /Hired Wim/);
  await tick();
  const now = Date.now();
  hub.sweep(now + 60 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false, "the lead is still on the request");
  adapters[1].finish();
  await tick();
  hub.sweep(now + 5 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false, "not quiet for long enough");

  hub.sweep(now + 60 * 60_000);
  await tick();
  assert.match(adapters[1].prompts.at(-1)!, /# Handover[\s\S]*Call hand_over\(notes\) once/);
  hub.sweep(now + 61 * 60_000);
  assert.equal(hub.snapshot().employees.length, 3, "nobody leaves before the handover is written");
  assert.match(hub.handOver(lead.id, "The cart bug was a stale cache key. Tests: npm test."), /Kept for whoever leads/);
  adapters[1].finish();
  await tick();
  hub.sweep(now + 62 * 60_000);
  await tick();
  assert.deepEqual(hub.snapshot().employees.map((e) => e.role), ["desk"]);
  assert.ok(adapters[1].stopped && adapters[2].stopped);
  assert.equal(hub.offices.find((o) => o.name === "shop")!.handover!.by, lead.name);

  await hub.giveToTeam(desk.id, "shop", "now the checkout");
  await tick();
  assert.match(adapters.at(-1)!.prompts[0], new RegExp(`Handover from ${lead.name}[\\s\\S]*stale cache key[\\s\\S]*now the checkout`));
});

test("a team whose result waits for the user is not let go", async () => {
  const { hub, adapters } = company();
  hub.updateSettings({ teamIdleMin: 10, autoApprove: false });
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  const lead = hub.managerOf(hub.offices.find((o) => o.name === "shop")!.id)!;
  await hub.hireWorker(lead.id, "claude", "shop", "Wim");
  hub.submitPlan(lead.id, "P", [{ id: "t1", to: "Wim", title: "x", body: "x", accept: ["ok"] }]);
  await tick();
  adapters[1].finish();
  await tick();
  hub.sweep(Date.now() + 60 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false);
});
