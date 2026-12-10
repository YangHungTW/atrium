// Requests the hub makes to services on the internet that someone else named (a remote MCP
// server, an OAuth server, a plugin's repository). Such a name may lead back into this computer
// or its network: 127.0.0.1 written another way, a name that resolves there (at once, or only
// the second time it is asked: DNS rebinding), a redirect there, a proxy that reaches it, or a
// public name the user's NAS routes back to the hub (ATRIUM_HOSTS). So: HTTPS only; every
// address a name resolves to is public, or nothing is asked; the connection is made to the
// address that was checked, and checked again once made; every redirect is checked the same
// way; no proxy from the environment; and what comes back is cut at a size and a time.
import { lookup as dnsLookup } from "node:dns/promises";
import { Agent, request as httpsRequest } from "node:https";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";
import { PassThrough, type Readable } from "node:stream";

/** Why a request was not made or not finished. `kind` says which rule it met. */
export class SafeNetError extends Error {
  readonly kind: "blocked" | "redirect" | "timeout" | "too-large" | "failed";
  constructor(message: string, kind: SafeNetError["kind"]) { super(message); this.kind = kind; }
}

// One list for each family: a BlockList also checks an IPv4 address against IPv6 rules (as ::a.b.c.d), and ::/96 would take every one.
const BLOCKED_V4 = new BlockList(), BLOCKED_V6 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED_V4.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  // Unspecified, loopback, IPv4-compatible and IPv4-mapped (an IPv4 address inside, whatever it is).
  ["::", 96], ["::1", 128], ["::ffff:0:0", 96],
  // NAT64, discard, Teredo, ORCHID and documentation, 6to4 (IPv4 inside again).
  ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:10::", 28], ["2001:20::", 28], ["2001:db8::", 32], ["2002::", 16],
  // Unique local, link-local, site-local, multicast.
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) BLOCKED_V6.addSubnet(net, bits, "ipv6");

/** Why an address may not be reached: private, reserved, loopback, link-local, multicast, or with an IPv4 address inside. Undefined: a public one. */
export function blockedAddress(address: string): string | undefined {
  const ip = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(ip);
  if (!family) return `${address} is not an IP address`;
  return (family === 4 ? BLOCKED_V4.check(ip, "ipv4") : BLOCKED_V6.check(ip, "ipv6")) ? `${ip} is a private, local or reserved address` : undefined;
}

const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;

/** The names this hub answers to (ATRIUM_HOSTS, without their ports): a public one may be routed back to it. */
export function hubHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.ATRIUM_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "").replace(/\.$/, "")).filter(Boolean);
}

/**
 * What is wrong with a URL as it is written, before any name is looked up: not https, a user or
 * password in it, a local name, a name of this hub's, an address that is not public (in any of
 * the ways an address can be written: the URL parser makes 2130706433, 0x7f000001, 0177.0.0.1
 * and 127.1 into 127.0.0.1). Undefined: nothing, as far as can be told without DNS.
 */
export function staticUrlProblem(raw: string | URL, opts: { hubHosts?: string[]; allowHosts?: string[] } = {}): string | undefined {
  let url: URL;
  try { url = new URL(String(raw)); } catch { return "that is not a URL"; }
  if (url.protocol !== "https:") return "only https:// addresses are reached";
  if (url.username || url.password) return "an address with a user name or password in it is refused";
  const host = hostOf(url);
  if (!host) return "the address has no host";
  if (isIP(host)) {
    const why = blockedAddress(host);
    if (why) return why;
  } else {
    if (!host.includes(".") || LOCAL_NAME.test(host)) return `${host} is a name on the local network`;
    if ((opts.hubHosts ?? hubHosts()).includes(host)) return `${host} is an address of this office`;
  }
  if (opts.allowHosts && !opts.allowHosts.map((h) => h.toLowerCase()).includes(host)) return `${host} is not one of the hosts allowed here`;
  return undefined;
}

/** The host of a URL, lowercase, without brackets or a final dot. */
const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** A URL fit for a log line or an error: every value of its query, and anything after #, blanked out. */
export function redactUrl(raw: string | URL): string {
  let url: URL;
  try { url = new URL(String(raw)); } catch { return "(not a URL)"; }
  const query = [...url.searchParams.keys()].map((k) => `${encodeURIComponent(k)}=[redacted]`).join("&");
  return `${url.protocol}//${url.host}${url.pathname}${query ? `?${query}` : ""}`;
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** What may come back, counted as it arrives (default 4 MiB). */
  maxBytes?: number;
  /** The whole request, redirects and all (default 60 s); in `stream` mode, until the headers. */
  timeoutMs?: number;
  /** Only these hosts, also after a redirect. */
  allowHosts?: string[];
  /** The body as a stream instead (an event stream): still cut at maxBytes, and after `idleMs` without a byte. */
  stream?: boolean;
  idleMs?: number;
}

