// An engine that is a command (pi-atrium, or any other that keeps docs/engine-protocol.md): each
// call runs `engine.command` with a subcommand, never through a shell, and reads the JSON it
// prints. What the engine writes is data: it is checked against protocol 1 and refused when it
// does not hold to it, and nothing in it is ever run. The engine is given only what the protocol
// says it may have: where its data lives, and that its own admin and manager are off. No
// credential, no GitHub token, and never the decide token in its arguments or environment: that
// goes on stdin, and only for `decide` and `answer`, which only a press of the user's starts.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  ContractError, readEvent, readOutput, type Decided, type Dispatched, type Engine, type EngineBoard, type EngineEvent, type EngineInfo, type EngineReq,
  type EngineStatus, type FrameworkReport,
} from "../core/engine.ts";
import type { Need } from "./needs.ts";

/**
 * The key `decide` and `answer` carry, new each time the hub starts and kept only in its memory.
 * Engines keep a hash of it, not it (docs/engine-protocol.md, point 8).
 */
export const DECIDE_TOKEN = randomBytes(32).toString("hex");

/** What an engine is given of the hub's environment besides its own variables: nothing secret. */
export const PASSED_ENV = ["PATH", "LANG", "LC_ALL", "TZ", "TMPDIR"] as const;

/** How an engine is run, from the hub's settings. */
export interface EngineCommand {
  /** The program, run as it is (no shell): a path, or a name found on PATH. */
  command: string;
  /** Arguments put before every subcommand (a script for an interpreter, say). */
  args?: string[];
  /** How long one subcommand may take before it is stopped (default 30 s). */
  timeoutMs?: number;
}

/** What engines.lock.json holds of each engine: the one build of it atrium runs. */
export type EngineLock = Record<string, { version: string; commit: string; protocol: number }>;

/** The file that says which build of each engine the hub runs, read when one is enabled. */
export function readLock(file: string): EngineLock {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as EngineLock;
  } catch (err: any) {
    if (err?.code === "ENOENT") return {};
    throw new Error(`${file} cannot be read: ${err?.message ?? err}`);
  }
}

/** Where an engine keeps everything of one office: data/engines/<engine>/<office id>/. */
export function engineDataDir(dataRoot: string, engine: string, officeId: string): string {
  return join(dataRoot, "engines", engine, officeId);
}

/** Why an engine that said this of itself may not run, by the lock; undefined: it may. */
export function lockMismatch(name: string, info: EngineInfo, lock: EngineLock): string | undefined {
  const want = lock[name];
  if (!want) return `${name} is not in engines.lock.json, so it is not known which build of it may run`;
  if (info.engine !== name) return `the command answers as "${info.engine}", not "${name}"`;
  if (info.commit === null) return `${name} ${info.version} names no commit, so it cannot be held to one`;
  const off = [
    info.version !== want.version ? `version ${info.version} (locked: ${want.version})` : "",
    info.commit !== want.commit ? `commit ${info.commit.slice(0, 12)} (locked: ${want.commit.slice(0, 12)})` : "",
    info.protocol !== want.protocol || !info.protocols.includes(want.protocol) ? `protocol ${info.protocols.join(", ")} (locked: ${want.protocol})` : "",
  ].filter(Boolean);
  return off.length ? `${name} is not the build engines.lock.json holds it to: ${off.join("; ")}` : undefined;
}

/** A call to the engine that did not give what atrium can use, said for the user. */
export class EngineError extends Error {
  /** The engine's own `error.kind`, or atrium's: "timeout", "crashed", "missing", "contract", "disabled". */
  kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** The engine's error kinds that atrium can say more plainly than "it failed". */
const PLAIN: Record<string, string> = {
  not_found: "it has no such requirement",
  unsupported: "it cannot do that yet",
  unauthorized: "it did not take the office's key (only a press of the user's decides)",
  forbidden: "it did not take the office's key (only a press of the user's decides)",
  invalid: "it says what it was asked is not valid",
  conflict: "the requirement is not at a step where that can be done",
  busy: "it is busy with something else: try again in a moment",
};

interface Run { stdout: string; stderr: string }

export class CliEngine implements Engine {
  readonly name: string;
  #run: EngineCommand;
  #dataDir: string;
  #token: string;
  #log: (line: string) => void;
  #restartMs: number;
  #enabled = false;
  /** The last event handed on: where `events` follows on from when its command stops. */
  #seq = 0;

  constructor(opts: {
    name: string; run: EngineCommand; dataDir: string; token?: string;
    /** Where what happens is written (hub.log); never the token. */
    log?: (line: string) => void;
    /** How long to wait before `events --follow` is started again after it stopped (default 1 s, longer while it keeps stopping). */
    restartMs?: number;
  }) {
    this.name = opts.name;
    this.#run = opts.run;
    this.#dataDir = opts.dataDir;
    this.#token = opts.token ?? DECIDE_TOKEN;
    this.#log = opts.log ?? ((line) => console.error(line));
    this.#restartMs = opts.restartMs ?? 1000;
  }

