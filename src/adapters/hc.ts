// Runs an agent in a terminal of herdr-core (`hc`), the runtime under the Herdr app. The agent
// is the vendor's own interactive CLI; with the app's space and tab labels it shows up in the
// app's window (and in an office layout) like an agent the user started there. The office
// still reaches it through the office MCP bridge, passed on the command line at start.
//
// herdr-core does not guess: an agent's status (idle, working, done, blocked, error) is what
// the program itself reports. A turn the hub started is over when the agent was busy and is
// ready again. Permission prompts never reach the hub: they are the user's, in the terminal.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, AgentEvent, AgentStatus, Platform, StartOptions } from "../core/types.ts";
import { terminalName, vendorArgs, launchEnv } from "./launch.ts";
import { emitter } from "./jsonrpc.ts";

export interface HcOptions {
  /** The hc executable (default: ~/.local/bin/hc, where herdr-core installs itself). */
  bin?: string;
  /** An hc session of its own (tests); absent: the user's core. */
  session?: string;
  /** Where the adapter writes the agent's launch files (MCP and settings). */
  dir: string;
  /** How often the agent's state is read (default 1500 ms). */
  pollMs?: number;
  /** How long a prompt waits for an agent that is asking the user something. */
  readyMs?: number;
  /** The herdr-app executable, to name the agent's space and tab (default: ~/.local/bin/herdr-app); false: leave the app's own names. */
  app?: string | false;
}

/** What herdr-core says about one terminal (the fields the adapter uses). */
export interface HcTerminal {
  address: string;
  name?: string | null;
  state: "live" | "finished";
  /** The program's own word; null if it never said. */
  status?: { state: string; kind?: string | null } | null;
  reported?: boolean;
}

export class HcError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) { super(message); this.kind = kind; }
}

/** An hc client: runs `hc <args>` and returns its JSON (or its text, for `read`). */
export function hcCli(opts: { bin?: string; session?: string }) {
  const bin = opts.bin ?? join(homedir(), ".local/bin/hc");
  return (args: string[], timeoutMs = 60_000): Promise<any> =>
    new Promise((resolve, reject) => {
      const env = { ...process.env, NO_COLOR: "1", ...(opts.session ? { HC_SESSION: opts.session } : {}) };
      // The hub is not an hc terminal, even when it was started from one.
      delete env.HC_TERMINAL_ID;
      execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 << 20, env }, (err, stdout, stderr) => {
        if (err) {
          let e: any;
          try { e = JSON.parse(stderr.trim().split("\n").pop() ?? "").error; } catch {}
          return reject(new HcError(e?.kind ?? "failed", (e?.message ?? (stderr || stdout || err.message)).trim().slice(0, 500)));
        }
        try { resolve(JSON.parse(stdout)); } catch { resolve(stdout); }
      });
    });
}

/** A Herdr app space id for a project name: the app makes a space of an id it does not know. */
export function spaceId(name: string): string {
  return `openplan-${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "office"}`;
}

const BIN: Record<Platform, string> = { claude: "claude", codex: "codex", agy: "agy", pi: "pi" };

export class HcAdapter implements AgentAdapter {
  readonly platform: Platform;
  #opts: HcOptions;
  #cli: ReturnType<typeof hcCli>;
  #events = emitter<AgentEvent>();
  #name = "";
  #started = false;
  #status?: AgentStatus;
  #timer?: NodeJS.Timeout;
  #polling = false;
  /** A turn the hub started: when it was sent and whether the agent has been busy since. */
  #turn?: { at: number; busy: boolean };

  constructor(platform: Platform, opts: HcOptions) {
    this.platform = platform;
    this.#opts = opts;
    this.#cli = hcCli(opts);
  }

  on(listener: (e: AgentEvent) => void) {
    return this.#events.on(listener);
  }

