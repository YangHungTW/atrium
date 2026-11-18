import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, Spend } from "../src/core/types.ts";
import type { PriceList } from "../src/hub/prices.ts";
import { tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() {}
  async interrupt() {}
  answer() {}
  async stop() {}
}

// Prices of the test's own, so that nothing here depends on today's date or the built-in list.
const PRICES: PriceList = { "test-model": [{ input: 2, cached: 0.1, output: 10 }] };

function makeHub(store = new Store(":memory:")) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({ store, prices: PRICES, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.on((e) => events.push(e));
  return { hub, adapters, events };
}
/** Project folders that exist: the hub hires only into real directories. */
function folders() {
  const root = tmp("openplan-spend-"), proj = join(root, "proj"), other = join(root, "other");
  mkdirSync(proj); mkdirSync(other);
  return { root, proj, other };
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** The rows of one project's workers, and the sum of some rows. */
const teamRows = (spend: Map<string, Spend>, project: string): Spend[] => [...spend.values()].filter((s) => s.role === "worker" && s.project === project);
const total = (rows: Spend[]) => ({ usd: rows.reduce((n, s) => n + s.usd, 0) });
const spendOf = (hub: Hub, id: string): Spend => hub.snapshot().spend.find((s) => s.employeeId === id)!;


test("tokens without a reported cost are priced from the list and marked as an estimate", async () => {
  const { hub, adapters, events } = makeHub();
  const { proj } = folders();
  const e = await hub.hire({ platform: "codex", cwd: proj });
  assert.deepEqual(hub.snapshot().spend, [], "nobody has a row before they use anything");
  adapters[0].events.emit({ type: "usage", inputTokens: 1000, cachedInputTokens: 10000, outputTokens: 500, model: "test-model" });
  adapters[0].events.emit({ type: "usage", inputTokens: 1000, cachedInputTokens: 0, outputTokens: 0, model: "test-model-high" });
  const s = spendOf(hub, e.id);
  near(s.usd, (1000 * 2 + 10000 * 0.1 + 500 * 10 + 1000 * 2) / 1e6);
  assert.deepEqual([s.estimated, s.unpricedTokens, s.inputTokens, s.cachedInputTokens, s.outputTokens], [true, 0, 2000, 10000, 500]);
  assert.deepEqual([s.name, s.platform, s.role, s.project, s.model], [e.name, "codex", "worker", proj, "test-model-high"]);
  assert.equal(events.filter((ev) => ev.type === "spend").length, 2);
});

test("a cost the vendor reports is taken as it is, whatever the price list says", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "claude", cwd: folders().proj });
  adapters[0].events.emit({ type: "usage", inputTokens: 21003, cachedInputTokens: 100, outputTokens: 12, costUsd: 0.42932, model: "test-model" });
  adapters[0].events.emit({ type: "usage", inputTokens: 3, cachedInputTokens: 21100, outputTokens: 20, costUsd: 0.119878 });
  const s = spendOf(hub, e.id);
  near(s.usd, 0.549198);
  assert.deepEqual([s.estimated, s.unpricedTokens], [false, 0]);
});

test("tokens of a model the list does not know are counted but not turned into money", async () => {
  const { hub, adapters } = makeHub();
  const e = await hub.hire({ platform: "agy", cwd: folders().proj });
  adapters[0].events.emit({ type: "usage", inputTokens: 100, cachedInputTokens: 200, outputTokens: 50, model: "mystery-9" });
  adapters[0].events.emit({ type: "usage", inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 }); // no model named at all
  let s = spendOf(hub, e.id);
  assert.deepEqual([s.usd, s.estimated, s.unpricedTokens, s.inputTokens], [0, false, 351, 101]);
  // a later turn on a known model is priced; the unknown tokens stay marked
  adapters[0].events.emit({ type: "usage", inputTokens: 0, cachedInputTokens: 0, outputTokens: 1000, model: "test-model" });
  s = spendOf(hub, e.id);
  near(s.usd, 0.01);
  assert.deepEqual([s.estimated, s.unpricedTokens], [true, 351]);
});

test("what someone spent stays in their team's total after they are fired, and across a restart", async () => {
  const { root, proj, other } = folders();
  const file = join(root, "office.db");
  const first = makeHub(new Store(file));
  const boss = await first.hub.hire({ platform: "claude", role: "manager", cwd: root });
  const a = await first.hub.hire({ platform: "codex", cwd: proj });
  const b = await first.hub.hire({ platform: "agy", cwd: proj });
  await first.hub.hire({ platform: "codex", cwd: other });
  first.adapters[0].events.emit({ type: "usage", inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0.5 });
  first.adapters[1].events.emit({ type: "usage", inputTokens: 0, cachedInputTokens: 0, outputTokens: 100_000, model: "test-model" }); // $1
  first.adapters[2].events.emit({ type: "usage", inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, model: "test-model" }); // $2
  first.adapters[3].events.emit({ type: "usage", inputTokens: 0, cachedInputTokens: 1_000_000, outputTokens: 0, model: "test-model" }); // $0.10
  await first.hub.fire(b.id);
  assert.ok(!first.hub.snapshot().employees.some((e) => e.id === b.id));
  near(spendOf(first.hub, b.id).usd, 2);

  // a new hub on the same data: the rows are there before anyone does anything
  const { hub, adapters } = makeHub(new Store(file));
  const spend = new Map(hub.snapshot().spend.map((s) => [s.employeeId, s]));
  assert.equal(spend.size, 4);
  near(total(teamRows(spend, proj)).usd, 3);
  near(total(teamRows(spend, other)).usd, 0.1);
  near(total([...spend.values()]).usd, 3.6);
  near(spend.get(boss.id)!.usd, 0.5);
  assert.equal(teamRows(spend, root).length, 0, "the manager belongs to no project team");

  // and for someone still employed the count goes on from where it was
  await hub.restore();
  const order = hub.snapshot().employees.map((e) => e.id);
  assert.ok(order.includes(a.id) && !order.includes(b.id));
  adapters[order.indexOf(a.id)].events.emit({ type: "usage", inputTokens: 0, cachedInputTokens: 0, outputTokens: 100_000, model: "test-model" });
  near(spendOf(hub, a.id).usd, 2);
  near(total(teamRows(new Map(hub.snapshot().spend.map((s) => [s.employeeId, s])), proj)).usd, 4);
});
