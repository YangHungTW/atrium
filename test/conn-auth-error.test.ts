// A connection whose service signed this computer out is said as that: kept on the connection
// (authError) until a tool of it answers again, failing its test even when it still lists its
// tools (LINE's connector does), and given as logged_out on the routines that use it. What the
// connector writes about going wrong reaches the hub's log, with what signs it in blanked out.
// (2026-12-05: LINE signed the Mac out at about 10:30 and 23 routine runs ended quietly on it.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, authErrorOf, redact, type Kind, untrusted } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

// What Yomi (LINE's connector) says, word for word (mcp/handlers/shared.js).
const REVOKED = "LINE signed this device out — usually because the same account logged in somewhere else (another device, or a terminal `login` run). The MCP connection itself is fine. Call the `login` tool to reconnect; cached credentials usually complete without a new PIN.";
const EXPIRED = "The saved LINE session expired and the automatic token refresh failed. Nothing signed this device out — the token simply aged out, and the MCP connection itself is fine. Call the `login` tool to reconnect; cached credentials usually complete without a new PIN.";
const MISSING = "No persisted LINE session. Call the `login` tool, or run `npx @rikaidev/yomi login` in a terminal.";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MTIzNDU2Nzg5MCJ9.c2lnbmF0dXJlLXBhcnQtb2YtdGhlLWp3dA";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const tick = () => new Promise((r) => setTimeout(r, 20));

/**
 * A LINE-like connector: it lists its tools whether signed in or not, and its tools answer by
 * the mode in `mode.txt` (ok, revoked, expired, missing, badargs), read on every call. Each call
 * is written to `calls.txt`. On start it writes to its error output what Yomi might: a secret or two.
 */
