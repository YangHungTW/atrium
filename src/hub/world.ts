// Herdr World is where the user meets the office: what needs the user (a plan to approve, a
// finished plan to land, a question) becomes a card at World's reception, and the answer
// comes back to the hub. World also shows what each worker is on (its desk label) and keeps
// a durable result for every finished plan item.
//
// The hub talks to World only through the `herdr-world` agent CLI. World trusts a caller by
// the Herdr pane it runs in, and it can check that only on Linux: elsewhere the hub is an
// "unverified" caller, which may ask and read answers but not use cause keys or withdraw a
// card. So the hub keeps its open cards itself (in `file`) and never relies on withdrawing.
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import type { Employee, Plan, Question, Task } from "../core/types.ts";
import type { Hub, HubEvent } from "./hub.ts";

/** Runs one `herdr-world` command and returns its JSON `result`. */
export type WorldCli = (args: string[]) => Promise<any>;

/** `session`: the Herdr session the agents run in, for the commands that talk to Herdr itself. */
export function worldCli(bin = "herdr-world", session?: string): WorldCli {
  return (args) =>
    new Promise((resolve, reject) => {
      // task-summary and stamp write through Herdr and print no JSON; the others answer in JSON.
      const viaHerdr = args[0] === "task-summary" || args[0] === "stamp";
      const full = viaHerdr ? [...args, ...(session ? ["--session", session] : [])] : [...args, "--json"];
      execFile(bin, full, { timeout: 30_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
        if (viaHerdr) return err ? reject(new Error((stderr || err.message).trim().slice(0, 300))) : resolve(stdout.trim());
        let out: any;
        try { out = JSON.parse(stdout); } catch {}
        if (out?.ok) return resolve(out.result);
        reject(new Error(out?.error ?? (stderr || err?.message || "herdr-world failed").trim().slice(0, 300)));
      });
    });
}

/** A card the hub has open at World's reception, and what its answer is for. */
interface Card {
  id: string;
  key: string;
  kind: "plan" | "land" | "question";
  /** The plan or question id. */
  ref: string;
}

/** World caps a question at 4000 characters. */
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
    const accept = (i.accept ?? []).map((a) => `    ✓ ${a}`).join("\n");
    return `• ${i.id}${i.kind === "check" ? " [check]" : ""} → ${names(i.to)}: ${i.title}${deps}${accept ? `\n${accept}` : ""}`;
  });
  return clip([
    `Openplan: approve plan "${plan.title}"?`,
    ``,
    ...items,
    ``,
    plan.gate ? `Gate (the office runs it on the result, with your permissions): ${plan.gate}` : `No gate command: the result rests on the workers' own reports.`,
    ``,
    `Answer "approve", or "gate: <command>" to approve with another gate ("gate: none" for none), or anything else to send it back with that as the reason.`,
  ].join("\n"));
}

export function landCard(plan: Plan): string {
  return clip([
    `Openplan: plan "${plan.title}" is done${plan.gateRun?.status === "passed" ? " and passed its gate" : ""}.`,
    `Its work is on branch ${plan.branch} in ${plan.repos?.join(", ")}, not yet in your checkout.`,
    `Answer "land" to merge it into the checkout now, or dismiss this to leave it on the branch.`,
  ].join("\n"));
}

export interface WorldBridgeOptions {
  cli?: WorldCli;
  /** The Herdr session of the agents (for desk labels), when not the default one. */
  session?: string;
  /** How often open cards are read for answers (default 4000 ms). */
  pollMs?: number;
  /** The Herdr pane of an employee, to label its desk; absent: no desk labels. */
  paneOf?: (e: Employee) => Promise<string | undefined>;
  /** Where the open cards are kept across restarts; absent: they are forgotten (and asked again). */
  file?: string;
  /** For the user to see what went wrong with World. */
  log?: (message: string) => void;
}

export class WorldBridge {
  #hub: Hub;
  #opts: WorldBridgeOptions;
  #cli: WorldCli;
  #cards = new Map<string, Card>();
  #asking = new Set<string>();
  /** Cards the user dismissed: not asked again while the hub runs. */
  #dismissed = new Set<string>();
  #timer?: NodeJS.Timeout;
  #polling = false;
  #off?: () => void;

  constructor(hub: Hub, opts: WorldBridgeOptions = {}) {
    this.#hub = hub;
    this.#opts = opts;
    this.#cli = opts.cli ?? worldCli("herdr-world", opts.session);
  }