  get enabled(): boolean { return this.#enabled; }
  /** The seq of the last event handed on. */
  get lastSeq(): number { return this.#seq; }

  /** What the engine is started with: only these, whatever the hub's own environment holds. */
  env(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const k of PASSED_ENV) if (process.env[k]) env[k] = process.env[k]!;
    // The engine's home is its office's data: nothing it writes lands in ~/.pi or anywhere else of the user's.
    return { ...env, HOME: this.#dataDir, PI_ATRIUM_DATA: this.#dataDir, PI_ATRIUM_ADMIN: "0", PI_ATRIUM_MANAGER: "0" };
  }

  /**
   * Ask the engine what it is and hold it to engines.lock.json. Only an engine that is the locked
   * build is enabled; otherwise `need` is the card that tells the user why, and nothing else runs.
   */
  async enable(lock: EngineLock, card: { office: string; zh?: boolean } = { office: "" }): Promise<{ ok: true; info: EngineInfo } | { ok: false; why: string; need: Need }> {
    let why: string | undefined, info: EngineInfo | undefined;
    try {
      info = await this.info();
      why = lockMismatch(this.name, info, lock);
    } catch (err: any) {
      why = err.message;
    }
    this.#enabled = !why;
    if (!why) return { ok: true, info: info! };
    this.#log(`${this.name} is not enabled: ${why}`);
    return { ok: false, why, need: lockCard(this.name, why, card.office, card.zh) };
  }

  info(): Promise<EngineInfo> {
    return this.#call("info", "say what it is", ["engine", "info"], false);
  }
  status(opts: { all?: boolean } = {}): Promise<EngineStatus> {
    return this.#call("status", "say what waits", ["status", ...(opts.all ? ["--all"] : [])]);
  }
  board(opts: { project?: string; all?: boolean } = {}): Promise<EngineBoard> {
    return this.#call("board", "show its board", ["board", ...(opts.project ? ["--project", opts.project] : []), ...(opts.all ? ["--all"] : [])]);
  }
  get(project: string, id: string): Promise<EngineReq> {
    return this.#call("req", `show ${project}/${id}`, ["req", "get", `${project}/${id}`]);
  }
  dispatch(project: string, text: string): Promise<Dispatched> {
    return this.#call("dispatch", `take the request for ${project}`, ["dispatch", "--project", project, "--text", text]);
  }
  decide(what: "verify" | "approve" | "kill" | "accept", project: string, id: string, opts: { env?: string; reason?: string } = {}): Promise<Decided> {
    const args = ["decide", what, `${project}/${id}`, ...(opts.env ? ["--env", opts.env] : []), ...(opts.reason ? ["--reason", opts.reason] : [])];
    return this.#call("decided", `${what} ${project}/${id}`, args, true, true);
  }
  answer(project: string, id: string, confirmId: string, choice: string): Promise<Decided> {
    return this.#call("decided", `take the answer for ${project}/${id}`, ["answer", `${project}/${id}`, confirmId, choice], true, true);
  }
  report(project: string, id: string, report: FrameworkReport): Promise<Decided> {
    const more = report.kind === "gate" ? ["--passed", String(report.passed), "--command", report.command]
      : report.kind === "landed" ? ["--commit", report.commit]
      : ["--env", report.env, "--url", report.url];
    return this.#call("decided", `take what atrium did for ${project}/${id}`, ["report", `${project}/${id}`, "--kind", report.kind, ...more]);
  }

  /**
   * The events after `sinceSeq`, then each new one, from one `events --follow --since-seq` command
   * kept running. When it stops, it is started again from the last seq handed on: an event comes
   * once and none is skipped. A line that does not hold to the protocol is left out and said in the log.
   */
  async *events(sinceSeq: number, opts: { signal?: AbortSignal } = {}): AsyncIterable<EngineEvent> {
    this.#mustBeEnabled("follow its events");
    mkdirSync(this.#dataDir, { recursive: true });
    this.#seq = sinceSeq;
    let stops = 0;
    while (!opts.signal?.aborted) {
      const child = spawn(this.#run.command, [...(this.#run.args ?? []), "events", "--follow", "--since-seq", String(this.#seq)], { cwd: this.#dataDir, env: this.env(), stdio: ["ignore", "pipe", "pipe"] });
      let said = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d: string) => { said = (said + d).slice(-2000); });
      const ended = new Promise<number | null>((resolve) => { child.on("close", (code) => resolve(code)); child.on("error", () => resolve(null)); });
      const stop = () => child.kill();
      opts.signal?.addEventListener("abort", stop, { once: true });
      try {
        for await (const line of createInterface({ input: child.stdout })) {
          if (!line.trim()) continue;
          let event: EngineEvent | null;
          try {
            event = readEvent(JSON.parse(line));
          } catch (err: any) {
            this.#log(`${this.name}: an event line was left out: ${err instanceof SyntaxError ? "not JSON" : err.message}`);
            continue;
          }
          if (!event || event.seq <= this.#seq) continue; // a type atrium does not know, or one already handed on
          this.#seq = event.seq;
          stops = 0;
          yield event;
        }
      } finally {
        opts.signal?.removeEventListener("abort", stop);
        child.kill();
      }
      const code = await ended;
      if (opts.signal?.aborted) return;
      stops++;
      this.#log(`${this.name}: its events stopped (exit ${code ?? "?"}${said.trim() ? `: ${said.trim().slice(-300)}` : ""}); following on from seq ${this.#seq}`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, this.#restartMs * Math.min(2 ** (stops - 1), 30));
        opts.signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }
  }

  #mustBeEnabled(what: string): void {
    if (!this.#enabled) throw new EngineError("disabled", `${this.name} cannot ${what}: it is not enabled (it was not checked against engines.lock.json, or it is not the build locked there)`);
  }

  /** Run one subcommand and read what it printed as `out`; `withToken`: the decide token goes on its stdin. */
  async #call<K extends Parameters<typeof readOutput>[0]>(out: K, what: string, args: string[], enabledOnly = true, withToken = false): Promise<ReturnType<typeof readOutput<K>>> {
    if (enabledOnly) this.#mustBeEnabled(what);
    mkdirSync(this.#dataDir, { recursive: true });
    const timeoutMs = this.#run.timeoutMs ?? 30_000;
    this.#log(`${this.name} ${args[0]}${args[1] && !args[1].startsWith("-") ? ` ${args[1]}` : ""}`);
    const { stdout } = await new Promise<Run>((resolve, reject) => {
      const child = execFile(this.#run.command, [...(this.#run.args ?? []), ...args], { cwd: this.#dataDir, env: this.env(), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) => {
        if (!err) return resolve({ stdout, stderr });
        reject(this.#failure(what, err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string }, stderr, timeoutMs));
      });
      child.stdin?.on("error", () => {}); // it may end without reading what it was given
      child.stdin?.end(withToken ? `${this.#token}\n` : "");
    });
    let value: unknown;
    try {
      value = JSON.parse(stdout);
    } catch {
      throw new EngineError("contract", `${this.name} could not ${what}: what it printed is not JSON`);
    }
    try {
      return readOutput(out, value);
    } catch (err) {
      if (err instanceof ContractError) throw new EngineError("contract", `${this.name} could not ${what}: its answer does not hold to protocol 1 (${err.message}), so atrium does not use it`);
      throw err;
    }
  }

  /** Why a subcommand that ended badly did, in words: the engine's own error when it gave one. */
  #failure(what: string, err: NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string }, stderr: string, timeoutMs: number): EngineError {
    if (err.code === "ENOENT") return new EngineError("missing", `${this.name} could not ${what}: ${this.#run.command} is not there`);
    if (err.killed && err.signal === "SIGKILL") return new EngineError("timeout", `${this.name} could not ${what}: it did not answer within ${Math.round(timeoutMs / 1000)} s and was stopped`);
    let said: { kind: string; message: string } | undefined;
    try {
      said = readOutput("error", JSON.parse(stderr)).error;
    } catch { /* not the protocol's error */ }
    if (said) return new EngineError(said.kind, `${this.name} could not ${what}: ${PLAIN[said.kind] ?? "it failed"} (${said.kind}: ${said.message.slice(0, 300)})`);
    const how = typeof err.code === "number" ? `exit code ${err.code}` : err.signal ? `signal ${err.signal}` : String(err.message);
    return new EngineError("crashed", `${this.name} could not ${what}: it stopped (${how}) without saying why${stderr.trim() ? `; last it wrote: ${stderr.trim().slice(-200)}` : ""}`);
  }
}

/** The card that says an engine was not enabled, and why: the user decides whether the lock or the engine changes. */
export function lockCard(name: string, why: string, office: string, zh = false): Need {
  return {
    id: `engine:${name}`, kind: "setup", office,
    title: zh ? `${name} 沒有啟用` : `${name} is not enabled`,
    text: zh
      ? `Atrium 沒有啟用引擎 ${name}，用它的辦公室現在不會動。原因：${why}\n\n確認這個版本可以用之後，更新 engines.lock.json；或是把引擎換回鎖定的版本。`
      : `Atrium did not enable the engine ${name}, so the offices on it do not move. Why: ${why}\n\nOnce you know this build is the one to run, update engines.lock.json; or put the engine back to the locked build.`,
    options: [],
  };
}
