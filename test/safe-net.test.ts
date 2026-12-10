// The hub's requests to the internet: never into this computer or its network, however the
// address is written, looked up or redirected; no proxy; cut at a size and a time.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer, request as httpsRequest, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { blockedAddress, createSafeFetch, hubHosts, redactUrl, SafeNetError, staticUrlProblem, type SafeNetDeps } from "../src/hub/safe-net.ts";
import { tmp } from "./repo.ts";

let server: Server, port = 0, cert = "", certDir = "", connections = 0;
const seen: { url: string; headers: Record<string, unknown> }[] = [];

before(async () => {
  // A certificate of our own for the names the test's DNS gives out: checked like any other.
  certDir = tmp("atrium-tls-");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(certDir, "key.pem"), "-out", join(certDir, "cert.pem"), "-days", "1", "-subj", "/CN=mcp.example.com", "-addext", "subjectAltName=DNS:mcp.example.com,DNS:other.example.com"], { stdio: "ignore" });
  cert = readFileSync(join(certDir, "cert.pem"), "utf8");
  server = createServer({ key: readFileSync(join(certDir, "key.pem")), cert }, (req, res) => {
    const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
    seen.push({ url: url.href, headers: req.headers });
    const go = (to: string, status = 302) => { res.writeHead(status, { location: to }); res.end(); };
    const chain = /^\/chain\/(\d+)$/.exec(url.pathname);
    if (chain) return Number(chain[1]) ? go(`/chain/${Number(chain[1]) - 1}`) : res.end("end of chain");
    switch (url.pathname) {
      case "/echo": res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ host: req.headers.host, authorization: req.headers.authorization ?? null, method: req.method }));
      case "/to-local": return go("https://127.0.0.1/echo");
      case "/to-local-name": return go("https://intranet.example.com/echo");
      case "/to-http": return go("http://mcp.example.com/echo");
      case "/same": return go("/echo");
      case "/cross": return go("https://other.example.com/echo");
      case "/endless": {
        res.writeHead(200);
        const chunk = Buffer.alloc(64 * 1024, 120);
        const more = () => { while (!res.destroyed && res.write(chunk)); };
        res.on("drain", more);
        return more();
      }
      case "/announced": res.writeHead(200, { "content-length": String(5 * 1024 * 1024) }); return res.write("x");
      case "/slow": {
        res.writeHead(200);
        const t = setInterval(() => (res.destroyed ? clearInterval(t) : res.write("x")), 1000);
        return res.on("close", () => clearInterval(t));
      }
      case "/silent": return;
      default: res.end("ok");
    }
  });
  server.on("secureConnection", () => connections++);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(() => { server.closeAllConnections?.(); server.close(); });

/**
 * A safeFetch whose DNS is the test's and whose requests reach the test's server: the address
 * it pinned is recorded, and the socket is then made to 127.0.0.1 (allowed by testRemotes only).
 */
function make(dns: Record<string, string[] | (() => string[])> = { "mcp.example.com": ["1.2.3.4"], "other.example.com": ["5.6.7.8"], "intranet.example.com": ["10.1.2.3"] }, extra: SafeNetDeps = {}) {
  const lines: string[] = [], pinned: string[] = [];
  let requests = 0, lookups = 0;
  const deps: SafeNetDeps = {
    resolve: async (host) => {
      lookups++;
      const a = dns[host];
      if (!a) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
      return (typeof a === "function" ? a() : a).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    },
    request: ((o: any, cb: any) => {
      requests++;
      return httpsRequest({ ...o, port, ca: cert, lookup: (name: string, lo: any, lcb: any) => o.lookup(name, lo, (_e: unknown, a: any) => {
        pinned.push(Array.isArray(a) ? a[0].address : a);
        return lo?.all ? lcb(null, [{ address: "127.0.0.1", family: 4 }]) : lcb(null, "127.0.0.1", 4);
      }) }, cb);
    }) as any,
    hubHosts: () => ["nas.example.com"],
    log: (l) => lines.push(l),
    testRemotes: ["127.0.0.1"],
    ...extra,
  };
  return { fetch: createSafeFetch(deps), lines, pinned, get requests() { return requests; }, get lookups() { return lookups; } };
}

