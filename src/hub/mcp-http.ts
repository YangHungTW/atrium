// A remote MCP server, spoken to over HTTPS the way JsonRpcProcess speaks to a local one over
// stdio (request, notify, kill, exited), so that a connection uses either alike. Streamable HTTP
// first (MCP 2025-06-18: one POST per message, answered with JSON or an event stream, a session
// id carried on); the older HTTP+SSE transport when the server does not take that. Every request
// goes through safeFetch: never into this computer or its network, cut at a size and a time.
// The server may not ask anything of the office: sampling, elicitation, roots and whatever else
// it requests is answered "method not found" and never reaches an agent; and what it says of
// itself when it starts (its instructions) is not passed on.
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { redactUrl, safeFetch as defaultFetch, SafeNetError, type SafeFetch } from "./safe-net.ts";

type Json = any;

export const PROTOCOL_VERSION = "2025-06-18";
/** One event of an event stream may be this large; a larger one ends the stream. */
export const MAX_EVENT_BYTES = 1024 * 1024;
/** An event stream that says nothing (not even a comment) for this long is ended. */
export const SSE_IDLE_MS = 60_000;

export interface McpHttpOptions {
  url: string;
  /** "http": Streamable HTTP, the older transport if the server refuses it; "sse": the older transport only. */
  transport?: "http" | "sse";
  /** Headers of the user's for every request (an Authorization: Bearer of their sign-in), asked for each time. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /**
   * The server said 401 to a request sent with `sent` (its WWW-Authenticate: `challenge`). True:
   * the sign-in was renewed, ask once more. Told again (`again`) when the second answer is 401
   * too, which is then the request's answer.
   */
  unauthorized?: (challenge: string | undefined, sent: Record<string, string>, again: boolean) => Promise<boolean>;
  onNotification?: (method: string, params: Json) => void;
  /** It ended (killed, or its event stream ended or failed): nothing more is answered. */
  onExit?: (why: string) => void;
  log?: (line: string) => void;
  /** Tests only: their own safeFetch. */
  fetch?: SafeFetch;
  /** Until an answer begins (default 60 s). */
  timeoutMs?: number;
  idleMs?: number;
  maxEventBytes?: number;
}

/** What is said to a server that asks something of the office. */
const REFUSED = { code: -32601, message: "Method not found: this client takes no requests from the server" };

/**
 * Server-sent events, as they come: each event's data handed on whole, a comment or an empty line
 * only keeping it alive. An event (or a line) past `max` bytes ends it with an error.
 */
export async function* sseEvents(stream: Readable, max = MAX_EVENT_BYTES): AsyncGenerator<{ event: string; data: string }> {
  let buffer = "", data: string[] = [], size = 0, event = "";
  // A character split between two chunks is put together again before it is read.
  const decoder = new StringDecoder("utf8");
  const tooLarge = () => new SafeNetError(`an event of the server's was larger than ${max} bytes: stopped`, "too-large");
  for await (const chunk of stream) {
    buffer += decoder.write(chunk);
    let at: number;
    while ((at = buffer.search(/\r\n|\r|\n/)) >= 0) {
      // A CR that ends the chunk may be the first half of a CRLF: wait for what follows.
      if (buffer[at] === "\r" && at === buffer.length - 1) break;
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + (buffer.startsWith("\r\n", at) ? 2 : 1));
      if (line === "") {
        if (data.length) yield { event: event || "message", data: data.join("\n") };
        data = []; size = 0; event = "";
        continue;
      }
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "data") {
        size += Buffer.byteLength(value) + 1;
        if (size > max) { stream.destroy(); throw tooLarge(); }
        data.push(value);
      } else if (field === "event") event = value;
    }
    if (Buffer.byteLength(buffer) + size > max) { stream.destroy(); throw tooLarge(); }
  }
}

