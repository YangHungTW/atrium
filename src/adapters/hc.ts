// Runs an agent in a terminal of herdr-core (`hc`), the runtime under the Herdr app. The agent
// is the vendor's own interactive CLI; with the app's space and tab labels it shows up in the
// app's window (and in an office layout) like an agent the user started there. The office
// still reaches it through the office MCP bridge, passed on the command line at start.
//
// herdr-core does not guess: an agent's status (idle, working, done, blocked, error) is what
// the program itself reports. A turn the hub started is over when the agent was busy and is
// ready again. Permission prompts never reach the hub: they are the user's, in the terminal.
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { AgentAdapter, AgentEvent, AgentStatus, Platform, StartOptions } from "../core/types.ts";
import { terminalName, vendorArgs, launchEnv } from "./launch.ts";
import { emitter } from "./jsonrpc.ts";

export interface HcOptions {
  /** The hc executable (default: ~/.local/bin/hc, where herdr-core installs itself). */
  bin?: string;
  /** An hc session of its own (tests, a hub tried out by hand: ATRIUM_HC_SESSION); absent: the user's core. With one, the user's Herdr app is not told names unless `app` is given. */
  session?: string;
  /** Where the adapter writes the agent's launch files (MCP and settings). */
  dir: string;
  /** How often the agent's state is read (default 1500 ms). */
  pollMs?: number;
  /** How long a prompt waits for an agent that is asking the user something. */
  readyMs?: number;
  /**
   * How long an agent may show no sign of work after a prompt before its turn counts as over
   * (default 5 minutes). Some agents think for a minute before they say they are working.
   */
  quietMs?: number;
  /** After how long without a sign of work a prompt that is not on the agent's screen is sent again, once (default 45 s). */
  resendMs?: number;
  /** How long a prompt waits for the turn before it to end (default 60 minutes): one prompt at a time. */
  busyMs?: number;
  /** The herdr-app executable, to name the agent's space and tab (default: ~/.local/bin/herdr-app); false: leave the app's own names. */
  app?: string | false;
  /** How long after naming the app's space and tab a tab still shown by its number is named again (default 60 s). */
  renameEveryMs?: number;
}

/** What herdr-core says about one terminal (the fields the adapter uses). */
export interface HcTerminal {
  address: string;
  name?: string | null;
  state: "live" | "finished";
  /** The program's own word; null if it never said. */
  status?: { state: string; kind?: string | null } | null;
  reported?: boolean;
  /** Goes up each time the status leaves `working`. */
  turn?: number;
  /** Its labels; the app writes `where` there: "<space> / <tab>", a tab it has no name for by its number. */
  labels?: Record<string, string> | null;
}

/** What a terminal shows besides the agent's words: rules, an empty prompt, key hints, the agent's notes on its tool calls. */
const CHROME = [
  /^[\s─━═╭╮╰╯│┃▔▁_\-·]*$/,
  /^\s*[>❯›](\s|$)/,
  /\? for shortcuts|esc to interrupt|bypass permissions|shift\+tab to cycle/i,
  /^\s*[●○]\s+(Thought|Explored|Called|Ran|Read|Edited|Searched|Listed|Wrote)\b/,
];
/**
 * The piece of a prompt to look for on a screen: the start of its first line (a long line is
 * wrapped). Not its last: the hub ends every prompt with the same lines (the language the user
 * reads), so a last line would be found in any prompt the agent was ever given.
 */