const refused = (kind: SafeNetError["kind"], pattern?: RegExp) => (err: unknown) => {
  assert.ok(err instanceof SafeNetError, `a SafeNetError, not ${err}`);
  assert.equal(err.kind, kind, err.message);
  if (pattern) assert.match(err.message, pattern);
  return true;
};

test("every way of writing a local or private address is refused before any connection is made", async () => {
  const hosts = ["127.0.0.1", "2130706433", "0x7f000001", "0177.0.0.1", "127.1", "0", "[::1]", "[::]", "[::ffff:127.0.0.1]", "[::ffff:a00:102]", "[64:ff9b::a00:102]", "[2002:a00:102::]", "[fe80::1]", "[fd00::1]", "169.254.169.254", "100.64.0.1", "198.18.0.1", "224.0.0.1", "localhost.", "x.local", "a.localhost", "db.internal", "nas.lan", "printer.home.arpa", "intranet", "nas.example.com"];
  const t = make(), before = connections;
  for (const h of hosts) await assert.rejects(t.fetch(`https://${h}/echo`), refused("blocked"), h);
  assert.equal(t.requests, 0, "no request was made");
  assert.equal(t.lookups, 0, "nothing was even looked up");
  assert.equal(connections, before, "the server saw no connection");
  // Neither another scheme nor a user name in the address.
  await assert.rejects(t.fetch("http://mcp.example.com/echo"), refused("blocked", /only https/));
  await assert.rejects(t.fetch("https://user:pw@mcp.example.com/echo"), refused("blocked", /user name or password/));
  assert.equal(t.requests, 0);
});

test("the names this hub answers to (ATRIUM_HOSTS) are refused: a public one may be routed back to it", async () => {
  assert.deepEqual(hubHosts({ ATRIUM_HOSTS: "nas.example.com:4800, Office.Example.org ,[fd00::5]:4800" }), ["nas.example.com", "office.example.org", "fd00::5"]);
  const was = process.env.ATRIUM_HOSTS;
  process.env.ATRIUM_HOSTS = "office.example.org:4800";
  try {
    const t = make({ "office.example.org": ["1.2.3.4"] }, { hubHosts: undefined });
    await assert.rejects(t.fetch("https://office.example.org/echo"), refused("blocked", /address of this office/));
    await assert.rejects(t.fetch("https://OFFICE.example.org./echo"), refused("blocked", /address of this office/));
    assert.equal(t.requests, 0);
  } finally {
    if (was === undefined) delete process.env.ATRIUM_HOSTS; else process.env.ATRIUM_HOSTS = was;
  }
});

