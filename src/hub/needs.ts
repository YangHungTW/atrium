// What waits on the user, as a plain list any screen can show and answer: a plan to approve,
// a finished plan to land, a worker's question, an agent stuck at a question in its terminal.
// The Herdr app's Openplan mod reads it from the hub and posts the answers back. Nothing is
// kept here: the list is read off the hub.
import type { Hub } from "./hub.ts";
import type { Plan } from "../core/types.ts";

export interface Need {
  /** `plan:<id>`, `land:<id>`, `question:<id>` or `waiting:<employee id>:<since>`. */
  id: string;
  kind: "plan" | "land" | "question" | "waiting" | "stuck" | "pr" | "setup";
  /** One line for a list. */
  title: string;
  /** All of it, for the user to decide on. */
  text: string;
  /** Answers offered as buttons; any other text is an answer too (a reason, a gate, a reply). */
  options: string[];
  /** The office it comes from, by name. */
  office: string;
  /** Where on the hub the result can be read before answering (a finished plan's review page). */
  review?: string;
}

export function needs(hub: Hub, now = Date.now()): Need[] {
  const dismissed = hub.dismissed;
  const s = hub.snapshot();
  const out: Need[] = [];
  for (const p of s.plans) {
    if (p.status === "proposed") out.push({ id: `plan:${p.id}`, kind: "plan", title: `Approve plan: ${p.title}`, text: planCard(p, (to) => to), options: ["approve", "reject"], office: hub.officeName(p) });
    else if (p.pr?.state === "open") {
      // Out as a pull request: the user hears when it is ready to merge, or when the office cannot get it there.
      const ready = p.status === "done" && p.pr.mergeable === true && p.pr.review !== "changes_requested" && (p.pr.checks === "passing" || p.pr.checks === "none") && !p.pr.stuck;
      if (ready) out.push({ id: `pr:${p.id}:ready`, kind: "pr", title: `Merge pull request: ${p.title}`, text: prCard(p, true), options: ["merge"], review: `/review/${p.id}`, office: hub.officeName(p) });
      else if (p.pr.stuck) out.push({ id: `pr:${p.id}:stuck:${p.pr.fixes}`, kind: "pr", title: `Pull request needs you: ${p.title}`, text: prCard(p, false), options: [], review: `/review/${p.id}`, office: hub.officeName(p) });
    } else if (p.status === "done" && p.branch && p.repos?.length && !p.landed?.at) {
      const pr = !hub.cannotPr(p);
      out.push({ id: `land:${p.id}`, kind: "land", title: `Land plan: ${p.title}`, text: landCard(p, pr), options: pr ? ["land", "open pr"] : ["land"], review: `/review/${p.id}`, office: hub.officeName(p) });
    }
  }
  // A plan that stopped short: the manager was told, but whether it goes on is the user's to see too.
  for (const p of s.plans) {
    if (p.status !== "blocked") continue;
    const gate = p.gateRun?.status === "failed";
    out.push({ id: `stuck:${p.id}:${p.updatedAt}`, kind: "stuck", title: `Stuck: ${p.title}`, text: stuckCard(p), options: gate ? ["rerun gate", "cancel plan"] : ["cancel plan"], review: `/review/${p.id}`, office: hub.officeName(p) });
  }
  for (const q of s.questions) {
    if (q.forManager) continue; // the manager answers it
    const asker = s.employees.find((e) => e.id === q.employeeId);
    out.push({ id: `question:${q.id}`, kind: "question", title: `${asker?.name ?? "an agent"} asks`, text: q.text, options: [], office: hub.officeName(asker) });
  }
  // The hub cannot answer a question on an agent's screen; it can only say that someone is stuck there.
  for (const w of hub.waiting(now)) {
    const task = s.tasks.find((t) => t.id === w.employee.currentTaskId);
    out.push({
      id: `waiting:${w.employee.id}:${w.since}`, kind: "waiting", title: `${w.employee.name} waits in its terminal`,
      text: `${w.employee.name} has been waiting for an answer in its terminal for ${Math.max(1, Math.round((now - w.since) / 60_000))} min${task ? `, on "${task.title}"` : ""}. It is a question only you can answer there (a permission, a choice): open its tab and answer it. Nothing else of its work moves until then.`,
      options: [], office: hub.officeName(w.employee),
    });
  }
  // A manager whose office has no projects can hire nobody and plan nothing, and would not say so by itself.
  for (const o of hub.offices) {
    if (o.id === "main" || o.projects.length || !o.manager || o.standing) continue;
    out.push({
      id: `setup:${o.id}`, kind: "setup", title: `${o.name} has no projects`,
      text: `${o.manager} manages ${o.name}, but the office has no projects: a manager hires, assigns and plans only in its own office's projects, so nothing you tell ${o.manager} can be worked on. Give ${o.name} its projects (inside the office, "This office"), or close it and use the office that has them.`,
      options: [], office: o.name,
    });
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
    const t = text.trim().toLowerCase();
    if (t === "open pr" || t === "pr") hub.openPr(ref);
    else if (LAND.includes(t)) hub.landPlan(ref);
    else throw new Error(`answer "land" to merge it here, "open pr" to send it out as a pull request, or dismiss it`);
  } else if (need.kind === "pr") {
    if (text.trim().toLowerCase() !== "merge") throw new Error(`answer "merge" to merge the pull request, or deal with it on GitHub`);
    hub.mergePr(ref.split(":")[0]);
  } else if (need.kind === "stuck") {
    const planId = ref.slice(0, ref.lastIndexOf(":")), t = text.trim().toLowerCase();
    if (t === "rerun gate") hub.rerunGate(planId);
    else if (/^gate\s*[:：]/.test(t)) hub.rerunGate(planId, text.trim().replace(/^gate\s*[:：]\s*/i, ""));
    else if (t === "cancel plan" || t === "cancel") hub.cancelPlan(planId);
    else throw new Error(`answer "rerun gate" (or "gate: <command>" to run another), "cancel plan", or send an item back from the review page`);
  } else if (need.kind === "setup") {
    throw new Error("give the office its projects in its settings: there is nothing to answer here");
  } else if (need.kind === "waiting") {
    throw new Error("answer it in the agent's own terminal: the office does not type into a question there");
  } else {
    await hub.reply(ref, text);
  }
}

