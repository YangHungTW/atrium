// Newline-delimited JSON-RPC over a child process's stdio.
// Used by the Codex (app-server) and agy (ACP) adapters; Claude Code speaks a
// different line protocol and has its own small reader.
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/**
 * Find a vendor CLI. `OPENPLAN_<NAME>_BIN` wins, then PATH, then the usual
 * install locations (the hub may run with a trimmed environment).
 */
export function resolveCommand(name: string): string {
  const override = process.env[`OPENPLAN_${name.toUpperCase()}_BIN`];
  if (override) return override;
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin"), join(homedir(), ".npm-global/bin"),
  ];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      /* keep looking */
    }
  }
  return name; // let spawn report ENOENT
}

type Json = any;
type Handler = (params: Json, id: Json) => void;

export interface JsonRpcOptions {
  /** Codex omits the "jsonrpc":"2.0" header on the wire; ACP keeps it. */
  header: boolean;
  onNotification: (method: string, params: Json) => void;
  onRequest: (method: string, params: Json, reply: (result: Json) => void, fail: (message: string) => void) => void;
  onStderr?: (line: string) => void;
  onExit?: (code: number | null) => void;
}

export class JsonRpcProcess {
  #child: ChildProcess;
  #nextId = 1;
  #pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void; method: string }>();
  #opts: JsonRpcOptions;

  constructor(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, opts: JsonRpcOptions) {
    this.#opts = opts;
    this.#child = spawn(resolveCommand(command), args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    createInterface({ input: this.#child.stdout! }).on("line", (line) => this.#onLine(line));
    createInterface({ input: this.#child.stderr! }).on("line", (line) => opts.onStderr?.(line));
    const fail = (reason: string, code: number | null) => {
      for (const p of this.#pending.values()) p.reject(new Error(`${p.method}: ${reason}`));
      this.#pending.clear();
      opts.onExit?.(code);
    };
    this.#child.on("error", (e) => fail(`${command}: ${e.message}`, null));
    this.#child.on("exit", (code) => fail("process exited", code));
    this.#child.stdin!.on("error", () => {});
  }

  request(method: string, params: Json): Promise<Json> {
    const id = this.#nextId++;
    this.#write({ id, method, params });
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject, method }));
  }

  notify(method: string, params?: Json): void {
    this.#write(params === undefined ? { method } : { method, params });
  }

  kill(): void {
    this.#child.kill();
  }

  get exited(): boolean {
    return this.#child.exitCode !== null || this.#child.signalCode !== null;
  }

  #write(obj: Json): void {
    if (this.#opts.header) obj = { jsonrpc: "2.0", ...obj };
    this.#child.stdin!.write(JSON.stringify(obj) + "\n");
  }

  #onLine(line: string): void {
    if (!line.trim()) return;
    let msg: Json;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.#pending.get(msg.id);
      if (!p) return;
      this.#pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${JSON.stringify(msg.error).slice(0, 300)}`));
      else p.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) {
      this.#opts.onRequest(
        msg.method,
        msg.params,
        (result) => this.#write({ id: msg.id, result }),
        (message) => this.#write({ id: msg.id, error: { code: -32601, message } }),
      );
      return;
    }
    if (msg.method) this.#opts.onNotification(msg.method, msg.params);
  }
}

export function emitter<T>() {
  const listeners = new Set<(e: T) => void>();
  return {
    emit(e: T) {
      for (const l of listeners) l(e);
    },
    on(l: (e: T) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
