// GET /api/live: the pages are told the moment something they show changed, instead of asking every
// few seconds. Only "this part changed" is sent (state, needs, reports), never the data: a page then
// fetches that part, with its ETag, as before. Server-sent events, plain HTTP: they reconnect by
// themselves, carry the session's cookie, and pass a proxy; nothing has to be added to the hub.

import type { ServerResponse } from "node:http";
import type { HubEvent } from "./hub.ts";

export type LiveKind = "state" | "needs" | "reports";

/** What a page has to fetch again after `e`; nothing for what no page shows (spend, the agents' words and logs). */
export function kindsOf(e: HubEvent): LiveKind[] {
  switch (e.type) {
    case "said": return ["reports"];
    case "agent": return ["status", "done", "tool", "permission"].includes(e.event.type) ? ["state"] : [];
    case "spend": case "account": return [];
    case "snapshot": return ["state", "needs", "reports"];
    // the people, their work, the plans and offices: the floor, and what waits on the user
    default: return ["state", "needs"];
  }
}

export interface LiveOptions {
  /** How long changes gather before they are told, in ms: a burst of tool calls is one message. */
  gather?: number;
  /** A comment line this often keeps a proxy from closing a quiet stream, in ms. */
  ping?: number;
  /** The most pages listening at once; the next one is told 429 and asks every few seconds instead. */
  max?: number;
  /** The hub's boot id: a page that sees another one fetches everything again. */
  bootId?: string;
}

export class Live {
  readonly #clients = new Set<ServerResponse>();
  readonly #gather: number;
  readonly #max: number;
  readonly #bootId: string;
  #pending = new Set<LiveKind>();
  #timer: NodeJS.Timeout | null = null;
  readonly #pinger: NodeJS.Timeout;

  constructor(opts: LiveOptions = {}) {
    this.#gather = opts.gather ?? 250;
    this.#max = opts.max ?? 50;
    this.#bootId = opts.bootId ?? "";
    this.#pinger = setInterval(() => { for (const c of this.#clients) c.write(": ping\n\n"); }, opts.ping ?? 25_000);
    this.#pinger.unref();
  }

  get listening(): number {
    return this.#clients.size;
  }

  /** Keep `res` open as a stream; false when there are too many already (the caller answers 429). */
  add(res: ServerResponse, onClose: (fn: () => void) => void): boolean {
    if (this.#clients.size >= this.#max) return false;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ bootId: this.#bootId })}\n\n`);
    this.#clients.add(res);
    onClose(() => this.#clients.delete(res));
    return true;
  }

  /** A hub event: tell its kinds, gathered. */
  event(e: HubEvent): void {
    const kinds = kindsOf(e);
    if (!kinds.length || !this.#clients.size) return;
    for (const k of kinds) this.#pending.add(k);
    this.#timer ??= setTimeout(() => this.flush(), this.#gather);
    this.#timer.unref?.();
  }

  /** Send what gathered now. */
  flush(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#pending.size) return;
    const line = `event: changed\ndata: ${JSON.stringify([...this.#pending].sort())}\n\n`;
    this.#pending = new Set();
    for (const c of this.#clients) c.write(line);
  }

  close(): void {
    clearInterval(this.#pinger);
    if (this.#timer) clearTimeout(this.#timer);
    for (const c of this.#clients) c.end();
    this.#clients.clear();
  }
}
