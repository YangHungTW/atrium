import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HcAdapter, inTemp, spaceId } from "../src/adapters/hc.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import type { AgentEvent, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

/**
 * A stand-in `hc`: keeps its terminals in a JSON file and logs every call (with HC_SESSION).
 * A send makes the agent "working" for two reads of `get`, then "done"; a send to a blocked
 * agent is refused, as hc does. Errors go to stderr as `{error: {kind}}` with hc's exit codes.
 * A `stuck` agent keeps the next pasted text in its input box until Enter is pressed (`keys … enter`).
 * With `holdOn`, a prompt with that text in it keeps the agent working until `hold` is cleared.
 * `replies` ({text in the prompt: answer}) puts another answer on the screen than "Did the work".
 * `mismatch` refuses that many `send --if` (the agent starts working just then, and holds).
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
const only = args.includes("--if") ? args[args.indexOf("--if") + 1] : undefined;
const rest = args.slice(1).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--if");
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
    else if (t.hold) {}
    else if (t.busy > 0 && --t.busy === 0) { t.status.state = "done"; t.turn = (t.turn ?? 0) + 1; }
    save(); out(t);
  }
} else if (cmd === "send") {
  const t = st.terminals[rest[0]];
  if (!t) fail("not_found", 3);
  else if (t.status.state === "blocked" && !fs.existsSync(S + ".answered")) fail("blocked", 9);
  else if (only && t.mismatch > 0) { t.mismatch--; t.status.state = "working"; t.hold = true; save(); fail("status_mismatch", 1); } // it started working just then
  else if (only && t.status.state !== only) fail("status_mismatch", 1);
  else if (t.deaf > 0) { t.deaf--; save(); out({ sent: true, turn: t.turn ?? 0 }); } // typed into an agent that was not listening
  else if (t.stuck > 0) { t.stuck--; t.held = "[Pasted text #17 +" + rest[1].split("\\n").length + " lines]"; t.last = rest[1]; save(); out({ turn: t.turn ?? 0, status: "idle", started: false }); }
  else if (t.slow) { t.lag = t.slow; t.last = rest[1]; save(); out({ sent: true, turn: t.turn ?? 0 }); }
  else { t.status.state = "working"; t.busy = 2; t.last = rest[1]; t.hold = Boolean(t.holdOn && rest[1].includes(t.holdOn)); save(); out({ sent: true, turn: t.turn ?? 0 }); }
} else if (cmd === "read") {
  const t = st.terminals[rest.at(-1)];
  process.stdout.write("  # Rules\\n  be brief\\n" + (t && t.survey ? "How's the CLI experience so far? [1] Good [2] Fine [0] Skip\\n" : "") + (t && t.last && !t.held ? "  " + t.last + "\\n" : "") + "\\n● Called 2 MCP tools (office/list_projects)\\n" + ((t && t.replies && Object.entries(t.replies).find(([k]) => String(t.last ?? "").includes(k)) || [0, "• Did the work."])[1]) + "\\n\\n────────\\n› " + (t && t.held ? t.held : "Ask Codex to do anything") + "\\n────────\\n? for shortcuts\\n");
}
else if (cmd === "keys") {
  const t = st.terminals[rest[0]];
  if (t && t.held && rest[1] === "enter") { t.held = undefined; t.status.state = "working"; t.busy = 2; }
  if (t && t.survey && rest[1] === "0") t.survey = false;
  save(); out({});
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

test("a claude manager starts in the HQ space, read-only without plan mode, without the Herdr TUI's hook", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 30 });
  await a.start(options("/work", "manager"));
  const run = h.calls().find((c) => c.args[0] === "run")!;
  assert.equal(run.session, null);
  assert.ok(run.args.includes("herdr.space=atrium-hq"));
  const argv = run.args.slice(run.args.indexOf("--") + 1);
  assert.equal(argv[0], "claude");
  assert.deepEqual(argv.slice(-4), ["--permission-mode", "dontAsk", "--disallowedTools", "Agent,Task,AskUserQuestion,EnterPlanMode,ExitPlanMode,Edit,Write,NotebookEdit"], "nothing that waits in its terminal, no plan mode, and no tool that writes");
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
  // The turn keeps working until the terminal ends: a read of the stand-in already under way would
  // otherwise see it done before it is ended, with reads slow while other test runs go at once.
  h.set("kai-fa6592", { status: { state: "idle" }, holdOn: "work" });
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

test("prompts that end alike: one not taken is still sent again, and a turn it never worked on fails without the last turn's words", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("agy", { app: false, bin: h.bin, dir, pollMs: 20, resendMs: 150, quietMs: 600 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  const LANG = "Language: the user reads Traditional Chinese";
  await a.prompt(`# Instruction from the user\nPull it\n\n${LANG}`);
  await until(() => events.some((e) => e.type === "done"));
  const first = events.length;
  h.set("kai-fa6592", { deaf: 9 }); // the old prompt, ending the same way, stays on the screen
  await a.prompt(`# Report from Sora (Antigravity)\nDone.\n\n${LANG}`);
  await until(() => events.slice(first).some((e) => e.type === "done"), 10_000);
  const after = events.slice(first);
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 3, "sent again once");
  assert.equal((after.find((e) => e.type === "done") as { stopReason: string }).stopReason, "failed");
  assert.ok(!after.some((e) => e.type === "text"), "no words of the turn before");
  assert.ok(after.some((e) => e.type === "log" && /never took the prompt/.test(e.message)));
  a.detach();
});

test("Antigravity's survey on the screen is put away (0) before a prompt goes in", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("agy", { app: false, bin: h.bin, dir, pollMs: 20 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { survey: true });
  await a.prompt("# Instruction from the user\nHi");
  const calls = h.calls(), keys = calls.findIndex((c) => c.args[0] === "keys" && c.args[2] === "0"), send = calls.findIndex((c) => c.args[0] === "send");
  assert.ok(keys >= 0 && keys < send, "0 first, then the prompt");
  assert.equal(h.state().terminals["kai-fa6592"].survey, false);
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

test("a second prompt waits for the agent's turn before it to end, also when hc said the agent stopped while it still works", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20 });
  const events: AgentEvent[] = [];
  const sendsAtDone: number[] = [];
  a.on((e) => { events.push(e); if (e.type === "done") sendsAtDone.push(h.calls().filter((c) => c.args[0] === "send").length); });
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { slow: 1 });
  const first = a.prompt("Task c-p2");
  await first;
  h.set("kai-fa6592", { slow: 0, busy: 15 }); // a long first turn
  const second = a.prompt("Task c-p4");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 1, "nothing is typed into a turn that is going");
  await second;
  await until(() => events.filter((e) => e.type === "done").length === 2);
  assert.deepEqual(sendsAtDone, [1, 2], "the second prompt went in only after the first turn had ended");
  assert.equal(h.state().terminals["kai-fa6592"].last, "Task c-p4");

  // The turn is over for the adapter, but the agent still works (it said it stopped between two steps).
  h.set("kai-fa6592", { status: { state: "working" }, busy: 10 });
  const third = a.prompt("Task c-p5");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 2, "not while the agent works");
  await third;
  await until(() => events.filter((e) => e.type === "done").length === 3);
  assert.equal(h.state().terminals["kai-fa6592"].last, "Task c-p5");
  a.detach();
});

test("a prompt left in the agent's input box after its paste is submitted with Enter, not pasted again", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20, resendMs: 100 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { stuck: 1 });
  await a.prompt("# Task\nc-p4: check the fix");
  await until(() => events.some((e) => e.type === "done"));
  assert.deepEqual(events.find((e) => e.type === "done"), { type: "done", stopReason: "end_turn" });
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 1, "pasted once");
  assert.ok(h.calls().some((c) => c.args[0] === "keys" && c.args.at(-1) === "enter"), "Enter pressed");
  assert.ok(events.some((e) => e.type === "log" && /left the prompt in its input box/.test(e.message)));
  assert.equal(h.state().terminals["kai-fa6592"].held, undefined, "the input box is empty");
  a.detach();
});

test("a prompt still in the input box when the agent never worked is submitted with Enter at the resend, not stacked", async () => {
  const dir = tmp(), h = fakeHc(dir);
  // The resend waits longer than the adapter's own look after sending takes, even while other test
  // runs go at once: the box is filled (below) before the resend looks at it.
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20, resendMs: 5000 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  // The agent did not show the paste yet right after the send: the box fills in afterwards.
  h.set("kai-fa6592", { deaf: 1 });
  await a.prompt("c-p4: check the fix");
  h.set("kai-fa6592", { held: "[Pasted text #12 +1 lines]" });
  await until(() => events.some((e) => e.type === "done"));
  assert.equal(h.calls().filter((c) => c.args[0] === "send").length, 1, "not pasted a second time");
  assert.ok(h.calls().some((c) => c.args[0] === "keys"));
  a.detach();
});

test("what the user says to a working agent is not taken for the next task's turn: that task ends only after its own prompt went in and ran, with its own report and verify", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const work = join(dir, "work");
  mkdirSync(work);
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new HcAdapter(p, { app: false, bin: h.bin, dir, pollMs: 20 }) });
  const m = await hub.hire({ platform: "codex", cwd: work, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: work, name: "Mika" });
  const term = () => Object.keys(h.state().terminals).find((k) => k.startsWith("mika-"))!;
  h.set(term(), { holdOn: "TASK-" }); // a task's turn lasts until the test lets it end
  hub.submitPlan(m.id, "Two", [
    { id: "t1", to: "Mika", title: "First", body: "TASK-1", accept: ["done"] },
    { id: "t2", to: "Mika", title: "Second", body: "TASK-2", accept: ["t2.md exists"], verify: "test -f t2.md" },
  ]);
  const plan = hub.snapshot().plans[0];
  const sends = () => h.calls().filter((c) => c.args[0] === "send").map((c) => c.args.at(-1)!);
  // What was sent when the second task's turn was taken to be over.
  let sentAtEnd: string[] | undefined;
  hub.on((ev) => {
    if (ev.type === "task" && ev.task.title === "Second" && ev.task.status !== "running" && ev.task.status !== "queued" && !sentAtEnd) sentAtEnd = sends();
  });
  hub.resolvePlan(plan.id, true);
  const last = () => String(h.state().terminals[term()].last ?? "");
  await until(() => last().includes("TASK-1"));

  // While the first task works, the user says something; then the first task ends and the second is due.
  void hub.say(w.id, "USER-SAYS-X");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sends().length, 1, "nothing is typed into the working agent");
  hub.reportDone(w.id, "report one");
  h.set(term(), { hold: false, busy: 1 });

  // The user's words go in first and their turn ends; the second task is still waiting for its own.
  await until(() => last().includes("TASK-2") && h.state().terminals[term()].hold === true);
  const order = sends().map((t) => (t.includes("TASK-1") ? "TASK-1" : t.includes("TASK-2") ? "TASK-2" : t));
  assert.deepEqual(order, ["TASK-1", "USER-SAYS-X", "TASK-2"]);
  assert.equal(sentAtEnd, undefined, "the second task did not end with the user's turn");
  assert.equal(plan.items[1].status, "running");
  assert.equal(plan.items[1].verifyRun, undefined, "no verify on work that was never asked for");

  // The agent does the second task, reports and stops.
  writeFileSync(join(work, "t2.md"), "two\n");
  hub.reportDone(w.id, "report two");
  h.set(term(), { hold: false, busy: 1 });
  await until(() => plan.items[1].status === "done", 30_000);
  assert.ok(sentAtEnd?.some((t) => t.includes("TASK-2")), "it ended after its own prompt went in");
  assert.equal(plan.items[0].summary, "report one");
  assert.equal(plan.items[1].summary, "report two");
  assert.equal(plan.items[1].verifyRun?.status, "passed", "its verify ran on its own work");
  await hub.shutdown();
});

test("a turn's end says which prompt it was for; a prompt dropped before it went in is never sent", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20 });
  const events: AgentEvent[] = [];
  a.on((e) => events.push(e));
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { holdOn: "one" });
  await a.prompt("task one", "t-1");
  const said = a.prompt("hello");
  const two = a.prompt("task two", "t-2");
  a.drop("t-2");
  h.set("kai-fa6592", { hold: false, busy: 1 });
  await said;
  await assert.rejects(two, (e: Error) => e.name === "PromptDropped");
  await until(() => events.filter((e) => e.type === "done").length === 2);
  assert.deepEqual(events.filter((e) => e.type === "done").map((e) => (e as { for?: string }).for), ["t-1", undefined]);
  assert.deepEqual(h.calls().filter((c) => c.args[0] === "send").map((c) => c.args.at(-1)), ["task one", "hello"]);
  a.detach();
});

test("a paste in the input box that is not the prompt (a draft of the user's) is not submitted", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20, resendMs: 100 });
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { deaf: 1 });
  await a.prompt("line 1\nline 2\nline 3");
  h.set("kai-fa6592", { held: "[Pasted text #3 +418 lines]" });
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!h.calls().some((c) => c.args[0] === "keys"), "the user's draft stays");
  a.detach();
});

test("the answer to what the user said in the middle of a task is the user's to read, and none of the next task's", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const work = join(dir, "work");
  mkdirSync(work);
  const hub = new Hub({ store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new HcAdapter(p, { app: false, bin: h.bin, dir, pollMs: 20 }) });
  const m = await hub.hire({ platform: "codex", cwd: work, role: "manager", name: "Nadia" });
  const w = await hub.hire({ platform: "claude", cwd: work, name: "Mika" });
  const term = () => Object.keys(h.state().terminals).find((k) => k.startsWith("mika-"))!;
  const last = () => String(h.state().terminals[term()].last ?? "");
  h.set(term(), { holdOn: "TASK-", replies: { "USER-SAYS-X": "• ANSWER-TO-USER", "TASK-1": "• WORDS-OF-TASK-1", "TASK-2": "• WORDS-OF-TASK-2" } });
  hub.submitPlan(m.id, "Two", [
    { id: "t1", to: "Mika", title: "First", body: "TASK-1", accept: ["done"] },
    { id: "t2", to: "Mika", title: "Second", body: "TASK-2", accept: ["t2.md exists"], verify: "test -f t2.md" },
  ]);
  const plan = hub.snapshot().plans[0];
  hub.resolvePlan(plan.id, true);
  await until(() => last().includes("TASK-1"));

  void hub.say(w.id, "USER-SAYS-X"); // in the middle of the manager's first task
  await new Promise((r) => setTimeout(r, 100));
  hub.reportDone(w.id, "report one");
  h.set(term(), { hold: false, busy: 1 }); // the first task ends; the second is given, behind what the user said

  // What the user said has its turn, and its answer comes, before the second task's prompt goes in.
  await until(() => last().includes("TASK-2") && h.state().terminals[term()].hold === true);
  const said = () => hub.snapshot().said.filter((x) => x.employeeId === w.id && !x.fromUser);
  const answer = said().find((x) => x.text.includes("ANSWER-TO-USER"));
  assert.ok(answer, "the answer was kept");
  assert.equal(answer!.toUser, true, "the user reads it in the conversation");
  const t2 = hub.snapshot().tasks.find((t) => t.title === "Second")!;
  assert.notEqual(answer!.taskId, t2.id, "not the second task's");

  // The second task: the agent works, reports and stops.
  writeFileSync(join(work, "t2.md"), "two\n");
  hub.reportDone(w.id, "report two");
  h.set(term(), { hold: false, busy: 1 });
  await until(() => plan.items[1].status === "done", 30_000);
  assert.equal(plan.items[1].summary, "report two");
  assert.equal(plan.items[1].verifyRun?.status, "passed");
  const ofT2 = said().filter((x) => x.taskId === t2.id).map((x) => x.text);
  assert.ok(ofT2.some((x) => x.includes("WORDS-OF-TASK-2")), "its own words are its own");
  assert.ok(!ofT2.some((x) => x.includes("ANSWER-TO-USER")), "the user's answer is not among them");
  assert.ok(!JSON.stringify(hub.snapshot().tasks.find((t) => t.id === t2.id)).includes("ANSWER-TO-USER"), "nor in its report");
  await hub.shutdown();
});

test("a prompt that has waited past its limit for a busy agent is given up, and the one queued behind it still goes in", async () => {
  const dir = tmp(), h = fakeHc(dir);
  const a = new HcAdapter("claude", { app: false, bin: h.bin, dir, pollMs: 20, busyMs: 300 });
  await a.start(options("/work/demo"));
  h.set("kai-fa6592", { mismatch: 1 }); // seen idle, but working by the time hc would type: and it stays so
  const first = a.prompt("said while it works", "said");
  const second = a.prompt("the next task", "t-2");
  await assert.rejects(first, /still busy/);
  assert.equal(h.state().terminals["kai-fa6592"].last, undefined, "nothing was typed into the working agent");
  h.set("kai-fa6592", { hold: false, status: { state: "idle" } });
  await second;
  assert.equal(h.state().terminals["kai-fa6592"].last, "the next task");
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

test("a hub whose data or project is in a temp folder (a test's) never opens a terminal in the user's own hc, nor names anything in the user's app", async (t) => {
  // The user's own hc and Herdr app, where the adapter finds them by default (~/.local/bin): stand-ins that log what reaches them.
  const home = tmp(), bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  const own = fakeHc(bin), app = fakeApp(bin);
  const was = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = was; });
  assert.equal(homedir(), home);
  const data = tmp();
  assert.ok(inTemp(data) && inTemp("/tmp/x") && inTemp("/var/folders/st/abc/T/atrium-land-ui-D8OQLQ/repos"));
  assert.ok(!inTemp("/Users/someone/Projects/atrium") && !inTemp("/tmpfoo"));
  // No hc of its own given: refused before anything is run, whether the data, the project, or both are a test's.
  for (const [opts, cwd] of [
    [{ dir: join(data, "hc") }, "/work/demo"],
    [{ dir: "/Users/someone/atrium/data/hc" }, join(data, "repos")],
    [{ bin: join(bin, "hc"), dir: join(data, "hc") }, join(data, "repos")],
  ] as const) {
    await assert.rejects(new HcAdapter("claude", { ...opts, pollMs: 30 }).start(options(cwd)), /not opened in your own hc: .*temp folder.*ATRIUM_HC_SESSION/);
  }
  assert.equal(existsSync(join(bin, "calls.log")), false, "nothing reached the user's hc");
  // With an hc session of its own it opens there, and the user's app is told no names.
  const a = new HcAdapter("claude", { session: "atrium-test", dir: join(data, "hc"), pollMs: 30 });
  await a.start(options(join(data, "repos")));
  assert.ok(own.calls().some((c) => c.args[0] === "run"));
  assert.ok(own.calls().every((c) => c.session === "atrium-test"), "every call went to the session of its own");
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(app.calls(), [], "no space or tab of the user's app was named");
  a.detach();
});
