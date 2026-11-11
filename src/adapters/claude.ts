// Claude Code adapter: drives `claude -p` in bidirectional stream-json mode.
// Verified against Claude Code 2.1.319. `--permission-prompt-tool stdio` is
// hidden from --help but required: without it the CLI auto-denies anything
// that would prompt and the model routes around the denial.
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, AgentEvent, Decision, StartOptions } from "../core/types.ts";
import { emitter, resolveCommand } from "./jsonrpc.ts";

export class ClaudeAdapter implements AgentAdapter {
  readonly platform = "claude" as const;
  #events = emitter<AgentEvent>();
  #child?: ChildProcess;
  #busy = false;
  #pendingAnswers = new Map<string, (decision: Decision) => void>();

  on(listener: (e: AgentEvent) => void) {
    return this.#events.on(listener);
  }

  async start(opts: StartOptions): Promise<void> {
    this.#events.emit({ type: "status", status: "starting" });
    const dir = mkdtempSync(join(tmpdir(), "openplan-claude-"));
    const mcpConfig = join(dir, "mcp.json");
    writeFileSync(
      mcpConfig,
      JSON.stringify({
        mcpServers: {
          office: {
            command: process.execPath,
            args: [opts.office.script],
            env: { OPENPLAN_HUB_URL: opts.office.hubUrl, OPENPLAN_AGENT_ID: opts.office.agentId, OPENPLAN_ROLE: opts.office.role },
          },
        },
      }),
    );
    const args = [
      "-p",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--verbose",
      "--permission-mode", opts.readOnly ? "plan" : "default",
      "--permission-prompt-tool", "stdio",
      "--mcp-config", mcpConfig,
      "--strict-mcp-config",
      // Keep the user's plugins and skills out of office sessions: they cost ~100k cached tokens per turn.
      "--setting-sources", "project",
    ];
    if (opts.model) args.push("--model", opts.model);
    const env = { ...process.env };
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    this.#child = spawn(resolveCommand("claude"), args, { cwd: opts.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    createInterface({ input: this.#child.stdout! }).on("line", (line) => this.#onLine(line));
    createInterface({ input: this.#child.stderr! }).on("line", (line) => {
      if (line.trim()) this.#events.emit({ type: "log", message: line.slice(0, 300) });
    });
    this.#child.on("error", (e) => this.#events.emit({ type: "status", status: "error", detail: `claude: ${e.message}` }));
    this.#child.on("exit", () => this.#events.emit({ type: "status", status: "offline" }));
    this.#child.stdin!.on("error", () => {});
    this.#events.emit({ type: "status", status: "idle" });
  }

  async prompt(text: string): Promise<void> {
    if (!this.#child) throw new Error("claude: not started");
    // Messages written while a turn is running are queued by the CLI itself.
    this.#busy = true;
    this.#events.emit({ type: "status", status: "working" });
    this.#send({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
  }

  async interrupt(): Promise<void> {
    if (!this.#child || !this.#busy) return;
    this.#send({ type: "control_request", request_id: `int-${Date.now()}`, request: { subtype: "interrupt" } });
  }

  answer(requestId: string, decision: Decision): void {
    const fn = this.#pendingAnswers.get(requestId);
    if (!fn) return;
    this.#pendingAnswers.delete(requestId);
    fn(decision);
    if (this.#pendingAnswers.size === 0 && this.#busy) this.#events.emit({ type: "status", status: "working" });
  }

  async stop(): Promise<void> {
    this.#child?.kill();
  }

  #send(obj: unknown): void {
    this.#child?.stdin?.write(JSON.stringify(obj) + "\n");
  }

  #onLine(line: string): void {
    if (!line.trim()) return;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    switch (msg.type) {
      case "system":
        if (msg.subtype === "init") this.#events.emit({ type: "status", status: this.#busy ? "working" : "idle", detail: msg.model });
        break;
      case "control_request": {
        const req = msg.request ?? {};
        if (req.subtype !== "can_use_tool") {
          this.#send({ type: "control_response", response: { subtype: "success", request_id: msg.request_id, response: {} } });
          break;
        }
        const respond = (response: unknown) =>
          this.#send({ type: "control_response", response: { subtype: "success", request_id: msg.request_id, response } });
        if (typeof req.tool_name === "string" && req.tool_name.startsWith("mcp__office__")) {
          respond({ behavior: "allow", updatedInput: req.input });
          break;
        }
        const id = `claude-${msg.request_id}`;
        this.#pendingAnswers.set(id, (d) =>
          respond(d === "allow" ? { behavior: "allow", updatedInput: req.input } : { behavior: "deny", message: "Denied by the office manager." }),
        );
        this.#events.emit({ type: "status", status: "waiting" });
        this.#events.emit({
          type: "permission",
          requestId: id,
          title: `${req.tool_name}: ${summarize(req.input)}`,
        });
        break;
      }
      case "assistant":
        for (const c of msg.message?.content ?? []) {
          if (c.type === "text") this.#events.emit({ type: "text", text: c.text });
          else if (c.type === "tool_use") this.#events.emit({ type: "tool", name: c.name, title: summarize(c.input), state: "started" });
        }
        break;
      case "user":
        for (const c of msg.message?.content ?? []) {
          if (c.type === "tool_result") this.#events.emit({ type: "tool", name: "result", state: c.is_error ? "failed" : "completed" });
        }
        break;
      case "result":
        this.#busy = false;
        this.#events.emit({ type: "usage", totalTokens: totalTokens(msg.usage), costUsd: msg.total_cost_usd });
        this.#events.emit({ type: "done", stopReason: msg.subtype ?? "end_turn" });
        this.#events.emit({ type: "status", status: msg.subtype === "success" ? "idle" : "error", detail: msg.subtype });
        break;
    }
  }
}

function summarize(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = o.command ?? o.file_path ?? o.description ?? o.query ?? JSON.stringify(o);
  return String(v).slice(0, 160);
}

function totalTokens(u: any): number | undefined {
  if (!u) return undefined;
  return (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
}
