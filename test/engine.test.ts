// The engine interface (src/core/engine.ts): the built-in plans as a flow of stages, and what a
// command engine writes, checked against the examples in test/fixtures/engine-contract/: one per
// subcommand, one per event type and one failure. What does not hold to protocol 1 is refused.
// The contract itself is docs/engine-protocol.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ContractError, EVENT_TYPES, readEvent, readOutput, STAGE_KINDS, stagesOf } from "../src/core/engine.ts";
import type { Plan, PlanItem } from "../src/core/types.ts";

const DIR = fileURLToPath(new URL("./fixtures/engine-contract/", import.meta.url));
const example = (name: string) => JSON.parse(readFileSync(`${DIR}${name}.json`, "utf8")) as Record<string, any>;
const item = (id: string, kind: PlanItem["kind"] = "work"): PlanItem =>
  ({ id, to: "kai", title: `Item ${id}`, body: "", dependsOn: [], kind, status: "planned" });
const plan = (items: PlanItem[], gate?: string): Pick<Plan, "items" | "gate"> => ({ items, gate });
const shape = (stages: { kind: string; id: string }[]) => stages.map((s) => `${s.kind}:${s.id}`);

test("the seven stage kinds are pi-atrium's", () => {
  assert.deepEqual([...STAGE_KINDS], ["approve", "implement", "gate", "hook", "pr", "verify", "wait"]);
  assert.deepEqual(example("engine-info").stageKinds, [...STAGE_KINDS]);
});

test("a plan with a gate: approved, its items built, the gate run, then landed or sent as a pull request", () => {
  const stages = stagesOf(plan([item("w1"), item("w2")], "npm test"));
  assert.deepEqual(shape(stages), ["approve:approve", "implement:item:w1", "implement:item:w2", "gate:gate", "pr:deliver"]);
  assert.deepEqual(stages.map((s) => s.index), [0, 1, 2, 3, 4]);
  assert.equal(stages[1].name, "Item w1");
});

test("a plan without a gate has no gate stage, nor with a gate of blanks", () => {
  assert.deepEqual(shape(stagesOf(plan([item("w1")]))), ["approve:approve", "implement:item:w1", "pr:deliver"]);
  assert.deepEqual(shape(stagesOf(plan([item("w1")], "  "))), ["approve:approve", "implement:item:w1", "pr:deliver"]);
});

test("a check item is a gate of its own, in the plan's order", () => {
  const stages = stagesOf(plan([item("w1"), item("c1", "check"), item("w2")], "npm test"));
  assert.deepEqual(shape(stages), ["approve:approve", "implement:item:w1", "gate:item:c1", "implement:item:w2", "gate:gate", "pr:deliver"]);
  for (const s of stages) assert.ok(STAGE_KINDS.includes(s.kind), s.kind);
});

test("every subcommand's example holds to the contract", () => {
  assert.equal(readOutput("info", example("engine-info")).engine, "pi-atrium");
  const status = readOutput("status", example("status"));
  assert.deepEqual(status.awaiting.items.map((i) => i.kind), ["verify", "approve", "answer"]);
  assert.equal(status.requirements[0].stages.length, status.requirements[0].total);
  readOutput("board", example("board"));
  assert.equal(readOutput("req", example("req-get")).history.length, 2);
  assert.equal(readOutput("dispatch", example("dispatch")).id, "checkout");
  for (const name of ["decide", "answer", "report"]) assert.equal(readOutput("decided", example(name)).ok, true, name);
  assert.equal(readOutput("error", example("error")).error.kind, "not_found");
});

test("there is an example of every event type, and each is read as that type", () => {
  const files = readdirSync(`${DIR}events`).map((f) => f.replace(/\.json$/, "")).sort();
  assert.deepEqual(files, [...EVENT_TYPES].sort());
  let seq = 0;
  for (const type of EVENT_TYPES) {
    const event = readEvent(example(`events/${type}`));
    assert.equal(event?.type, type);
    assert.ok(event.seq > seq, "seq rises from one event to the next");
    seq = event.seq;
    if (type === "awaiting.changed") assert.ok(!("project" in event));
    else if (type !== "usage") assert.ok(event.project && event.id, type);
  }
  // An event type atrium does not know is skipped, not refused.
  assert.equal(readEvent({ ...example("events/pr.opened"), type: "pr.reviewed" }), null);
});

test("a stage kind that is none of the seven is refused, wherever it is", () => {
  const status = example("status");
  status.requirements[0].stages[2].kind = "deploy";
  assert.throws(() => readOutput("status", status), ContractError);
  const board = example("board");
  board.requirements[0].stage.type = "review";
  assert.throws(() => readOutput("board", board), ContractError);
  const info = example("engine-info");
  info.stageKinds = [...info.stageKinds, "land"];
  assert.throws(() => readOutput("info", info), ContractError);
  for (const name of ["req-get", "decide"]) {
    const out = example(name);
    out.requirement.stages[0].kind = "Approve";
    assert.throws(() => readOutput(name === "req-get" ? "req" : "decided", out), /stage kind "Approve"/);
  }
  const event = example("events/req.stage");
  event.stage.type = "merge";
  assert.throws(() => readEvent(event), ContractError);
});

test("an output without protocol, or with a protocol other than 1, is refused", () => {
  const outputs = [["info", "engine-info"], ["status", "status"], ["board", "board"], ["req", "req-get"], ["dispatch", "dispatch"], ["decided", "decide"], ["error", "error"]] as const;
  const lines = EVENT_TYPES.map((t) => `events/${t}`);
  for (const protocol of [undefined, 2, 0, "1", null]) {
    const set = (o: Record<string, any>) => {
      if (protocol === undefined) delete o.protocol;
      else o.protocol = protocol;
      return o;
    };
    for (const [what, name] of outputs) assert.throws(() => readOutput(what, set(example(name))), ContractError, `${name} with protocol ${protocol}`);
    for (const name of lines) assert.throws(() => readEvent(set(example(name))), ContractError, `${name} with protocol ${protocol}`);
  }
  assert.throws(() => readOutput("status", null), ContractError);
  assert.throws(() => readEvent([]), ContractError);
});

test("what a requirement is missing, or a seq that cannot resume, is refused", () => {
  const board = example("board");
  delete board.requirements[0].stages;
  assert.throws(() => readOutput("board", board), /no stages/);
  const off = example("status");
  off.requirements[0].total = 7;
  assert.throws(() => readOutput("status", off), /total 7 for 8 stages/);
  for (const seq of [0, -1, 1.5, "44"]) assert.throws(() => readEvent({ ...example("events/pr.opened"), seq }), ContractError, String(seq));
});

test("the framework has nothing that pushes, merges or lands", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/core/engine.ts", import.meta.url)), "utf8");
  const framework = source.match(/^export interface Framework \{[\s\S]*?^\}$/m)?.[0] ?? "";
  const members = [...framework.matchAll(/^ {2}(\w+)\??\s*[(:]/gm)].map((m) => m[1]);
  assert.deepEqual(members, ["show", "ask", "withdraw", "gate"]);
  for (const m of members) assert.doesNotMatch(m, /land|merge|push/i);
});
