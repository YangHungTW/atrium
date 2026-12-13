// What people say: the hub keeps it and marks what is meant for the user, the agy adapter
// hands over whole messages instead of chunks, and the browser's model counts what is unopened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reportsOf } from "../src/hub/reports.ts";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, Said, StartOptions } from "../src/core/types.ts";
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

test("words outlive a restart; a worker's go when it leaves, what a lead reported stays with who it was", async () => {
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

  await second.hub.say(m.id, "thanks");
  await second.hub.fire(m.id);
  const left = store.listSaid();
  assert.deepEqual(left.map((s) => [s.text, s.by?.name, s.by?.role]), [["From the manager.", m.name, "manager"]], "the user's own words to them go");
  assert.deepEqual(said(second.hub), left);
  assert.deepEqual(reportsOf({ ...second.hub.snapshot(), read: [], readBefore: 0 }, { words: true }).reports.map((r) => [r.text, r.name]), [["From the manager.", m.name]]);
});

test("the store keeps only the newest rows", () => {
  const store = new Store(":memory:");
  for (let i = 1; i <= 5; i++) store.saveSaid({ employeeId: "a", text: `t${i}`, at: i, toUser: true }, 3);
  assert.deepEqual(store.listSaid().map((s) => s.text), ["t3", "t4", "t5"]);
  store.forgetSaid("a");
  assert.deepEqual(store.listSaid(), []);
});
