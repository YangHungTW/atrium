// Which model an agent runs on: what each CLI offers, chosen per place, and changed for someone who is there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { vendorArgs } from "../src/adapters/launch.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { Hub } from "../src/hub/hub.ts";
import { agyModels, checkModel, codexModels, piModels } from "../src/hub/models.ts";
import { Store } from "../src/hub/store.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform; events = emitter<AgentEvent>(); prompts: string[] = []; tags: (string | undefined)[] = []; started?: StartOptions; stopped = false;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string, tag?: string) { this.prompts.push(text); this.tags.push(tag); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.stopped = true; this.events.emit({ type: "status", status: "offline" }); this.events.emit({ type: "done", stopReason: "end_turn", for: this.tags.at(-1) } as AgentEvent); }
  finish() { const tag = this.tags.at(-1); this.events.emit({ type: "status", status: "idle" }); this.events.emit({ type: "done", stopReason: "end_turn", for: tag } as AgentEvent); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const SID = "5125d0ae-4d87-41d0-9196-f25a11a6dc14";
function company() {
  const root = tmp("atrium-models-"), adapters: Fake[] = [], store = new Store(":memory:"), home = join(root, ".home");
  for (const p of ["shop", "blog"]) mkdirSync(join(root, p), { recursive: true });
  const make = () => new Hub({ store, claudeHome: home, projectsRoot: root, postsRoot: join(root, ".posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  /** Claude Code's record of a conversation that was spoken in: what it is gone on with by (--resume). */
  const spokenIn = (session: string) => { const dir = join(home, ".claude", "projects", "-models"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${session}.jsonl`), "{}\n"); };
  return { hub: make(), make, adapters, root, store, spokenIn };
}
const person = (hub: Hub, id: string) => hub.snapshot().employees.find((e) => e.id === id)!;

test("models: what each CLI prints, and no name that a CLI would read as an option", () => {
  assert.deepEqual(agyModels("Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n"), [{ id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" }]);
  assert.deepEqual(codexModels(JSON.stringify({ models: [{ slug: "a", display_name: "A", visibility: "list" }, { slug: "b", visibility: "hide" }] })), [{ id: "a", label: "A" }]);
  assert.deepEqual(piModels("provider   model    context  max-out  thinking  images\nopenai     gpt-x    200K     32K      yes       no\n"), [{ id: "openai/gpt-x", label: "gpt-x (openai)" }]);
  assert.deepEqual(piModels("No models available. Use /login"), []);
  assert.equal(checkModel(""), undefined);
  assert.equal(checkModel("claude-opus-5-5[1m]"), "claude-opus-5-5[1m]");
  for (const bad of ["--dangerously-skip-permissions", "-x", "a b", 3]) assert.throws(() => checkModel(bad), /not a model/);
});

test("launch: an agent is started in a conversation the hub can go back to", () => {
  const dir = tmp("atrium-launch-"), o = (resume?: string): StartOptions => ({ cwd: dir, model: "m", resume, office: { script: "/s", hubUrl: "u", agentId: "a", role: "worker" } });
  const after = (a: string[], k: string) => a[a.indexOf(k) + 1];
  const c = vendorArgs("claude", dir, o()), id = after(c, "--session-id");
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.office.env.ATRIUM_SESSION, id, "its bridge says which");
  const again = vendorArgs("claude", dir, o(SID));
  assert.equal(after(again, "--resume"), SID); assert.ok(!again.includes("--session-id"));
  const x = vendorArgs("codex", dir, o(SID)); assert.equal(x[0], "resume"); assert.equal(x.at(-1), SID);
  assert.notEqual(vendorArgs("codex", dir, o())[0], "resume");
  assert.equal(after(vendorArgs("agy", dir, o(SID)), "--conversation"), SID);
  assert.equal(after(vendorArgs("pi", dir, o(SID)), "--session-id"), SID);
});

test("a place has its own platform and model: its lead, its workers, the front desk", async () => {
  const { hub, make, adapters } = company();
  hub.updateSettings({ platforms: { codex: { model: "gpt-all" } } });
  const post = hub.saveOffice({ name: "LINE", standing: true, goal: "x", lead: { platform: "codex", model: "gpt-line" } });
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToPost(desk.id, "LINE", "read it");
  const holder = hub.snapshot().employees.find((e) => e.officeId === post.id)!;
  assert.deepEqual([holder.platform, holder.model], ["codex", "gpt-line"]);
  hub.saveOffice({ id: "main", lead: { platform: "agy", model: "gemini-x" } });
  assert.deepEqual(make().offices.find((o) => o.id === "main")!.lead, { platform: "agy", model: "gemini-x" }, "kept over a restart");

  const shop = hub.saveOffice({ name: "Shop", projects: ["shop"], staff: { platform: "codex" } });
  const lead = await hub.hire({ platform: "claude", role: "manager", office: shop.id });
  assert.match(await hub.hireWorker(lead.id, "claude", "shop"), /Codex.*The user chose Codex for this office's work, so not Claude/);
  assert.equal(adapters.at(-1)!.started!.model, "gpt-all", "with no model of its own: the platform's");
  assert.throws(() => hub.saveOffice({ id: post.id, staff: { platform: "codex" } }), /nobody to choose/);
  assert.throws(() => hub.saveOffice({ id: post.id, lead: { platform: "nope" as Platform } }), /unknown platform/);
  assert.equal(hub.saveOffice({ id: post.id, lead: null }).lead, undefined);
});

test("another model for someone working: after the work in hand, in the same conversation", async () => {
  // Whose conversation the hub does not know until their tools name it (every platform but Claude Code, whose id the hub chooses): not while they have work.
  const other = company(), codex = await other.hub.hire({ platform: "codex", role: "desk" });
  other.hub.instruct("one");
  await tick();
  assert.throws(() => other.hub.setModel(codex.id, "gpt-x"), /would forget everything/);
  other.hub.heardSession(codex.id, "--evil"); assert.equal(person(other.hub, codex.id).session, undefined);
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  const t = hub.instruct("one");
  await tick();
  // Claude Code's conversation is known from its start (test/talk-session.test.ts); what is no id does not take its place.
  const chosen = person(hub, desk.id).session;
  assert.equal(chosen, adapters[0].started!.session);
  hub.heardSession(desk.id, "--evil"); assert.equal(person(hub, desk.id).session, chosen);
  hub.heardSession(desk.id, SID);
  hub.setModel(desk.id, "opus");
  assert.equal(person(hub, desk.id).nextModel, "opus"); assert.equal(adapters.length, 1);
  const two = hub.instruct("two");
  adapters[0].finish();
  await tick();
  assert.equal(adapters[0].stopped, true);
  assert.deepEqual([adapters[1].started!.model, adapters[1].started!.resume], ["opus", SID]);
  assert.equal(person(hub, desk.id).nextModel, undefined);
  const of = (id: string) => hub.snapshot().tasks.find((x) => x.id === id)!.status;
  assert.deepEqual([of(t.id), of(two.id)], ["done", "running"]);
  assert.match(adapters[1].prompts[0], /two/);
});

test("another model at once: the turn is cut short and gone on with, and its task is not ended by it", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" }), t = hub.instruct("one");
  await tick();
  hub.heardSession(desk.id, SID);
  hub.setModel(desk.id, "opus", true);
  await tick();
  assert.equal(adapters[1].started!.resume, SID);
  assert.match(adapters[1].prompts[0], /^# Go on\n[\s\S]*"one"/);
  assert.equal(adapters[1].tags[0], t.id);
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)!.status, "running");
  adapters[1].finish(); await tick();
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)!.status, "done");
});

test("what the user said is answered before the model changes; a model that does not start fails the task", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  hub.heardSession(desk.id, SID);
  await hub.say(desk.id, "hello");
  assert.throws(() => hub.setModel(desk.id, "opus", true), /has yet to answer/);
  hub.setModel(desk.id, "opus");
  adapters[0].events.emit({ type: "status", status: "idle" }); await tick();
  assert.equal(adapters.length, 1);
  adapters[0].finish(); await tick();
  assert.equal(adapters.length, 2);
  const t = hub.instruct("one"); await tick();
  const start = Fake.prototype.start;
  Fake.prototype.start = async () => { throw new Error("no such model"); };
  hub.setModel(desk.id, "nope", true); await tick();
  Fake.prototype.start = start;
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)!.status, "failed");
});

test("a model chosen for a place goes to who holds it", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  hub.heardSession(desk.id, SID);
  hub.saveOffice({ id: "main", lead: { platform: "claude", model: "haiku" } }); await tick();
  assert.equal(adapters[1].started!.model, "haiku");
  hub.saveOffice({ id: "main", lead: { platform: "codex", model: "gpt" } }); await tick();
  assert.equal(adapters.length, 2, "another platform is for the next one: a conversation does not move between them");
});

test("a restart of the hub starts nobody again: only a model that was waiting is changed to", async () => {
  const { hub, make, adapters, spokenIn } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  hub.instruct("one"); await tick();
  hub.heardSession(desk.id, SID);
  spokenIn(SID); // it was given work in that conversation: Claude Code has its record, which a hub started again goes by
  const b = make(); await b.restore(); await tick();
  assert.equal(adapters.length, 2, "its own terminal, and no second one");
  assert.equal(person(b, desk.id).session, SID);
  b.instruct("two"); await tick();
  b.setModel(desk.id, "opus");
  const c = make(); await c.restore(); await tick();
  assert.equal(adapters.at(-1)!.started!.resume, SID); assert.equal(person(c, desk.id).model, "opus");
});
