// The built-in engine: the hub's own plans as a flow. It decides what comes next (which items
// are assigned, when the gate runs, when the plan is done or stuck, what the manager is told),
// and asks the hub for everything else: the employees, the tasks, the store, running a gate's
// command, and every git and gh action. Nothing here pushes, merges or lands.
import type { Attachment, Employee, GateRun, Plan, PlanEvent, PlanItem, Task } from "../core/types.ts";
import type { Framework } from "../core/engine.ts";
import { PLATFORM_LABEL } from "../hub/persona.ts";

export const TERMINAL: ReadonlySet<PlanItem["status"]> = new Set(["done", "failed", "blocked", "cancelled"]);
export const FAILED: ReadonlySet<PlanItem["status"]> = new Set(["failed", "blocked", "cancelled"]);
/** The item id that stands for the plan's gate in retry_item. */
export const GATE_ID = "gate";
/** How many times a check's FAIL sends the work it checked back by itself before the manager hears. */
const MAX_CHECK_REWORKS = 1;
export const tail = (text: string, max = 3000): string => (text.length > max ? `…${text.slice(-max)}` : text) || "(no output)";

/** What the built-in engine is given by the hub (the framework) it runs in. */
export interface BuiltinHost extends Pick<Framework, "gate"> {
  /** How many items of one plan may be queued or running at once. */
  maxInFlight: number;
  employee(id: string): Employee | undefined;
  managerOf(officeId: string | undefined): Employee | undefined;
  byName(name: string, within?: { officeId?: string }): Employee | undefined;
  /** The files the user attached to a task. */
  attachmentsOf(taskId: string): Attachment[] | undefined;
  assign(input: { assigneeId: string; title: string; body: string; createdBy: string; planId?: string; itemId?: string; forTask: string | null; attachments?: Attachment[] }): Task;
  savePlan(plan: Plan): void;
  /** Every plan the hub holds: what an item uses outside its directory is one for all of them. */
  plans(): Plan[];
  remember(plan: Plan, what: PlanEvent["what"], item?: string, text?: string): void;
  /** New work on a plan whose pull request is open goes to that pull request (a git push: the hub's). */
  pushPr(plan: Plan): void;
  /** Cancel the plan's tasks still waiting in a queue, without scheduling on. */
  cancelQueued(plan: Plan): void;
}

export class BuiltinEngine {
  #host: BuiltinHost;
  /** Gate commands that are running, by plan id. */
  #gates = new Map<string, AbortController>();

  constructor(host: BuiltinHost) {
    this.#host = host;
  }

