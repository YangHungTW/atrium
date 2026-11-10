// The office hub: owns employees, tasks, queues, permissions and questions.
// The UI and the office MCP bridge only talk to this class; it alone talks to adapters.
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import type {
  AgentAdapter, AgentEvent, Decision, Employee, PendingPermission, Platform, Question, Task,
} from "../core/types.ts";
import { emitter } from "../adapters/jsonrpc.ts";
import { Store } from "./store.ts";
import { persona, PLATFORM_LABEL } from "./persona.ts";

export type HubEvent =
  | { type: "employee"; employee: Employee }
  | { type: "employee_removed"; id: string }
  | { type: "task"; task: Task }
  | { type: "permission"; permission: PendingPermission }
  | { type: "permission_resolved"; id: string; decision: Decision }
  | { type: "question"; question: Question }
  | { type: "agent"; employeeId: string; event: AgentEvent }
  | { type: "snapshot"; employees: Employee[]; tasks: Task[]; permissions: PendingPermission[]; questions: Question[] };

export interface HubOptions {
  store: Store;
  hubUrl: string;
  officeScript: string;
  createAdapter: (platform: Platform) => AgentAdapter;
  /** How many agent-to-agent messages one task may trigger before the user is asked. */
  maxRelaysPerTask?: number;
}

export class Hub {
  #opts: HubOptions;
  #events = emitter<HubEvent>();
  #employees = new Map<string, Employee>();
  #adapters = new Map<string, AgentAdapter>();
  #tasks = new Map<string, Task>();
  #permissions = new Map<string, PendingPermission>();
  #questions = new Map<string, Question>();
  #relayCount = new Map<string, number>();

  constructor(opts: HubOptions) {
    this.#opts = opts;
    for (const t of opts.store.listTasks()) this.#tasks.set(t.id, t);
  }

  on(listener: (e: HubEvent) => void) {
    return this.#events.on(listener);
  }

