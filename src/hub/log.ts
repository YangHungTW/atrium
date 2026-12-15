// The hub's log (under launchd, data/hub.log): every line starts with the local time, a message
// that keeps coming is written once and then counted, and Node's SQLite warning is left out.
// Installed by the real hub at start only: tests read console output as it is.
import { format } from "node:util";

/** How long a message is counted rather than written again, and how often its count is written while it keeps coming. */
export const REPEAT_MS = 10 * 60_000;
/** How many different messages are counted at once: the one seen longest ago is let go (its count written) past it. */
const MAX_KEPT = 200;

const two = (n: number) => String(n).padStart(2, "0");
/** A time as `YYYY-MM-DD HH:MM:SS`, local. */
export function stamp(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

/** What makes two messages the same: their text without a process id (`(node:12345)`), which every child has its own of. */
export function keyOf(message: string): string {
  return message.replace(/\(node:\d+\)/g, "(node:)");
}

// Node says this once per process that opens a database: the hub and each connection that is a Node program.
const SQLITE_WARNING = /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature/;
const TRACE_HINT = /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)$/;
/** A relayed line's `[connection name] ` (or any `[…] `) in front: the follower is matched to its warning by it. */
const SOURCE = /^(\[[^\]]*\] )?/;

interface Seen { text: string; write: (s: string) => void; count: number; last: number; since: number }

/**
 * The log's lines, given one message (one console call) at a time and written with `write`.
 * `now` is the clock (milliseconds), for tests.
 */
export class LogLines {
  #seen = new Map<string, Seen>();
  /** The sources whose last line was the SQLite warning: their next line may be its "(Use `node --trace-warnings`" follower. */
  #warned = new Set<string>();
  #now: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.#now = opts.now ?? Date.now;
  }

  /** Take one message: written (each line stamped), counted as a repeat, or left out as noise. */
  add(message: string, write: (s: string) => void): void {
    const text = this.#quiet(message);
    if (text === undefined) return;
    const now = this.#now(), key = keyOf(text), seen = this.#seen.get(key);
    if (seen && now - seen.last < REPEAT_MS) {
      seen.count++;
      seen.last = now;
      // Kept last in the map (the map's order is who was seen longest ago), its count written now and then while it keeps coming.
      this.#seen.delete(key);
      this.#seen.set(key, seen);
      if (now - seen.since >= REPEAT_MS) this.#told(seen, now);
      return;
    }
    if (seen) this.#let(key, seen);
    // Something new: what was counted before it is said first, so the log keeps its order.
    this.flush();
    write(text.split("\n").map((line) => `${stamp(new Date(now))} ${line}`).join("\n") + "\n");
    this.#seen.set(key, { text, write, count: 0, last: now, since: now });
    for (const [k, s] of this.#seen) {
      if (this.#seen.size <= MAX_KEPT) break;
      this.#let(k, s);
    }
  }

  /**
   * Write every count not written yet (`all`, at shutdown and before a new message), or (on the
   * timer) those due: of a message that stopped coming, or not told of for REPEAT_MS.
   */
  flush(all = true): void {
    const now = this.#now();
    for (const [key, seen] of this.#seen) {
      if (now - seen.last >= REPEAT_MS) this.#let(key, seen);
      else if (all || now - seen.since >= REPEAT_MS) this.#told(seen, now);
    }
  }

  /** Stop counting a message, its count written first. */
  #let(key: string, seen: Seen): void {
    this.#told(seen, this.#now());
    this.#seen.delete(key);
  }

  /** Write how often a message came again since it was last written or counted, and when last. */
  #told(seen: Seen, now: number): void {
    if (!seen.count) return;
    const first = seen.text.split("\n")[0];
    seen.write(`${stamp(new Date(now))} ${first}${seen.text.includes("\n") ? " …" : ""} (repeated ${seen.count} times, the last at ${stamp(new Date(seen.last)).slice(11)})\n`);
    seen.count = 0;
    seen.since = now;
  }

  /** The message without Node's SQLite warning and its follower; undefined when nothing else is left of it. */
  #quiet(message: string): string | undefined {
    const lines = message.replace(/\n+$/, "").split("\n"), kept: string[] = [];
    for (const line of lines) {
      const source = SOURCE.exec(line)![0], rest = line.slice(source.length);
      const after = this.#warned.delete(source);
      if (SQLITE_WARNING.test(rest)) { this.#warned.add(source); continue; }
      if (after && TRACE_HINT.test(rest)) continue;
      kept.push(line);
    }
    return kept.length ? kept.join("\n") : undefined;
  }
}

/**
 * Make console.log, console.info, console.warn and console.error write through a LogLines: what
 * the hub says and what it relays of its connections. Counts are written every minute (the timer
 * does not keep the hub up) and when the process exits.
 */
export function installLog(lines = new LogLines()): LogLines {
  const out = (s: string) => void process.stdout.write(s), err = (s: string) => void process.stderr.write(s);
  console.log = console.info = (...args: unknown[]) => lines.add(format(...args), out);
  console.warn = console.error = (...args: unknown[]) => lines.add(format(...args), err);
  setInterval(() => lines.flush(false), 60_000).unref();
  process.on("exit", () => lines.flush());
  return lines;
}