  /** The plans whose gate command is running now. */
  get gates(): string[] {
    return [...this.#gates.keys()];
  }

  /** Stop every gate; its plan stays "gating" and the gate starts over on the next run. */
  stopGates(): void {
    for (const ctl of this.#gates.values()) ctl.abort();
    this.#gates.clear();
  }

  // ---- the scheduling loop ----------------------------------------------
  // Persisted status is the authority: on approval and on every terminal
  // item, assign the items whose dependencies are done, up to the in-flight cap; a failed
  // item blocks its dependents; the manager hears once, when the whole plan is done or stuck.

  schedule(plan: Plan): void {
    this.#advance(plan);
    this.#wake(plan);
  }

  /**
   * What `item` names in `uses` and another item, of any plan, holds now: queued or running
   * (its command, when it has one, is run before it leaves "running").
   */
  #held(item: PlanItem): string[] {
    if (!item.uses?.length) return [];
    const taken = new Set(this.#host.plans().flatMap((p) => p.items).filter((i) => i !== item && (i.status === "queued" || i.status === "running")).flatMap((i) => i.uses ?? []));
    return item.uses.filter((u) => taken.has(u));
  }

  /** After `plan` moved: the other plans with an item that waited for something in use get their turn. */
  #waking = false;
  #wake(plan: Plan): void {
    if (this.#waking) return;
    this.#waking = true;
    try {
      for (const p of this.#host.plans()) if (p !== plan && p.status === "running" && p.items.some((i) => i.status === "planned" && i.waitsOn?.length)) this.#advance(p);
    } finally { this.#waking = false; }
  }

  #advance(plan: Plan): void {
    const byId = new Map(plan.items.map((i) => [i.id, i]));
    // Blocked says "something it rests on did not get done". Where that no longer holds (what blocked it was retried
    // and is done, or a plan was stored that way before retrying looked further than one step) it waits its turn
    // again, and a plan that stopped only for such items goes on.
    const free = (i: PlanItem) => i.status === "blocked" && !i.dependsOn.some((d) => FAILED.has(byId.get(d)!.status));
    if (plan.status === "blocked" && plan.gateRun?.status !== "failed" && plan.items.some(free)) plan.status = "running";
    if (plan.status !== "running") return;
    for (let again = true; again;) {
      again = false;
      for (const i of plan.items) if (free(i)) { i.status = "planned"; again = true; }
    }
    let changed = true;
    while (changed) {
      changed = false;
      const inFlight = plan.items.filter((i) => i.status === "queued" || i.status === "running").length;
      if (inFlight >= this.#host.maxInFlight) break;
      for (const item of plan.items) {
        if (item.status !== "planned") continue;
        const deps = item.dependsOn.map((d) => byId.get(d)!);
        if (deps.some((d) => FAILED.has(d.status))) { item.status = "blocked"; changed = true; continue; }
        if (!deps.every((d) => d.status === "done")) continue;
        // Two items cannot both have the port, the database, the simulator: it waits for whoever has it.
        const held = this.#held(item);
        if (held.length) { item.waitsOn = held; continue; }
        item.waitsOn = undefined;
        const to = this.#host.byName(item.to, plan);
        if (!to || to.role !== "worker") { item.status = "failed"; item.summary = `no worker named ${item.to}`; changed = true; continue; }
        plan.dirs ??= [];
        if (!plan.dirs.includes(to.cwd)) plan.dirs.push(to.cwd);
        const attachments = plan.attachments?.length ? plan.attachments : (plan.forTask ? this.#host.attachmentsOf(plan.forTask) : undefined);
        this.#host.assign({ assigneeId: to.id, title: item.title, body: itemBody(plan, item), createdBy: plan.proposedBy, planId: plan.id, itemId: item.id, forTask: plan.forTask ?? null, attachments });
        changed = true;
        break; // re-count in-flight
      }
    }
    if (!plan.items.every((i) => TERMINAL.has(i.status))) return this.#host.savePlan(plan);
    const allDone = plan.items.every((i) => i.status === "done");
    if (allDone && plan.gate) return this.startGate(plan);
    plan.status = allDone ? "done" : "blocked";
    if (!allDone) for (const i of plan.items) if (i.status === "failed") this.#host.remember(plan, i.kind === "check" ? "check_failed" : "item_failed", i.id, i.summary);
    if (allDone) this.#host.pushPr(plan);
    this.#host.savePlan(plan);
    this.reportPlan(plan);
  }

  // ---- the gate ---------------------------------------------------------
  // Every item being done only means every worker said so. With a gate the hub checks the
  // result itself: it runs the command the user approved with the plan, on the integrated
  // result, and only exit code 0 makes the plan done.

  startGate(plan: Plan): void {
    this.#gates.get(plan.id)?.abort();
    const ctl = new AbortController();
    this.#gates.set(plan.id, ctl);
    const run: GateRun = { status: "running", command: plan.gate!, startedAt: Date.now(), results: [] };
    Object.assign(plan, { status: "gating", gateRun: run });
    this.#host.savePlan(plan);
    void this.#runGate(plan, run, ctl.signal)
      .catch((err) => { run.results.push({ dir: "", exitCode: null, timedOut: false, output: `the office could not run the gate: ${err.message}` }); })
      .then(() => {
        if (this.#gates.get(plan.id) === ctl) this.#gates.delete(plan.id);
        if (ctl.signal.aborted || plan.gateRun !== run || plan.status !== "gating") return; // cancelled, superseded or shutting down
        const passed = run.results.length > 0 && run.results.every((r) => r.exitCode === 0);
        Object.assign(run, { status: passed ? "passed" : "failed", endedAt: Date.now() });
        if (!passed) this.#host.remember(plan, "gate_failed", undefined, `\`${run.command}\` failed on the whole result\n${tail(run.results.at(-1)?.output ?? "", 400)}`);
        plan.status = passed ? "done" : "blocked";
        if (passed) this.#host.pushPr(plan);
        this.#host.savePlan(plan);
        this.reportPlan(plan);
      });
  }

  /**
   * Run the gate once per project directory of the plan, in the order the plan reached them,
   * stopping at the first failure. Where and how one directory is run (a throwaway checkout of
   * the plan branch, in worktree mode) is the hub's.
   */
  async #runGate(plan: Plan, run: GateRun, signal: AbortSignal): Promise<void> {
    for (const dir of plan.dirs ?? []) {
      const { results } = await this.#host.gate({ project: plan.officeId ?? "main", id: plan.id }, run.command, [dir], { signal });
      if (signal.aborted) return;
      run.results.push(...results);
      if (results.at(-1)?.exitCode !== 0) return;
    }
  }

  /** Stop a running or stuck plan: planned and blocked items are cancelled, running ones finish. */
  cancelPlan(plan: Plan, by = "user"): void {
    this.#host.cancelQueued(plan);
    for (const i of plan.items) if (!TERMINAL.has(i.status) && i.status !== "running") i.status = "cancelled";
    this.#gates.get(plan.id)?.abort();
    this.#gates.delete(plan.id);
    if (plan.gateRun?.status === "running") Object.assign(plan.gateRun, { status: "cancelled", endedAt: Date.now() });
    plan.status = "cancelled";
    this.#host.savePlan(plan);
    this.#wake(plan);
    const m = this.#host.employee(plan.proposedBy);
    if (by === "user" && m) this.#host.assign({ assigneeId: m.id, title: `Plan "${plan.title}" cancelled`, createdBy: "hub", forTask: plan.forTask ?? null, body: `# Plan cancelled by the user\nPlan "${plan.title}" was stopped. Items still running will finish; nothing else from it will be assigned. Wait for the user's next instruction.` });
  }

  /** One message to the manager for the whole plan. */
  reportPlan(plan: Plan): void {
    const m = this.#host.employee(plan.proposedBy) ?? this.#host.managerOf(plan.officeId);
    if (!m) return;
    const lines = plan.items.map((i) => {
      const w = this.#host.byName(i.to, plan);
      const who = w ? `${w.name}, ${PLATFORM_LABEL[w.platform]}` : i.to;
      const needs = i.status === "blocked" ? i.dependsOn.filter((d) => FAILED.has(plan.items.find((x) => x.id === d)!.status)) : [];
      const why = needs.length ? ` (needs ${needs.join(", ")})` : "";
      return `- ${i.id} ${i.kind === "check" ? "[check] " : ""}"${i.title}" (${who}): ${i.status}${why}${i.summary ? ` — ${i.summary}` : ""}`;
    });
    const stuck = plan.status === "blocked";
    const gate = plan.gateRun, gateFailed = stuck && gate?.status === "failed";
    const gateLines = !gate || gate.status === "running" || gate.status === "cancelled" || !plan.items.every((i) => i.status === "done") ? [] : [
      ``,
      `# Gate ${gate.status}`,
      `The office itself ran \`${gate.command}\` on the ${plan.branch ? `integrated result (branch ${plan.branch})` : "result"}:`,
      ...gate.results.map((r) => `- ${r.dir ? `in ${r.dir}${r.commit ? ` at ${r.commit.slice(0, 8)}` : ""}: ` : ""}${r.timedOut ? "killed after the time limit" : r.exitCode === null ? "could not run" : `exit ${r.exitCode}`}`),
      ...(gate.results.length ? [] : [`- it could not run: the plan has no project directory`]),
      ...(gateFailed ? [`Output (last lines):`, tail(gate.results.at(-1)?.output ?? "")] : []),
    ];
    this.#host.assign({
      assigneeId: m.id, title: `Plan ${stuck ? "stuck" : "finished"}: ${plan.title}`, createdBy: "hub", forTask: plan.forTask ?? null,
      body: [
        `# Plan "${plan.title}" ${stuck ? "is stuck" : "finished"}`,
        `plan_id: ${plan.id}`,
        ``,
        ...lines,
        ...gateLines,
        ...(plan.branch ? [``, `The integrated result is on branch ${plan.branch} in ${plan.repos!.join(", ")}. It is not in the user's checkout (read it with git -C <repository> diff HEAD...${plan.branch}): ${stuck ? "nothing can be landed until the plan is done" : "the user lands it from the Atrium panel in the Herdr app"}.`] : []),
        ``,
        gateFailed
          ? `Every item was reported done, but the result does not pass the gate, so the plan is not done. Decide what to do: retry_item(plan_id, item_id, note) for the item whose work causes the failure, with a note saying what to fix (its worker continues from the integrated result, and the gate runs again once all items are done); retry_item(plan_id, "${GATE_ID}") only if the failure looks transient; cancel_plan(plan_id) and tell the user why; or ask_user if the gate command itself looks wrong, because only the user can change it.`
          : stuck
          ? `Decide what to do: assign_task a fix to a worker and, when its report comes back, retry_item(plan_id, item_id, note) for the failed item (its blocked dependents resume by themselves); or retry_item right away if the failure looks transient; or cancel_plan(plan_id) and tell the user why; or ask_user if the decision is theirs.`
          : `Tell the user in two or three sentences what was done and anything they should look at${plan.branch ? `, and that it waits on branch ${plan.branch} for them to land` : ""}.${gate?.status === "passed" ? "" : " No gate command ran for this plan, so the result rests on the workers' own reports: say that too."} Assign follow-up work only if something is clearly missing.`,
      ].join("\n"),
    });
  }

  /** Manager only (the hub checks who asks): re-run a failed item of a stuck plan with a fresh instruction. */
  retryItem(plan: Plan, itemId: string, note?: string): string {
    const gateFailed = plan.status === "blocked" && plan.gateRun?.status === "failed";
    if (itemId.trim() === GATE_ID) {
      if (!gateFailed) return `Plan "${plan.title}" has no failed gate to run again.`;
      this.startGate(plan);
      return `The gate is running again; you will hear once when it has passed or failed. End your turn now.`;
    }
    const item = plan.items.find((i) => i.id === itemId.trim());
    if (!item) return `Plan "${plan.title}" has no item ${itemId}. Items: ${plan.items.map((i) => i.id).join(", ")}.`;
    if (item.status === "done" && gateFailed) {
      // Reopen integrated work: the worker starts from the integrated result and the gate runs again afterwards.
      item.body += `\n\nThis item was reported done and integrated, but the office's gate (\`${plan.gateRun!.command}\`) then failed on the whole result. Everything the plan produced so far is in your working directory: fix the cause there, run the gate command yourself, then report_done.${note ? `\nNote from the manager: ${note}` : ""}\nGate output (last lines):\n${tail(plan.gateRun!.results.at(-1)?.output ?? "", 2000)}`;
      Object.assign(item, { status: "planned", taskId: undefined, summary: undefined, reworks: 0, verifyReworks: 0, checkReworks: 0, verifyRun: undefined });
      plan.status = "running";
      this.schedule(plan);
      return `Item ${item.id} is back in the plan; the gate runs again when it is done, and you will hear once when the plan finishes or gets stuck again. End your turn now.`;
    }
    if (item.status !== "failed" && item.status !== "blocked") return `Item ${item.id} is ${item.status}; only failed or blocked items can be retried${plan.gateRun?.status === "failed" ? "" : " (a done item only after the plan's gate failed)"}.`;
    if (item.status === "blocked") {
      const bad = item.dependsOn.filter((d) => FAILED.has(plan.items.find((x) => x.id === d)!.status));
      if (bad.length) return `Item ${item.id} is blocked by ${bad.join(", ")}; retry those first.`;
    }
    if (item.status === "failed" && item.summary) item.body += `\n\nA previous attempt failed: ${item.summary}${note ? `\nNote from the manager: ${note}` : ""}`;
    else if (note) item.body += `\n\nNote from the manager: ${note}`;
    Object.assign(item, { status: "planned", taskId: undefined, summary: undefined, reworks: 0, verifyReworks: 0, checkReworks: 0, verifyRun: undefined });
    // What it blocked gets another chance, however far down the line: what still rests on another failure is blocked again when the plan is looked at.
    const byId = new Map(plan.items.map((i) => [i.id, i]));
    const restsOn = (i: PlanItem, seen = new Set<string>()): boolean => i.dependsOn.some((d) => d === item.id || (!seen.has(d) && (seen.add(d), restsOn(byId.get(d)!, seen))));
    for (const d of plan.items) if (d.status === "blocked" && restsOn(d)) d.status = "planned";
    plan.status = "running";
    this.schedule(plan);
    return `Item ${item.id} is back in the plan; you will hear once when the plan finishes or gets stuck again. End your turn now.`;
  }

  /**
   * The user read an item's result and wants it changed: the item goes back to its worker
   * with the review as its instruction, on top of what is integrated. Every check that rests
   * on it runs again, and so does the gate: an old PASS says nothing about new work.
   */
  reviseItem(plan: Plan, itemId: string, note: string, by: "user" | "pr" = "user"): void {
    if (plan.landed?.at) throw new Error("this plan is already landed: ask the manager for a follow-up instead");
    if (plan.status !== "done" && plan.status !== "blocked") throw new Error(`the plan is ${plan.status}; an item can be sent back when the plan has stopped`);
    const item = plan.items.find((i) => i.id === itemId);
    if (!item) throw new Error(`the plan has no item ${itemId}`);
    if (item.kind !== "work") throw new Error("only work items can be sent back; a check runs again with the work it checks");
    if (item.status !== "done" && item.status !== "failed") throw new Error(`item ${item.id} is ${item.status}; only a done or failed item can be sent back`);
    if (!note.trim()) throw new Error("say what must change");
    const here = item.status === "done" ? " Your earlier work is integrated and is in your working directory: change it there." : "";
    item.body += by === "user"
      ? `\n\nThe user reviewed the result of this item and sent it back.${here} Do what the review says, nothing else, then report_done.\nThe user's review:\n${note.trim()}`
      : `\n\nThe plan's result was opened as a pull request, and what came back there has to be dealt with.${here} Fix what is listed, nothing else, then report_done; the office pushes the result itself (do not push).\n${note.trim()}`;
    this.#reopen(plan, item, by === "user" ? "the user's review" : "what came back on the pull request", { checkReworks: 0 });
    this.#host.remember(plan, by === "user" ? "sent_back" : "pr_failed", item.id, note.trim());
    // The gate's last result was about the work as it was.
    plan.gateRun = undefined;
    plan.status = "running";
    this.schedule(plan);
  }

  /**
   * A check said FAIL. The first time, the work it checked goes back by itself, with the
   * findings as its instruction, and the check runs again on the result: the manager is not
   * woken for what the author can put right. The work that goes back is the last work item the
   * check rests on (the one a pull request's findings go to as well); its worker has the whole
   * integrated result in hand. Returns that worker's name, or undefined when nothing went back
   * (the check already sent work back once, or rests on no finished work): the item then fails
   * as before and the manager decides.
   */
  checkFailed(plan: Plan, check: PlanItem, findings: string): string | undefined {
    if (plan.status !== "running" || check.kind !== "check" || (check.checkReworks ?? 0) >= MAX_CHECK_REWORKS) return undefined;
    const byId = new Map(plan.items.map((i) => [i.id, i]));
    const under = new Set<string>();
    const visit = (i: PlanItem): void => { for (const d of i.dependsOn) if (!under.has(d)) { under.add(d); visit(byId.get(d)!); } };
    visit(check);
    const item = plan.items.findLast((i) => under.has(i.id) && i.kind === "work" && i.status === "done");
    if (!item) return undefined;
    this.#host.remember(plan, "check_failed", check.id, findings);
    item.body += `\n\nThe check of this plan (item ${check.id}, by ${check.to}) said FAIL on the result. Your earlier work is integrated and is in your working directory: put right what the check found, nothing else, then report_done. The check runs again on what you leave.\nThe check's findings:\n${tail(findings, 3000)}`;
    check.checkReworks = (check.checkReworks ?? 0) + 1;
    check.body += `\n\nYou said FAIL, and item ${item.id} went back to ${item.to} with your findings. Check again, on the result as it is now.`;
    Object.assign(check, { status: "planned", taskId: undefined, summary: undefined });
    this.#reopen(plan, item, "a check that said FAIL", {}, check);
    this.schedule(plan);
    return item.to;
  }

  /**
   * A finished work item goes back to its worker (the caller has said why in its body): every
   * check that rests on it runs again when it is done, and what it blocked waits for it again.
   * `also` is reset with each of them; `told` is a check that has been told already.
   */
  #reopen(plan: Plan, item: PlanItem, why: string, also: Partial<PlanItem>, told?: PlanItem): void {
    const fresh = { status: "planned" as const, taskId: undefined, summary: undefined, reworks: 0, verifyReworks: 0, verifyRun: undefined, ...also };
    Object.assign(item, fresh);
    const byId = new Map(plan.items.map((i) => [i.id, i]));
    const restsOn = (i: PlanItem, seen = new Set<string>()): boolean => i.dependsOn.some((d) => d === item.id || (!seen.has(d) && (seen.add(d), restsOn(byId.get(d)!, seen))));
    for (const i of plan.items) {
      if (i === item || i === told || !restsOn(i)) continue;
      if (i.kind === "check" && i.status !== "running" && i.status !== "queued") {
        if (i.status === "done" || i.status === "failed") i.body += `\n\nItem ${item.id} was changed after ${why}. Check again, on the result as it is now.`;
        Object.assign(i, fresh);
      } else if (i.status === "blocked") i.status = "planned";
    }
  }
}

/** What a worker is told with a plan item: where it stands in the plan, what proves it done, and the item itself. */
export function itemBody(plan: Plan, item: PlanItem): string {
  const byId = new Map(plan.items.map((i) => [i.id, i]));
  const before = item.dependsOn.map((d) => byId.get(d)!).map((d) => `- ${d.id} "${d.title}" by ${d.to}: ${d.summary ?? "done"}`);
  // A check verifies the criteria of everything it (transitively) depends on, plus its own.
  const upstream = new Map<string, PlanItem>();
  const visit = (i: PlanItem): void => { for (const d of i.dependsOn.map((x) => byId.get(x)!)) if (!upstream.has(d.id)) { upstream.set(d.id, d); visit(d); } };
  visit(item);
  const criteria = item.kind === "check"
    ? [...plan.items.filter((i) => upstream.has(i.id)).flatMap((i) => (i.accept ?? []).map((a) => `- [${i.id}] ${a}`)), ...(item.accept ?? []).map((a) => `- ${a}`)]
    : (item.accept ?? []).map((a) => `- ${a}`);
  return [
    `Part of plan "${plan.title}" (item ${item.id}${item.kind === "check" ? ", a check" : ""}).`,
    before.length ? `Already done before you:\n${before.join("\n")}` : "",
    item.kind === "check" ? "Your job is to verify the work above, not to extend it: run what can be run, read the changes, and report_done with PASS or FAIL plus the concrete findings. If it fails, say exactly what is wrong; do not fix it unless the body below tells you to." : "",
    item.kind === "check" && criteria.length
      ? `Acceptance criteria to verify, one by one. For each, run the command or read the code that proves it and quote the evidence (the command, its exit code, the relevant output):\n${criteria.join("\n")}\nPASS only if every criterion holds. A criterion you could not verify is a FAIL, and so is a command that errors where the criterion expects it to succeed, however reasonable the error looks.`
      : "",
    item.kind === "work" && criteria.length
      ? `Acceptance criteria (the item is done only when every one holds; in report_done say for each how you verified it):\n${criteria.join("\n")}`
      : "",
    item.kind === "work" && item.verify
      ? `When your turn ends the office itself runs \`${item.verify}\` in your working directory, and the item is done only if it exits 0. Run it yourself before you report_done.`
      : "",
    item.kind === "work" && item.verifyRun?.status === "failed"
      ? `IMPORTANT: your earlier work on this item is still here, but the office ran that command on it and it ${item.verifyRun.timedOut ? "was killed after the time limit" : `exited ${item.verifyRun.exitCode}`}. Fix the cause (not the command), run it until it exits 0, then report_done. Its output (last lines):\n${tail(item.verifyRun.output, 2000)}`
      : "",
    item.uses?.length
      ? `For this item you have ${item.uses.join(", ")}: nobody else in the office uses ${item.uses.length > 1 ? "them" : "it"} until your turn ends. Use nothing of that kind that is not named here (another port, another database), and stop what you started on ${item.uses.length > 1 ? "them" : "it"} before you report_done.`
      : "",
    item.kind === "check" ? "Also check the change against the project's own rules: read what it has of CLAUDE.md, AGENTS.md, CONTRIBUTING.md and its lint or format configuration, run its lint command if it has one, and look at how the surrounding code is written. A change that breaks a stated rule, fails the lint or does not fit the code around it is a FAIL: name the rule and the place." : "",
    item.kind === "work" ? "Follow the project's own rules (CLAUDE.md, AGENTS.md, CONTRIBUTING.md, its lint and format configuration) and the style of the code around your change; the check reads the change against them." : "",
    item.kind === "check" ? `The verdict decides the item: call report_done with verdict "pass" or "fail" (or start the summary with PASS or FAIL). Without a PASS the check counts as failed: the first FAIL sends the work back to be put right and you check it again, after that the plan stops.` : "",
    "",
    item.body,
  ].filter((x) => x !== "").join("\n");
}