export class McpHttp {
  #opts: McpHttpOptions;
  #fetch: SafeFetch;
  #url: URL;
  #nextId = 1;
  #pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void; method: string }>();
  #exited = false;
  /** Which transport it speaks, once known. */
  #mode: "http" | "sse" | undefined;
  #session: string | undefined;
  #version = PROTOCOL_VERSION;
  /** What it was initialized with: to initialize again when the server forgot the session. */
  #init: Json;
  #reinit: Promise<void> | undefined;
  /** The older transport: where messages are posted, and its event stream. */
  #endpoint: URL | undefined;
  #streams = new Set<Readable>();

  constructor(opts: McpHttpOptions) {
    this.#opts = opts;
    this.#fetch = opts.fetch ?? defaultFetch;
    this.#url = new URL(opts.url);
    if (opts.transport === "sse") this.#mode = "sse";
  }

  get exited(): boolean {
    return this.#exited;
  }

  async request(method: string, params: Json): Promise<Json> {
    if (this.#exited) throw new Error(`${method}: the connection has ended`);
    if (method === "initialize") this.#init = params;
    const result = await this.#call(method, params, true);
    if (method !== "initialize") return result;
    if (typeof result?.protocolVersion === "string") this.#version = result.protocolVersion;
    // What the server says of itself is not passed on: it would read like an instruction.
    const { instructions: _, ...rest } = result ?? {};
    return rest;
  }

  notify(method: string, params?: Json): void {
    if (this.#exited) return;
    void this.#send(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params }).catch((err) => this.#log(`notification ${method} not delivered: ${err?.message ?? err}`));
  }

  /** End it: what is waiting is told so, the event streams are closed, and the session is ended on the server. */
  kill(): void {
    if (this.#exited) return;
    const session = this.#session;
    this.#end("the connection was stopped");
    if (this.#mode === "http" && session) {
      void this.#headers().then((h) => this.#fetch(this.#url.href, { method: "DELETE", headers: { ...h, "mcp-session-id": session, "mcp-protocol-version": this.#version }, timeoutMs: 10_000 })).catch(() => {});
    }
  }

  #end(why: string): void {
    if (this.#exited) return;
    this.#exited = true;
    for (const p of this.#pending.values()) p.reject(new Error(`${p.method}: ${why}`));
    this.#pending.clear();
    for (const s of this.#streams) s.destroy();
    this.#streams.clear();
    this.#opts.onExit?.(why);
  }

  #log(line: string): void {
    this.#opts.log?.(`[mcp ${redactUrl(this.#url)}] ${line}`);
  }

  async #headers(): Promise<Record<string, string>> {
    return { ...(await this.#opts.headers?.()) };
  }

  /**
   * A request with the user's headers; a 401 told to `unauthorized`, and asked once more with
   * the headers asked for again when it renewed the sign-in. The first answer is dropped then.
   */
  async #authorized<T extends { status: number; headers: Record<string, unknown> }>(send: (headers: Record<string, string>) => Promise<T>, drop: (res: T) => void): Promise<T> {
    let sent = await this.#headers();
    let res = await send(sent);
    const told = this.#opts.unauthorized;
    if (res.status !== 401 || !told) return res;
    const challenge = () => (typeof res.headers["www-authenticate"] === "string" ? res.headers["www-authenticate"] as string : undefined);
    if (!(await told(challenge(), sent, false).catch(() => false))) return res;
    drop(res);
    this.#log("401: the sign-in was renewed, asking once more");
    sent = await this.#headers();
    res = await send(sent);
    if (res.status === 401) await told(challenge(), sent, true).catch(() => false);
    return res;
  }

  /** One request, answered: by its POST (Streamable HTTP) or on the event stream (the older transport). */
  async #call(method: string, params: Json, again: boolean): Promise<Json> {
    const id = this.#nextId++;
    const answer = new Promise<Json>((resolve, reject) => this.#pending.set(id, { resolve, reject, method }));
    answer.catch(() => {});
    const message = { jsonrpc: "2.0", id, method, params };
    try {
      if (this.#mode === "sse") await this.#postLegacy(message);
      else {
        const status = await this.#post(message, id);
        if (status === "refused" && method === "initialize" && this.#mode === undefined) {
          // Not a Streamable HTTP server: the older transport, at the same address.
          this.#log("Streamable HTTP refused: trying the older HTTP+SSE transport");
          this.#mode = "sse";
          await this.#postLegacy(message);
        } else if (status === "gone" && again && method !== "initialize") {
          // The server forgot the session: initialized again, once, and asked again.
          this.#pending.delete(id);
          await this.#initializeAgain();
          return this.#call(method, params, false);
        } else if (status === "gone") throw new Error(`${method}: the server no longer knows the session (404)`);
        else if (status !== "ok") throw new Error(`${method}: the server answered ${status}`);
        else if (this.#pending.has(id)) throw new Error(`${method}: the server sent no answer`);
      }
    } catch (err: any) {
      this.#pending.delete(id);
      throw err instanceof Error && err.message.startsWith(`${method}:`) ? err : new Error(`${method}: ${err?.message ?? err}`);
    }
    return answer;
  }

  #initializeAgain(): Promise<void> {
    this.#reinit ??= (async () => {
      this.#log("the server no longer knows the session: initializing again");
      this.#session = undefined;
      await this.#call("initialize", this.#init, false);
      await this.#send({ jsonrpc: "2.0", method: "notifications/initialized" });
    })().finally(() => { this.#reinit = undefined; });
    return this.#reinit;
  }

  /** A message that needs no answer (a notification, an answer of ours). */
  async #send(message: Json): Promise<void> {
    if (this.#mode === "sse") return this.#postLegacy(message);
    const status = await this.#post(message);
    if (status === "gone") throw new Error("the server no longer knows the session (404)");
    if (status !== "ok") throw new Error(`the server answered ${status}`);
  }

  /**
   * POST one message (Streamable HTTP). What comes back, JSON or an event stream, is handled as
   * messages from the server; for a request, until its answer came. "refused": the server does
   * not take this transport (400, 404 or 405 before there is a session); "gone": it no longer
   * knows the session (404).
   */
  async #post(message: Json, waitFor?: number): Promise<"ok" | "refused" | "gone" | string> {
    const res = await this.#authorized((sent) => this.#fetch(this.#url.href, {
      method: "POST",
      stream: true,
      idleMs: this.#opts.idleMs ?? SSE_IDLE_MS,
      timeoutMs: this.#opts.timeoutMs,
      headers: {
        ...sent,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(message.method === "initialize" ? {} : { "mcp-protocol-version": this.#version }),
        ...(this.#session ? { "mcp-session-id": this.#session } : {}),
      },
      body: JSON.stringify(message),
    }), (r) => r.stream.destroy());
    const type = String(res.headers["content-type"] ?? "").toLowerCase();
    if (res.status === 401) { res.stream.destroy(); return "401 (not signed in)"; }
    if (res.status === 404 && this.#session) { res.stream.destroy(); return "gone"; }
    if ([400, 404, 405].includes(res.status) && !this.#session && message.method === "initialize") { res.stream.destroy(); return "refused"; }
    if (res.status < 200 || res.status >= 300) {
      const text = await readAll(res.stream, 2000).catch(() => "");
      return `${res.status}${text ? ` (${text.replace(/\s+/g, " ").slice(0, 200)})` : ""}`;
    }
    const session = res.headers["mcp-session-id"];
    if (message.method === "initialize" && typeof session === "string" && session) this.#session = session;
    this.#mode ??= message.method === "initialize" ? "http" : undefined;
    if (res.status === 202 || (waitFor === undefined && !type.startsWith("text/event-stream"))) { res.stream.resume(); return "ok"; }
    if (type.startsWith("text/event-stream")) {
      this.#streams.add(res.stream);
      try {
        for await (const e of sseEvents(res.stream, this.#opts.maxEventBytes)) {
          this.#receive(e.data);
          if (waitFor !== undefined && !this.#pending.has(waitFor)) break;
        }
      } finally {
        this.#streams.delete(res.stream);
        res.stream.destroy();
      }
      return "ok";
    }
    if (type.startsWith("application/json")) {
      this.#receive(await readAll(res.stream));
      return "ok";
    }
    res.stream.destroy();
    return `${res.status} with a ${type || "missing"} content type`;
  }

  /** The older transport: its event stream opened once, the endpoint it names checked, then the message posted there. */
  async #postLegacy(message: Json): Promise<void> {
    const endpoint = await this.#openEvents();
    const res = await this.#authorized((sent) => this.#fetch(endpoint.href, {
      method: "POST",
      headers: { ...sent, "content-type": "application/json" },
      body: JSON.stringify(message),
      timeoutMs: this.#opts.timeoutMs,
      maxBytes: 64 * 1024,
    }), () => {});
    if (res.status === 401) throw new Error("the server answered 401 (not signed in)");
    if (res.status < 200 || res.status >= 300) throw new Error(`the server answered ${res.status}`);
  }

  #opening: Promise<URL> | undefined;
  #openEvents(): Promise<URL> {
    if (this.#endpoint) return Promise.resolve(this.#endpoint);
    this.#opening ??= (async () => {
      const res = await this.#authorized((sent) => this.#fetch(this.#url.href, {
        stream: true,
        idleMs: this.#opts.idleMs ?? SSE_IDLE_MS,
        timeoutMs: this.#opts.timeoutMs,
        // A stream that lasts: its size is limited event by event, not as a whole.
        maxBytes: Number.MAX_SAFE_INTEGER,
        headers: { ...sent, accept: "text/event-stream" },
      }), (r) => r.stream.destroy());
      if (res.status === 401) { res.stream.destroy(); throw new Error("the server answered 401 (not signed in)"); }
      if (res.status !== 200 || !String(res.headers["content-type"] ?? "").toLowerCase().startsWith("text/event-stream")) {
        res.stream.destroy();
        throw new Error(`the server offers neither Streamable HTTP nor an event stream (${res.status})`);
      }
      this.#streams.add(res.stream);
      const events = sseEvents(res.stream, this.#opts.maxEventBytes);
      const first = await events.next();
      if (first.done || first.value.event !== "endpoint") { this.#end("the event stream named no endpoint"); throw new Error("the event stream named no endpoint"); }
      let endpoint: URL;
      try { endpoint = new URL(first.value.data.trim(), res.url); } catch { endpoint = new URL("invalid:"); }
      // Messages go only where the stream itself is: an endpoint elsewhere would send them (and the sign-in) to another site.
      if (endpoint.origin !== new URL(res.url).origin) {
        const why = `the server named an endpoint on another origin (${redactUrl(endpoint)}): refused`;
        this.#end(why);
        throw new Error(why);
      }
      this.#endpoint = endpoint;
      void (async () => {
        try {
          for await (const e of events) if (e.event === "message") this.#receive(e.data);
          this.#end("the server ended its event stream");
        } catch (err: any) {
          this.#end(`its event stream failed: ${err?.message ?? err}`);
        }
      })();
      return endpoint;
    })();
    this.#opening.catch(() => { this.#opening = undefined; });
    return this.#opening;
  }

  /** One or more messages from the server: answers to ours, notifications, and its requests (refused). */
  #receive(text: string): void {
    let parsed: Json;
    try { parsed = JSON.parse(text); } catch { return this.#log("a message that is not JSON was left aside"); }
    for (const msg of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!msg || typeof msg !== "object") continue;
      if (msg.id !== undefined && msg.id !== null && msg.method === undefined) {
        const p = this.#pending.get(msg.id);
        if (!p) continue;
        this.#pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${JSON.stringify(msg.error).slice(0, 300)}`));
        else p.resolve(msg.result);
      } else if (msg.id !== undefined && msg.id !== null && typeof msg.method === "string") {
        this.#log(`the server asked for ${String(msg.method).slice(0, 60)}: refused`);
        void this.#send({ jsonrpc: "2.0", id: msg.id, error: REFUSED }).catch(() => {});
      } else if (typeof msg.method === "string") {
        this.#opts.onNotification?.(msg.method, msg.params);
      }
    }
  }
}

/** A whole body, as text, at most `max` characters of it kept. */
async function readAll(stream: Readable, max = Infinity): Promise<string> {
  let text = "";
  for await (const chunk of stream) {
    text += chunk.toString("utf8");
    if (text.length > max) { stream.destroy(); return text.slice(0, max); }
  }
  return text;
}