export const markOf = (text: string) => (text.split("\n").map((l) => l.trim()).find(Boolean) ?? "").slice(0, 40);
/** The start of a prompt's last line, where it ends on a screen. */
const lastLineOf = (text: string) => (text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "").slice(0, 24);
/** A question of the agent's own on its screen that takes a typed prompt as its answer, and the key that puts it away. */
const ASIDES: { re: RegExp; key: string }[] = [
  // Antigravity's survey: "How's the CLI experience so far? [1] Good … [0] Skip".
  { re: /How's the CLI experience so far\?[\s\S]*\[0\]\s*Skip/i, key: "0" },
];

/** A line of the agent's input box with something in it (`> text`, `❯ [Pasted text #3 +40 lines]`): what it holds. */
const INPUT_LINE = /^\s*[│┃|]?\s*[>❯›]\s+(\S.*?)\s*[│┃|]?\s*$/;
/** How an agent shows long pasted text in its input box until it is sent: `[Pasted text #17 +418 lines]` (Claude Code), `[Pasted Content 1234 chars]` (Codex). */
const PASTED = /\[Pasted (?:text|content)\b[^\]]*?\+?(\d+) (lines?|chars?)\]/gi;
/** Whether a paste shown as `n` lines or chars is this text (counted a little differently by each agent), and not a draft of the user's. */
const ourPaste = (text: string, n: number, unit: string) => {
  const want = unit.startsWith("line") ? text.split("\n").length : text.length;
  return Math.abs(n - want) <= Math.max(1, Math.round(want * 0.01));
};
/** The rules above and below an agent's input box. */
const RULE = /^\s*[╭╰]?[─━]{8,}[╮╯]?\s*$/;
/** Without its rules in sight, the lines at the bottom of a screen where the input box is. */
const INPUT_AREA = 8;

/**
 * A turn the hub started: when it was sent, whether the agent has been busy since, the
 * terminal's turn count when the text went in, and the text, to find on the screen.
 */
type Turn = { at: number; busy: boolean; turn?: number; text?: string; resent?: boolean; tag?: string };

/** What a turn's events say of the prompt they are for: its tag, when it has one. */
const forOf = (turn: Turn) => (turn.tag !== undefined ? { for: turn.tag } : {});

