import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";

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
}

async function office(manager = true) {
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const m = manager ? await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Mori" }) : undefined;
  const w = await hub.hire({ platform: "codex", cwd: "/tmp", name: "Kai" });
  return { hub, adapters, m, w };
}

const ITEMS = [{ id: "t1", to: "Kai", title: "Add notes", body: "Add notes.md", accept: ["notes.md exists"] }];

test("a submitted plan waits on the user; approving it with another gate starts the plan", async () => {
  const { hub, adapters, m } = await office();
  assert.deepEqual(needs(hub), []);
  hub.submitPlan(m!.id, "Notes", ITEMS, "test -f notes.md");
  const plan = hub.snapshot().plans[0];
  const [need] = needs(hub);
  assert.equal(need.id, `plan:${plan.id}`);
  assert.equal(need.title, "Approve plan: Notes");
  assert.match(need.text, /t1 → Kai: Add notes/);
  assert.deepEqual(need.options, ["approve", "reject"]);
  await answerNeed(hub, need.id, "gate: npm test");
  assert.equal(plan.status, "running");
  assert.equal(plan.gate, "npm test");
  assert.equal(adapters[1].prompts.length, 1, "Kai got the item");
  assert.deepEqual(needs(hub), []);
  await assert.rejects(answerNeed(hub, need.id, "approve"), /no longer waits/);
});

test("any other answer to a plan sends it back to the manager with that as the reason", async () => {
  const { hub, adapters, m } = await office();
  hub.submitPlan(m!.id, "Notes", ITEMS);
  await answerNeed(hub, needs(hub)[0].id, "split it in two");
  assert.equal(hub.snapshot().plans.length, 0);
  assert.match(adapters[0].prompts.at(-1)!, /Reason: split it in two/);
});

test("a question for the user waits on the user, one for the manager does not; the answer reaches the asker", async () => {
  const withManager = await office();
  withManager.hub.askManager(withManager.w.id, "Which port?");
  assert.deepEqual(needs(withManager.hub), []);

  const { hub, adapters, w } = await office(false);
  hub.askManager(w.id, "Which port?");
  const [need] = needs(hub);
  assert.equal(need.kind, "question");
  assert.equal(need.title, "Kai asks");
  assert.equal(need.text, "Which port?");
  await answerNeed(hub, need.id, "8080");
  assert.match(adapters[0].prompts.at(-1)!, /8080/);
  assert.deepEqual(needs(hub), []);
});

test("a need the user put aside is left out", async () => {
  const { hub, m } = await office();
  hub.submitPlan(m!.id, "Notes", ITEMS);
  const id = needs(hub)[0].id;
  hub.dismiss(id);
  assert.deepEqual(needs(hub), []);
});