// ---- what a plan looks like to the user, and what their answer means ----------------------

/** A card is cut here: a screen shows it whole. */
const MAX_TEXT = 3900;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 20)}\n… (cut)` : s);

export const APPROVE = ["approve", "approved", "yes", "ok", "核准", "同意", "好"];
export const LAND = ["land", "yes", "ok", "好", "合併"];

/**
 * What the user's answer to a plan card means: approve (optionally with a new gate command
 * written as "gate: <command>", or "gate: none" to drop it) or reject with the text as reason.
 */
export function readPlanAnswer(text: string): { approved: boolean; gate?: string; note?: string } {
  const t = text.trim();
  const gate = /^gate\s*[:：]\s*([\s\S]*)$/i.exec(t);
  if (gate) {
    const cmd = gate[1].trim();
    return { approved: true, gate: /^(none|無|不要)$/i.test(cmd) ? "" : cmd };
  }
  if (APPROVE.includes(t.toLowerCase())) return { approved: true };
  return { approved: false, note: t.replace(/^(reject|rejected|退回|no)\s*[:：,，]?\s*/i, "") || undefined };
}

export function planCard(plan: Plan, names: (to: string) => string): string {
  const items = plan.items.map((i) => {
    const deps = i.dependsOn.length ? ` (after ${i.dependsOn.join(", ")})` : "";
    const accept = [...(i.accept ?? []).map((a) => `    ✓ ${a}`), ...(i.verify ? [`    $ ${i.verify}`] : [])].join("\n");
    return `• ${i.id}${i.kind === "check" ? " [check]" : ""} → ${names(i.to)}: ${i.title}${deps}${accept ? `\n${accept}` : ""}`;
  });
  return clip([
    `Openplan: approve plan "${plan.title}"?`,
    ``,
    ...items,
    ``,
    ...(plan.items.some((i) => i.verify) ? [`Lines with $ are commands the office runs itself on that item's result, with your permissions: an item is done only if its command exits 0.`] : []),
    plan.gate ? `Gate (the office runs it on the whole result, with your permissions): ${plan.gate}` : `No gate command: the result rests on the workers' own reports${plan.items.some((i) => i.verify) ? " and the commands above" : ""}.`,
    ``,
    `Answer "approve", or "gate: <command>" to approve with another gate ("gate: none" for none), or anything else to send it back with that as the reason.`,
  ].join("\n"));
}

export function stuckCard(plan: Plan): string {
  const failed = plan.items.filter((i) => i.status === "failed");
  const gate = plan.gateRun?.status === "failed" ? plan.gateRun : undefined;
  return clip([
    `Openplan: plan "${plan.title}" is stuck and nothing of it can be landed.`,
    ...failed.map((i) => `• ${i.id} (${i.to}) failed: ${(i.summary ?? "no reason given").split("\n")[0].slice(0, 240)}`),
    ...(gate ? [`• The gate \`${gate.command}\` failed: ${(gate.results.at(-1)?.output ?? "").trim().split("\n").slice(-3).join(" / ").slice(0, 300) || "no output"}`] : []),
    ``,
    `The manager has been told and may already be on it. Review shows what was done and why it failed; from there an item can be sent back with your comments.`,
    gate ? `Answer "rerun gate" (or "gate: <command>" to run another one), or "cancel plan".` : `Answer "cancel plan" to stop it, or dismiss this and leave it to the manager.`,
  ].join("\n"));
}

export function prCard(plan: Plan, ready: boolean): string {
  const pr = plan.pr!;
  return clip(ready ? [
    `Openplan: the pull request for "${plan.title}" is ready.`,
    pr.url,
    `Checks: ${pr.checks === "none" ? "none are set up" : "passing"}. Review: ${pr.review === "approved" ? "approved" : "nobody objected"}. It merges cleanly.${pr.fixes ? ` The office fixed it ${pr.fixes} time(s) on the way.` : ""}`,
    `Answer "merge" to merge it on GitHub, or merge it there yourself.`,
  ].join("\n") : [
    `Openplan: the pull request for "${plan.title}" is not getting there by itself.`,
    pr.url,
    pr.stuck!,
    `Checks: ${pr.checks}. Review: ${pr.review.replace("_", " ")}. ${pr.mergeable === false ? "It conflicts with its base." : ""}`,
    `Look at it on GitHub, or send an item back from the review page with what to do.`,
  ].join("\n"));
}

export function landCard(plan: Plan, pr = false): string {
  return clip([
    `Openplan: plan "${plan.title}" is done${plan.gateRun?.status === "passed" ? " and passed its gate" : ""}.`,
    `Its work is on branch ${plan.branch} in ${plan.repos?.join(", ")}, not yet in your checkout.`,
    `Review shows what each item changed beside the proof for it; from there an item can be sent back with your comments.`,
    `Answer "land" to merge it into the checkout now${pr ? `, "open pr" to push the branch and open a pull request instead (the office then follows it through checks and review)` : ""}, or dismiss this to leave it on the branch.`,
  ].join("\n"));
}
