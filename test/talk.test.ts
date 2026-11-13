// What people say: the hub keeps it and marks what is meant for the user, the agy adapter
// hands over whole messages instead of chunks, and the browser's model counts what is unopened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { AgyAdapter } from "../src/adapters/agy.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, Said, StartOptions } from "../src/core/types.ts";
// @ts-ignore: the browser's module, plain JavaScript
import { badge, conversation, createTalk, snippet } from "../src/ui/talk.js";
import { tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer(_: string, __: Decision) {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  says(text: string) { this.events.emit({ type: "text", text }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

function makeHub(store = new Store(":memory:")) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.on((e) => events.push(e));
  return { hub, adapters, events };
}
const said = (hub: Hub): Said[] => hub.snapshot().said;

test("what the manager says is kept, for the user, with the task it was about", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const task = hub.instruct("ship the release notes");
  adapters[0].says("  On it.\n");
  adapters[0].says("   ");
  assert.deepEqual(said(hub).map((s) => [s.employeeId, s.text, s.toUser, s.taskId, s.fromUser]), [[m.id, "On it.", true, task.id, undefined]]);
  assert.deepEqual(events.filter((e) => e.type === "said").map((e: any) => e.said), said(hub));
});

test("a worker's words are for the user only when the user is who it is working for", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const w = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Wen" });
  const [, worker] = adapters;

  hub.assignTask(m.id, "Wen", "fix the build", "It is red.");
  worker.says("Fixed for the manager.");
  worker.finish();
  hub.assign({ assigneeId: w.id, title: "rename the flag", body: "" });
  worker.says("Renamed for you.");
  worker.finish();
  hub.assignTask(m.id, "Wen", "another", "");
  worker.says("Back to the manager.");
  assert.deepEqual(said(hub).filter((s) => s.employeeId === w.id).map((s) => [s.text, s.toUser]), [["Fixed for the manager.", false], ["Renamed for you.", true], ["Back to the manager.", false]]);
});

test("what the user says to someone is kept as the user's, and the answer is for the user", async () => {
  const { hub, adapters } = makeHub();
  const w = await hub.hire({ platform: "claude", cwd: "/tmp" });
  await hub.say(w.id, " how is it going? ");
  adapters[0].says("Half way.");
  adapters[0].finish();

  hub.askManager(w.id, "Which database?");
  await hub.reply(hub.snapshot().questions[0].id, "SQLite");
  assert.match(adapters[0].prompts.at(-1)!, /Which database\?[\s\S]*SQLite/);
  // the record shows what was typed, not the wrapper the agent was sent
  assert.deepEqual(said(hub).map((s) => [s.text, Boolean(s.fromUser), s.toUser]), [["how is it going?", true, false], ["Half way.", false, true], ["SQLite", true, false]]);
});

test("times only go up, long words are cut, and the oldest are dropped", async () => {
  const { hub, adapters } = makeHub();
  await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  for (let i = 0; i < 310; i++) adapters[0].says(`line ${i}`);
  const all = said(hub);
  assert.equal(all.length, 300);
  assert.equal(all[0].text, "line 10");
  assert.ok(all.every((s, i) => i === 0 || s.at > all[i - 1].at), "each one later than the one before, even within a millisecond");

  adapters[0].says("x".repeat(25_000));
  const long = said(hub).at(-1)!.text;
  assert.ok(long.length < 20_100);
  assert.match(long, /cut here; 5000 more characters\)$/);
});

test("words outlive a restart, and go when their speaker is fired", async () => {
  const store = new Store(join(tmp(), "office.sqlite"));
  const first = makeHub(store);
  const m = await first.hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const w = await first.hub.hire({ platform: "agy", cwd: "/tmp" });
  first.adapters[0].says("From the manager.");
  await first.hub.say(w.id, "hello");
  first.adapters[1].says("Hello back.");

  const second = makeHub(store);
  await second.hub.restore();
  assert.deepEqual(said(second.hub).map((s) => s.text), ["From the manager.", "hello", "Hello back."]);
  await second.hub.fire(w.id);
  assert.deepEqual(said(second.hub).map((s) => s.employeeId), [m.id]);
  assert.deepEqual(store.listSaid().map((s) => s.employeeId), [m.id]);
});

test("the store keeps only the newest rows", () => {
  const store = new Store(":memory:");
  for (let i = 1; i <= 5; i++) store.saveSaid({ employeeId: "a", text: `t${i}`, at: i, toUser: true }, 3);
  assert.deepEqual(store.listSaid().map((s) => s.text), ["t3", "t4", "t5"]);
  store.forgetSaid("a");
  assert.deepEqual(store.listSaid(), []);
});

// ---- agy: a streamed message arrives as one ------------------------------------------------

