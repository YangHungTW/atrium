// The stages of a plan (src/core/engine.ts) as the office shows them, and what the flow may ask of the hub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STAGE_KINDS, stagesOf } from "../src/core/engine.ts";
import type { Plan, PlanItem } from "../src/core/types.ts";

const item = (id: string, kind: PlanItem["kind"] = "work"): PlanItem =>
  ({ id, to: "kai", title: `Item ${id}`, body: "", dependsOn: [], kind, status: "planned" });
const plan = (items: PlanItem[], gate?: string): Pick<Plan, "items" | "gate"> => ({ items, gate });
const shape = (stages: { kind: string; id: string }[]) => stages.map((s) => `${s.kind}:${s.id}`);

test("the seven stage kinds", () => {
  assert.deepEqual([...STAGE_KINDS], ["approve", "implement", "gate", "hook", "pr", "verify", "wait"]);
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

test("the framework has nothing that pushes, merges or lands", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/core/engine.ts", import.meta.url)), "utf8");
  const framework = source.match(/^export interface Framework \{[\s\S]*?^\}$/m)?.[0] ?? "";
  const members = [...framework.matchAll(/^ {2}(\w+)\??\s*[(:]/gm)].map((m) => m[1]);
  assert.deepEqual(members, ["gate"]);
  for (const m of members) assert.doesNotMatch(m, /land|merge|push/i);
});
