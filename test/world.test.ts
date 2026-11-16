import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { WorldBridge, landCard, planCard, readPlanAnswer, type WorldCli } from "../src/hub/world.ts";
import type { AgentAdapter, AgentEvent, Plan, Platform } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

/** A herdr-world stand-in: records every call; `answers` says what `ask get` returns per card. */
function fakeWorld() {
  const calls: string[][] = [];
  const answers = new Map<string, any>();
  let n = 0;
  const cli: WorldCli = async (args) => {
    calls.push(args);
    if (args[0] === "ask" && args[1] === "get") return { id: args[2], ...(answers.get(args[2]) ?? {}) };
    if (args[0] === "ask" && args[1] === "withdraw") throw new Error("actor is denied this verb");
    if (args[0] === "ask") return { id: `q-${++n}`, created: true };
    return {};
  };
  const asks = () => calls.filter((c) => c[0] === "ask" && c[1] !== "get" && c[1] !== "withdraw");
  return { cli, calls, answers, asks };
}

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(p: Platform) { this.platform = p; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(t: string) { this.prompts.push(t); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() {}
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

async function office() {
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const m = await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Mori" });
  const w = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Kai" });
  return { hub, adapters, m, w };
}

const settle = () => new Promise((r) => setTimeout(r, 20));
const ITEMS = [{ id: "t1", to: "Kai", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }];

test("a plan answer approves, approves with another gate, or rejects with a reason", () => {
  assert.deepEqual(readPlanAnswer("approve"), { approved: true });
  assert.deepEqual(readPlanAnswer(" 核准 "), { approved: true });
  assert.deepEqual(readPlanAnswer("gate: npm ci && npm test"), { approved: true, gate: "npm ci && npm test" });
  assert.deepEqual(readPlanAnswer("gate：none"), { approved: true, gate: "" });
  assert.deepEqual(readPlanAnswer("reject: too big, split it"), { approved: false, note: "too big, split it" });
  assert.deepEqual(readPlanAnswer("退回"), { approved: false, note: undefined });
  assert.deepEqual(readPlanAnswer("the second item is wrong"), { approved: false, note: "the second item is wrong" });
});

test("a plan card shows items, criteria and the gate, and stays within World's limit", () => {
  const plan = { id: "p", title: "Notes", items: [{ id: "t1", to: "Kai", title: "Add notes", body: "", dependsOn: [], kind: "work", accept: ["notes.md exists"], status: "planned" }], gate: "npm test", status: "proposed", proposedBy: "m", createdAt: 0, updatedAt: 0 } as Plan;
  const card = planCard(plan, (to) => to);
  assert.match(card, /approve plan "Notes"/);
  assert.match(card, /t1 → Kai: Add notes/);
  assert.match(card, /✓ notes.md exists/);
  assert.match(card, /npm test/);
  const big = { ...plan, items: Array.from({ length: 200 }, (_, i) => ({ ...plan.items[0], id: `t${i}`, title: "x".repeat(80) })) };
  assert.ok(planCard(big, (to) => to).length <= 3900);
  assert.match(landCard({ ...plan, status: "done", branch: "openplan/plan-1", repos: ["/r"] }), /openplan\/plan-1 in \/r/);
});

test("a submitted plan becomes a card, and approving it there starts the plan", async () => {
  const { hub, adapters, m } = await office();
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  hub.submitPlan(m.id, "Notes", ITEMS, "test -f notes.md");
  await settle();
  assert.equal(world.asks().length, 1);
  assert.match(world.asks()[0][1], /approve plan "Notes"/);
  assert.ok(world.asks()[0].includes("--owner-only"));
  assert.deepEqual(world.asks()[0].slice(-2), ["--options", "approve,reject"]);
  const plan = hub.snapshot().plans[0];
  await bridge.poll(); // not answered yet
  assert.equal(plan.status, "proposed");
  world.answers.set("q-1", { answer: { text: "gate: npm test", at: 1, by: "owner" } });
  await bridge.poll();
  assert.equal(plan.status, "running");
  assert.equal(plan.gate, "npm test");
  assert.equal(adapters[1].prompts.length, 1, "Kai got the item");
  assert.equal(bridge.cards.length, 0);
  bridge.stop();
});

test("rejecting a plan card tells the manager why", async () => {
  const { hub, adapters, m } = await office();
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  hub.submitPlan(m.id, "Notes", ITEMS);
  await settle();
  world.answers.set("q-1", { answer: { text: "reject: split it in two", at: 1, by: "owner" } });
  await bridge.poll();
  assert.equal(hub.snapshot().plans.length, 0);
  assert.match(adapters[0].prompts.at(-1)!, /Reason: split it in two/);
  bridge.stop();
});

test("a question for the user becomes a card and the answer reaches the asker", async () => {
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const w = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Kai" });
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  hub.askManager(w.id, "Which port?");
  await settle();
  assert.match(world.asks()[0][1], /Kai asks: Which port\?/);
  world.answers.set("q-1", { answer: { text: "8080", at: 1, by: "owner" } });
  await bridge.poll();
  assert.match(adapters[0].prompts.at(-1)!, /8080/);
  assert.equal(hub.snapshot().questions.length, 0);
  bridge.stop();
});

test("a question routed to the manager makes no card", async () => {
  const { hub, w } = await office();
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  hub.askManager(w.id, "Which port?");
  await settle();
  assert.equal(world.asks().length, 0);
  bridge.stop();
});

test("open cards survive a restart: the answer given meanwhile is still acted on, and nothing is asked twice", async () => {
  const { hub, m } = await office();
  const file = join(tmp(), "cards.json");
  const world = fakeWorld();
  const first = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9, file });
  first.start();
  hub.submitPlan(m.id, "Notes", ITEMS);
  await settle();
  first.stop();
  assert.equal(JSON.parse(readFileSync(file, "utf8")).length, 1);
  const second = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9, file });
  second.start();
  await settle();
  assert.equal(world.asks().length, 1, "not asked again");
  world.answers.set("q-1", { answer: { text: "approve", at: 1, by: "owner" } });
  await second.poll();
  assert.equal(hub.snapshot().plans[0].status, "running");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), []);
  second.stop();
});

