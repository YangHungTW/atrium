import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { claudeUsage } from "../src/adapters/claude.ts";
import { codexUsage } from "../src/adapters/codex.ts";
import { agyUsage } from "../src/adapters/agy.ts";
import type { AgentAdapter, AgentEvent, Platform, Spend } from "../src/core/types.ts";
import type { PriceList } from "../src/hub/prices.ts";
// @ts-ignore: plain browser module, shared with the UI
import { amount, explain, teamRows, total } from "../src/ui/spend.js";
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
const spendOf = (hub: Hub, id: string): Spend => hub.snapshot().spend.find((s) => s.employeeId === id)!;

// ---- what each vendor reports, turned into "used since the last report" ------------------

test("Claude Code: the session's running cost becomes what each turn added", () => {
  // the numbers of a real two-turn session (2.1.319)
  const first = claudeUsage({ total_cost_usd: 0.42932, usage: { input_tokens: 3, output_tokens: 12, cache_read_input_tokens: 100, cache_creation_input_tokens: 21000 } }, 0, "claude-fable-5-1");
  near(first.costUsd!, 0.42932);
  assert.deepEqual([first.inputTokens, first.cachedInputTokens, first.outputTokens, first.model], [21003, 100, 12, "claude-fable-5-1"]);
  const second = claudeUsage({ total_cost_usd: 0.549198, usage: { input_tokens: 3, output_tokens: 20, cache_read_input_tokens: 21100 } }, first.total);
  near(second.costUsd!, 0.119878);
  assert.equal(second.total, 0.549198);
  // a total below the one before is a new session: all of it is new
  near(claudeUsage({ total_cost_usd: 0.2, usage: {} }, 0.549198).costUsd!, 0.2);
  // a result without a cost adds none and keeps the total
  const none = claudeUsage({ usage: { input_tokens: 5 } }, 0.5);
  assert.deepEqual([none.costUsd, none.total, none.inputTokens], [0, 0.5, 5]);
});

test("Codex: the thread's running totals become what each model call added", () => {
  // inputTokens includes the cached ones
  const a = codexUsage({ inputTokens: 12000, cachedInputTokens: 9000, outputTokens: 300 }, undefined, "gpt-6.1-sol");
  assert.deepEqual(a.usage, { type: "usage", inputTokens: 3000, cachedInputTokens: 9000, outputTokens: 300, model: "gpt-6.1-sol" });
  const b = codexUsage({ inputTokens: 26000, cachedInputTokens: 21000, outputTokens: 450 }, a.seen, "gpt-6.1-sol");
  assert.deepEqual([b.usage.inputTokens, b.usage.cachedInputTokens, b.usage.outputTokens], [2000, 12000, 150]);
  // the same totals again add nothing
  const same = codexUsage({ inputTokens: 26000, cachedInputTokens: 21000, outputTokens: 450 }, b.seen);
  assert.deepEqual([same.usage.inputTokens, same.usage.cachedInputTokens, same.usage.outputTokens], [0, 0, 0]);
  // totals that went down are a new thread
  const fresh = codexUsage({ inputTokens: 500, cachedInputTokens: 0, outputTokens: 20 }, b.seen);
  assert.deepEqual([fresh.usage.inputTokens, fresh.usage.cachedInputTokens, fresh.usage.outputTokens], [500, 0, 20]);
});

test("agy: a turn's usage is taken as it is, cache writes counted as input", () => {
  assert.deepEqual(agyUsage({ inputTokens: 800, cachedReadTokens: 15000, cachedWriteTokens: 200, outputTokens: 400, thoughtTokens: 250, totalTokens: 16200 }, "gemini-4-argon-medium"),
    { type: "usage", inputTokens: 1000, cachedInputTokens: 15000, outputTokens: 400, model: "gemini-4-argon-medium" });
  assert.deepEqual(agyUsage({}, undefined), { type: "usage", inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, model: undefined });
});

// ---- the hub's ledger ---------------------------------------------------------------------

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

// ---- how the UI words it (src/ui/spend.js) ------------------------------------------------

test("an amount says whether it was reported, estimated, or could not be priced", () => {
  const row = (o: Partial<Spend>) => ({ usd: 0, estimated: false, unpricedTokens: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...o });
  assert.equal(amount(undefined), "");
  assert.equal(amount(row({})), "", "nothing used: nothing shown");
  assert.equal(amount(row({ usd: 0.549, outputTokens: 1 })), "$0.55");
  assert.equal(amount(row({ usd: 1.234, estimated: true, outputTokens: 1 })), "≈$1.23");
  assert.equal(amount(row({ usd: 0.004, estimated: true, outputTokens: 1 })), "<$0.01");
  assert.equal(amount(row({ unpricedTokens: 45_300, inputTokens: 45_300 })), "45k tok");
  assert.equal(amount(row({ usd: 2, estimated: true, unpricedTokens: 10, inputTokens: 10 })), "≈$2.00+");
  assert.equal(amount(row({ inputTokens: 10, estimated: true })), "<$0.01", "priced, but below a cent");
  const sum = total([row({ usd: 0.5, inputTokens: 10 }), row({ usd: 1, estimated: true, outputTokens: 5, unpricedTokens: 3 })]);
  assert.deepEqual(sum, { usd: 1.5, estimated: true, unpricedTokens: 3, inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 });
  assert.match(explain(row({ usd: 1, estimated: true, inputTokens: 1500, model: "m" })), /2k input .* m\n≈ worked out from the vendor's API list prices/);
  assert.match(explain(row({ usd: 1, inputTokens: 1 })), /not a bill/);
  assert.match(explain(row({ unpricedTokens: 5, inputTokens: 5 })), /5 tokens ran on a model the price list does not know/);
  assert.equal(explain(row({})), "Nothing used yet.");
});