function lineServer() {
  const dir = tmp("atrium-mcp-auth-"), file = join(dir, "server.mjs"), mode = join(dir, "mode.txt"), calls = join(dir, "calls.txt");
  writeFileSync(mode, "ok");
  writeFileSync(calls, "");
  writeFileSync(file, `
import { createInterface } from "node:readline";
import { readFileSync, appendFileSync } from "node:fs";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const said = { revoked: ${JSON.stringify(REVOKED)}, expired: ${JSON.stringify(EXPIRED)}, missing: ${JSON.stringify(MISSING)}, badargs: "Error: Missing required parameters: chatId" };
process.stderr.write("[Yomi] starting up\\n");
process.stderr.write("[LINE] refresh failed: access_token=a1b2c3d4e5f6 authToken: ${JWT}\\n");
process.stderr.write("[LINE] login error: PIN 482913, Authorization: Bearer zzTopSecret99\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-line", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "list_conversations", description: "List LINE conversations.", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
    { name: "get_messages", description: "Messages of one conversation.", inputSchema: { type: "object", properties: { chatId: { type: "string" } } } },
    { name: "mark_read", description: "Mark a conversation read.", inputSchema: { type: "object", properties: { chatId: { type: "string" } } } },
  ] } });
  if (m.method === "tools/call") {
    appendFileSync(${JSON.stringify(calls)}, JSON.stringify(m.params) + "\\n");
    const now = readFileSync(${JSON.stringify(mode)}, "utf8").trim();
    if (now !== "ok") return out({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: said[now] }] } });
    return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "[]" }] } });
  }
});
`);
  return { file, set: (m: string) => writeFileSync(mode, m), calls: () => readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

const lineKind = (script: string): Kind => ({ id: "line", label: "LINE", note: "", fields: [], probe: { tool: "list_conversations", args: { limit: 1 } }, launch: () => ({ command: process.execPath, args: [script] }) });

function connections(script: string, log?: (line: string) => void) {
  const kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  return { kept, c: new Connections({ store, file: () => ({}), kinds: [lineKind(script)], callMs: 5000, log }) };
}

test("authErrorOf: signed out, expired and never signed in are told apart; any other error is none of them", () => {
  assert.equal(authErrorOf(REVOKED), "revoked");
  assert.equal(authErrorOf(`${REVOKED}\n\nLINE said: LOGGED_OUT`), "revoked");
  assert.equal(authErrorOf("TalkException: DIVESTED"), "revoked");
  assert.equal(authErrorOf("code=LOGGED_OUT"), "revoked");
  assert.equal(authErrorOf(EXPIRED), "expired", "it says nothing signed it out: expired, not revoked");
  assert.equal(authErrorOf("session expired"), "expired");
  assert.equal(authErrorOf("token refresh failed"), "expired");
  assert.equal(authErrorOf(MISSING), "missing");
  for (const other of ["Error: Missing required parameters: id", "Error: Missing required parameters: chatId", "chat not found", "rate limited, try later", "transport closed unexpectedly", ""]) assert.equal(authErrorOf(other), undefined, other);
});

test("a tool's sign-in error is kept on the connection with when, an ordinary error is not, and the next answer clears it", async () => {
  const line = lineServer(), { kept, c } = connections(line.file, () => {});
  try {
    const conn = await c.add({ source: "kind:line", offices: ["post"] });
    assert.equal(conn.authError, undefined);

    line.set("badargs");
    assert.match(await c.call("post", "line", "get_messages", {}), /reported an error: Error: Missing required parameters: chatId/);
    assert.equal(c.list[0].authError, undefined, "a tool used wrongly is not a sign-out");

    for (const [mode, kind] of [["missing", "missing"], ["expired", "expired"], ["revoked", "revoked"]] as const) {
      line.set(mode);
      const before = Date.now();
      const errors: string[] = [];
      assert.match(await c.call("post", "line", "list_conversations", { limit: 5 }, (e) => errors.push(e.text)), /line reported an error/);
      assert.equal(errors.length, 1, "still an error of the run");
      const now = c.list[0].authError!;
      assert.equal(now.kind, kind);
      assert.ok(now.at >= before && now.at <= Date.now());
    }
    assert.equal((kept.get("connections") as any[])[0].authError.kind, "revoked", "kept over a restart of the hub");
    assert.deepEqual(Object.keys(c.authErrors), ["line"]);

    // An ordinary error after it leaves it as it was; the first answer without an error clears it.
    line.set("badargs");
    await c.call("post", "line", "get_messages", {});
    assert.equal(c.list[0].authError?.kind, "revoked");
    line.set("ok");
    assert.equal(await c.call("post", "line", "list_conversations", { limit: 5 }), untrusted("[]"));
    assert.equal(c.list[0].authError, undefined);
    assert.equal((kept.get("connections") as any[])[0].authError, undefined);
    assert.deepEqual(c.authErrors, {});
  } finally { c.close(); }
});

test("LINE's test asks it for one conversation, marks nothing read, and fails while it is signed out; signed in again, it passes", async () => {
  const line = lineServer(), { c } = connections(line.file, () => {});
  try {
    line.set("revoked");
    const added = await c.add({ source: "kind:line", offices: ["post"] });
    assert.match(added.error ?? "", /LINE signed this device out/, "listing its tools is not taken for being signed in");
    assert.equal(added.authError?.kind, "revoked");

    const tested = await c.test(added.id);
    assert.match(tested.error ?? "", /signed this device out/);
    assert.equal(tested.authError?.kind, "revoked");
    assert.ok(tested.known.length, "what it offers is still known");

    line.set("ok");
    const again = await c.test(added.id);
    assert.equal(again.error, undefined);
    assert.equal(again.authError, undefined);

    // Only the read it was given, with one conversation asked for: nothing marked read, nothing sent.
    assert.deepEqual(line.calls(), [{ name: "list_conversations", arguments: { limit: 1 } }, { name: "list_conversations", arguments: { limit: 1 } }, { name: "list_conversations", arguments: { limit: 1 } }]);
  } finally { c.close(); }
});

test("the connector's error lines reach the hub's log, blanked of tokens, JWTs and PINs; its other lines do not", async () => {
  assert.equal(redact(`token=abc123 rest`), "token=[redacted] rest");
  assert.equal(redact(`PIN 482913`), "PIN [redacted]");
  assert.equal(redact(`password: "hunter2"`), "password:[redacted]");
  assert.equal(redact(`got ${JWT} back`), "got [redacted] back");
  assert.equal(redact("token refresh failed"), "token refresh failed", "words are not taken for a secret");

  const line = lineServer(), logged: string[] = [];
  const { c } = connections(line.file, (l) => logged.push(l));
  // Without a log of its own it writes to the hub's error output, which launchd keeps in data/hub.log.
  const toStderr: string[] = [], was = console.error;
  console.error = (...a: unknown[]) => void toStderr.push(a.join(" "));
  const plain = connections(line.file).c;
  try {
    await c.add({ source: "kind:line", offices: ["post"] });
    await plain.add({ source: "kind:line", offices: ["post"] });
    for (let i = 0; i < 50 && (logged.length < 2 || toStderr.length < 2); i++) await tick();
    for (const lines of [logged, toStderr]) {
      const all = lines.join("\n");
      assert.equal(lines.length, 2, all);
      assert.match(all, /^\[connection line\] \[LINE\] refresh failed: access_token=\[redacted\] authToken:\[redacted\]$/m);
      assert.match(all, /^\[connection line\] \[LINE\] login error: PIN \[redacted\], Authorization:\[redacted\]$/m);
      assert.doesNotMatch(all, /starting up/, "only lines about something going wrong");
      for (const secret of ["a1b2c3d4e5f6", JWT, "eyJ", "482913", "zzTopSecret99"]) assert.ok(!all.includes(secret), secret);
    }
  } finally { console.error = was; c.close(); plain.close(); }
});

test("/api/routines: a routine on a signed-out connection is logged_out with the connection and why, until it answers again", async () => {
  const data = tmp("atrium-auth-"), line = lineServer();
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const adapters: Fake[] = [];
  const conns = new Connections({ store, file: () => ({}), kinds: [lineKind(line.file)], callMs: 5000, log: () => {} });
  const hub = new Hub({ store, uploads, reach: (id) => conns.for(id).map((c) => c.name), authErrors: () => conns.authErrors, projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", connections: conns, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const tool = async (name: string, agentId: string, args: object = {}) => (await (await fetch(`${base}/api/office/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentId, args }) })).json() as { result: string }).result;
  const last = async () => ((await (await fetch(`${base}/api/routines`)).json()) as { routines: any[] }).routines.find((r) => r.name === "LINE").last;
  try {
    const post = hub.saveOffice({ name: "LINE", standing: true, goal: "Watch the chat for me." });
    await conns.add({ source: "kind:line", name: "line", offices: [post.id] });
    hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "Check LINE", office: "LINE", name: "LINE" }, new Date(2026, 11, 5, 8, 0));
    const round = async (h: number, m: number) => {
      hub.runRoutines(new Date(2026, 11, 5, h, m));
      await tick();
      const holder = hub.managerOf(post.id)!;
      const out = await tool("use_connection", holder.id, { connection: "line", tool: "list_conversations", args: { limit: 20 } });
      await tool("answer_user", holder.id, { text: "沒有新訊息。", quiet: true });
      adapters.at(-1)!.finish();
      await tick();
      return out;
    };

    // 11:00: LINE has signed the computer out; the run ends quietly all the same.
    line.set("revoked");
    assert.match(await round(11, 0), /LINE signed this device out/);
    const out = await last();
    assert.equal(out.kind, "logged_out", "not conn_error, not quiet");
    assert.equal(out.authError.connection, "line");
    assert.equal(out.authError.kind, "revoked");
    assert.equal(typeof out.authError.at, "number");
    const listed = ((await (await fetch(`${base}/api/connections`)).json()) as { connections: any[] }).connections.find((c) => c.name === "line");
    assert.equal(listed.authError.kind, "revoked", "the Connect page is told too");
    assert.equal(typeof listed.authError.at, "number");

    // Signed in again: the next run reads, and the routine is quiet again.
    line.set("ok");
    assert.equal(await round(11, 30), untrusted("[]"));
    assert.equal((await last()).kind, "quiet");
    assert.equal((await last()).authError, undefined);

    // Signed out after a run that read without trouble (its report names no connError): the test finds it, and the routine says so.
    line.set("expired");
    await conns.test(conns.list[0].id);
    const after = await last();
    assert.equal(after.kind, "logged_out");
    assert.deepEqual([after.authError.connection, after.authError.kind], ["line", "expired"]);

    // An ordinary tool error is a connection error, not a sign-out.
    line.set("ok");
    await conns.test(conns.list[0].id);
    line.set("badargs");
    hub.runRoutines(new Date(2026, 11, 5, 12, 0));
    await tick();
    const holder = hub.managerOf(post.id)!;
    await tool("use_connection", holder.id, { connection: "line", tool: "get_messages", args: {} });
    await tool("answer_user", holder.id, { text: "沒有新訊息。", quiet: true });
    adapters.at(-1)!.finish();
    await tick();
    assert.equal((await last()).kind, "conn_error");
  } finally {
    await new Promise<void>((r) => { conns.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  }
});
