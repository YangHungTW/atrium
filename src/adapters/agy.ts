// agy (Antigravity CLI) adapter: drives `agy acp`, the Agent Client Protocol over stdio.
// Verified against agy 1.5.3. ACP has no mid-turn steering, so follow-up
// instructions are queued until the current turn ends.
import type { AgentAdapter, AgentEvent, Decision, StartOptions } from "../core/types.ts";
import { JsonRpcProcess, emitter } from "./jsonrpc.ts";

export class AgyAdapter implements AgentAdapter {
  readonly platform = "agy" as const;
  #events = emitter<AgentEvent>();
  #rpc?: JsonRpcProcess;
  #sessionId?: string;
  #busy = false;
  #model?: string;
  #queue: string[] = [];
  #pendingAnswers = new Map<string, (decision: Decision) => void>();
  /** The message being streamed: ACP sends it in chunks, the office wants whole messages. */
  #saying = "";

  on(listener: (e: AgentEvent) => void) {
    return this.#events.on(listener);
  }

  async start(opts: StartOptions): Promise<void> {
    this.#events.emit({ type: "status", status: "starting" });
    this.#rpc = new JsonRpcProcess("agy", ["acp"], opts.cwd, process.env, {
      header: true,
      onNotification: (m, p) => this.#onNotification(m, p),
      onRequest: (m, p, reply, fail) => this.#onRequest(m, p, reply, fail),
      onExit: () => this.#events.emit({ type: "status", status: "offline" }),
    });
    await this.#rpc.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "openplan", version: "0.0.1" },
    });
    const session = await this.#rpc.request("session/new", {
      cwd: opts.cwd,
      mcpServers: [
        {
          name: "office",
          command: process.execPath,
          args: [opts.office.script],
          env: [
            { name: "OPENPLAN_HUB_URL", value: opts.office.hubUrl },
            { name: "OPENPLAN_AGENT_ID", value: opts.office.agentId },
            { name: "OPENPLAN_ROLE", value: opts.office.role },
          ],
        },
      ],
    });
    this.#sessionId = session.sessionId;
    if (opts.readOnly) await this.#rpc.request("session/set_mode", { sessionId: this.#sessionId, modeId: "plan" }).catch(() => {});
    this.#model = session.models?.currentModelId;
    if (opts.model) await this.#rpc.request("session/set_model", { sessionId: this.#sessionId, modelId: opts.model }).then(() => { this.#model = opts.model; }).catch(() => {});
    this.#events.emit({ type: "status", status: "idle", detail: this.#model });
  }

  async prompt(text: string): Promise<void> {
    if (!this.#rpc || !this.#sessionId) throw new Error("agy: not started");
    if (this.#busy) {
      this.#queue.push(text);
      return;
    }
    this.#busy = true;
    this.#events.emit({ type: "status", status: "working" });
    this.#rpc
      .request("session/prompt", { sessionId: this.#sessionId, prompt: [{ type: "text", text }] })
      .then((res) => {
        if (res.usage) this.#events.emit(agyUsage(res.usage, this.#model));
        this.#finishTurn(res.stopReason ?? "end_turn");
      })
      .catch((e) => {
        this.#events.emit({ type: "log", message: e.message });
        this.#finishTurn("error");
      });
  }

  async interrupt(): Promise<void> {
    if (!this.#rpc || !this.#sessionId || !this.#busy) return;
    this.#rpc.notify("session/cancel", { sessionId: this.#sessionId });
  }

  answer(requestId: string, decision: Decision): void {
    const fn = this.#pendingAnswers.get(requestId);
    if (!fn) return;
    this.#pendingAnswers.delete(requestId);
    fn(decision);
    if (this.#pendingAnswers.size === 0 && this.#busy) this.#events.emit({ type: "status", status: "working" });
  }

  async stop(): Promise<void> {
    this.#rpc?.kill();
  }

  /** The message so far is complete: something else follows it (a tool call, a permission request, the end of the turn). */
  #said(): void {
    const text = this.#saying;
    this.#saying = "";
    if (text.trim()) this.#events.emit({ type: "text", text });
  }

  #finishTurn(stopReason: string): void {
    this.#said();
    this.#busy = false;
    this.#events.emit({ type: "done", stopReason });
    this.#events.emit({ type: "status", status: stopReason === "error" ? "error" : "idle" });
    const next = this.#queue.shift();
    if (next) void this.prompt(next);
  }

  #onNotification(method: string, p: any): void {
    if (method !== "session/update") return;
    const u = p.update ?? {};
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        if (u.content?.type === "text") this.#saying += u.content.text;
        break;
      case "tool_call":
        this.#said();
        this.#events.emit({ type: "tool", name: u.name ?? u.kind, title: u.title, state: "started" });
        break;
      case "tool_call_update":
        if (u.status === "completed" || u.status === "failed")
          this.#events.emit({ type: "tool", name: u.name ?? u.kind, title: u.title, state: u.status });
        break;
    }
  }

  #onRequest(method: string, p: any, reply: (r: any) => void, fail: (m: string) => void): void {
    if (method !== "session/request_permission") {
      fail(`unsupported: ${method}`);
      return;
    }
    const options: any[] = p.options ?? [];
    const pick = (kind: string) => options.find((o) => o.kind === kind) ?? options.find((o) => o.kind?.startsWith(kind.split("_")[0]));
    const id = `agy-${p.toolCall?.toolCallId ?? Date.now()}`;
    this.#pendingAnswers.set(id, (d) => {
      const opt = d === "allow" ? pick("allow_once") : pick("reject_once");
      reply({ outcome: { outcome: "selected", optionId: opt?.optionId ?? options[0]?.optionId } });
    });
    this.#said();
    this.#events.emit({ type: "status", status: "waiting" });
    this.#events.emit({ type: "permission", requestId: id, title: p.toolCall?.title ?? p.toolCall?.name ?? "permission", detail: p.toolCall?.kind });
  }
}

/**
 * The `usage` of a session/prompt result is that turn's alone (checked on agy 1.5.3):
 * `inputTokens` already leaves out `cachedReadTokens`, and `outputTokens` includes
 * `thoughtTokens`.
 */
export function agyUsage(u: any, model?: string): Extract<AgentEvent, { type: "usage" }> {
  return {
    type: "usage",
    inputTokens: (u.inputTokens ?? 0) + (u.cachedWriteTokens ?? 0),
    cachedInputTokens: u.cachedReadTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    model,
  };
}
