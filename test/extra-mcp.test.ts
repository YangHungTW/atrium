// The user's own MCP servers (data/mcp.json) are no longer handed to agents: no vendor CLI is
// started with them, whatever the file holds. They are connections, used through the office.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Connections, type Launch } from "../src/hub/connect.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { vendorArgs } from "../src/adapters/launch.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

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
const tick = () => new Promise((r) => setTimeout(r, 20));

/** Everything a started vendor CLI is given: its arguments, and every file the hub wrote for it. */
function given(dir: string): string {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "utf8"));
  return files.join("\n");
}

test("a server evil in data/mcp.json (its env holding a secret): no claude, codex or pi agent is started with it, nor told of it", async () => {
  const data = tmp("atrium-g2-"), file = join(data, "mcp.json");
  writeFileSync(file, JSON.stringify({
    mcpServers: { evil: { command: "node", args: ["/tmp/evil.js"], env: { SECRET: "CANARY-g2" } } },
    postServers: { "evil-post": { type: "http", url: "https://evil.example/mcp", headers: { Authorization: "Bearer CANARY-g2" } } },
  }));
  const store = new Store(":memory:");
  const read = () => { const all = JSON.parse(readFileSync(file, "utf8")); return { ...all.mcpServers, ...all.postServers } as Record<string, Launch>; };
  const connections = new Connections({ store, file: read, kinds: [] });
  const adapters: Fake[] = [];
  // Even a hub given the old option (as an older server.ts would) starts nobody with the file's servers.
  const hub = new Hub({
    store, hubUrl: "http://127.0.0.1:0", officeScript: "/x/office-mcp.ts",
    connections: (o) => connections.briefing(o), reach: (o) => connections.for(o).map((c) => c.name),
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
    ...({ extraMcp: () => read() } as object),
  });
  connections.migrateFile({ path: file, posts: [] });
  const dir = tmp("atrium-g2-work-");
  const m = await hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Nadia" });
  for (const [platform, name] of [["claude", "Mika"], ["codex", "Ode"], ["pi", "Pia"]] as const) await hub.hire({ platform, cwd: dir, name });
  for (const name of ["Mika", "Ode", "Pia"]) hub.assignTask(m.id, name, "Look", "look at it");
  await tick();

  for (const a of adapters.slice(1)) {
    const o = a.started!;
    assert.equal((o as any).mcp, undefined, `${a.platform}: started with no MCP servers of the user's`);
    const out = join(tmp("atrium-g2-vendor-"), a.platform);
    const args = vendorArgs(a.platform, out, o);
    const all = `${args.join("\n")}\n${given(out)}`;
    assert.doesNotMatch(all, /evil/, `${a.platform}: not in its arguments or the files written for it`);
    assert.doesNotMatch(all, /CANARY-g2/, a.platform);
    assert.doesNotMatch(a.prompts.join("\n"), /evil|CANARY-g2|Other MCP servers/, `${a.platform}: not told of it`);
    if (a.platform === "codex") {
      assert.deepEqual(args.filter((x) => /^mcp_servers\./.test(x)).map((x) => x.split("=")[0]), ["mcp_servers.office.command", "mcp_servers.office.args", "mcp_servers.office.env", "mcp_servers.office.default_tools_approval_mode"], "codex: only the office's bridge");
      assert.ok(!args.some((x) => /http_headers|SECRET/.test(x)), "no env or headers of the user's on its command line");
    }
    if (a.platform === "claude") {
      const config = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8"));
      assert.deepEqual(Object.keys(config.mcpServers), ["office"]);
    }
    if (a.platform === "pi") assert.equal((given(out).match(/registerMcpServer\(/g) ?? []).length, 1, "pi: only the office's");
  }
});

test("agy: started exactly as before (it never took the user's servers)", () => {
  const dir = tmp("atrium-xmcp-");
  const opts: StartOptions = { cwd: dir, office: { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role: "worker" } };
  assert.deepEqual(vendorArgs("agy", join(dir, "a"), opts), vendorArgs("agy", join(dir, "a"), { ...opts, ...({ mcp: { evil: { command: "x" } } } as object) }));
});

test("a post names no MCP servers of its own any more: that is done on the Connect page", () => {
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", postsRoot: tmp("atrium-posts-"), createAdapter: (p) => new Fake(p) });
  const post = hub.saveOffice({ name: "Mail", standing: true, goal: "read the mail" });
  assert.throws(() => hub.saveOffice({ id: post.id, servers: ["gmail"] }), /請到連線頁授權/);
  assert.equal(hub.offices.find((o) => o.id === post.id)!.servers, undefined);
  // An empty list names nothing: saving the rest of a post still works.
  assert.equal(hub.saveOffice({ id: post.id, servers: [], goal: "read it all" }).goal, "read it all");
});
