// Runs a plan's gate: one shell command the user approved together with the plan. The hub
// runs it itself, so whether a plan is done does not rest on an agent saying "tests pass".
import { spawn } from "node:child_process";

export interface CommandResult {
  /** null when the command could not be started or was killed. */
  exitCode: number | null;
  timedOut: boolean;
  /** The tail of stdout and stderr, interleaved as they arrived. */
  output: string;
}

const TAIL = 8000;

/**
 * Run `command` through the shell in `cwd`. Never rejects. The command gets its own process
 * group so that a timeout or an abort also stops whatever it started (test runners, servers).
 * CI=1 keeps test runners out of watch mode; stdin is closed, so nothing can wait for input.
 */
export function runCommand(command: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<CommandResult> {
  return new Promise((resolve) => {
    let output = "", timedOut = false, settled = false;
    const child = spawn(command, { cwd, shell: true, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } });
    const kill = () => {
      try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, opts.timeoutMs);
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", kill);
      resolve({ exitCode, timedOut, output: output.trim() });
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => { output = (output + chunk).slice(-TAIL); });
    }
    if (opts.signal?.aborted) kill();
    else opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => { output += `\n${e.message}`; finish(null); });
    child.on("close", (code) => finish(code));
  });
}

/**
 * Turns at running the hub's own heavy commands (verify, gate, branch check), first come first
 * served, `width` at a time. Several full test suites at once load the machine so much that
 * timing-sensitive tests fail for no fault of the work; one after the other they pass.
 */
export class Turns {
  #free: number;
  #waiting: (() => void)[] = [];

  constructor(width = 1) {
    this.#free = Math.max(1, Math.floor(width) || 1);
  }

  /** Whether one asked for now would wait. */
  get full(): boolean {
    return this.#free <= 0;
  }

  /**
   * Wait for a turn: what it gives is called once when the command is over, to hand the turn on.
   * Undefined when `signal` aborts first: the wait is given up and nothing is to be started.
   */
  take(signal?: AbortSignal): Promise<(() => void) | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined);
    if (this.#free > 0) { this.#free--; return Promise.resolve(this.#release()); }
    return new Promise((resolve) => {
      const go = () => { signal?.removeEventListener("abort", drop); resolve(this.#release()); };
      const drop = () => {
        const i = this.#waiting.indexOf(go);
        if (i >= 0) this.#waiting.splice(i, 1);
        resolve(undefined);
      };
      signal?.addEventListener("abort", drop, { once: true });
      this.#waiting.push(go);
    });
  }

  #release(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.#waiting.shift();
      if (next) next(); else this.#free++;
    };
  }

  /**
   * runCommand in its turn. Its time limit counts from when it starts, not from when it was asked
   * for; aborted while it waits, it settles as a killed command would, never having started.
   */
  async run(command: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal; onStart?: () => void }): Promise<CommandResult> {
    const release = await this.take(opts.signal);
    if (!release) return { exitCode: null, timedOut: false, output: "" };
    try {
      opts.onStart?.();
      return await runCommand(command, cwd, opts);
    } finally { release(); }
  }
}
