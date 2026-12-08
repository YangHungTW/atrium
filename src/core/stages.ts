// Where a plan is in its flow, for the plan's card: its stages (stagesOf), the one it is at now,
// and the next one that is the user's (approving it, or landing it / opening its pull request).
// The card opens only those two; the rest are counted ("stage 3 of 6").
import type { Plan, PublicPlan } from "./types.ts";
import { stagesOf, type Stage } from "./engine.ts";

export interface StageView {
  stages: Stage[];
  /** Index of the stage it is at; `stages.length` once it is landed; null when it was rejected or cancelled. */
  stageIndex: number | null;
  /** Index of the next stage, from the current one on, that waits on the user; null when none does. */
  waitingFor: number | null;
}

/** Stages whose step is the user's: the plan's approval, and landing it or sending it out. */
const YOURS = new Set<Stage["kind"]>(["approve", "pr"]);

export function stageView(plan: Pick<Plan, "items" | "gate" | "status" | "gateRun" | "landed">): StageView {
  const stages = stagesOf(plan);
  const at = (id: string) => stages.findIndex((s) => s.id === id);
  const deliver = stages.length - 1, gate = at("gate");
  const item = (i?: { id: string }) => (i ? at(`item:${i.id}`) : -1);
  let now: number | null;
  switch (plan.status) {
    case "proposed": now = 0; break;
    case "running": {
      // Items go by their dependencies; the first one not done, in the plan's order, is where it is.
      const open = item(plan.items.find((i) => i.status !== "done"));
      now = open >= 0 ? open : gate >= 0 ? gate : deliver;
      break;
    }
    case "gating": now = gate >= 0 ? gate : deliver; break;
    case "blocked": {
      const stuck = item(plan.items.find((i) => i.status === "failed" || i.status === "blocked") ?? plan.items.find((i) => i.status !== "done"));
      now = stuck >= 0 ? stuck : gate >= 0 && plan.gateRun?.status !== "passed" ? gate : deliver;
      break;
    }
    case "done": now = plan.landed?.at ? stages.length : deliver; break;
    default: now = null;
  }
  const next = now === null ? -1 : stages.findIndex((s) => s.index >= now! && YOURS.has(s.kind));
  return { stages, stageIndex: now, waitingFor: next >= 0 ? next : null };
}

/** A plan as the pages get it: with where it is in its flow. */
export function withStages<P extends PublicPlan | Plan>(plan: P): P & StageView {
  return { ...plan, ...stageView(plan) };
}
