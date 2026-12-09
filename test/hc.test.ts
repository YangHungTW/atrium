import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HcAdapter, spaceId } from "../src/adapters/hc.ts";
import type { AgentEvent, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

/**
 * A stand-in `hc`: keeps its terminals in a JSON file and logs every call (with HC_SESSION).
 * A send makes the agent "working" for two reads of `get`, then "done"; a send to a blocked
 * agent is refused, as hc does. Errors go to stderr as `{error: {kind}}` with hc's exit codes.
 */
function fakeHc(dir: string, terminals: Record<string, unknown> = {}) {
  const state = join(dir, "state.json"), log = join(dir, "calls.log"), bin = join(dir, "hc");
  writeFileSync(state, JSON.stringify({ terminals, n: 0 }));
  writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
const S = ${JSON.stringify(state)};
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, session: process.env.HC_SESSION ?? null, caller: process.env.HC_TERMINAL_ID ?? null }) + "\\n");
// One call at a time: the adapter's poll and its prompt may run side by side.
for (;;) { try { fs.mkdirSync(S + ".lock"); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
process.on("exit", () => fs.rmdirSync(S + ".lock"));
const st = JSON.parse(fs.readFileSync(S, "utf8"));
const save = () => { fs.writeFileSync(S + "." + process.pid, JSON.stringify(st)); fs.renameSync(S + "." + process.pid, S); };
const out = (v) => console.log(JSON.stringify(v));
const fail = (kind, code) => { console.error(JSON.stringify({ error: { kind, message: kind, hint: "" } })); process.exitCode = code; };
const rest = args.slice(1).filter((a) => !a.startsWith("--"));
const cmd = args[0];
if (cmd === "run") {
  const name = args[args.indexOf("--name") + 1];
  st.terminals[name] = { address: "t" + ++st.n, name, state: "live", status: { state: "idle" }, reported: true, argv: args.slice(args.indexOf("--") + 1) };
  save(); out({ address: st.terminals[name].address });
} else if (cmd === "get") {
  const t = st.terminals[rest[0]];
  if (!t) fail("not_found", 3);
  else {
    if (t.status && t.status.state === "blocked" && fs.existsSync(S + ".answered")) t.status.state = "idle";
    // A slow starter reads the prompt for a while before it says it works.
    if (t.lag > 0 && --t.lag === 0) { t.status.state = "working"; t.busy = 2; }
    else if (t.busy > 0 && --t.busy === 0) { t.status.state = "done"; t.turn = (t.turn ?? 0) + 1; }
    save(); out(t);
  }
} else if (cmd === "send") {
  const t = st.terminals[rest[0]];
  if (!t) fail("not_found", 3);
  else if (t.status.state === "blocked" && !fs.existsSync(S + ".answered")) fail("blocked", 9);
  else if (t.deaf > 0) { t.deaf--; save(); out({ sent: true, turn: t.turn ?? 0 }); } // typed into an agent that was not listening
  else if (t.slow) { t.lag = t.slow; t.last = rest[1]; save(); out({ sent: true, turn: t.turn ?? 0 }); }
  else { t.status.state = "working"; t.busy = 2; t.last = rest[1]; save(); out({ sent: true, turn: t.turn ?? 0 }); }
} else if (cmd === "read") {
  const t = st.terminals[rest.at(-1)];
  process.stdout.write("  # Rules\\n  be brief\\n" + (t && t.last ? "  " + t.last + "\\n" : "") + "\\n● Called 2 MCP tools (office/list_projects)\\n• Did the work.\\n\\n────────\\n› Ask Codex to do anything\\n────────\\n? for shortcuts\\n");
}
else if (cmd === "kill") { const t = st.terminals[rest[0]]; if (t) { t.state = "finished"; t.status = null; } save(); out({}); }
else if (cmd === "rm") { delete st.terminals[rest[0]]; save(); out({}); }
else out({});
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    calls: (): { args: string[]; session: string | null; caller: string | null }[] => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    state: () => JSON.parse(readFileSync(state, "utf8")),
    // Under the lock the stand-in itself takes, and put in place whole: a `get` of the adapter's
    // poll that had read the file before this change would otherwise write its old copy over it.
    set: (name: string, patch: Record<string, unknown> | null) => {
      for (const end = Date.now() + 30_000; ; ) {
        try { mkdirSync(state + ".lock"); break; } catch { if (Date.now() > end) throw new Error("the stand-in hc never let go of its state"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
      }
      try {
        const s = JSON.parse(readFileSync(state, "utf8"));
        if (patch) Object.assign(s.terminals[name], patch); else delete s.terminals[name];
        writeFileSync(state + ".set", JSON.stringify(s));
        renameSync(state + ".set", state);
      } finally { rmdirSync(state + ".lock"); }
    },
  };
}

const options = (cwd: string, role: "worker" | "manager" = "worker"): StartOptions => ({
  cwd, name: "Kai", label: "Kai · demo", space: role === "manager" ? "HQ" : "demo", readOnly: role === "manager",
  office: { script: "/opt/office-mcp.ts", hubUrl: "http://127.0.0.1:4811", agentId: "fa659230-f930", role },
});

// A minute: with other test runs going at once, the commands waited for here take many times as long.
async function until(ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("a space id is made of the project's name", () => {
  assert.equal(spaceId("demo"), "atrium-demo");
  assert.equal(spaceId("My App 2"), "atrium-my-app-2");
  assert.equal(spaceId("HQ"), "atrium-hq");
  assert.equal(spaceId("專案"), "atrium-office");
});

test("a codex worker starts as a kept herdr-core terminal in its project's space, with the office tools, and runs a turn to its end", async () => {
  const dir = tmp(), h = fakeHc(dir);
  process.env.HC_TERMINAL_ID = "t99"; // the hub itself may have been started from an hc terminal
  const a = new HcAdapter("codex", { app: false, bin: h.bin, session: "lab", dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  delete process.env.HC_TERMINAL_ID;
  const run = h.calls().find((c) => c.args[0] === "run")!;
  assert.equal(run.session, "lab");
  assert.equal(run.caller, null, "the hub is nobody's child terminal");
  const flags = run.args.slice(0, run.args.indexOf("--"));
  for (const f of ["--bg", "--no-parent", "--keep"]) assert.ok(flags.includes(f), f);
  assert.equal(flags[flags.indexOf("--name") + 1], "kai-fa6592");
  assert.equal(flags[flags.indexOf("--cwd") + 1], "/work/demo");
  assert.ok(flags.includes("herdr.space=atrium-demo"));
  assert.ok(flags.includes("herdr.tab=kai-fa6592"));
  const argv = run.args.slice(run.args.indexOf("--") + 1);
  assert.deepEqual(argv.slice(0, 2), ["codex", "--no-daemon"]);
  assert.ok(argv.some((x) => x.startsWith("mcp_servers.office.command=")));
  assert.ok(argv.includes('projects."/work/demo".trust_level="trusted"'));
  assert.deepEqual(argv.slice(-2), ["-s", "workspace-write"]);

  await a.prompt("Add notes.md");
  assert.equal(h.state().terminals["kai-fa6592"].last, "Add notes.md");
  await until(() => events.some((e) => e.type === "done"));
  assert.deepEqual(events.find((e) => e.type === "done"), { type: "done", stopReason: "end_turn" });
  assert.match((events.find((e) => e.type === "text") as { text: string }).text, /Did the work/);
  const statuses = events.filter((e) => e.type === "status").map((e) => (e as { status: string }).status);
  assert.deepEqual(statuses, ["starting", "idle", "working", "idle"]);
  a.detach();
});

test("a claude manager starts in the HQ space, in plan mode, without the Herdr TUI's hook", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 30 });
  await a.start(options("/work", "manager"));
  const run = h.calls().find((c) => c.args[0] === "run")!;
  assert.equal(run.session, null);
  assert.ok(run.args.includes("herdr.space=atrium-hq"));
  const argv = run.args.slice(run.args.indexOf("--") + 1);
  assert.equal(argv[0], "claude");
  assert.deepEqual(argv.slice(-4), ["--permission-mode", "plan", "--disallowedTools", "Agent,Task"]);
  const settings = JSON.parse(readFileSync(argv[argv.indexOf("--settings") + 1], "utf8"));
  assert.equal(settings.hooks, undefined);
  assert.ok(existsSync(argv[argv.indexOf("--mcp-config") + 1]));
  a.detach();
});

test("an agent that outlived the hub is picked up, not started again; a finished one of that name is replaced", async () => {
  const dir = tmp(), h = fakeHc(dir, { "kai-fa6592": { address: "t4", name: "kai-fa6592", state: "live", status: { state: "working" }, busy: 3, reported: true } });
  const a = new HcAdapter("codex", { app: false, bin: h.bin, dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  a.resumeTurn();
  assert.ok(!h.calls().some((c) => c.args[0] === "run"));
  await until(() => events.some((e) => e.type === "done"));
  a.detach();

  const dir2 = tmp(), h2 = fakeHc(dir2, { "kai-fa6592": { address: "t4", name: "kai-fa6592", state: "finished", status: null } });
  const b = new HcAdapter("codex", { app: false, bin: h2.bin, dir: dir2, pollMs: 30 });
  await b.start(options("/work/demo"));
  const cmds = h2.calls().map((c) => c.args[0]);
  assert.ok(cmds.indexOf("rm") < cmds.indexOf("run"), "the finished one is removed first");
  assert.equal(h2.state().terminals["kai-fa6592"].state, "live");
  b.detach();
});

test("an agent that has not reported yet is starting; one that exits mid-turn goes offline as failed; firing ends and removes it", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("codex", { app: false, bin: h.bin, dir, pollMs: 30 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { status: null });
  await until(() => events.at(-1)?.type === "status" && (events.at(-1) as { status: string }).status === "starting");
  h.set("kai-fa6592", { status: { state: "idle" } });
  await a.prompt("work");
  h.set("kai-fa6592", { state: "finished", status: null, busy: 0 });
  await until(() => events.some((e) => e.type === "status" && e.status === "offline"));
  assert.deepEqual(events.find((e) => e.type === "done"), { type: "done", stopReason: "failed" });
  await a.stop();
  assert.equal(h.state().terminals["kai-fa6592"], undefined);
});

test("an agent that reads a prompt for a while before it shows work is not taken to be finished; its answer is what came after the prompt", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("agy", { app: false, bin: h.bin, dir, pollMs: 20 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { slow: 25 }); // idle for 25 reads after the prompt, then working
  await a.prompt("# Instruction from the user\nHow far is Trading?");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(events.some((e) => e.type === "done"), false, "idle, but it has not worked yet");
  await until(() => events.some((e) => e.type === "done"));
  assert.equal(events.filter((e) => e.type === "done").length, 1);
  assert.equal((events.find((e) => e.type === "text") as { text: string }).text, "• Did the work.", "no rules, no prompt, no tool notes, no frame");
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 1, "the prompt was on the screen: not sent twice");
  a.detach();
});

test("a prompt the agent did not take is sent again, once", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("agy", { app: false, bin: h.bin, dir, pollMs: 20, resendMs: 150 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { deaf: 1 });
  await a.prompt("Report from Nils: done");
  await until(() => events.some((e) => e.type === "done"));
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 2);
  assert.ok(events.some((e) => e.type === "log" && /did not take the prompt/.test(e.message)));
  assert.equal(h.state().terminals["kai-fa6592"].last, "Report from Nils: done");
  a.detach();
});

test("a prompt hc refuses because the agent asks something waits until the user has answered", async () => {
  const blocked = { address: "t4", name: "kai-fa6592", state: "live", status: { state: "blocked", kind: "question" }, reported: true };
  const dir = tmp(), h = fakeHc(dir, { "kai-fa6592": blocked });
  const a = new HcAdapter("codex", { app: false, bin: h.bin, dir, pollMs: 30, readyMs: 5000 });
  await a.start(options("/work/demo"));
  const sent = a.prompt("work");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(h.state().terminals["kai-fa6592"].last, undefined, "nothing is typed while the agent asks");
  assert.ok(!h.calls().some((c) => c.args.includes("--force")));
  writeFileSync(join(dir, "state.json.answered"), ""); // the user answers in Herdr
  await sent;
  assert.equal(h.state().terminals["kai-fa6592"].last, "work");
  a.detach();

  const dir2 = tmp(), h2 = fakeHc(dir2, { "kai-fa6592": blocked });
  const b = new HcAdapter("codex", { app: false, bin: h2.bin, dir: dir2, pollMs: 30, readyMs: 200 });
  await b.start(options("/work/demo"));
  await assert.rejects(b.prompt("work"), /waiting for an answer in Herdr/);
  b.detach();
});

test("a new agent's space and tab get the project's and the employee's names in the app, once the app shows them", async () => {
  const dir = tmp(), h = fakeHc(dir);
  // A stand-in herdr-app: it does not know the tab on the first try.
  const app = join(dir, "herdr-app"), log = join(dir, "app.log");
  writeFileSync(app, `#!${process.execPath}
const fs = require("node:fs");
const n = fs.existsSync(${JSON.stringify(log)}) ? fs.readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).length : 0;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
if (n === 0) { console.log(JSON.stringify({ error: "no tab" })); process.exit(1); }
console.log(JSON.stringify({ ok: true }));
`);
  chmodSync(app, 0o755);
  const a = new HcAdapter("codex", { bin: h.bin, dir, pollMs: 30, app });
  await a.start(options("/work/demo"));
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  await until(() => calls().length >= 3);
  assert.deepEqual(calls(), [
    ["do", "tab.rename", "--id", "kai-fa6592", "--name", "Kai"],
    ["do", "tab.rename", "--id", "kai-fa6592", "--name", "Kai"],
    ["do", "space.rename", "--id", "atrium-demo", "--name", "demo"],
  ]);
  a.detach();
});

/** A stand-in herdr-app that takes every rename and logs it. */
function fakeApp(dir: string) {
  const app = join(dir, "herdr-app"), log = join(dir, "app.log");
  writeFileSync(app, `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
console.log(JSON.stringify({ ok: true }));
`);
  chmodSync(app, 0o755);
  return { app, calls: (): string[][] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}

test("an agent picked up after the hub restarted is named in the app again: its tab by the employee, its space by the project", async () => {
  // Tomas's terminal, in a space the app called after Kai's worktree, in a tab shown by its number.
  const dir = tmp(), h = fakeHc(dir, { "kai-fa6592": { address: "t4", name: "kai-fa6592", state: "live", status: { state: "idle" }, reported: true, labels: { "herdr.space": "atrium-demo", where: "kai-551b110e / 2" } } });
  const { app, calls } = fakeApp(dir);
  const a = new HcAdapter("codex", { bin: h.bin, dir, pollMs: 30, app });
  await a.start(options("/work/demo"));
  assert.ok(!h.calls().some((c) => c.args[0] === "run" || c.args[0] === "kill"), "the live terminal is neither started again nor ended");
  await until(() => calls().length >= 2);
  assert.deepEqual(calls(), [
    ["do", "tab.rename", "--id", "kai-fa6592", "--name", "Kai"],
    ["do", "space.rename", "--id", "atrium-demo", "--name", "demo"],
  ]);
  a.detach();
});

test("a tab the app shows by its number is named again, at most once a while; a tab the user named is left alone", async () => {
  const dir = tmp(), h = fakeHc(dir, { "kai-fa6592": { address: "t4", name: "kai-fa6592", state: "live", status: { state: "idle" }, reported: true, labels: { where: "demo / Kai" } } });
  const { app, calls } = fakeApp(dir);
  const a = new HcAdapter("codex", { bin: h.bin, dir, pollMs: 30, app, renameEveryMs: 200 });
  await a.start(options("/work/demo"));
  await until(() => calls().length >= 2); // named once when picked up
  // The app lost the names (it was restarted): the tab is a number again, and is named again.
  h.set("kai-fa6592", { labels: { where: "kai-551b110e / 1" } });
  await until(() => calls().length >= 4);
  assert.deepEqual(calls().slice(2), [
    ["do", "tab.rename", "--id", "kai-fa6592", "--name", "Kai"],
    ["do", "space.rename", "--id", "atrium-demo", "--name", "demo"],
  ]);
  // The user calls the tab something of their own: it stays so.
  h.set("kai-fa6592", { labels: { where: "demo / my reviewer" } });
  const n = calls().length;
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(calls().length, n, "nothing renamed over the user's own name");
  a.detach();
});
