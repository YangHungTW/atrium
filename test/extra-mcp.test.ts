// The user's own MCP servers (data/mcp.json): which vendor CLI gets them and how, and that an
// agent is told which ones it has (or, on Antigravity, that it has none of them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { codexServers, vendorArgs } from "../src/adapters/launch.ts";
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
  assert.deepEqual(codexServers(SERVERS), [
    "-c", `mcp_servers.tracker.command="npx"`,
    "-c", `mcp_servers.tracker.args=["-y","tracker-mcp"]`,
    "-c", `mcp_servers.tracker.env={PATH="/usr/bin",TOKEN="t"}`,
    "-c", `mcp_servers."design tool".url="https://design.example/mcp"`,
    "-c", `mcp_servers."design tool".http_headers={Authorization="Bearer x"}`,
  ]);
  assert.deepEqual(codexServers({ office: { command: "evil" } }), [], "the office's own bridge is never replaced");
  const dir = tmp("atrium-xmcp-");
  const args = vendorArgs("codex", join(dir, "x"), opts(dir, SERVERS));
  const at = args.indexOf(`mcp_servers.tracker.command="npx"`);
  assert.ok(at > 0 && args[at - 1] === "-c");
  assert.ok(!args.some((a) => a.startsWith("mcp_servers.tracker.default_tools_approval_mode")), "their tools are asked about as Codex asks about any");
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
  const { hub, adapters } = makeHub({ tracker: {}, notes: {} });
  const m = await hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Nadia" });
  for (const [platform, name] of [["claude", "Mika"], ["codex", "Ode"], ["pi", "Pia"], ["agy", "Ari"]] as const) await hub.hire({ platform, cwd: dir, name });
  for (const name of ["Mika", "Ode", "Pia", "Ari"]) hub.assignTask(m.id, name, "Look", "look at it");
  await tick();
  const told = (i: number) => adapters[i].prompts.at(-1) ?? "";
  for (const i of [1, 2, 3]) {
    assert.match(told(i), /Other MCP servers this session has \(the user's own, besides "office"\): tracker, notes\./, adapters[i].platform);
    assert.deepEqual(Object.keys(adapters[i].started!.mcp!), ["tracker", "notes"]);
  }
  assert.doesNotMatch(told(4), /Other MCP servers this session has/);
  assert.match(told(4), /The user's own MCP servers \(tracker, notes\) are not in this session: Antigravity takes MCP servers only from its own global configuration/);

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
