// Runs an agent in a real terminal under Herdr (herdr.dev) instead of as a child process.
// The agent is the vendor's own interactive CLI in its own Herdr workspace, so the user can
// watch it, type to it and answer its permission prompts in Herdr or Herdr World. The office
// still reaches it through the office MCP bridge, passed on the command line at start.
//
// What Herdr tells us is the agent's state (idle, working, blocked, done), read from its
// hooks or its screen. A turn the hub started is over when the agent was busy and is ready
// again. Permission prompts never reach the hub: they are the user's, in the terminal.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, AgentEvent, AgentStatus, Platform, StartOptions } from "../core/types.ts";
import { emitter } from "./jsonrpc.ts";

export interface HerdrOptions {
  /** The herdr executable (default: ~/.local/bin/herdr, where Herdr installs itself). */
  bin?: string;
  /** A named Herdr session; absent: the default one. */
  session?: string;
  /** Where the adapter writes the agent's launch files (MCP and settings). */
  dir: string;
  /** How often the agent's state is read (default 1500 ms). */
  pollMs?: number;
  /** How long a prompt waits for an agent that is asking the user something. */
  readyMs?: number;
}

/** What Herdr says about one agent (the fields the adapter uses). */
export interface HerdrAgent {
  name: string;
  agent_status: "idle" | "working" | "blocked" | "done" | "unknown";
  pane_id: string;
  workspace_id?: string;
  interactive_ready?: boolean;
}

export class HerdrError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

/** A Herdr client: runs `herdr [--session S] <args>` and returns its JSON result. */
export function herdrCli(opts: { bin?: string; session?: string }) {
  const bin = opts.bin ?? join(homedir(), ".local/bin/herdr");
  return (args: string[], timeoutMs = 60_000): Promise<any> =>
    new Promise((resolve, reject) => {
      const full = [...(opts.session ? ["--session", opts.session] : []), ...args];
      execFile(bin, full, { timeout: timeoutMs, maxBuffer: 8 << 20, env: { ...process.env, NO_COLOR: "1" } }, (err, stdout, stderr) => {
        let out: any;
        try { out = stdout.trim() ? JSON.parse(stdout) : {}; } catch { out = undefined; }
        if (out?.error) return reject(new HerdrError(out.error.code ?? "error", out.error.message ?? String(out.error)));
        if (err) return reject(new HerdrError("failed", (stderr || stdout || err.message).trim().slice(0, 500)));
        resolve(out?.result ?? out ?? stdout);
      });
    });
}

/** Herdr agent names are `[a-z][a-z0-9_-]{0,31}`: the employee's name plus a piece of its id keeps them unique. */
export function herdrName(name: string, id: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 20) || "agent";
  return `${base}-${id.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase()}`;
}

const STATUS: Record<HerdrAgent["agent_status"], AgentStatus> = { idle: "idle", done: "idle", working: "working", blocked: "waiting", unknown: "working" };

export class HerdrAdapter implements AgentAdapter {
  readonly platform: Platform;
  #opts: HerdrOptions;
  #cli: ReturnType<typeof herdrCli>;
  #events = emitter<AgentEvent>();
  #name = "";
  #pane?: string;
  #workspace?: string;
  #status?: AgentStatus;
  #timer?: NodeJS.Timeout;
  #polling = false;
  /** A turn the hub started: when it was sent and whether the agent has been busy since. */
  #turn?: { at: number; busy: boolean };

  constructor(platform: Platform, opts: HerdrOptions) {
    this.platform = platform;
    this.#opts = opts;
    this.#cli = herdrCli(opts);
  }

  on(listener: (e: AgentEvent) => void) {
    return this.#events.on(listener);
  }

