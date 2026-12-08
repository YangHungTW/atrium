// The built-in engine: the hub's own plans as a flow. It decides what comes next (which items
// are assigned, when the gate runs, when the plan is done or stuck, what the manager is told),
// and asks the hub for everything else: the employees, the tasks, the store, running a gate's
// command, and every git and gh action. Nothing here pushes, merges or lands.
import type { Attachment, Employee, GateRun, Plan, PlanEvent, PlanItem, Task } from "../core/types.ts";
import { STAGE_KINDS, type Engine, type EngineInfo, type Framework } from "../core/engine.ts";
import { PLATFORM_LABEL } from "../hub/persona.ts";

export const TERMINAL: ReadonlySet<PlanItem["status"]> = new Set(["done", "failed", "blocked", "cancelled"]);
export const FAILED: ReadonlySet<PlanItem["status"]> = new Set(["failed", "blocked", "cancelled"]);
/** The item id that stands for the plan's gate in retry_item. */
export const GATE_ID = "gate";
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
  remember(plan: Plan, what: PlanEvent["what"], item?: string, text?: string): void;
  /** New work on a plan whose pull request is open goes to that pull request (a git push: the hub's). */
  pushPr(plan: Plan): void;
}

/** A method of the engine interface the built-in engine has no use for (yet). */
export class Unsupported extends Error {
  constructor(what: string) { super(`the built-in engine does not support ${what}`); }
}

export class BuiltinEngine implements Engine {
  #host: BuiltinHost;
  /** Gate commands that are running, by plan id. */
  #gates = new Map<string, AbortController>();

  constructor(host: BuiltinHost) {
    this.#host = host;
  }

  // ---- the engine interface ------------------------------------------------
  // The hub calls the flow below directly; of the interface only `info` means anything yet.

  async info(): Promise<EngineInfo> {
    return { protocol: 1, engine: "builtin", version: "1", commit: null, protocols: [1], capabilities: [], stageKinds: [...STAGE_KINDS] };
  }
  async status(): Promise<never> { throw new Unsupported("status"); }
  async board(): Promise<never> { throw new Unsupported("board"); }
  async get(): Promise<never> { throw new Unsupported("get"); }
  async *events(): AsyncIterable<never> { throw new Unsupported("events"); }
  async dispatch(): Promise<never> { throw new Unsupported("dispatch"); }
  async decide(): Promise<never> { throw new Unsupported("decide"); }
  async answer(): Promise<never> { throw new Unsupported("answer"); }
  async report(): Promise<never> { throw new Unsupported("report"); }

  /** The plans whose gate command is running now. */
  get gates(): string[] {
    return [...this.#gates.keys()];
  }

  /** Stop a plan's gate, if it is running. */
  stopGate(planId: string): void {
    this.#gates.get(planId)?.abort();
    this.#gates.delete(planId);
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
    if (plan.status !== "running") return;
    const byId = new Map(plan.items.map((i) => [i.id, i]));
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

  /** One message to the manager for the whole plan. */
  reportPlan(plan: Plan): void {
    const m = this.#host.employee(plan.proposedBy) ?? this.#host.managerOf(plan.officeId);
    if (!m) return;
    const lines = plan.items.map((i) => {
      const w = this.#host.byName(i.to, plan);
      const who = w ? `${w.name}, ${PLATFORM_LABEL[w.platform]}` : i.to;
      const why = i.status === "blocked" ? ` (needs ${i.dependsOn.filter((d) => FAILED.has(plan.items.find((x) => x.id === d)!.status)).join(", ")})` : "";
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
    item.kind === "check" ? "Also check the change against the project's own rules: read what it has of CLAUDE.md, AGENTS.md, CONTRIBUTING.md and its lint or format configuration, run its lint command if it has one, and look at how the surrounding code is written. A change that breaks a stated rule, fails the lint or does not fit the code around it is a FAIL: name the rule and the place." : "",
    item.kind === "work" ? "Follow the project's own rules (CLAUDE.md, AGENTS.md, CONTRIBUTING.md, its lint and format configuration) and the style of the code around your change; the check reads the change against them." : "",
    item.kind === "check" ? `The verdict decides the item: call report_done with verdict "pass" or "fail" (or start the summary with PASS or FAIL). Without a PASS the check counts as failed and the plan stops.` : "",
    "",
    item.body,
  ].filter((x) => x !== "").join("\n");
}