  get name(): string { return this.#name; }

  async start(opts: StartOptions): Promise<void> {
    this.#name = terminalName(opts.name ?? this.platform, opts.office.agentId);
    this.#emitStatus("starting");
    // An agent of ours that outlived the hub (herdr-core keeps it running) is picked up again.
    const live = await this.#get().catch(() => undefined);
    if (live?.state === "live") {
      this.#events.emit({ type: "log", message: `picked up ${this.#name} in herdr-core (${live.address})` });
    } else {
      // A finished terminal of that name is in the way of a new one.
      if (live) await this.#cli(["rm", this.#name]).catch(() => {});
      await this.#cli([
        "run", "--bg", "--json", "--no-parent", "--name", this.#name, "--cwd", opts.cwd,
        // With these the Herdr app shows it: one space per project, one tab per agent. The app
        // then keeps the terminal: if it is lost, a shell takes its place, never a second agent.
        "--keep", "--label", `herdr.space=${spaceId(opts.space ?? "office")}`, "--label", `herdr.tab=${this.#name}`,
        "--label", `openplan.agent=${opts.office.agentId}`,
        "--", ...Object.entries(launchEnv(this.platform, opts)).flatMap(([k, v], i) => [...(i ? [] : ["env"]), `${k}=${v}`]),
        BIN[this.platform], ...vendorArgs(this.platform, join(this.#opts.dir, this.#name), opts),
      ]);
      void this.#nameInApp(spaceId(opts.space ?? "office"), opts.space, opts.name);
    }
    this.#started = true;
    this.#timer = setInterval(() => void this.#poll(), this.#opts.pollMs ?? 1500);
    this.#timer.unref();
    await this.#poll();
  }

  async prompt(text: string): Promise<void> {
    if (!this.#started) throw new Error("hc: not started");
    // hc refuses to type into a question on the agent's screen (the text would answer it):
    // wait until the user has answered in Herdr.
    const end = Date.now() + (this.#opts.readyMs ?? 10 * 60_000);
    for (;;) {
      try {
        await this.#cli(["send", "--json", this.#name, text], 90_000);
        break;
      } catch (e) {
        if (!(e instanceof HcError && e.kind === "blocked")) throw e;
        if (Date.now() > end) throw new Error(`${this.#name} is waiting for an answer in Herdr`);
        this.#emitStatus("waiting");
        await new Promise((r) => setTimeout(r, this.#opts.pollMs ?? 1500));
      }
    }
    this.#turn = { at: Date.now(), busy: false };
  }

  async interrupt(): Promise<void> {
    await this.#cli(["interrupt", "--json", this.#name]).catch(() => {});
  }

  resumeTurn(): void {
    this.#turn = { at: Date.now(), busy: this.#status !== undefined && this.#status !== "idle" };
  }

  /** Permission prompts are answered in the terminal, by the user. */
  answer(): void {}

  /** Fired: the agent's terminal is ended and removed (its tab in the app closes with it). */
  async stop(): Promise<void> {
    this.detach();
    await this.#cli(["kill", this.#name]).catch(() => {});
    await this.#cli(["rm", this.#name]).catch(() => {});
    this.#emitStatus("offline");
  }

  /** The hub stops but the agent keeps running in herdr-core, to be picked up on the next start. */
  detach(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /**
   * The app calls a space after its first terminal's folder (a worktree) and a tab by its number:
   * give them the project's and the employee's names. The app takes a moment to show a new
   * terminal, and may not be open at all, which is fine.
   */
  async #nameInApp(space: string, spaceName?: string, tabName?: string): Promise<void> {
    if (this.#opts.app === false) return;
    const bin = this.#opts.app ?? join(homedir(), ".local/bin/herdr-app");
    const run = (args: string[]) => new Promise<boolean>((resolve) => execFile(bin, ["do", ...args], { timeout: 10_000 }, (err) => resolve(!err)));
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, this.#opts.pollMs ?? 1500));
      if (tabName && !(await run(["tab.rename", "--id", this.#name, "--name", tabName]))) continue;
      if (spaceName) await run(["space.rename", "--id", space, "--name", spaceName]);
      return;
    }
  }

  async #get(): Promise<HcTerminal> {
    return await this.#cli(["get", "--json", this.#name], 15_000);
  }

  async #poll(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      const t = await this.#get();
      if (t.state !== "live") return this.#gone();
      const word = t.status?.state;
      // Before its first report an agent is still coming up.
      const status: AgentStatus =
        word === "idle" || word === "done" ? "idle" : word === "blocked" ? "waiting" : word === "working" ? "working" : word === "error" ? "idle" : "starting";
      if (this.#turn && status !== "idle") this.#turn.busy = true;
      // A prompt may be read before the agent shows any work: without a sign of work, give it a moment.
      if (this.#turn && status === "idle" && (this.#turn.busy || Date.now() - this.#turn.at > 20_000)) {
        this.#turn = undefined;
        const last = await this.#lastWords().catch(() => "");
        if (last) this.#events.emit({ type: "text", text: last });
        this.#emitStatus(status);
        this.#events.emit({ type: "done", stopReason: word === "error" ? "failed" : "end_turn" });
        return;
      }
      this.#emitStatus(status);
    } catch (e) {
      if (e instanceof HcError && e.kind === "not_found") this.#gone();
    } finally {
      this.#polling = false;
    }
  }

  /** Closed in Herdr by the user, or the agent exited. */
  #gone(): void {
    if (this.#turn) { this.#turn = undefined; this.#events.emit({ type: "done", stopReason: "failed" }); }
    this.#emitStatus("offline");
  }

  /** The end of what the agent's terminal shows, for when it ends a turn without a report. */
  async #lastWords(): Promise<string> {
    const text = await this.#cli(["read", "--lines", "60", this.#name], 15_000);
    const lines = String(typeof text === "string" ? text : text?.text ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    return lines.slice(-20).join("\n");
  }

  #emitStatus(status: AgentStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#events.emit({ type: "status", status });
  }
}
