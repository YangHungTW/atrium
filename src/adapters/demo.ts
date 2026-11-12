// Demo adapter: no vendor CLI, no tokens. Pretends to work on every prompt so the UI can be
// developed and screenshotted offline. Enabled with OPENPLAN_DEMO=1.
import { emitter } from "./jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, StartOptions } from "../core/types.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
      const title = /# Task: (.*)/.exec(text)?.[1] ?? text.slice(0, 60);
      this.#events.emit({ type: "status", status: "working" });
      this.#events.emit({ type: "text", text: `Looking at "${title}"…` });
      await sleep(1200);
      this.#events.emit({ type: "tool", name: "read", state: "completed", title: "README.md" });
      await sleep(800);

      const requestId = `demo-${Date.now()}`;
      this.#events.emit({ type: "status", status: "waiting" });
      this.#events.emit({ type: "permission", requestId, title: `Run: npm test`, detail: `Needed for "${title}"` });
      const decision = await new Promise<Decision>((resolve) => this.#pending.set(requestId, resolve));
      this.#events.emit({ type: "status", status: "working" });
      if (decision === "allow") {
        this.#events.emit({ type: "tool", name: "bash", state: "completed", title: "npm test" });
        await sleep(1000);
        this.#events.emit({ type: "text", text: `Done with "${title}".` });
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
