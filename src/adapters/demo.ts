// Demo adapter: no vendor CLI, no tokens. Pretends to work on every prompt so the UI can be
// developed and screenshotted offline. Enabled with OPENPLAN_DEMO=1.
import { emitter } from "./jsonrpc.ts";
import type { Account, AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../core/types.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let asked = Date.now(); // permission ids: two agents asking in the same millisecond must not share one

/** Made-up accounts in each vendor's style, one of them running low, so the lights can be looked at offline. */
export async function demoAccount(platform: Platform): Promise<Account> {
  const now = Date.now(), hour = 3_600_000;
  const base = { platform, state: "in" as const, checkedAt: now };
  if (platform === "claude") return { ...base, plan: "Claude Max", limits: [{ windowMins: 300, state: "ok", resetsAt: now + 2 * hour }] };
  if (platform === "codex") return { ...base, plan: "ChatGPT Plus", limits: [{ windowMins: 300, usedPercent: 37, state: "ok", resetsAt: now + 3 * hour }, { windowMins: 10080, usedPercent: 86, state: "warning", resetsAt: now + 60 * hour }] };
  return { ...base, limits: [] };
}

export class DemoAdapter implements AgentAdapter {
  platform: Platform;
  #events = emitter<AgentEvent>();
  #pending = new Map<string, (d: Decision) => void>();
  #stopped = false;
  #busy = false;
  #queue: string[] = [];

  constructor(platform: Platform) { this.platform = platform; }

  on(l: (e: AgentEvent) => void) { return this.#events.on(l); }

  async start(_opts: StartOptions): Promise<void> {
    this.#events.emit({ type: "status", status: "idle" });
  }

  async prompt(text: string): Promise<void> {
    this.#queue.push(text);
    if (!this.#busy) void this.#run();
  }

  async interrupt(): Promise<void> {
    this.#queue.length = 0;
    for (const resolve of this.#pending.values()) resolve("deny");
    this.#pending.clear();
  }

  answer(id: string, decision: Decision): void {
    this.#pending.get(id)?.(decision);
    this.#pending.delete(id);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    await this.interrupt();
    this.#events.emit({ type: "status", status: "offline" });
  }

  async #run(): Promise<void> {
    this.#busy = true;
    while (this.#queue.length && !this.#stopped) {
      const text = this.#queue.shift()!;
      // An instruction from the user gets an answer worth opening; everything else a one-liner.
      const instruction = /# Instruction from the user\n([\s\S]*)$/.exec(text)?.[1]?.trim();
      const title = /# Task: (.*)/.exec(text)?.[1] ?? (instruction ?? text).split("\n")[0].slice(0, 60);
      this.#events.emit({ type: "status", status: "working" });
      this.#events.emit({ type: "text", text: `Looking at "${title}"…` });
      await sleep(1200);
      this.#events.emit({ type: "tool", name: "read", state: "completed", title: "README.md" });
      await sleep(800);

      const requestId = `demo-${++asked}`;
      this.#events.emit({ type: "status", status: "waiting" });
      this.#events.emit({ type: "permission", requestId, title: `Run: npm test`, detail: `Needed for "${title}"` });
      const decision = await new Promise<Decision>((resolve) => this.#pending.set(requestId, resolve));
      this.#events.emit({ type: "status", status: "working" });
      if (decision === "allow") {
        this.#events.emit({ type: "tool", name: "bash", state: "completed", title: "npm test" });
        await sleep(1000);
        this.#events.emit({ type: "text", text: instruction
          ? `Here is where "${title}" stands.\n\n1. I read the README and the tests to see what is there.\n2. npm test passes.\n3. Nothing needed to change for this one.\n\nTell me if you want it taken further.`
          : `Done with "${title}".` });
      } else {
        this.#events.emit({ type: "text", text: "Permission denied; stopping here." });
      }
      // Made-up numbers in each vendor's style: Claude Code reports money, the others only tokens.
      this.#events.emit(this.platform === "claude"
        ? { type: "usage", inputTokens: 900, cachedInputTokens: 12000, outputTokens: 334, costUsd: 0.12, model: "demo-claude" }
        : { type: "usage", inputTokens: 4000, cachedInputTokens: 30000, outputTokens: 1500, model: this.platform === "codex" ? "gpt-6.1-sol" : "gemini-4-argon-medium" });
      this.#events.emit({ type: "done", stopReason: "end_turn" });
      this.#events.emit({ type: "status", status: "idle" });
    }
    this.#busy = false;
  }
}
