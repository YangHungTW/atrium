import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HerdrAdapter, herdrName } from "../src/adapters/herdr.ts";
import type { AgentEvent, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

/**
 * A stand-in `herdr`: keeps its agents in a JSON file and logs every call. A prompt makes the
 * agent "working" for `BUSY_POLLS` reads of `agent get`, then "done".
 */
function fakeHerdr(dir: string, agents: Record<string, unknown> = {}) {
  const state = join(dir, "state.json"), log = join(dir, "calls.log"), bin = join(dir, "herdr");
  writeFileSync(state, JSON.stringify({ agents, ws: 0 }));
  writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
const S = ${JSON.stringify(state)};
let args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
if (args[0] === "--session") args = args.slice(2);
// One call at a time: the adapter's poll and its prompt may run side by side.
for (;;) { try { fs.mkdirSync(S + ".lock"); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
process.on("exit", () => fs.rmdirSync(S + ".lock"));
const st = JSON.parse(fs.readFileSync(S, "utf8"));
const save = () => { fs.writeFileSync(S + "." + process.pid, JSON.stringify(st)); fs.renameSync(S + "." + process.pid, S); };
const out = (result) => console.log(JSON.stringify({ result }));
const fail = (code) => console.log(JSON.stringify({ error: { code, message: code } }));
const [a, b, name] = args;
if (a === "workspace" && b === "create") { st.ws++; save(); out({ root_pane: { pane_id: "w" + st.ws + ":p1" }, workspace: { workspace_id: "w" + st.ws } }); }
else if (a === "workspace" && b === "close") { st.closed = name; for (const k in st.agents) if (st.agents[k].workspace_id === name) delete st.agents[k]; save(); out({ type: "ok" }); }
else if (a === "agent" && b === "start") { const pane = args[args.indexOf("--pane") + 1]; st.agents[name] = { name, agent_status: "idle", pane_id: pane, workspace_id: pane.split(":")[0], interactive_ready: true }; save(); out({ agent: st.agents[name] }); }
else if (a === "agent" && b === "get") { const ag = st.agents[name]; if (!ag) fail("agent_not_found"); else { if (ag.agent_status === "blocked" && fs.existsSync(S + ".answered")) ag.agent_status = "idle"; if (ag.busy > 0 && --ag.busy === 0) ag.agent_status = "done"; save(); out({ agent: ag }); } }
else if (a === "agent" && b === "prompt") { const ag = st.agents[name]; ag.agent_status = "working"; ag.busy = 2; ag.last = args[3]; save(); out({ agent: ag }); }
else if (a === "agent" && b === "read") { process.stdout.write("• Did the work.\\n\\n› Ask Codex to do anything\\n"); }
else out({});
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    calls: (): string[][] => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    state: () => JSON.parse(readFileSync(state, "utf8")),
  };
}

const options = (cwd: string, role: "worker" | "manager" = "worker"): StartOptions => ({
  cwd, name: "Kai", label: "Kai · demo", readOnly: role === "manager",
  office: { script: "/opt/office-mcp.ts", hubUrl: "http://127.0.0.1:4811", agentId: "fa659230-f930", role },
});

async function until(ok: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("Herdr names: lowercase, ascii, unique by id, within 32 characters", () => {
  assert.equal(herdrName("Hana Ito", "3fa85f64-5717"), "hana-ito-3fa85f");
  assert.equal(herdrName("李", "abcdef12"), "agent-abcdef");
  assert.equal(herdrName("9lives", "abcdef12"), "lives-abcdef");
  assert.match(herdrName("a".repeat(60), "abcdef12"), /^[a-z][a-z0-9_-]{0,31}$/);
});

test("a codex worker starts in its own workspace with the office tools and runs a turn to its end", async () => {
  const dir = tmp(), h = fakeHerdr(dir);
  const a = new HerdrAdapter("codex", { bin: h.bin, session: "lab", dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  const calls = h.calls();
  assert.deepEqual(calls[0].slice(0, 3), ["--session", "lab", "agent"], "first looks for an agent of ours that is still running");
  const ws = calls.find((c) => c[2] === "workspace")!;
  assert.deepEqual(ws.slice(2, 9), ["workspace", "create", "--cwd", "/work/demo", "--label", "Kai · demo", "--no-focus"]);
  const start = calls.find((c) => c[3] === "start")!;
  assert.deepEqual(start.slice(2, 9), ["agent", "start", "kai-fa6592", "--kind", "codex", "--pane", "w1:p1"]);
  const args = start.slice(start.indexOf("--") + 1).join(" ");
  assert.match(args, /mcp_servers\.office\.args=\["\/opt\/office-mcp\.ts"\]/);
  assert.match(args, /OPENPLAN_AGENT_ID="fa659230-f930"/);
  assert.match(args, /default_tools_approval_mode="approve"/);
  assert.match(args, /projects\."\/work\/demo"\.trust_level="trusted"/);
  assert.match(args, /-s workspace-write/);
  await until(() => events.some((e) => e.type === "status" && e.status === "idle"));

  await a.prompt("Add hello.txt");
  assert.equal(h.state().agents["kai-fa6592"].last, "Add hello.txt");
  await until(() => events.some((e) => e.type === "done"));
  const kinds = events.map((e) => (e.type === "status" ? e.status : e.type));
  assert.deepEqual(kinds.slice(kinds.indexOf("working")), ["working", "text", "idle", "done"]);
  assert.match((events.find((e) => e.type === "text") as any).text, /Did the work/);
  a.detach();
});

test("a claude manager runs in plan mode with the office tools allowed in its own settings", async () => {
  const dir = tmp(), h = fakeHerdr(dir);
  const a = new HerdrAdapter("claude", { bin: h.bin, dir, pollMs: 30 });
  await a.start(options("/projects", "manager"));
  const start = h.calls().find((c) => c[1] === "start")!;
  const args = start.slice(start.indexOf("--") + 1);
  assert.deepEqual(args.slice(-2), ["--permission-mode", "plan"]);
  const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
  assert.ok(settings.permissions.allow.includes("mcp__office__*"));
  assert.match(settings.hooks.SessionStart[0].hooks[0].command, /herdr-agent-state\.sh' session$/);
  const mcp = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8"));
  assert.equal(mcp.mcpServers.office.env.OPENPLAN_ROLE, "manager");
  assert.ok(args.includes("--strict-mcp-config"));
  a.detach();
});

test("an agent that outlived the hub is picked up, not started again; a turn that was running is followed to its end", async () => {
  const dir = tmp(), h = fakeHerdr(dir, { "kai-fa6592": { name: "kai-fa6592", agent_status: "working", busy: 3, pane_id: "w4:p1", workspace_id: "w4", interactive_ready: true } });
  const a = new HerdrAdapter("codex", { bin: h.bin, dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  a.resumeTurn();
  assert.ok(!h.calls().some((c) => c[0] === "workspace" || c[1] === "start"));
  assert.equal(a.pane, "w4:p1");
  await until(() => events.some((e) => e.type === "done"));
  a.detach();
});

test("firing closes the workspace the adapter made; an agent closed in Herdr goes offline mid-turn as failed", async () => {
  const dir = tmp(), h = fakeHerdr(dir);
  const a = new HerdrAdapter("codex", { bin: h.bin, dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  await a.prompt("work");
  // The user closes the pane in Herdr.
  const s = h.state(); delete s.agents["kai-fa6592"]; writeFileSync(join(dir, "state.json"), JSON.stringify(s));
  await until(() => events.some((e) => e.type === "status" && e.status === "offline"));
  assert.deepEqual(events.find((e) => e.type === "done"), { type: "done", stopReason: "failed" });

  const b = new HerdrAdapter("codex", { bin: h.bin, dir, pollMs: 30 });
  await b.start({ ...options("/work/demo"), office: { ...options("/work/demo").office, agentId: "bbbbbbbb" } });
  await b.stop();
  assert.equal(h.state().closed, "w2");
  assert.ok(existsSync(join(dir, "kai-bbbbbb")), "launch files are kept per agent");
});

test("a prompt is not typed into a question on the agent's screen: it waits until the user has answered", async () => {
  const blocked = { name: "kai-fa6592", agent_status: "blocked", pane_id: "w4:p1", workspace_id: "w4", interactive_ready: true };
  const dir = tmp(), h = fakeHerdr(dir, { "kai-fa6592": blocked });
  const a = new HerdrAdapter("codex", { bin: h.bin, dir, pollMs: 30, readyMs: 5000 });
  await a.start(options("/work/demo"));
  const sent = a.prompt("work");
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!h.calls().some((c) => c[1] === "prompt"), "nothing is typed while the agent asks");
  // The user answers in Herdr.
  writeFileSync(join(dir, "state.json.answered"), "");
  await sent;
  assert.ok(h.calls().some((c) => c[1] === "prompt" && c[3] === "work"));
  a.detach();

  const dir2 = tmp(), h2 = fakeHerdr(dir2, { "kai-fa6592": blocked });
  const b = new HerdrAdapter("codex", { bin: h2.bin, dir: dir2, pollMs: 30, readyMs: 200 });
  await b.start(options("/work/demo"));
  await assert.rejects(b.prompt("work"), /waiting for an answer in Herdr/);
  assert.ok(!h2.calls().some((c) => c[1] === "prompt"));
  b.detach();
});
