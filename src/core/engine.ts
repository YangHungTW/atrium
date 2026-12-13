// The stages a plan goes through, as the office shows them, and what the hub runs for a plan's gate.
import type { Plan } from "./types.ts";

/** The kinds of stage a flow is made of, as the office shows them. */
export const STAGE_KINDS = ["approve", "implement", "gate", "hook", "pr", "verify", "wait"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/** One stage of a requirement's flow, in order: `index` from 0. */
export interface Stage {
  id: string;
  kind: StageKind;
  /** For the user to read. */
  name: string;
  index: number;
}

/** A requirement, wherever it is said which one. */
export interface ReqRef { project: string; id: string }

/** What the built-in flow asks of the hub: running a gate. Nothing here pushes, opens a pull request, merges or lands. */
export interface Framework {
  /**
   * Runs a gate's command in each directory, as the hub runs a plan's gate, and says how it went:
   * it stops at the first that fails, and when `signal` aborts (the run it cut short is not reported).
   * `commit` is the plan-branch commit a directory was run at, in worktree mode.
   */
  gate(req: ReqRef, command: string, dirs: string[], opts?: { signal?: AbortSignal }): Promise<{ passed: boolean; results: { dir: string; commit?: string; exitCode: number | null; timedOut: boolean; output: string }[] }>;
}

/**
 * The built-in engine's plan as a flow: the user approves it, each item is built (a work item)
 * or checked (a check item) in the order the plan lists them, the hub runs the plan's gate when
 * it has one, and the result is landed or sent as a pull request, which only the user starts.
 */
export function stagesOf(plan: Pick<Plan, "items" | "gate">): Stage[] {
  const stages: Omit<Stage, "index">[] = [{ id: "approve", kind: "approve", name: "Approve the plan" }];
  for (const item of plan.items) stages.push({ id: `item:${item.id}`, kind: item.kind === "check" ? "gate" : "implement", name: item.title });
  if (plan.gate?.trim()) stages.push({ id: "gate", kind: "gate", name: "Gate" });
  stages.push({ id: "deliver", kind: "pr", name: "Land or open a pull request" });
  return stages.map((s, index) => ({ ...s, index }));
}