  get name(): string { return this.#name; }
  get pane(): string | undefined { return this.#pane; }

  async start(opts: StartOptions): Promise<void> {
    this.#name = herdrName(opts.name ?? this.platform, opts.office.agentId);
    this.#emitStatus("starting");
    // An agent of ours that outlived the hub (Herdr keeps it running) is picked up again.
    const live = await this.#get().catch(() => undefined);
    if (live) {
      this.#pane = live.pane_id;
      this.#workspace = live.workspace_id;
      this.#events.emit({ type: "log", message: `picked up ${this.#name} in Herdr (pane ${live.pane_id})` });
    } else {
      const ws = await this.#cli(["workspace", "create", "--cwd", opts.cwd, "--label", opts.label ?? this.#name, "--no-focus",
        // oh-my-zsh's update question would swallow the first keys of the start command.
        "--env", "DISABLE_AUTO_UPDATE=true"]);
      this.#pane = ws.root_pane?.pane_id;
      this.#workspace = ws.workspace?.workspace_id;
      if (!this.#pane) throw new Error("Herdr created no pane");
      try {
        await this.#cli(["agent", "start", this.#name, "--kind", this.platform, "--pane", this.#pane, "--timeout", "60000", "--", ...this.#args(opts)], 70_000);
      } catch (e) {
        // Blocked or slow at start (a trust or update question): the agent waits for the user in
        // Herdr, which is not a failure as long as Herdr knows it.
        if (!(await this.#get().catch(() => undefined))) throw e;
        this.#events.emit({ type: "log", message: `the agent is not ready yet (${e instanceof Error ? e.message : e}): it may ask something in Herdr` });
      }
    }
    this.#timer = setInterval(() => void this.#poll(), this.#opts.pollMs ?? 1500);
    this.#timer.unref();
    await this.#poll();
  }

  #args(opts: StartOptions): string[] {
    return vendorArgs(this.platform, join(this.#opts.dir, this.#name), opts, "herdr");
  }

  async prompt(text: string): Promise<void> {
    if (!this.#pane) throw new Error("herdr: not started");
    // Typed into a question on the agent's screen, the prompt would answer it (it once chose
    // "Update now" on Codex's update question): wait until the user has answered in Herdr.
    const end = Date.now() + (this.#opts.readyMs ?? 10 * 60_000);
    for (;;) {
      const a = await this.#get();
      if (a.agent_status !== "blocked" && a.interactive_ready !== false) break;
      if (Date.now() > end) throw new Error(`${this.#name} is waiting for an answer in Herdr`);
      this.#emitStatus("waiting");
      await new Promise((r) => setTimeout(r, this.#opts.pollMs ?? 1500));
    }
    await this.#cli(["agent", "prompt", this.#name, text], 60_000);
    this.#turn = { at: Date.now(), busy: false };
  }

  async interrupt(): Promise<void> {
    await this.#cli(["agent", "send-keys", this.#name, "esc"]).catch(() => {});
  }

  resumeTurn(): void {
    this.#turn = { at: Date.now(), busy: this.#status !== undefined && this.#status !== "idle" };
  }

  /** Permission prompts are answered in the terminal, by the user. */
  answer(): void {}

  /** Fired: the agent and the workspace the adapter made for it are closed. */
  async stop(): Promise<void> {
    this.detach();
    if (this.#workspace) await this.#cli(["workspace", "close", this.#workspace]).catch(() => {});
    this.#emitStatus("offline");
  }

  /** The hub stops but the agent keeps running in Herdr, to be picked up on the next start. */
  detach(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async #get(): Promise<HerdrAgent> {
    const r = await this.#cli(["agent", "get", this.#name], 15_000);
    return r.agent;
  }

  async #poll(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      const a = await this.#get();
      this.#pane = a.pane_id;
      this.#workspace = a.workspace_id ?? this.#workspace;
      const ready = (a.agent_status === "idle" || a.agent_status === "done") && a.interactive_ready !== false;
      const status: AgentStatus = ready ? "idle" : STATUS[a.agent_status] === "idle" ? "starting" : STATUS[a.agent_status];
      if (this.#turn && status !== "idle") this.#turn.busy = true;
      // A prompt may be read before the agent shows any work: without a sign of work, give it a moment.
      if (this.#turn && status === "idle" && (this.#turn.busy || Date.now() - this.#turn.at > 20_000)) {
        this.#turn = undefined;
        const last = await this.#lastWords().catch(() => "");
        if (last) this.#events.emit({ type: "text", text: last });
        this.#emitStatus(status);
        this.#events.emit({ type: "done", stopReason: "end_turn" });
        return;
      }
      this.#emitStatus(status);
    } catch (e) {
      if (e instanceof HerdrError && /not.?found|unknown/i.test(`${e.code} ${e.message}`)) {
        // Closed in Herdr by the user, or the agent exited.
        if (this.#turn) { this.#turn = undefined; this.#events.emit({ type: "done", stopReason: "failed" }); }
        this.#emitStatus("offline");
      }
    } finally {
      this.#polling = false;
    }
  }

  /** The end of what the agent's terminal shows, for when it ends a turn without a report. */
  async #lastWords(): Promise<string> {
    const r = await this.#cli(["agent", "read", this.#name, "--source", "recent-unwrapped", "--lines", "60"], 15_000);
    const text = typeof r === "string" ? r : r.text ?? r.content ?? "";
    const lines = String(text).split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    return lines.slice(-20).join("\n");
  }

  #emitStatus(status: AgentStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#events.emit({ type: "status", status });
  }
}

/**
 * The vendor CLI's arguments: the office MCP bridge, and read-only for the manager. `dir` holds
 * the agent's launch files. `runtime` is what runs the terminal: Herdr (the TUI) reads Claude
 * Code's state through its hook; herdr-core hears it from the program itself.
 */
export function vendorArgs(platform: Platform, dir: string, opts: StartOptions, runtime: "herdr" | "hc"): string[] {
  const env = { OPENPLAN_HUB_URL: opts.office.hubUrl, OPENPLAN_AGENT_ID: opts.office.agentId, OPENPLAN_ROLE: opts.office.role };
  mkdirSync(dir, { recursive: true });
  if (platform === "claude") {
    const mcp = join(dir, "mcp.json"), settings = join(dir, "settings.json");
    writeFileSync(mcp, JSON.stringify({ mcpServers: { office: { command: process.execPath, args: [opts.office.script], env } } }));
    // Only the project's settings plus these: the user's plugins cost ~100k tokens a turn. Herdr's
    // hook is kept so that Herdr reads the state from Claude Code itself, not from the screen.
    const hook = join(homedir(), ".claude/hooks/herdr-agent-state.sh");
    writeFileSync(settings, JSON.stringify({
      // The office tools are the office's own: never a question for the user, also in plan mode.
      permissions: { allow: ["mcp__office", "mcp__office__*"] },
      ...(runtime === "herdr" ? { hooks: { SessionStart: [{ matcher: "^(startup|resume|clear|compact|fork)$", hooks: [{ type: "command", command: `bash '${hook}' session`, timeout: 10 }] }] } } : {}),
    }));
    const args = ["--mcp-config", mcp, "--strict-mcp-config", "--setting-sources", "project", "--settings", settings, "--allowedTools", "mcp__office"];
    if (opts.readOnly) args.push("--permission-mode", "plan");
    if (opts.model) args.push("--model", opts.model);
    return args;
  }
  if (platform === "codex") {
    const toml = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",")}}`;
    const args = [
      // A shared Codex daemon would run its commands outside herdr-core's terminal.
      ...(runtime === "hc" ? ["--no-daemon"] : []),
      "-c", `mcp_servers.office.command=${JSON.stringify(process.execPath)}`,
      "-c", `mcp_servers.office.args=${JSON.stringify([opts.office.script])}`,
      "-c", `mcp_servers.office.env=${toml(env)}`,
      "-c", "mcp_servers.office.default_tools_approval_mode=\"approve\"",
      // The hub made this folder (a worktree) or the user chose it: no trust question for it.
      "-c", `projects.${JSON.stringify(opts.cwd)}.trust_level="trusted"`,
      "-c", "check_for_update_on_startup=false",
      "-s", opts.readOnly ? "read-only" : "workspace-write",
    ];
    if (opts.model) args.push("-m", opts.model);
    return args;
  }
  // Antigravity takes MCP servers only from its own configuration.
  const args = opts.readOnly ? ["--mode", "plan"] : [];
  if (opts.model) args.push("--model", opts.model);
  return args;
}
