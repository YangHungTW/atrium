// Codex adapter: drives `codex app-server` (native JSON-RPC over stdio).
// Verified against codex-cli 0.167.0. The app server is marked experimental
// upstream, so regenerate the schema (`codex app-server generate-json-schema`)
// when something stops matching.
import type { AgentAdapter, AgentEvent, Decision, Limit, StartOptions } from "../core/types.ts";
import { JsonRpcProcess, emitter } from "./jsonrpc.ts";

export class CodexAdapter implements AgentAdapter {
  readonly platform = "codex" as const;
  #events = emitter<AgentEvent>();
  #rpc?: JsonRpcProcess;
  #threadId?: string;
  #turnId?: string;
  #model?: string;
  /** The thread's token totals as of the last usage notification. */
  #seen?: CodexTotals;
  #pendingAnswers = new Map<string, (decision: Decision) => void>();

  on(listener: (e: AgentEvent) => void) {
    return this.#events.on(listener);
  }

  async start(opts: StartOptions): Promise<void> {
    this.#events.emit({ type: "status", status: "starting" });
    this.#rpc = new JsonRpcProcess("codex", ["app-server"], opts.cwd, process.env, {
      header: false,
      onNotification: (m, p) => this.#onNotification(m, p),
      onRequest: (m, p, reply, fail) => this.#onRequest(m, p, reply, fail),
      onStderr: (line) => {
        if (/ERROR/.test(line)) this.#events.emit({ type: "log", message: line.slice(0, 300) });
      },
      onExit: () => this.#events.emit({ type: "status", status: "offline" }),
    });
    await this.#rpc.request("initialize", { clientInfo: { name: "openplan", version: "0.0.1" } });
    this.#rpc.notify("initialized");
    const started = await this.#rpc.request("thread/start", {
      cwd: opts.cwd,
      model: opts.model,
      approvalPolicy: "untrusted",
      sandbox: opts.readOnly ? "read-only" : "workspace-write",
      config: {
        mcp_servers: {
          office: {
            command: process.execPath,
            args: [opts.office.script],
            env: { OPENPLAN_HUB_URL: opts.office.hubUrl, OPENPLAN_AGENT_ID: opts.office.agentId, OPENPLAN_ROLE: opts.office.role },
          },
        },
      },
    });
    this.#threadId = started.thread.id;
    this.#model = started.model;
    this.#seen = undefined;
    this.#events.emit({ type: "status", status: "idle", detail: started.model });
  }

  async prompt(text: string): Promise<void> {
    if (!this.#rpc || !this.#threadId) throw new Error("codex: not started");
    if (this.#turnId) {
      // A turn is running: steer it instead of waiting.
      await this.#rpc.request("turn/steer", {
        threadId: this.#threadId,
        expectedTurnId: this.#turnId,
        input: [{ type: "text", text }],
      });
      return;
    }
    const turn = await this.#rpc.request("turn/start", { threadId: this.#threadId, input: [{ type: "text", text }] });
    this.#turnId = turn.turn.id;
    this.#events.emit({ type: "status", status: "working" });
  }

  async interrupt(): Promise<void> {
    if (!this.#rpc || !this.#threadId || !this.#turnId) return;
    await this.#rpc.request("turn/interrupt", { threadId: this.#threadId, turnId: this.#turnId });
  }

  answer(requestId: string, decision: Decision): void {
    const fn = this.#pendingAnswers.get(requestId);
    if (!fn) return;
    this.#pendingAnswers.delete(requestId);
    fn(decision);
    if (this.#pendingAnswers.size === 0 && this.#turnId) this.#events.emit({ type: "status", status: "working" });
  }

  async stop(): Promise<void> {
    this.#rpc?.kill();
  }

  #onNotification(method: string, p: any): void {
    switch (method) {
      case "item/agentMessage/delta":
        break; // token deltas; the whole message is emitted on item/completed
      case "item/started":
      case "item/completed": {
        const it = p.item ?? {};
        if (it.type === "agentMessage") {
          if (method === "item/completed" && it.text) this.#events.emit({ type: "text", text: it.text });
          break;
        }
        if (it.type === "userMessage" || it.type === "reasoning") break;
        const state = method === "item/started" ? "started" : it.status === "failed" || it.status === "declined" ? "failed" : "completed";
        const name = it.type === "mcpToolCall" ? `${it.server}.${it.tool}` : it.type;
        this.#events.emit({ type: "tool", name, title: it.command ?? it.tool, state });
        break;
      }
      case "thread/tokenUsage/updated":
        if (p.tokenUsage?.total) {
          const { usage, seen } = codexUsage(p.tokenUsage.total, this.#seen, this.#model);
          this.#seen = seen;
          if (usage.inputTokens || usage.cachedInputTokens || usage.outputTokens) this.#events.emit(usage);
        }
        break;
      case "account/rateLimits/updated": {
        const limits = codexLimits(p.rateLimits);
        if (limits.length) this.#events.emit({ type: "limits", limits });
        break;
      }
      case "turn/completed": {
        const status = p.turn?.status ?? "completed";
        this.#turnId = undefined;
        this.#events.emit({ type: "done", stopReason: status });
        this.#events.emit({ type: "status", status: status === "failed" ? "error" : "idle", detail: p.turn?.error?.message });
        break;
      }
      case "error":
        if (!p.willRetry) this.#events.emit({ type: "log", message: p.error?.message ?? "error" });
        break;
    }
  }

  #onRequest(method: string, p: any, reply: (r: any) => void, fail: (m: string) => void): void {
    const isOfficeTool = method === "mcpServer/elicitation/request" && p.serverName === "office" && p._meta?.codex_approval_kind === "mcp_tool_call";
    if (isOfficeTool) {
      reply({ action: "accept", content: {} });
      return;
    }
    const id = `codex-${p.itemId ?? p.turnId ?? Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let title: string;
    let respond: (d: Decision) => void;
    if (method === "item/commandExecution/requestApproval") {
      title = `Run: ${p.command}`;
      respond = (d) => reply({ decision: d === "allow" ? "accept" : "decline" });
    } else if (method === "item/fileChange/requestApproval") {
      title = `Edit files: ${(p.changes ?? []).map((c: any) => c.path).join(", ") || p.reason || "file change"}`;
      respond = (d) => reply({ decision: d === "allow" ? "accept" : "decline" });
    } else if (method === "mcpServer/elicitation/request") {
      title = `MCP ${p.serverName}: ${p._meta?.tool_name ?? "request"}`;
      respond = (d) => reply({ action: d === "allow" ? "accept" : "decline", content: d === "allow" ? {} : null });
    } else if (method === "item/permissions/requestApproval") {
      title = `Permissions: ${p.reason ?? ""}`;
      respond = (d) => reply({ decision: d === "allow" ? "accept" : "decline" });
    } else {
      fail(`unsupported: ${method}`);
      return;
    }
    this.#pendingAnswers.set(id, respond);
    this.#events.emit({ type: "status", status: "waiting" });
    this.#events.emit({ type: "permission", requestId: id, title, detail: p.reason ?? undefined });
  }
}

/** The running totals in `thread/tokenUsage/updated`; `inputTokens` includes the cached ones. */
export interface CodexTotals { inputTokens: number; cachedInputTokens: number; outputTokens: number }

/**
 * Codex reports the thread's running totals after every model call, so what a notification
 * adds is the difference to the totals `seen` before. Totals that went down mean a new
 * thread: then the new totals are the addition.
 */
export function codexUsage(total: CodexTotals, seen: CodexTotals | undefined, model?: string): { usage: Extract<AgentEvent, { type: "usage" }>; seen: CodexTotals } {
  const now = { inputTokens: total.inputTokens ?? 0, cachedInputTokens: total.cachedInputTokens ?? 0, outputTokens: total.outputTokens ?? 0 };
  const base = seen && now.inputTokens >= seen.inputTokens && now.outputTokens >= seen.outputTokens && now.cachedInputTokens >= seen.cachedInputTokens ? seen : { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  const cached = now.cachedInputTokens - base.cachedInputTokens;
  return {
    usage: { type: "usage", inputTokens: Math.max(0, now.inputTokens - base.inputTokens - cached), cachedInputTokens: cached, outputTokens: now.outputTokens - base.outputTokens, model },
    seen: now,
  };
}

/** From this share of a window on, the account counts as running low. */
const WARN_AT = 80;

/** Codex's `RateLimitSnapshot`: a primary and a secondary window, each with a share used. */
export function codexLimits(snapshot: any): Limit[] {
  const out: Limit[] = [];
  for (const w of [snapshot?.primary, snapshot?.secondary]) {
    if (!w || typeof w.usedPercent !== "number") continue;
    out.push({
      windowMins: typeof w.windowDurationMins === "number" ? w.windowDurationMins : undefined,
      usedPercent: w.usedPercent,
      state: w.usedPercent >= 100 ? "reached" : w.usedPercent >= WARN_AT ? "warning" : "ok",
      resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : undefined,
    });
  }
  return out;
}