  snapshot(): Extract<HubEvent, { type: "snapshot" }> {
    return {
      type: "snapshot",
      employees: [...this.#employees.values()],
      tasks: [...this.#tasks.values()],
      permissions: [...this.#permissions.values()],
      questions: [...this.#questions.values()],
    };
  }

  /** Restart every employee persisted from a previous run. */
  async restore(): Promise<void> {
    for (const e of this.#opts.store.listEmployees()) await this.#spawn({ ...e, status: "starting" });
  }

  /** Stop every agent process without forgetting the employees (they restart on the next run). */
  async shutdown(): Promise<void> {
    await Promise.all([...this.#adapters.values()].map((a) => a.stop().catch(() => {})));
    this.#adapters.clear();
  }

  // ---- hire / fire ------------------------------------------------------

  async hire(input: { platform: Platform; cwd: string; model?: string; name?: string }): Promise<Employee> {
    if (!statSync(input.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`project path is not a directory: ${input.cwd}`);
    const id = randomUUID();
    const taken = new Set([...this.#employees.values()].map((e) => e.name));
    const p = persona(id, taken);
    const employee: Employee = {
      id, platform: input.platform, cwd: input.cwd, model: input.model,
      name: input.name?.trim() || p.name, gender: p.gender, seed: p.seed,
      status: "starting", createdAt: Date.now(),
    };
    this.#opts.store.saveEmployee(employee);
    await this.#spawn(employee);
    return employee;
  }

  async fire(id: string): Promise<void> {
    const adapter = this.#adapters.get(id);
    await adapter?.stop();
    this.#adapters.delete(id);
    this.#employees.delete(id);
    this.#opts.store.deleteEmployee(id);
    for (const t of this.#tasks.values())
      if (t.assigneeId === id && (t.status === "queued" || t.status === "running")) this.#updateTask(t, { status: "cancelled" });
    this.#events.emit({ type: "employee_removed", id });
  }

  async #spawn(employee: Employee): Promise<void> {
    const adapter = this.#opts.createAdapter(employee.platform);
    this.#employees.set(employee.id, employee);
    this.#adapters.set(employee.id, adapter);
    adapter.on((event) => this.#onAgentEvent(employee.id, event));
    this.#events.emit({ type: "employee", employee });
    try {
      await adapter.start({
        cwd: employee.cwd,
        model: employee.model,
        office: { script: this.#opts.officeScript, hubUrl: this.#opts.hubUrl, agentId: employee.id },
      });
    } catch (e: any) {
      this.#setStatus(employee.id, "error", e.message);
    }
  }

  // ---- commands ---------------------------------------------------------

  assign(input: { assigneeId: string; title: string; body?: string; createdBy?: string }): Task {
    const employee = this.#mustEmployee(input.assigneeId);
    const now = Date.now();
    const task: Task = {
      id: randomUUID(), title: input.title.trim(), body: (input.body ?? input.title).trim(),
      assigneeId: employee.id, status: "queued", createdBy: input.createdBy ?? "user",
      cwd: employee.cwd, createdAt: now, updatedAt: now,
    };
    this.#tasks.set(task.id, task);
    this.#opts.store.saveTask(task);
    this.#events.emit({ type: "task", task });
    this.#pump(employee.id);
    return task;
  }

  async say(employeeId: string, text: string): Promise<void> {
    this.#mustEmployee(employeeId);
    await this.#adapters.get(employeeId)!.prompt(text);
  }

  async interrupt(employeeId: string): Promise<void> {
    this.#mustEmployee(employeeId);
    await this.#adapters.get(employeeId)!.interrupt();
  }

  answer(permissionId: string, decision: Decision): void {
    const p = this.#permissions.get(permissionId);
    if (!p) throw new Error(`unknown permission ${permissionId}`);
    this.#permissions.delete(permissionId);
    this.#adapters.get(p.employeeId)?.answer(permissionId, decision);
    this.#events.emit({ type: "permission_resolved", id: permissionId, decision });
  }

  /** The user's reply to an ask_manager question is delivered as a follow-up instruction. */
  async reply(questionId: string, text: string): Promise<void> {
    const q = this.#questions.get(questionId);
    if (!q) throw new Error(`unknown question ${questionId}`);
    this.#questions.delete(questionId);
    await this.say(q.employeeId, `Answer from the manager to your question "${q.text}":\n${text}`);
  }

  // ---- office tools (called by agents through the MCP bridge) -----------

  listColleagues(selfId: string) {
    return [...this.#employees.values()]
      .filter((e) => e.id !== selfId)
      .map((e) => ({ name: e.name, platform: PLATFORM_LABEL[e.platform], status: e.status, project: e.cwd }));
  }

  sendMessage(fromId: string, toName: string, text: string): string {
    const from = this.#mustEmployee(fromId);
    const to = [...this.#employees.values()].find((e) => e.name.toLowerCase() === toName.toLowerCase());
    if (!to) return `No colleague named ${toName}.`;
    const taskId = from.currentTaskId ?? "none";
    const used = (this.#relayCount.get(taskId) ?? 0) + 1;
    this.#relayCount.set(taskId, used);
    if (used > (this.#opts.maxRelaysPerTask ?? 6)) {
      this.#ask(fromId, `I wanted to message ${to.name} ("${text.slice(0, 120)}") but the relay limit for this task is reached. Should I continue?`);
      return "Relay limit reached; the manager has been asked.";
    }
    this.assign({ assigneeId: to.id, title: `Message from ${from.name}`, body: `Message from your colleague ${from.name} (${PLATFORM_LABEL[from.platform]}):\n${text}`, createdBy: from.id });
    return `Delivered to ${to.name}.`;
  }

  reportDone(employeeId: string, summary: string): string {
    const e = this.#mustEmployee(employeeId);
    const task = e.currentTaskId ? this.#tasks.get(e.currentTaskId) : undefined;
    if (task) this.#updateTask(task, { status: "done", summary });
    return "Recorded. Finish your reply and stop.";
  }

  askManager(employeeId: string, question: string): string {
    this.#ask(employeeId, question);
    return "The manager has been asked; you will receive the answer as a new message. Finish your reply and stop.";
  }

  #ask(employeeId: string, text: string): void {
    const q: Question = { id: randomUUID(), employeeId, text, createdAt: Date.now() };
    this.#questions.set(q.id, q);
    this.#events.emit({ type: "question", question: q });
  }

  // ---- internals --------------------------------------------------------

  #pump(employeeId: string): void {
    const e = this.#employees.get(employeeId);
    if (!e || e.status !== "idle" || e.currentTaskId) return;
    const next = [...this.#tasks.values()].find((t) => t.assigneeId === employeeId && t.status === "queued");
    if (!next) return;
    e.currentTaskId = next.id;
    this.#updateTask(next, { status: "running" });
    this.#events.emit({ type: "employee", employee: e });
    void this.#adapters.get(employeeId)!.prompt(this.#composePrompt(e, next)).catch((err) => {
      this.#updateTask(next, { status: "failed", summary: err.message });
      e.currentTaskId = undefined;
      this.#setStatus(employeeId, "error", err.message);
    });
  }

  #composePrompt(e: Employee, t: Task): string {
    const colleagues = this.listColleagues(e.id).map((c) => `- ${c.name} (${c.platform}, ${c.status})`).join("\n") || "- (nobody else yet)";
    return [
      `You are ${e.name}, an engineer in the Openplan office, running on ${PLATFORM_LABEL[e.platform]}.`,
      `Colleagues:\n${colleagues}`,
      `Office tools (MCP server "office"): list_colleagues, send_message(to, text), report_done(summary), ask_manager(question).`,
      `Work in ${t.cwd}.`,
      ``,
      `# Task: ${t.title}`,
      t.body,
      ``,
      `When finished call report_done with a short summary. If you are blocked on a decision, call ask_manager and stop.`,
    ].join("\n");
  }

  #onAgentEvent(employeeId: string, event: AgentEvent): void {
    const e = this.#employees.get(employeeId);
    if (!e) return;
    this.#events.emit({ type: "agent", employeeId, event });
    if (event.type === "status") {
      this.#setStatus(employeeId, event.status);
      if (event.status === "idle") this.#pump(employeeId);
    } else if (event.type === "permission") {
      const p: PendingPermission = { id: event.requestId, employeeId, title: event.title, detail: event.detail, createdAt: Date.now() };
      this.#permissions.set(p.id, p);
      this.#events.emit({ type: "permission", permission: p });
    } else if (event.type === "done") {
      const task = e.currentTaskId ? this.#tasks.get(e.currentTaskId) : undefined;
      if (task && task.status === "running") this.#updateTask(task, { status: event.stopReason === "failed" || event.stopReason === "error" ? "failed" : "done" });
      e.currentTaskId = undefined;
    }
  }

  #setStatus(id: string, status: Employee["status"], detail?: string): void {
    const e = this.#employees.get(id);
    if (!e) return;
    e.status = status;
    this.#events.emit({ type: "employee", employee: e });
    if (detail) this.#events.emit({ type: "agent", employeeId: id, event: { type: "log", message: detail } });
  }

  #updateTask(task: Task, patch: Partial<Task>): void {
    Object.assign(task, patch, { updatedAt: Date.now() });
    this.#opts.store.saveTask(task);
    this.#events.emit({ type: "task", task });
  }

  #mustEmployee(id: string): Employee {
    const e = this.#employees.get(id);
    if (!e) throw new Error(`unknown employee ${id}`);
    return e;
  }
}
