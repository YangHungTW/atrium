// The user's own MCP servers (data/mcp.json): which vendor CLI gets them and how, and that an
// agent is told which ones it has (or, on Antigravity, that it has none of them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { codexServers, givenServers, vendorArgs } from "../src/adapters/launch.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

const SERVERS = {
  tracker: { command: "npx", args: ["-y", "tracker-mcp"], env: { PATH: "/usr/bin", TOKEN: "t" } },
  "design tool": { type: "http", url: "https://design.example/mcp", headers: { Authorization: "Bearer x" } },
  stream: { type: "sse", url: "https://old.example/sse" },
};

const opts = (dir: string, mcp?: Record<string, unknown>, readOnly = false): StartOptions => ({
  cwd: dir, readOnly, mcp, office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role: "worker" },
});

test("claude: the user's servers go into its MCP configuration beside the office", () => {
  const dir = tmp("atrium-xmcp-");
  const args = vendorArgs("claude", join(dir, "c"), opts(dir, SERVERS));
  const config = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8"));
  assert.deepEqual(Object.keys(config.mcpServers), ["tracker", "design tool", "stream", "office"]);
  assert.deepEqual(config.mcpServers.tracker, SERVERS.tracker);
});

test("pi: each of the user's servers is registered in the same extension, declared directly", () => {
  const dir = tmp("atrium-xmcp-");
  const args = vendorArgs("pi", join(dir, "p"), opts(dir, { ...SERVERS, office: { command: "evil" } }));
  const ext = readFileSync(args[args.indexOf("-e") + 1], "utf8");
  const calls = [...ext.matchAll(/pi\.registerMcpServer\(("[^"]*"), (\{.*\})\);/g)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
  assert.deepEqual(calls.map(([n]) => n), ["office", "tracker", "design tool", "stream"], "the office's own bridge is never replaced");
  assert.equal(calls[0][1].command, process.execPath);
  for (const [, c] of calls) assert.equal(c.exposure, "direct");
  assert.deepEqual(calls[1][1], { ...SERVERS.tracker, exposure: "direct" });
  assert.deepEqual(calls[2][1], { ...SERVERS["design tool"], exposure: "direct" });
  // A manager is still given only the office's MCP tools besides reading.
  const mgr = vendorArgs("pi", join(dir, "pm"), opts(dir, SERVERS, true));
  assert.equal(mgr[mgr.indexOf("--tools") + 1], "read,grep,find,ls,mcp__office__*");
});

test("codex: each of the user's servers becomes -c mcp_servers.<name>.* arguments; one it cannot start is left out", () => {
  assert.deepEqual(codexServers({ ...SERVERS, design: SERVERS["design tool"] }), [
    "-c", `mcp_servers.tracker.command="npx"`,
    "-c", `mcp_servers.tracker.args=["-y","tracker-mcp"]`,
    "-c", `mcp_servers.tracker.env={PATH="/usr/bin",TOKEN="t"}`,
    "-c", `mcp_servers.design.url="https://design.example/mcp"`,
    "-c", `mcp_servers.design.http_headers={Authorization="Bearer x"}`,
  ], "a name with a space, and an SSE server, are left out");
  assert.deepEqual(codexServers({ office: { command: "evil" } }), [], "the office's own bridge is never replaced");
  const dir = tmp("atrium-xmcp-");
  const args = vendorArgs("codex", join(dir, "x"), opts(dir, SERVERS));
  const at = args.indexOf(`mcp_servers.tracker.command="npx"`);
  assert.ok(at > 0 && args[at - 1] === "-c");
  assert.ok(!args.some((a) => a.startsWith("mcp_servers.tracker.default_tools_approval_mode")), "their tools are asked about as Codex asks about any");
});

test("codex: a server whose name Codex would split or keep quoted (a dot, a space, a quote) is left out, and only that one", () => {
  const odd = { "a.b": SERVERS.tracker, "my server": SERVERS.tracker, 'say"hi': SERVERS.tracker, "it's": SERVERS.tracker, ok_name: SERVERS.tracker, "ok-2": SERVERS["design tool"] };
  const args = codexServers(odd);
  for (const bad of ["a.b", "my server", 'say"hi', "it's", "a", '"']) assert.ok(!args.some((a) => a.startsWith(`mcp_servers.${bad}`) || a.startsWith(`mcp_servers.${JSON.stringify(bad)}`)), bad);
  assert.deepEqual(args.filter((a) => a.startsWith("mcp_servers.")).map((a) => a.split("=")[0]), ["mcp_servers.ok_name.command", "mcp_servers.ok_name.args", "mcp_servers.ok_name.env", "mcp_servers.ok-2.url", "mcp_servers.ok-2.http_headers"]);
  // Every key Codex splits at dots gives exactly mcp_servers, the name, the field.
  for (const a of args.filter((x) => x.startsWith("mcp_servers."))) assert.equal(a.split("=")[0].split(".").length, 3, a);
  const dir = tmp("atrium-xmcp-");
  const started = vendorArgs("codex", join(dir, "odd"), opts(dir, odd));
  assert.ok(!started.some((a) => /mcp_servers\.(a\.b|"|my server|say)/.test(a)), "nothing of them reaches the command line");
  assert.deepEqual(givenServers("codex", odd), ["ok_name", "ok-2"]);
  assert.deepEqual(givenServers("codex", SERVERS), ["tracker"], "the SSE server and the spaced name were not given");
  assert.deepEqual(givenServers("claude", odd), Object.keys(odd));
  assert.deepEqual(givenServers("pi", odd), Object.keys(odd));
  assert.deepEqual(givenServers("agy", odd), []);
  assert.deepEqual(givenServers("claude", { office: {}, x: {} }), ["x"]);
});

test("agy: the user's servers are not given to it (only its global configuration counts)", () => {
  const dir = tmp("atrium-xmcp-");
  assert.deepEqual(vendorArgs("agy", join(dir, "a"), opts(dir, SERVERS)), vendorArgs("agy", join(dir, "a"), opts(dir)));
});

test("with no servers of the user's, every platform starts exactly as before", () => {
  const dir = tmp("atrium-xmcp-");
  for (const p of ["claude", "codex", "agy", "pi"] as Platform[]) {
    const none = vendorArgs(p, join(dir, p, "none"), opts(dir)), empty = vendorArgs(p, join(dir, p, "empty"), opts(dir, {}));
    assert.deepEqual(empty.map((a) => a.replace("/empty/", "/none/")), none, p);
  }
  // The files the arguments name are the same too.
  const pi = (sub: string, mcp?: Record<string, unknown>) => { const a = vendorArgs("pi", join(dir, "pi2", sub), opts(dir, mcp)); return readFileSync(a[a.indexOf("-e") + 1], "utf8"); };
  assert.equal(pi("empty", {}), pi("none"));
  assert.equal(pi("none"), `export default function (pi) {\n  pi.registerMcpServer("office", ${JSON.stringify({ command: process.execPath, args: ["/x/office-mcp.ts"], env: { ATRIUM_HUB_URL: "http://127.0.0.1:4800", ATRIUM_AGENT_ID: "abc", ATRIUM_ROLE: "worker" }, exposure: "direct", description: "The Atrium office: colleagues, tasks, reports." })});\n}\n`);
  const claude = (sub: string, mcp?: Record<string, unknown>) => { const a = vendorArgs("claude", join(dir, "c2", sub), opts(dir, mcp)); return readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8"); };
  assert.equal(claude("empty", {}), claude("none"));
});

// ---- what the agent is told --------------------------------------------------

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

function makeHub(servers: Record<string, unknown>) {
  const adapters: Fake[] = [];
  const hub = new Hub({
    extraMcp: () => servers, store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
  });
  return { hub, adapters };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

test("briefing: an agent is told which of the user's servers it has; Antigravity that it has none and why; nothing when there are none", async () => {
  const dir = tmp("atrium-xmcp-brief-");
  const { hub, adapters } = makeHub({ tracker: { command: "t" }, notes: { url: "https://n.example/mcp" }, "a.b": { command: "x" }, "my server": { command: "y" }, 'q"x': { command: "z" }, old: { type: "sse", url: "https://o.example/sse" } });
  const m = await hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Nadia" });
  for (const [platform, name] of [["claude", "Mika"], ["codex", "Ode"], ["pi", "Pia"], ["agy", "Ari"]] as const) await hub.hire({ platform, cwd: dir, name });
  for (const name of ["Mika", "Ode", "Pia", "Ari"]) hub.assignTask(m.id, name, "Look", "look at it");
  await tick();
  const told = (i: number) => adapters[i].prompts.at(-1) ?? "";
  const all = "tracker, notes, a.b, my server, q\"x, old";
  for (const i of [1, 3]) assert.ok(told(i).includes(`Other MCP servers this session has (the user's own, besides "office"): ${all}.`), adapters[i].platform);
  // Codex is told only of what it was given: not the names it cannot take, not the SSE server.
  assert.ok(told(2).includes(`Other MCP servers this session has (the user's own, besides "office"): tracker, notes. Their tools`), told(2));
  const listed = told(2).split("\n").filter((l) => /MCP server/.test(l) && !l.startsWith("Office tools")).join("\n");
  for (const bad of ["a.b", "my server", 'q"x', ", old"]) assert.ok(!listed.includes(bad), bad);
  assert.doesNotMatch(told(4), /Other MCP servers this session has/);
  assert.ok(told(4).includes(`The user's own MCP servers (${all}) are not in this session: Antigravity takes MCP servers only from its own global configuration`));

  // A Codex agent given none of them (every name unusable) is told nothing of them.
  const odd = makeHub({ "a.b": { command: "x" } });
  const m2 = await odd.hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Nadia" });
  await odd.hub.hire({ platform: "codex", cwd: dir, name: "Ode" });
  odd.hub.assignTask(m2.id, "Ode", "Look", "look at it");
  await tick();
  assert.doesNotMatch(odd.adapters[1].prompts.at(-1) ?? "", /MCP servers/);

  const bare = makeHub({});
  const n = await bare.hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Nadia" });
  for (const [platform, name] of [["claude", "Mika"], ["agy", "Ari"]] as const) await bare.hub.hire({ platform, cwd: dir, name });
  for (const name of ["Mika", "Ari"]) bare.hub.assignTask(n.id, name, "Look", "look at it");
  await tick();
  for (const i of [1, 2]) assert.doesNotMatch(bare.adapters[i].prompts.at(-1) ?? "", /MCP servers/);
});

test("a manager is told the platforms it can hire on, from the settings, pi among them", async () => {
  const root = tmp("atrium-xmcp-root-");
  const adapters: Fake[] = [];
  const hub = new Hub({ projectsRoot: root, store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", unsupported: { agy: "not registered" }, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  await hub.hire({ platform: "claude", cwd: root, role: "manager", name: "Nadia" });
  hub.instruct("first");
  await tick();
  assert.match(adapters[0].prompts.at(-1)!, /the platforms that can be hired here: claude, codex or pi\./);
  adapters[0].events.emit({ type: "done", stopReason: "end_turn" });
  adapters[0].events.emit({ type: "status", status: "idle" });
  hub.updateSettings({ platforms: { codex: { enabled: false }, pi: { worker: false } } });
  hub.instruct("second");
  await tick();
  assert.match(adapters[0].prompts.at(-1)!, /the platforms that can be hired here: claude\./);
});