/** A prompt the hub no longer wants (its task ended) before it went in. */
export class PromptDropped extends Error {
  constructor(tag: string) { super(`the prompt for ${tag} was dropped before it was sent`); this.name = "PromptDropped"; }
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

/** The folders of what does not last: this computer's temp folder (os.tmpdir(), /var/folders/…), and /tmp. */
function tempRoots(): string[] {
  const roots = [tmpdir(), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
  try { roots.push(realpathSync(tmpdir())); } catch {}
  return roots.map((r) => resolve(r));
}

/** Whether a path lies in a temp folder: the data or the project of a test, never the user's own. */
export function inTemp(path: string): boolean {
  const p = resolve(path);
  return tempRoots().some((r) => p === r || p.startsWith(r + sep));
}

/**
 * Why a terminal may not be opened in the user's own hc; undefined: it may. A hub whose data or
 * project is in a temp folder is a test's (or one tried out by hand): its agents would stay in
 * the user's Herdr app after it, an agent nobody runs. It is given an hc of its own instead: a
 * session (ATRIUM_HC_SESSION), or another hc program.
 */
export function notInUsersHc(opts: { bin?: string; session?: string; dir: string }, cwd: string): string | undefined {
  if (opts.session || (opts.bin && resolve(opts.bin) !== join(homedir(), ".local/bin/hc"))) return undefined;
  if (!inTemp(opts.dir) && !inTemp(cwd)) return undefined;
  return `not opened in your own hc: this hub's data or project is in a temp folder (${inTemp(opts.dir) ? opts.dir : cwd}), so it is a test's. Give it an hc of its own: ATRIUM_HC_SESSION=<name> (or a session in HcOptions)`;
}

/** A Herdr app space id for a project name: the app makes a space of an id it does not know. */
export function spaceId(name: string): string {
  return `atrium-${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "office"}`;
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
  /** The turn the hub started, if one is going. */
  #turn?: Turn;
  /** The prompt being sent: the next waits for it. */
  #sending: Promise<void> = Promise.resolve();
  /** Prompts waiting their turn, and whether each has been dropped. */
  #queued = new Set<{ tag?: string; dropped: boolean }>();
  /** The names the app is to show: the space's id and name, and the tab's name. */
  #names?: { space: string; spaceName?: string; tabName?: string };
  /** When the names were last given to the app, and whether that is still going on. */
  #named = { at: 0, busy: false };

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
    const refused = notInUsersHc(this.#opts, opts.cwd);
    if (refused) throw new Error(refused);
    this.#name = terminalName(opts.name ?? this.platform, opts.office.agentId);
    this.#emitStatus("starting");
    // An agent of ours that outlived the hub (herdr-core keeps it running) is picked up again.
    this.#names = { space: spaceId(opts.space ?? "office"), spaceName: opts.space, tabName: opts.name };
    const live = await this.#get().catch(() => undefined);
    if (live?.state === "live") {
      this.#events.emit({ type: "log", message: `picked up ${this.#name} in herdr-core (${live.address})` });
      // Named again: the app may have been closed when it was first named, or lost the names since.
      void this.#nameInApp();
    } else {
      // A finished terminal of that name is in the way of a new one.
      if (live) await this.#cli(["rm", this.#name]).catch(() => {});
      await this.#cli([
        "run", "--bg", "--json", "--no-parent", "--name", this.#name, "--cwd", opts.cwd,
        // With these the Herdr app shows it: one space per project, one tab per agent. The app
        // then keeps the terminal: if it is lost, a shell takes its place, never a second agent.
        "--keep", "--label", `herdr.space=${spaceId(opts.space ?? "office")}`, "--label", `herdr.tab=${this.#name}`,
        "--label", `atrium.agent=${opts.office.agentId}`,
        "--", ...Object.entries(launchEnv(this.platform, join(this.#opts.dir, this.#name), opts)).flatMap(([k, v], i) => [...(i ? [] : ["env"]), `${k}=${v}`]),
        BIN[this.platform], ...vendorArgs(this.platform, join(this.#opts.dir, this.#name), opts),
      ]);
      void this.#nameInApp();
    }
    this.#started = true;
    this.#timer = setInterval(() => void this.#poll(), this.#opts.pollMs ?? 1500);
    this.#timer.unref();
    await this.#poll();
  }

  /**
   * Send the agent a prompt: one at a time, only once its turn before has ended, and seen to be
   * taken. Text typed into an agent that is still working (or pasted, its Enter lost) stays in its
   * input box unsent, and the turn would wait for nothing until it is given up on.
   */
  async prompt(text: string, tag?: string): Promise<void> {
    if (!this.#started) throw new Error("hc: not started");
    const before = this.#sending, entry = { tag, dropped: false };
    let done!: () => void;
    this.#sending = new Promise<void>((r) => (done = r));
    this.#queued.add(entry);
    try {
      await before;
      await this.#send(text, entry);
    } finally {
      this.#queued.delete(entry);
      done();
    }
  }

  drop(tag: string): void {
    for (const q of this.#queued) if (q.tag === tag) q.dropped = true;
  }

  async #send(text: string, entry: { tag?: string; dropped: boolean }): Promise<void> {
    const wait = () => new Promise((r) => setTimeout(r, this.#opts.pollMs ?? 1500));
    const live = () => { if (entry.dropped) throw new PromptDropped(entry.tag ?? "a prompt"); };
    // The turn before (the hub's, or one picked up after a restart) is over first, and the agent says it is not working.
    const busyEnd = Date.now() + (this.#opts.busyMs ?? 60 * 60_000);
    let word: string | undefined;
    for (;;) {
      live();
      word = undefined;
      const working = this.#turn !== undefined || (await this.#get().then((t) => (word = t.status?.state) === "working", () => false));
      if (!working) break;
      if (Date.now() > busyEnd) throw new Error(`${this.#name} is still busy with its turn before`);
      await wait();
    }
    // A survey of the agent's own would take the prompt as its answer: put away first.
    await this.#putAside().catch(() => {});
    // hc refuses to type into a question on the agent's screen (the text would answer it):
    // wait until the user has answered in Herdr.
    const end = Date.now() + (this.#opts.readyMs ?? 10 * 60_000);
    for (;;) {
      live();
      try {
        // hc pastes only after a few quiet seconds: an agent seen idle must still be idle then.
        // (Its `--if` knows only idle and working; an agent that said "done" is sent to as before.)
        const sent = await this.#cli(["send", "--json", ...(word === "idle" ? ["--if", "idle"] : []), this.#name, text], 90_000);
        // The turn is timed from when the text went in, not from when the hub asked for it.
        this.#turn = { at: Date.now(), busy: false, turn: typeof sent?.turn === "number" ? sent.turn : undefined, text, tag: entry.tag };
        if (sent?.started !== true) await this.#submit(this.#turn);
        return;
      } catch (e) {
        if (e instanceof HcError && e.kind === "status_mismatch") {
          // It started working meanwhile (on something of the user's): wait for that to end.
          while (await this.#get().then((t) => (word = t.status?.state) === "working", () => false)) {
            live();
            if (Date.now() > busyEnd) throw new Error(`${this.#name} is still busy with its turn before`);
            await wait();
          }
          continue;
        }
        if (!(e instanceof HcError && e.kind === "blocked")) throw e;
        if (Date.now() > end) throw new Error(`${this.#name} is waiting for an answer in Herdr`);
        this.#emitStatus("waiting");
        await wait();
      }
    }
  }

  /**
   * The prompt still sits in the agent's input box (its Enter came before the paste was taken):
   * press Enter, a few times at most, until the box is empty or the agent works.
   */
  async #submit(turn: Turn): Promise<void> {
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, Math.min(this.#opts.pollMs ?? 1500, 1000)));
      if (this.#turn !== turn || turn.busy) return;
      if (!(await this.#pending(turn.text!).catch(() => false))) return;
      await this.#pressEnter();
      turn.at = Date.now();
    }
  }

  /** A survey or notice of the agent's own on its screen (ASIDES), answered with the key that puts it away. */
  async #putAside(): Promise<void> {
    const screen = (await this.#screen(0)).slice(-20).join("\n");
    const aside = ASIDES.find((a) => a.re.test(screen));
    if (!aside) return;
    this.#events.emit({ type: "log", message: `${this.#name} shows a question of its own; answering ${aside.key} to put it away` });
    await this.#cli(["keys", this.#name, aside.key], 15_000);
    await new Promise((r) => setTimeout(r, Math.min(this.#opts.pollMs ?? 1500, 1000)));
  }

  /** The prompt left in the agent's input box, submitted. */
  async #pressEnter(): Promise<void> {
    this.#events.emit({ type: "log", message: `${this.#name} left the prompt in its input box; pressing Enter` });
    await this.#cli(["keys", this.#name, "enter"], 15_000).catch(() => {});
  }

  async interrupt(): Promise<void> {
    await this.#cli(["interrupt", "--json", this.#name]).catch(() => {});
  }

  attach(): { argv: string[]; env: Record<string, string> } {
    return { argv: [this.#opts.bin ?? join(homedir(), ".local/bin/hc"), "attach", this.#name], env: this.#opts.session ? { HC_SESSION: this.#opts.session } : {} };
  }

  /** The terminal as text: its screen and `history` lines above it, without the empty lines at its end. */
  async screen(history = 200): Promise<string> {
    const text = await this.#cli(["read", "--lines", String(history), this.#name], 15_000);
    return String(typeof text === "string" ? text : text?.text ?? "").split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  }

  resumeTurn(tag?: string): void {
    this.#turn = { at: Date.now(), busy: this.#status !== undefined && this.#status !== "idle", tag };
  }

  /** Permission prompts are answered in the terminal, by the user. */
  answer(): void {}

  /** A key pressed in the terminal: the user's pick of a choice the CLI shows (read off its screen by the hub). */
  async press(key: string): Promise<void> {
    const keys = key.split(" ").filter(Boolean);
    if (!keys.length || keys.length > 10 || keys.some((k) => !/^(\d|enter|esc|up|down|y|n)$/.test(k))) throw new Error(`not keys the office presses: ${key}`);
    this.#events.emit({ type: "log", message: `${this.#name}: pressing ${key} for the user` });
    await this.#cli(["keys", this.#name, ...keys], 15_000);
  }

  /** Fired: the agent's terminal is ended and removed (its tab in the app closes with it). */
  async stop(): Promise<void> {
    this.detach();
    await this.#cli(["kill", this.#name]).catch(() => {});
    await this.#cli(["rm", this.#name]).catch(() => {});
    this.#emitStatus("offline");
  }

  /** The hub stops but the agent keeps running in herdr-core, to be picked up on the next start. */
  detach(): void {
    for (const q of this.#queued) q.dropped = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /**
   * The app calls a space after its first terminal's folder (a worktree) and a tab by its number:
   * give them the project's and the employee's names. The app takes a moment to show a new
   * terminal, and may not be open at all, which is fine.
   */
  async #nameInApp(): Promise<void> {
    const names = this.#names;
    // An hc session of its own is not the one the user's app shows: its names would only add spaces there.
    if (this.#opts.app === false || (this.#opts.app === undefined && this.#opts.session) || !names || this.#named.busy) return;
    const { space, spaceName, tabName } = names;
    const bin = this.#opts.app ?? join(homedir(), ".local/bin/herdr-app");
    const run = (args: string[]) => new Promise<boolean>((resolve) => execFile(bin, ["do", ...args], { timeout: 10_000 }, (err) => resolve(!err)));
    this.#named = { at: Date.now(), busy: true };
    try {
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, this.#opts.pollMs ?? 1500));
        if (tabName && !(await run(["tab.rename", "--id", this.#name, "--name", tabName]))) continue;
        if (spaceName) await run(["space.rename", "--id", space, "--name", spaceName]);
        return;
      }
    } finally {
      this.#named = { at: Date.now(), busy: false };
    }
  }

  /**
   * The app shows a tab it has no name for by its number, and its space after the folder of its
   * first terminal (a worker's worktree, so another worker's name): named again then, at most
   * once a minute. A tab the user named is left as they named it.
   */
  #renameIfUnnamed(t: HcTerminal): void {
    const where = t.labels?.where;
    if (!where || !this.#names?.tabName || this.#named.busy || Date.now() - this.#named.at < (this.#opts.renameEveryMs ?? 60_000)) return;
    const tab = where.slice(where.lastIndexOf(" / ") + 3);
    if (/^\d+$/.test(tab.trim())) void this.#nameInApp();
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
      this.#renameIfUnnamed(t);
      const word = t.status?.state;
      // Before its first report an agent is still coming up.
      const status: AgentStatus =
        word === "idle" || word === "done" ? "idle" : word === "blocked" ? "waiting" : word === "working" ? "working" : word === "error" ? "idle" : "starting";
      const turn = this.#turn;
      if (turn && status !== "idle") turn.busy = true;
      // The turn is over when the agent has worked and stopped. An agent may read a prompt for
      // a long while before it shows any work, so idle alone says nothing; only after a long
      // quiet is a turn given up on. A prompt that never showed on the screen (typed into an
      // agent that was just ending something) is sent again, once.
      const worked = Boolean(turn) && (turn!.busy || (turn!.turn !== undefined && typeof t.turn === "number" && t.turn > turn!.turn));
      const quiet = turn ? Date.now() - turn.at : 0;
      if (turn && status === "idle" && !worked && !turn.resent && turn.text && quiet > (this.#opts.resendMs ?? 45_000)) {
        turn.resent = true;
        // Still in its input box: sent, not again (that would stack a second copy there), but with Enter.
        if (await this.#pending(turn.text).catch(() => false)) {
          await this.#pressEnter();
          if (this.#turn === turn) turn.at = Date.now();
        } else if (!(await this.#shows(turn.text).catch(() => true))) {
          this.#events.emit({ type: "log", message: `${this.#name} did not take the prompt; sending it again` });
          const sent = await this.#cli(["send", "--json", this.#name, turn.text], 90_000).catch(() => undefined);
          if (this.#turn === turn) Object.assign(turn, { at: Date.now(), turn: typeof sent?.turn === "number" ? sent.turn : turn.turn });
        }
        return;
      }
      if (turn && status === "idle" && (worked || quiet > (this.#opts.quietMs ?? 300_000))) {
        this.#turn = undefined;
        // Given up on without the agent ever working: it never took the prompt. Its screen holds
        // only what it said before, which is no answer to this one; the turn failed.
        if (!worked) {
          this.#events.emit({ type: "log", message: `${this.#name} never took the prompt; giving the turn up` });
          this.#emitStatus(status);
          this.#events.emit({ type: "done", stopReason: "failed", ...forOf(turn) });
          return;
        }
        const last = await this.#lastWords(turn.text).catch(() => "");
        if (last) this.#events.emit({ type: "text", text: last, ...forOf(turn) });
        this.#emitStatus(status);
        this.#events.emit({ type: "done", stopReason: word === "error" ? "failed" : "end_turn", ...forOf(turn) });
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
    const turn = this.#turn;
    if (turn) { this.#turn = undefined; this.#events.emit({ type: "done", stopReason: "failed", ...forOf(turn) }); }
    this.#emitStatus("offline");
  }

  /** The end of what the agent's terminal shows, for when it ends a turn without a report. */
  async #lastWords(prompt?: string): Promise<string> {
    const all = await this.#screen(240);
    // What came after the prompt is the answer; without the prompt in sight, the end of the screen.
    // Found by its first line, which is its own; it ends at its last line, the first after that (the same lines end every prompt).
    const mark = prompt ? markOf(prompt) : "", start = mark ? all.findLastIndex((l) => l.includes(mark)) : -1;
    const tail = prompt ? lastLineOf(prompt) : "", end = start >= 0 && tail ? all.findIndex((l, i) => i >= start && l.includes(tail)) : -1;
    const at = end >= 0 ? end : start;
    const lines = (at >= 0 ? all.slice(at + 1) : all.slice(-30)).filter((l) => !CHROME.some((re) => re.test(l)));
    return lines.slice(-60).join("\n").trim();
  }

  /** The terminal's screen with some of its history, as lines that are not empty. */
  async #screen(history: number): Promise<string[]> {
    const text = await this.#cli(["read", "--lines", String(history), this.#name], 15_000);
    return String(typeof text === "string" ? text : text?.text ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  }

  /** Whether a prompt sits unsent in the agent's input box: pasted (as "[Pasted text #n …]") or typed there. */
  async #pending(prompt: string): Promise<boolean> {
    const mark = markOf(prompt), lines = await this.#screen(0);
    // The box is between the last two rules; what is above them (the prompts already sent, as `> …`) is not in it.
    const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []));
    const box = rules.length >= 2 ? lines.slice(rules.at(-2)! + 1, rules.at(-1)) : lines.slice(-INPUT_AREA);
    return box.some((l) => {
      const held = INPUT_LINE.exec(l)?.[1];
      if (!held) return false;
      if (mark && held.includes(mark)) return true;
      return [...held.matchAll(PASTED)].some((m) => ourPaste(prompt, Number(m[1]), m[2].toLowerCase()));
    });
  }

  /** Whether a prompt is on the agent's screen. */
  async #shows(prompt: string): Promise<boolean> {
    const mark = markOf(prompt);
    return !mark || (await this.#screen(120)).some((l) => l.includes(mark));
  }

  #emitStatus(status: AgentStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#events.emit({ type: "status", status });
  }
}