/** A stand-in `agy acp` that streams one message in pieces around a tool call. */
function fakeAgy(dir: string): string {
  const path = join(dir, "agy");
  writeFileSync(path, `#!${process.execPath}
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const update = (u) => out({ method: "session/update", params: { sessionId: "s1", update: u } });
const chunk = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === "session/new") out({ id: m.id, result: { sessionId: "s1" } });
  else if (m.method === "session/prompt") {
    chunk("I will look "); chunk("at the file"); chunk(" first.");
    update({ sessionUpdate: "tool_call", kind: "read", title: "README.md" });
    update({ sessionUpdate: "tool_call_update", kind: "read", title: "README.md", status: "completed" });
    chunk("It says "); chunk("hello.\\n");
    out({ id: m.id, result: { stopReason: "end_turn" } });
  } else if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: "no such method" } });
});
`);
  chmodSync(path, 0o755);
  return path;
}

test("agy: the chunks of a message are handed over as one message, split where a tool call falls", async () => {
  const dir = tmp();
  const before = process.env.OPENPLAN_AGY_BIN;
  process.env.OPENPLAN_AGY_BIN = fakeAgy(dir);
  const agy = new AgyAdapter();
  try {
    const seen: AgentEvent[] = [];
    const done = new Promise<void>((resolve) => agy.on((e) => { seen.push(e); if (e.type === "done") resolve(); }));
    await agy.start({ cwd: dir, office: { script: "/dev/null", hubUrl: "http://127.0.0.1:0", agentId: "a", role: "worker" } } as StartOptions);
    await agy.prompt("say hello");
    await done;
    assert.deepEqual(
      seen.filter((e) => e.type === "text" || e.type === "tool" || e.type === "done").map((e: any) => e.type === "text" ? e.text : `<${e.type}${e.state ? " " + e.state : ""}>`),
      ["I will look at the file first.", "<tool started>", "<tool completed>", "It says hello.\n", "<done>"],
    );
  } finally {
    await agy.stop();
    if (before === undefined) delete process.env.OPENPLAN_AGY_BIN; else process.env.OPENPLAN_AGY_BIN = before;
  }
});

// ---- the browser's model -------------------------------------------------------------------

const row = (employeeId: string, at: number, text: string, extra: Partial<Said> = {}): Said => ({ employeeId, at, text, toUser: true, ...extra });

test("talk: unread counts what was said to the user since they last opened it", () => {
  const readAt: Record<string, number> = { m: 2 };
  const talk = createTalk(readAt);
  talk.load([row("m", 1, "old"), row("m", 2, "seen"), row("m", 3, "new"), row("m", 4, "mine", { fromUser: true, toUser: false }), row("w", 5, "to the manager", { toUser: false }), row("w", 6, "to you")]);
  assert.equal(talk.unread("m"), 1);
  assert.equal(talk.unread("w"), 1);
  assert.equal(talk.unread("nobody"), 0);
  assert.equal(talk.unreadTotal(), 2);

  assert.equal(talk.read("m"), true);
  assert.equal(readAt.m, 4, "read up to the last thing in the exchange, the caller's object is the one changed");
  assert.equal(talk.read("m"), false, "nothing new to read");
  assert.equal(talk.read("nobody"), false);
  assert.equal(talk.unreadTotal(), 1);

  talk.add(row("m", 7, "newer"));
  assert.equal(talk.unread("m"), 1);
  talk.forget("m");
  assert.deepEqual([talk.of("m"), readAt.m, talk.unreadTotal()], [[], undefined, 1]);
});

test("talk: only the newest hundred per person are kept, and a snapshot starts over", () => {
  const talk = createTalk();
  for (let i = 1; i <= 130; i++) talk.add(row("m", i, `t${i}`));
  assert.deepEqual([talk.of("m").length, talk.of("m")[0].text], [100, "t31"]);
  talk.load([row("w", 1, "only this")]);
  assert.deepEqual([talk.of("m").length, talk.of("w").length], [0, 1]);
});

test("conversation: the work you gave, what you said and what they said, in order", () => {
  const talk = createTalk({ m: 25 });
  talk.load([row("m", 20, "Looking.", { taskId: "t1" }), row("m", 30, "Done.", { taskId: "t1" }), row("m", 40, "and the tests?", { fromUser: true, toUser: false }), row("w", 35, "elsewhere")]);
  const tasks = [
    { id: "t1", assigneeId: "m", createdBy: "user", body: "# Instruction from the user\nship it", createdAt: 10 },
    { id: "t2", assigneeId: "m", createdBy: "w", body: "Report from Wen", createdAt: 15 },
    { id: "t3", assigneeId: "w", createdBy: "user", body: "not theirs", createdAt: 16 },
  ];
  assert.deepEqual(conversation(tasks, talk, "m"), [
    { who: "you", text: "ship it", at: 10, taskId: "t1" },
    { who: "them", text: "Looking.", at: 20, taskId: "t1", unread: false },
    { who: "them", text: "Done.", at: 30, taskId: "t1", unread: true },
    { who: "you", text: "and the tests?", at: 40 },
  ]);
  assert.deepEqual(conversation(tasks, talk, "nobody"), []);
});

test("snippet and badge fit small places", () => {
  assert.equal(snippet("  one\n\n  two  \nthree "), "one ⏎ two ⏎ three");
  assert.equal(snippet("abcdefghij", 5), "abcd…");
  assert.equal(snippet(undefined), "");
  assert.deepEqual([0, 1, 9, 10, 42].map(badge), ["", "1", "9", "9+", "9+"]);
});
