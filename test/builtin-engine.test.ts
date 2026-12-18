// The built-in engine (src/engines/builtin.ts) decides a plan's flow; the hub stays the framework:
// employees, tasks, the store, running a gate's command and every git and gh action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BuiltinEngine, itemBody, type BuiltinHost } from "../src/engines/builtin.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import type { Employee, Plan, PlanItem } from "../src/core/types.ts";

const source = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");

const item = (id: string, over: Partial<PlanItem> = {}): PlanItem => ({ id, to: "Ann", title: `do ${id}`, body: `body of ${id}`, dependsOn: [], kind: "work", status: "planned", ...over });
const plan = (items: PlanItem[], over: Partial<Plan> = {}): Plan => ({ id: "p1", title: "the plan", proposedBy: "m1", items, status: "running", createdAt: 0, updatedAt: 0, ...over });
const worker = (name: string, cwd = `/w/${name}`): Employee => ({ id: `id-${name}`, name, role: "worker", platform: "claude", cwd, status: "idle" } as Employee);
const manager = { id: "m1", name: "Mia", role: "manager", platform: "claude", cwd: "/", status: "idle" } as Employee;

/**
 * A host that records what the engine asked of it; `gate` answers with the exit codes given per
 * directory. Like the hub, assigning an item of a plan the test `track`s queues it.
 */
function host(over: Partial<BuiltinHost> & { workers?: Employee[]; exits?: Record<string, number> } = {}) {
  const workers = over.workers ?? [worker("Ann"), worker("Bob")];
  const plans: Plan[] = [];
  const did: { assigned: { assigneeId: string; title: string; body: string; itemId?: string }[]; saved: number; pushed: number; remembered: string[]; gated: string[]; cancelledTasks: string[] } = { assigned: [], saved: 0, pushed: 0, remembered: [], gated: [], cancelledTasks: [] };
  const h: BuiltinHost = {
    maxInFlight: 4,
    employee: (id) => (id === manager.id ? manager : workers.find((w) => w.id === id)),
    managerOf: () => manager,
    byName: (name) => workers.find((w) => w.name === name),
    attachmentsOf: () => undefined,
    assign: (input) => {
      did.assigned.push(input);
      const queued = plans.find((p) => p.id === input.planId)?.items.find((i) => i.id === input.itemId);
      if (queued) queued.status = "queued";
      return { id: `t${did.assigned.length}` } as never; },
    savePlan: () => { did.saved++; },
    plans: () => plans,
    remember: (_p, what, i) => { did.remembered.push(`${what}:${i ?? ""}`); },
    pushPr: () => { did.pushed++; },
    cancelQueued: (p) => { did.cancelledTasks.push(p.id); },
    gate: async (_req, command, dirs) => {
      did.gated.push(...dirs);
      const results = dirs.map((dir) => ({ dir, exitCode: over.exits?.[dir] ?? 0, timedOut: false, output: `${command} in ${dir}` }));
      return { passed: results.every((r) => r.exitCode === 0), results };
    },
    ...over,
  };
  return { engine: new BuiltinEngine(h), did, track: (p: Plan) => (plans.push(p), p) };
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), "it did not get there"); };

