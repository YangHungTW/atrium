// What waits on the user, as a plain list any screen can show and answer: a plan to approve,
// a finished plan to land, a worker's question. The Herdr app's Openplan mod reads it from
// the hub and posts the answers back. Nothing is kept here: the list is read off the hub.
import type { Hub } from "./hub.ts";
import { LAND, landCard, planCard, readPlanAnswer } from "./world.ts";

export interface Need {
  /** `plan:<id>`, `land:<id>` or `question:<id>`. */
  id: string;
  kind: "plan" | "land" | "question";
  /** One line for a list. */
  title: string;
  /** All of it, for the user to decide on. */
  text: string;
  /** Answers offered as buttons; any other text is an answer too (a reason, a gate, a reply). */
  options: string[];
}

export function needs(hub: Hub, dismissed: ReadonlySet<string> = new Set()): Need[] {
  const s = hub.snapshot();
  const out: Need[] = [];
  for (const p of s.plans) {
    if (p.status === "proposed") out.push({ id: `plan:${p.id}`, kind: "plan", title: `Approve plan: ${p.title}`, text: planCard(p, (to) => to), options: ["approve", "reject"] });
    else if (p.status === "done" && p.branch && p.repos?.length && !p.landed?.at) out.push({ id: `land:${p.id}`, kind: "land", title: `Land plan: ${p.title}`, text: landCard(p), options: ["land"] });
  }
  for (const q of s.questions) {
    if (q.forManager) continue; // the manager answers it
    const who = s.employees.find((e) => e.id === q.employeeId)?.name ?? "an agent";
    out.push({ id: `question:${q.id}`, kind: "question", title: `${who} asks`, text: q.text, options: [] });
  }
  return out.filter((n) => !dismissed.has(n.id));
}

/** Act on the user's answer to one need; throws when it no longer waits. */
export async function answerNeed(hub: Hub, id: string, text: string): Promise<void> {
  const need = needs(hub).find((n) => n.id === id);
  if (!need) throw new Error("that no longer waits for an answer");
  const ref = id.slice(id.indexOf(":") + 1);
  if (need.kind === "plan") {
    const a = readPlanAnswer(text);
    hub.resolvePlan(ref, a.approved, a.note, a.gate);
  } else if (need.kind === "land") {
    if (!LAND.includes(text.trim().toLowerCase())) throw new Error(`answer "land" to merge it, or dismiss it`);
    hub.landPlan(ref);
  } else {
    await hub.reply(ref, text);
  }
}
