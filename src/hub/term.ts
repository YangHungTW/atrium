// A terminal for a page in a browser: a program run in a pseudo-terminal (pty.py, since Node
// opens none by itself), what it prints handed on as it comes, keys and sizes handed in.
// Used to put the page on an agent's terminal the way `hc attach` puts a terminal on it.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HELPER = join(dirname(fileURLToPath(import.meta.url)), "pty.py");
const PYTHON = existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3";
/** Terminals open in browsers at once: each is a process. */
const MAX_OPEN = 12;

const clamp = (n: unknown, lo: number, hi: number, or: number) => (Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : or);
const frame = (kind: "d" | "r", body: Buffer) => { const head = Buffer.alloc(5); head.write(kind, 0, "latin1"); head.writeUInt32BE(body.length, 1); return Buffer.concat([head, body]); };

export class Terminals {
  #open = new Map<string, ChildProcess>();

  /** Run `argv` in a terminal of this size. `onData`: what it prints; `onEnd`: it is over. Returns the stream's id. */
  open(argv: string[], env: NodeJS.ProcessEnv, cols: unknown, rows: unknown, onData: (chunk: Buffer) => void, onEnd: () => void): string {
    if (this.#open.size >= MAX_OPEN) throw new Error("too many terminals are open in browsers: close one");
    const child = spawn(PYTHON, [HELPER, String(clamp(cols, 20, 400, 100)), String(clamp(rows, 5, 200, 30)), ...argv], { env: { ...env, TERM: "xterm-256color" }, stdio: ["pipe", "pipe", "ignore"] });
    const id = randomBytes(12).toString("base64url");
    this.#open.set(id, child);
    child.stdout!.on("data", onData);
    let ended = false;
    const end = () => { if (ended) return; ended = true; this.#open.delete(id); onEnd(); };
    child.on("exit", end);
    child.on("error", end);
    child.stdin!.on("error", () => {});
    return id;
  }

  /** Keys typed in the browser. */
  write(id: string, data: Buffer): void {
    const child = this.#open.get(id);
    if (!child) throw new Error("that terminal is closed");
    if (data.length > 1 << 20) throw new Error("too much at once");
    child.stdin!.write(frame("d", data));
  }

  resize(id: string, cols: unknown, rows: unknown): void {
    const child = this.#open.get(id);
    if (!child) throw new Error("that terminal is closed");
    child.stdin!.write(frame("r", Buffer.from(`${clamp(cols, 20, 400, 100)},${clamp(rows, 5, 200, 30)}`)));
  }

  /** The browser left: the program is hung up on (an attach lets go of its terminal; the agent stays). */
  close(id: string): void {
    const child = this.#open.get(id);
    if (!child) return;
    this.#open.delete(id);
    child.stdin!.end();
    setTimeout(() => child.kill(), 1000).unref();
  }

  /** How many terminals are open in browsers now. */
  get count(): number { return this.#open.size; }

  closeAll(): void { for (const id of [...this.#open.keys()]) this.close(id); }
}