test("the flow is in src/engines/builtin.ts; git and gh stay in the hub", () => {
  const hub = source("hub/hub.ts"), builtin = source("engines/builtin.ts");
  for (const name of ["schedule", "startGate", "runGate", "reportPlan", "cancelPlan", "retryItem", "reviseItem"]) assert.match(builtin, new RegExp(`^  (async )?#?${name}\\(plan: Plan`, "m"), name);
  assert.match(builtin, /^export function itemBody\(plan: Plan, item: PlanItem\)/m);
  for (const name of ["#itemBody", "#reportPlan", "#runGate"]) assert.ok(!hub.includes(name), `${name} is no longer in the hub`);
  assert.match(hub, /^ {2}#schedule\(plan: Plan\): void \{\n {4}this\.#flow\(plan\)\.schedule\(plan\);\n {2}\}$/m, "the hub only hands scheduling to the engine");
  for (const name of ["landPlan(", "openPr(", "#pushPr(", "mergePr(", "followPrs(", "landDesk(", "#integrate("]) assert.ok(hub.includes(`  ${name}`), `${name} stays in the hub`);
  assert.doesNotMatch(builtin, /from "\.\.\/hub\/(git|gate)\.ts"|from "node:child_process"|tryGit|scratchWorktree|runCommand|#gh\(/, "the engine runs no git, gh or command itself");
});

test("items that use the same thing outside their directories run one at a time, across plans; the one that waited starts when it is free", () => {
  const { engine, did, track } = host();
  const first = track(plan([item("a", { uses: ["port:5173"] }), item("b", { uses: ["port:5173", "db:dev"], to: "Bob" }), item("c", { uses: ["db:test"], to: "Bob" })]));
  const other = track(plan([item("x", { uses: ["db:dev"] }), item("y", { uses: ["port:5173"] })], { id: "p2" }));
  engine.schedule(first);
  assert.deepEqual(did.assigned.map((a) => a.itemId), ["a", "c"], "b waits for a's port; c uses something else");
  assert.deepEqual(first.items[1].waitsOn, ["port:5173"]);
  engine.schedule(other);
  assert.deepEqual(did.assigned.map((a) => a.itemId), ["a", "c", "x"], "x has the database nobody holds; y waits for the port, which another plan's item has");
  assert.deepEqual(other.items[1].waitsOn, ["port:5173"]);
  assert.match(did.assigned[0].body, /For this item you have port:5173: nobody else in the office uses it until your turn ends/);

  // a ends: the port is free, but b also needs the database x holds; y, in the other plan, gets the port.
  first.items[0].status = "done";
  engine.schedule(first);
  assert.deepEqual(did.assigned.map((a) => a.itemId), ["a", "c", "x", "y"]);
  assert.deepEqual(first.items[1].waitsOn, ["db:dev"], "as it was when b was looked at: an item starts only when all it names is free, and holds nothing while it waits");
  assert.equal(other.items[1].waitsOn, undefined);

  // Both end: b starts, woken by the other plan's move.
  other.items[0].status = "done";
  other.items[1].status = "done";
  engine.schedule(other);
  assert.deepEqual(did.assigned.map((a) => a.itemId).filter(Boolean), ["a", "c", "x", "y", "b"]);
  assert.equal(first.items[1].waitsOn, undefined);
  assert.equal(other.status, "done");

  // A cancelled plan gives back what its waiting items were to use.
  const held = track(plan([item("h", { uses: ["sim"] })], { id: "p3" })), waits = track(plan([item("w", { uses: ["sim"] })], { id: "p4" }));
  engine.schedule(held);
  engine.schedule(waits);
  assert.deepEqual(waits.items[0].waitsOn, ["sim"]);
  held.items[0].status = "planned"; // as the hub's cancelQueued leaves a queued item for cancelPlan
  engine.cancelPlan(held, "manager");
  assert.equal(waits.items[0].status, "queued");
});

test("schedule assigns what is ready, up to the cap; a failure blocks what rests on it; the manager hears once", () => {
  const { engine, did, track } = host({ maxInFlight: 1 });
  const p = track(plan([item("a"), item("b"), item("c", { dependsOn: ["a"], to: "Bob" })]));
  engine.schedule(p);
  assert.deepEqual(did.assigned.map((a) => a.itemId), ["a"], "one in flight at most");
  assert.deepEqual(p.dirs, ["/w/Ann"]);
  assert.equal(p.items[0].status, "queued");
  engine.schedule(p);
  assert.equal(did.assigned.length, 1);

  p.items[0].status = "failed";
  p.items[0].summary = "broke";
  engine.schedule(p);
  assert.deepEqual(did.assigned.map((a) => a.itemId), ["a", "b"], "the cap is counted again before c is looked at");
  p.items[1].status = "done";
  engine.schedule(p);
  assert.equal(p.items[2].status, "blocked");
  assert.equal(p.status, "blocked");
  assert.deepEqual(did.remembered, ["item_failed:a"]);
  assert.equal(did.pushed, 0, "nothing goes to a pull request from a stuck plan");
  const report = did.assigned.at(-1)!;
  assert.equal(report.assigneeId, manager.id);
  assert.match(report.title, /^Plan stuck: the plan/);
  assert.match(report.body, /- c "do c" \(Bob, .+\): blocked \(needs a\)/);
});

test("an item for nobody fails; a plan whose items are all done, without a gate, is done and goes to its pull request", () => {
  const { engine, did } = host();
  const p = plan([item("a", { to: "Zed" })]);
  engine.schedule(p);
  assert.equal(p.items[0].status, "failed");
  assert.equal(p.items[0].summary, "no worker named Zed");

  const done = plan([item("a", { status: "done" })]);
  engine.schedule(done);
  assert.equal(done.status, "done");
  assert.equal(did.pushed, 1);
  assert.match(did.assigned.at(-1)!.body, /No gate command ran for this plan/);
});

test("the gate runs through the framework once per directory, stops at the first failure, and decides the plan", async () => {
  const { engine, did } = host({ exits: { "/w/Bob": 2 } });
  const p = plan([item("a", { status: "done" })], { gate: "npm test", dirs: ["/w/Ann", "/w/Bob", "/w/Cy"] });
  engine.schedule(p);
  assert.equal(p.status, "gating");
  assert.deepEqual(engine.gates, ["p1"]);
  await until(() => p.status !== "gating");
  assert.deepEqual(did.gated, ["/w/Ann", "/w/Bob"], "the third directory is not run after a failure");
  assert.equal(p.status, "blocked");
  assert.equal(p.gateRun?.status, "failed");
  assert.deepEqual(did.remembered, ["gate_failed:"]);
  assert.match(did.assigned.at(-1)!.body, /# Gate failed[\s\S]*in \/w\/Bob: exit 2[\s\S]*retry_item\(plan_id, "gate"\)/);
  assert.deepEqual(engine.gates, []);

  const ok = host();
  const q = plan([item("a", { status: "done" })], { gate: "npm test", dirs: ["/w/Ann"] });
  ok.engine.startGate(q);
  await until(() => q.status !== "gating");
  assert.equal(q.status, "done");
  assert.equal(ok.did.pushed, 1);
});

test("a stopped gate decides nothing; a gate that cannot run fails the plan and says why", async () => {
  let release!: () => void;
  const { engine, did } = host({ gate: (_r, _c, dirs, o) => new Promise((res) => { release = () => res({ passed: true, results: dirs.map((dir) => ({ dir, exitCode: 0, timedOut: false, output: "" })) }); o?.signal?.addEventListener("abort", () => release()); }) });
  const p = plan([item("a", { status: "done" })], { gate: "npm test", dirs: ["/w/Ann"] });
  engine.startGate(p);
  engine.stopGates();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(p.status, "gating", "it starts over on the next run");
  assert.equal(did.assigned.length, 0);

  const broken = host({ gate: async () => { throw new Error("no checkout"); } });
  const q = plan([item("a", { status: "done" })], { gate: "npm test", dirs: ["/w/Ann"] });
  broken.engine.startGate(q);
  await until(() => q.status !== "gating");
  assert.equal(q.status, "blocked");
  assert.match(q.gateRun!.results[0].output, /the office could not run the gate: no checkout/);
});

test("retry_item: the gate again, a failed item with the manager's note, a done item only after the gate failed", async () => {
  const { engine, did, track } = host();
  const p = track(plan([item("a", { status: "failed", summary: "broke" }), item("b", { dependsOn: ["a"], status: "blocked" })], { status: "blocked" }));
  assert.match(engine.retryItem(p, "gate"), /no failed gate/);
  assert.match(engine.retryItem(p, "zz"), /has no item zz\. Items: a, b\./);
  assert.match(engine.retryItem(p, "b"), /blocked by a; retry those first/);
  assert.match(engine.retryItem(p, "a", "use the other API"), /back in the plan/);
  assert.equal(p.status, "running");
  assert.equal(p.items[0].status, "queued", "assigned again");
  assert.equal(p.items[1].status, "planned", "its dependent gets another chance");
  assert.match(did.assigned.at(-1)!.body, /A previous attempt failed: broke\nNote from the manager: use the other API/);

  const g = track(plan([item("a", { status: "done" })], { id: "p3", status: "blocked", gate: "npm test", dirs: ["/w/Ann"], gateRun: { status: "failed", command: "npm test", startedAt: 0, results: [{ dir: "/w/Ann", exitCode: 1, timedOut: false, output: "1 failing" }] } }));
  assert.match(engine.retryItem(g, "a", "fix the test"), /the gate runs again when it is done/);
  assert.match(did.assigned.at(-1)!.body, /the office's gate \(`npm test`\) then failed[\s\S]*Note from the manager: fix the test[\s\S]*1 failing/);
  g.status = "blocked"; g.gateRun!.status = "failed";
  assert.match(engine.retryItem(g, "gate"), /The gate is running again/);
  await until(() => g.status !== "gating");
});

test("reviseItem sends a work item back, runs again every check that rests on it and the gate; cancelPlan stops what has not started", () => {
  const { engine, did, track } = host();
  const p = track(plan([item("a", { status: "done" }), item("c", { kind: "check", dependsOn: ["a"], status: "done" })], { status: "done", gateRun: { status: "passed", command: "t", startedAt: 0, results: [] } }));
  assert.throws(() => engine.reviseItem(p, "c", "again"), /only work items/);
  assert.throws(() => engine.reviseItem(p, "a", "  "), /say what must change/);
  engine.reviseItem(p, "a", "rename it");
  assert.equal(p.gateRun, undefined);
  assert.deepEqual(p.items.map((i) => i.status), ["queued", "planned"]);
  assert.match(p.items[1].body, /Item a was changed after the user's review/);
  assert.deepEqual(did.remembered, ["sent_back:a"]);
  assert.match(did.assigned.at(-1)!.body, /The user's review:\nrename it$/);
  assert.throws(() => engine.reviseItem(p, "a", "more"), /the plan is running/);

  p.items[1].status = "running";
  engine.cancelPlan(p);
  assert.deepEqual(did.cancelledTasks, ["p1"]);
  assert.equal(p.status, "cancelled");
  assert.deepEqual(p.items.map((i) => i.status), ["cancelled", "running"], "what was queued is cancelled; what runs finishes");
  assert.match(did.assigned.at(-1)!.title, /^Plan "the plan" cancelled$/);
  const quiet = did.assigned.length;
  engine.cancelPlan(track(plan([item("x")], { id: "p2" })), "m1");
  assert.equal(did.assigned.length, quiet, "the manager who cancelled it is not told");
});

test("itemBody gives a check the criteria of everything it rests on", () => {
  const p = plan([item("a", { accept: ["A holds"] }), item("c", { kind: "check", dependsOn: ["a"], accept: ["C holds"] })]);
  const body = itemBody(p, p.items[1]);
  assert.match(body, /^Part of plan "the plan" \(item c, a check\)\./);
  assert.match(body, /- \[a\] A holds\n- C holds/);
  assert.match(body, /body of c$/);
});

