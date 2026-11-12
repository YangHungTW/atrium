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