test("what is written down alone: staticUrlProblem and blockedAddress, for whoever checks an address before it is used", () => {
  assert.equal(staticUrlProblem("https://mcp.example.com/sse"), undefined);
  assert.equal(staticUrlProblem("https://1.2.3.4/"), undefined);
  assert.match(String(staticUrlProblem("https://0x7f000001/")), /127\.0\.0\.1/);
  assert.match(String(staticUrlProblem("not a url")), /not a URL/);
  assert.match(String(staticUrlProblem("https://mcp.example.com/", { allowHosts: ["github.com"] })), /not one of the hosts allowed/);
  for (const a of ["10.0.0.1", "172.31.255.255", "192.168.1.1", "192.0.2.1", "198.51.100.1", "203.0.113.9", "240.0.0.1", "255.255.255.255", "::ffff:8.8.8.8", "2001:db8::1", "ff02::1", "fc00::1"]) assert.ok(blockedAddress(a), a);
  for (const a of ["1.2.3.4", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"]) assert.equal(blockedAddress(a), undefined, a);
});

test("a name with a private address among its addresses is refused; one that changes its answer (DNS rebinding) is reached at the address checked", async () => {
  const mixed = make({ "mcp.example.com": ["1.2.3.4", "10.0.1.2"] });
  await assert.rejects(mixed.fetch("https://mcp.example.com/echo"), refused("blocked", /10\.0\.1\.2/));
  assert.equal(mixed.requests, 0);

  let asked = 0;
  const rebinding = make({ "mcp.example.com": () => (asked++ ? ["127.0.0.1"] : ["1.2.3.4"]) });
  const res = await rebinding.fetch("https://mcp.example.com/echo");
  assert.equal(res.status, 200);
  assert.deepEqual(rebinding.pinned, ["1.2.3.4"], "connected to the address that was checked");
  assert.equal(asked, 1, "the name was looked up once, and not again when connecting");
});

test("connected somewhere else than the address checked: refused once the socket is up", async () => {
  // Without testRemotes, the test's own server on 127.0.0.1 is what a rebinding would reach.
  const t = make(undefined, { testRemotes: undefined });
  await assert.rejects(t.fetch("https://mcp.example.com/echo"), refused("blocked", /connected to 127\.0\.0\.1, not the address checked/));
});

test("redirects: each one checked again, at most 3, never to http, and another origin gets no Authorization", async () => {
  const t = make();
  await assert.rejects(t.fetch("https://mcp.example.com/to-local"), refused("blocked", /127\.0\.0\.1/));
  await assert.rejects(t.fetch("https://mcp.example.com/to-local-name"), refused("blocked", /10\.1\.2\.3/));
  await assert.rejects(t.fetch("https://mcp.example.com/to-http"), refused("redirect", /only https/));
  assert.equal((await t.fetch("https://mcp.example.com/chain/3")).body.toString(), "end of chain");
  await assert.rejects(t.fetch("https://mcp.example.com/chain/4"), refused("redirect", /more than 3/));

  const auth = { authorization: "Bearer secret-token" };
  const same = JSON.parse((await t.fetch("https://mcp.example.com/same", { headers: auth })).body.toString());
  assert.equal(same.authorization, "Bearer secret-token", "the same origin keeps it");
  const cross = await t.fetch("https://mcp.example.com/cross", { headers: auth });
  assert.equal(cross.url, "https://other.example.com/echo");
  assert.deepEqual(JSON.parse(cross.body.toString()), { host: "other.example.com", authorization: null, method: "GET" });
  assert.equal(seen.at(-1)!.headers.authorization, undefined, "the other origin's server never saw it");
  assert.equal(t.pinned.at(-1), "5.6.7.8", "the other host was looked up and checked itself");

  const allowed = make();
  await assert.rejects(allowed.fetch("https://mcp.example.com/cross", { allowHosts: ["mcp.example.com"] }), refused("blocked", /other\.example\.com is not one of the hosts allowed/));
});

/** A proxy that counts who comes to it, and lets nobody through. */
async function proxy(): Promise<{ server: HttpServer; port: number; count: () => number }> {
  let n = 0;
  const p = createHttpServer((_q, s) => { n++; s.writeHead(502); s.end(); });
  p.on("connect", (_q, socket) => { n++; socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); });
  p.on("connection", () => n++);
  await new Promise<void>((r) => p.listen(0, "127.0.0.1", r));
  return { server: p, port: (p.address() as AddressInfo).port, count: () => n };
}

test("a proxy in the environment is not used: HTTPS_PROXY, and NODE_USE_ENV_PROXY in a fresh node", async (t) => {
  const px = await proxy();
  t.after(() => { px.server.closeAllConnections(); px.server.close(); });
  const keys = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"];
  const was = keys.map((k) => process.env[k]);
  for (const k of keys) process.env[k] = `http://127.0.0.1:${px.port}`;
  try {
    const res = await make().fetch("https://mcp.example.com/echo");
    assert.equal(res.status, 200);
  } finally {
    keys.forEach((k, i) => (was[i] === undefined ? delete process.env[k] : (process.env[k] = was[i])));
  }
  // NODE_USE_ENV_PROXY is read when node starts: a node of its own, started with it.
  const script = join(tmp("atrium-proxy-"), "run.ts");
  writeFileSync(script, `
import { request } from "node:https";
import { createSafeFetch } from ${JSON.stringify(fileURLToPath(new URL("../src/hub/safe-net.ts", import.meta.url)))};
const ca = ${JSON.stringify(cert)};
const f = createSafeFetch({
  resolve: async () => [{ address: "1.2.3.4", family: 4 }],
  hubHosts: () => [],
  testRemotes: ["127.0.0.1"],
  request: (o, cb) => request({ ...o, port: ${port}, ca, lookup: (n, lo, lcb) => (lo?.all ? lcb(null, [{ address: "127.0.0.1", family: 4 }]) : lcb(null, "127.0.0.1", 4)) }, cb),
});
const r = await f("https://mcp.example.com/echo");
console.log(r.status);
`);
  const out = await new Promise<string>((done, fail) => execFile(process.execPath, [script], { env: { ...process.env, NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: `http://127.0.0.1:${px.port}`, NODE_EXTRA_CA_CERTS: join(certDir, "cert.pem") } }, (err, o, e) => (err ? fail(new Error(`${err.message}\n${e}`)) : done(o))));
  assert.equal(out.trim(), "200");
  assert.equal(px.count(), 0, "nothing went to the proxy");
});

test("too much or too slow: an endless answer is stopped at 4 MiB, a trickle at the deadline, silence at the header wait", async () => {
  const t = make();
  const started = Date.now();
  await assert.rejects(t.fetch("https://mcp.example.com/endless"), refused("too-large", /more than 4194304 bytes/));
  assert.ok(Date.now() - started < 20_000);
  await assert.rejects(t.fetch("https://mcp.example.com/endless", { maxBytes: 1000 }), refused("too-large", /more than 1000 bytes/));
  await assert.rejects(t.fetch("https://mcp.example.com/announced"), refused("too-large"));
  await assert.rejects(t.fetch("https://mcp.example.com/slow", { timeoutMs: 2500 }), refused("timeout", /did not finish within 3 s|within 2 s/));
  const quiet = make(undefined, { headersMs: 300 });
  await assert.rejects(quiet.fetch("https://mcp.example.com/silent"), refused("timeout", /sent no answer/));

  // As a stream (an event stream): the same size limit, and an idle limit of its own.
  const s = await t.fetch("https://mcp.example.com/endless", { stream: true, maxBytes: 200_000 });
  await assert.rejects((async () => { for await (const _ of s.stream); })(), refused("too-large", /more than 200000 bytes/));
  const idle = await t.fetch("https://mcp.example.com/slow", { stream: true, idleMs: 300 });
  await assert.rejects((async () => { for await (const _ of idle.stream); })(), refused("timeout", /sent nothing/));
});

test("what is logged and said never holds a secret of the URL or the Authorization header", async () => {
  const t = make();
  const auth = { authorization: "Bearer CANARY-AUTH" };
  await t.fetch("https://mcp.example.com/echo?token=CANARY&api_key=CANARY2&page=1", { headers: auth });
  await t.fetch("https://mcp.example.com/cross?access_token=CANARY", { headers: auth });
  const errors: string[] = [];
  for (const u of ["https://127.0.0.1/?token=CANARY", "https://mcp.example.com/to-local?token=CANARY", "https://mcp.example.com/chain/4?key=CANARY", "https://nowhere.example.com/?token=CANARY"]) {
    await t.fetch(u, { headers: auth }).catch((e) => errors.push(String(e.message)));
  }
  assert.equal(errors.length, 4);
  const all = [...t.lines, ...errors].join("\n");
  assert.ok(t.lines.length >= 4, "requests are logged");
  assert.doesNotMatch(all, /CANARY/);
  assert.match(all, /token=\[redacted\]/);
  assert.equal(redactUrl("https://u:p@x.example.com/a?b=c#frag"), "https://x.example.com/a?b=[redacted]");
});