  /** Cards for what already waits on the user, then for everything that comes up. */
  start(): void {
    try {
      for (const c of JSON.parse(readFileSync(this.#opts.file ?? "", "utf8")) as Card[]) this.#cards.set(c.key, c);
    } catch {}
    this.#off = this.#hub.on((e) => void this.#onEvent(e).catch((err) => this.#log(err)));
    const s = this.#hub.snapshot();
    for (const plan of s.plans) void this.#onEvent({ type: "plan", plan }).catch((err) => this.#log(err));
    for (const question of s.questions) void this.#onEvent({ type: "question", question }).catch((err) => this.#log(err));
    this.#timer = setInterval(() => void this.poll(), this.#opts.pollMs ?? 4000);
  }

  stop(): void {
    this.#off?.();
    clearInterval(this.#timer);
  }

  get cards(): Card[] { return [...this.#cards.values()]; }

  #log(err: unknown): void {
    this.#opts.log?.(`World: ${err instanceof Error ? err.message : String(err)}`);
  }

  async #onEvent(e: HubEvent): Promise<void> {
    if (e.type === "plan") {
      const p = e.plan;
      if (p.status === "proposed") await this.#ask("plan", p.id, `plan:${p.id}`, planCard(p, (to) => to), ["approve", "reject"]);
      else if (p.status === "done" && p.branch && p.repos?.length && !p.landed?.at) await this.#ask("land", p.id, `land:${p.id}`, landCard(p), ["land"]);
      if (p.status !== "proposed") await this.#close(`plan:${p.id}`);
      if (p.landed?.at || p.status === "cancelled") await this.#close(`land:${p.id}`);
    } else if (e.type === "plan_removed") {
      await this.#close(`plan:${e.id}`);
    } else if (e.type === "question") {
      const q: Question = e.question;
      if (q.forManager) return; // the manager answers it
      const who = this.#hub.snapshot().employees.find((x) => x.id === q.employeeId)?.name ?? "an agent";
      await this.#ask("question", q.id, `question:${q.id}`, clip(`${who} asks: ${q.text}`));
    } else if (e.type === "question_resolved") {
      await this.#close(`question:${e.id}`);
    } else if (e.type === "task") {
      await this.#onTask(e.task);
    }
  }

  /** The worker's desk says what it is on; a finished plan item leaves a result in World. */
  async #onTask(t: Task): Promise<void> {
    const e = this.#hub.snapshot().employees.find((x) => x.id === t.assigneeId);
    const pane = e && t.status === "running" ? await this.#opts.paneOf?.(e).catch(() => undefined) : undefined;
    if (pane && t.status === "running") await this.#cli(["task-summary", t.title.slice(0, 78), "--pane", pane]).catch((err) => this.#log(err));
    if (!t.planId || !t.itemId || !["done", "failed"].includes(t.status)) return;
    const plan = this.#hub.snapshot().plans.find((p) => p.id === t.planId);
    const status = t.status === "done" ? "done" : "failed";
    const summary = `${e?.name ?? "?"} on "${t.title}" in plan "${plan?.title ?? t.planId}": ${t.summary ?? status}`.slice(0, 3900);
    await this.#cli(["result", "--task", `plan-${t.planId.slice(0, 8)}/${t.itemId}`.slice(0, 120), summary, "--status", status]).catch((err) => this.#log(err));
  }

  async #ask(kind: Card["kind"], ref: string, key: string, text: string, options?: string[]): Promise<void> {
    if (this.#cards.has(key) || this.#asking.has(key) || this.#dismissed.has(key)) return;
    this.#asking.add(key);
    try {
      const r = await this.#cli(["ask", text, "--owner-only", ...(options?.length ? ["--options", options.join(",")] : [])]);
      const id = r?.id ?? r?.ask?.id;
      if (id) { this.#cards.set(key, { id, key, kind, ref }); this.#save(); }
    } finally {
      this.#asking.delete(key);
    }
  }

  async #close(key: string): Promise<void> {
    const card = this.#cards.get(key);
    if (!card) return;
    this.#cards.delete(key);
    this.#save();
    // Refused for an unverified caller (macOS): the card then stays at reception until dismissed.
    await this.#cli(["ask", "withdraw", card.id]).catch(() => {});
  }

  #save(): void {
    if (!this.#opts.file) return;
    try { writeFileSync(this.#opts.file, JSON.stringify([...this.#cards.values()])); } catch (err) { this.#log(err); }
  }

  /** Read every open card once; act on the answered ones. */
  async poll(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      for (const card of [...this.#cards.values()]) {
        const ask = await this.#cli(["ask", "get", card.id]).catch((err) => { this.#log(err); return undefined; });
        if (!ask) continue;
        if (ask.withdrawn || ask.dismissed) {
          this.#cards.delete(card.key);
          this.#save();
          if (ask.dismissed) this.#dismissed.add(card.key);
          continue;
        }
        if (!ask.answer?.text) continue;
        this.#cards.delete(card.key);
        this.#save();
        await this.#answer(card, String(ask.answer.text)).catch((err) => this.#log(err));
      }
    } finally {
      this.#polling = false;
    }
  }

  async #answer(card: Card, text: string): Promise<void> {
    if (card.kind === "plan") {
      const a = readPlanAnswer(text);
      this.#hub.resolvePlan(card.ref, a.approved, a.note, a.gate);
    } else if (card.kind === "land") {
      if (LAND.includes(text.trim().toLowerCase())) this.#hub.landPlan(card.ref);
    } else {
      await this.#hub.reply(card.ref, text);
    }
  }
}