/** A hub stand-in for the parts of the bridge that need a finished plan with a branch. */
function fakeHub(plans: Plan[]) {
  const events = emitter<HubEvent>();
  const landed: string[] = [];
  return {
    hub: {
      on: (l: (e: HubEvent) => void) => events.on(l),
      snapshot: () => ({ type: "snapshot", employees: [{ id: "w", name: "Kai" }], tasks: [], permissions: [], questions: [], meetings: [], plans, spend: [], accounts: [], said: [] }),
      landPlan: (id: string) => { landed.push(id); },
      resolvePlan: () => {},
      reply: async () => {},
    } as unknown as Hub,
    events,
    landed,
  };
}

test("a dismissed card is not asked again", async () => {
  const plan = { id: "p1", title: "Notes", items: [], status: "proposed", proposedBy: "m", createdAt: 0, updatedAt: 0 } as unknown as Plan;
  const { hub, events } = fakeHub([plan]);
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  await settle();
  world.answers.set("q-1", { dismissed: { at: 1, by: "owner" } });
  await bridge.poll();
  assert.equal(bridge.cards.length, 0);
  events.emit({ type: "plan", plan }); // seen again, as after any change
  await settle();
  assert.equal(world.asks().length, 1);
  bridge.stop();
});

test("a finished plan on a branch gets a Land card; answering land lands it", async () => {
  const plan = { id: "p1", title: "Notes", items: [], status: "done", branch: "openplan/plan-p1", repos: ["/r"], proposedBy: "m", createdAt: 0, updatedAt: 0 } as unknown as Plan;
  const { hub, landed } = fakeHub([plan]);
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9 });
  bridge.start();
  await settle();
  assert.match(world.asks()[0][1], /is done/);
  world.answers.set("q-1", { answer: { text: "Land", at: 1, by: "owner" } });
  await bridge.poll();
  assert.deepEqual(landed, ["p1"]);
  bridge.stop();
});

test("a running task labels its worker's desk; a finished plan item leaves a result", async () => {
  const { hub, events } = fakeHub([{ id: "p1234567xx", title: "Notes", items: [] } as unknown as Plan]);
  const world = fakeWorld();
  const bridge = new WorldBridge(hub, { cli: world.cli, pollMs: 1e9, paneOf: async () => "w5:p1" });
  bridge.start();
  const task = { id: "t", title: "Add notes", body: "", assigneeId: "w", status: "running", createdBy: "m", cwd: "/r", planId: "p1234567xx", itemId: "t1", createdAt: 0, updatedAt: 0 };
  events.emit({ type: "task", task: task as any });
  await settle();
  assert.deepEqual(world.calls.at(-1), ["task-summary", "Add notes", "--pane", "w5:p1"]);
  events.emit({ type: "task", task: { ...task, status: "done", summary: "notes.md added" } as any });
  await settle();
  const result = world.calls.at(-1)!;
  assert.deepEqual(result.slice(0, 3), ["result", "--task", "plan-p1234567/t1"]);
  assert.match(result[3], /Kai on "Add notes" in plan "Notes": notes.md added/);
  assert.deepEqual(result.slice(-2), ["--status", "done"]);
  bridge.stop();
});