export interface SafeResponse {
  status: number;
  headers: IncomingHttpHeaders;
  /** Where it was answered from, after the redirects. */
  url: string;
  body: Buffer;
}
export interface SafeStreamResponse extends Omit<SafeResponse, "body"> {
  stream: Readable;
}

export interface SafeNetDeps {
  /** Every address of a name (dns.lookup with all). */
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
  /** How a request is made (https.request): what the tests replace. */
  request?: typeof httpsRequest;
  /** The names this hub answers to (default: ATRIUM_HOSTS). */
  hubHosts?: () => string[];
  log?: (line: string) => void;
  connectMs?: number;
  headersMs?: number;
  /**
   * Tests only, never from the environment or a file: addresses the socket may turn out to be
   * connected to besides the one that was checked (the test's own server on 127.0.0.1).
   */
  testRemotes?: string[];
}

const MAX_REDIRECTS = 3;
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;

export interface SafeFetch {
  (url: string, opts: SafeFetchOptions & { stream: true }): Promise<SafeStreamResponse>;
  (url: string, opts?: SafeFetchOptions & { stream?: false }): Promise<SafeResponse>;
}

/** A safeFetch with its own resolver, request and limits (for the tests); `safeFetch` is the hub's. */
export function createSafeFetch(deps: SafeNetDeps = {}): SafeFetch {
  const resolve = deps.resolve ?? ((host: string) => dnsLookup(host, { all: true, verbatim: true }));
  const request = deps.request ?? httpsRequest;
  const log = deps.log ?? (() => {});
  const connectMs = deps.connectMs ?? 10_000, headersMs = deps.headersMs ?? 15_000;

  /** The one address a URL is reached at: every address of its name checked, the first one used. */
  async function addressOf(url: URL, allowHosts: string[] | undefined): Promise<{ address: string; family: 4 | 6 }> {
    const problem = staticUrlProblem(url, { hubHosts: (deps.hubHosts ?? hubHosts)(), allowHosts });
    if (problem) throw new SafeNetError(`${redactUrl(url)}: ${problem}`, "blocked");
    const host = hostOf(url);
    if (isIP(host)) return { address: host, family: isIP(host) as 4 | 6 };
    let found: { address: string; family: number }[];
    try { found = await resolve(host); } catch (err: any) { throw new SafeNetError(`${host} could not be looked up: ${err?.code ?? err?.message ?? err}`, "failed"); }
    if (!found.length) throw new SafeNetError(`${host} has no address`, "failed");
    for (const a of found) {
      const why = blockedAddress(a.address);
      if (why) throw new SafeNetError(`${host} resolves to ${why}`, "blocked");
    }
    return { address: found[0].address, family: isIP(found[0].address) as 4 | 6 };
  }

  /** One request to one URL at one checked address: no redirect followed here. */
  function once(url: URL, pinned: { address: string; family: 4 | 6 }, opts: SafeFetchOptions, headers: Record<string, string>, deadline: AbortSignal): Promise<IncomingMessage> {
    return new Promise((done, fail) => {
      const host = hostOf(url);
      const req = request({
        host,
        servername: isIP(host) ? undefined : host,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: opts.method ?? "GET",
        headers: { "accept-encoding": "identity", ...headers, host: url.host },
        // Only to the address that was checked: the name is not looked up again (DNS rebinding).
        lookup: ((_name: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => o?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family)) as any,
        // An agent of its own: none of the environment's proxies (HTTPS_PROXY, NODE_USE_ENV_PROXY), nothing kept alive.
        agent: new Agent({ keepAlive: false, maxSockets: 1, proxyEnv: {} } as any),
        rejectUnauthorized: true,
        signal: deadline,
      }, (res) => { clearTimeout(waiting); done(res); });
      let waiting: NodeJS.Timeout | undefined;
      const stop = (err: SafeNetError) => { clearTimeout(waiting); req.destroy(err); };
      req.on("error", (err: any) => {
        clearTimeout(waiting);
        if (err instanceof SafeNetError) return fail(err);
        if (deadline.aborted) return fail(deadline.reason);
        fail(new SafeNetError(`${redactUrl(url)} could not be reached: ${err?.code ?? err?.message ?? err}`, "failed"));
      });
      req.on("socket", (socket) => {
        waiting = setTimeout(() => stop(new SafeNetError(`${url.host} did not answer within ${Math.round(connectMs / 1000)} s`, "timeout")), connectMs);
        socket.once("secureConnect", () => {
          // Connected where it was meant to be, and nowhere private (whatever a lookup in between said).
          const remote = String(socket.remoteAddress ?? "").replace(/^::ffff:(?=\d+\.)/, "");
          if (!deps.testRemotes?.includes(remote) && (remote !== pinned.address || blockedAddress(remote))) return stop(new SafeNetError(`${url.host} was connected to ${remote || "an unknown address"}, not the address checked`, "blocked"));
          clearTimeout(waiting);
          waiting = setTimeout(() => stop(new SafeNetError(`${url.host} sent no answer within ${Math.round(headersMs / 1000)} s`, "timeout")), headersMs);
        });
      });
      req.end(opts.body);
    });
  }

  /** The body, counted as it comes: past maxBytes, it is stopped. */
  function capped(res: IncomingMessage, url: URL, max: number, idleMs?: number): PassThrough {
    const out = new PassThrough();
    let got = 0, idle: NodeJS.Timeout | undefined;
    const tooLarge = () => new SafeNetError(`${url.host} sent more than ${max} bytes: stopped`, "too-large");
    const fail = (err: Error) => { clearTimeout(idle); res.destroy(); out.destroy(err); };
    const awake = () => { if (idleMs) { clearTimeout(idle); idle = setTimeout(() => fail(new SafeNetError(`${url.host} sent nothing for ${Math.round(idleMs / 1000)} s`, "timeout")), idleMs); } };
    if (Number(res.headers["content-length"]) > max) { queueMicrotask(() => fail(tooLarge())); return out; }
    awake();
    res.on("data", (chunk: Buffer) => {
      got += chunk.length;
      if (got > max) return fail(tooLarge());
      awake();
      out.write(chunk);
    });
    res.on("end", () => { clearTimeout(idle); out.end(); });
    res.on("error", (err) => fail(err instanceof SafeNetError ? err : new SafeNetError(`${url.host} stopped answering: ${err.message}`, "failed")));
    out.on("close", () => { clearTimeout(idle); if (!res.complete) res.destroy(); });
    return out;
  }

  async function safeFetch(raw: string, opts: SafeFetchOptions = {}): Promise<SafeResponse | SafeStreamResponse> {
    const timeoutMs = opts.timeoutMs ?? 60_000, max = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new SafeNetError(`${redactUrl(raw)} did not finish within ${Math.round(timeoutMs / 1000)} s`, "timeout")), timeoutMs);
    timer.unref?.();
    let url: URL;
    try { url = new URL(raw); } catch { clearTimeout(timer); throw new SafeNetError("that is not a URL", "blocked"); }
    let method = (opts.method ?? "GET").toUpperCase(), body = opts.body, headers = { ...(opts.headers ?? {}) };
    try {
      for (let hop = 0; ; hop++) {
        const pinned = await addressOf(url, opts.allowHosts);
        if (deadline.signal.aborted) throw deadline.signal.reason;
        const res = await once(url, pinned, { ...opts, method, body }, headers, deadline.signal);
        log(`[net] ${method} ${redactUrl(url)} -> ${res.statusCode}`);
        const location = res.headers.location;
        if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode) && location) {
          res.resume();
          if (hop >= MAX_REDIRECTS) throw new SafeNetError(`${redactUrl(raw)} redirected more than ${MAX_REDIRECTS} times`, "redirect");
          let next: URL;
          try { next = new URL(location, url); } catch { throw new SafeNetError(`${url.host} redirected to something that is not a URL`, "redirect"); }
          if (next.protocol !== "https:") throw new SafeNetError(`${url.host} redirected to ${redactUrl(next)}: only https:// is followed`, "redirect");
          // Another origin is not given what was meant for this one.
          if (next.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(authorization|cookie|proxy-authorization)$/i.test(k)));
          if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && method !== "GET" && method !== "HEAD")) {
            method = "GET";
            body = undefined;
            headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^content-(type|length)$/i.test(k)));
          }
          url = next;
          continue;
        }
        const head = { status: res.statusCode ?? 0, headers: res.headers, url: url.href };
        if (opts.stream) {
          // From here the stream has its own limits (size, idle); the deadline was until the answer began.
          clearTimeout(timer);
          return { ...head, stream: capped(res, url, max, opts.idleMs ?? 5 * 60_000) };
        }
        const chunks: Buffer[] = [];
        const stream = capped(res, url, max);
        await new Promise<void>((done, fail) => {
          deadline.signal.addEventListener("abort", () => { stream.destroy(deadline.signal.reason); res.destroy(); }, { once: true });
          stream.on("data", (c: Buffer) => chunks.push(c));
          stream.on("end", done);
          stream.on("error", fail);
        });
        return { ...head, body: Buffer.concat(chunks) };
      }
    } catch (err: any) {
      const e = err instanceof SafeNetError ? err : new SafeNetError(`${redactUrl(url)}: ${err?.message ?? err}`, "failed");
      log(`[net] ${method} ${redactUrl(url)} refused or failed: ${e.message}`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  return safeFetch as SafeFetch;
}

/** The hub's own: the system's resolver, https, ATRIUM_HOSTS. */
export const safeFetch: SafeFetch = createSafeFetch();
