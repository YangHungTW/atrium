// Several offices in one hub: each has its manager and its projects, a manager reaches only
// its own, and what runs at once and what waits for the user stay in one place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { needs } from "../src/hub/needs.ts";
import { listReviews } from "../src/hub/review.ts";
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
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

/** A projects folder with four projects, and a hub on it. */
function company(store = new Store(":memory:"), root = tmp("openplan-projects-")) {
  for (const p of ["shop", "blog", "harness", "openplan"]) mkdirSync(join(root, p), { recursive: true });
  const adapters: Fake[] = [];
  const hub = new Hub({ store, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false });
  return { hub, adapters, root, store };
}

test("offices: made, changed and closed; a project belongs to one office", async () => {
  const { hub, root } = company();
  assert.deepEqual(hub.offices.map((o) => [o.id, o.name, o.manager, o.workers]), [["main", "Main", null, 0]]);
  const tools = hub.saveOffice({ name: " Tools ", projects: ["harness", join(root, "openplan")], maxConcurrent: 2 });
  assert.deepEqual([tools.name, tools.projects, tools.maxConcurrent], ["Tools", [join(root, "harness"), join(root, "openplan")], 2]);
  assert.deepEqual(hub.offices.map((o) => o.name), ["Main", "Tools"], "the main office first");

  assert.throws(() => hub.saveOffice({ name: "tools" }), /already an office called Tools/);
  assert.throws(() => hub.saveOffice({ name: "" }), /needs a name/);
  assert.throws(() => hub.saveOffice({ name: "Web", projects: ["harness"] }), /harness belongs to the office Tools/);
  assert.throws(() => hub.saveOffice({ name: "Web", projects: ["nowhere"] }), /nowhere/);
  assert.throws(() => hub.saveOffice({ id: "main", projects: ["shop"] }), /every project that no other office was given/);
  assert.throws(() => hub.saveOffice({ id: tools.id, maxConcurrent: 99 }), /0 \(no limit\) to 32/);
  assert.equal(hub.offices.length, 2, "a refused change leaves nothing behind");

  assert.equal(hub.saveOffice({ id: tools.id, maxConcurrent: 0 }).maxConcurrent, undefined, "0: no limit of its own");
  assert.equal(hub.saveOffice({ id: "main", name: "Product" }).name, "Product");

  // People of another office already work in a project: it cannot be taken from under them.
  const w = await hub.hire({ platform: "claude", cwd: "shop", name: "Mika" });
  assert.equal(w.officeId, undefined, "shop is nobody else's: the main office");
  assert.throws(() => hub.saveOffice({ id: tools.id, projects: ["harness", "openplan", "shop"] }), /Mika of the office Product works in .*shop: fire them first/);
  const t = await hub.hire({ platform: "claude", cwd: "harness", name: "Jun" });
  assert.equal(t.officeId, tools.id, "a worker belongs to the office of its project");
  assert.throws(() => hub.saveOffice({ id: tools.id, projects: ["openplan"] }), /Jun still works in .*harness/);
  assert.throws(() => hub.removeOffice(tools.id), /Jun still works in Tools/);
  assert.throws(() => hub.removeOffice("main"), /cannot be closed/);
  await hub.fire(t.id);
  hub.removeOffice(tools.id);
  assert.deepEqual(hub.offices.map((o) => o.name), ["Product"]);
});

test("offices: one manager each, in its own space; an instruction names the office once there are two", async () => {
  const { hub, adapters } = company();
  const tools = hub.saveOffice({ name: "Tools", projects: ["harness", "openplan"] });
  const a = await hub.hire({ platform: "claude", role: "manager", name: "Aria" });
  assert.equal(hub.instruct("first").assigneeId, a.id, "one manager: no office needs naming");
  await assert.rejects(hub.hire({ platform: "claude", role: "manager" }), /already a manager in Main: Aria/);
  const b = await hub.hire({ platform: "codex", role: "manager", name: "Bo", office: "tools" });
  assert.equal(b.officeId, tools.id);
  assert.deepEqual(adapters.map((x) => x.started!.space), ["HQ", "HQ Tools"]);
  await assert.rejects(hub.hire({ platform: "codex", role: "manager", office: "Nope" }), /no office Nope/);
  assert.deepEqual(hub.offices.map((o) => [o.name, o.manager]), [["Main", "Aria"], ["Tools", "Bo"]]);

  assert.throws(() => hub.instruct("x"), /which office\? Main, Tools/);
  assert.equal(hub.instruct("build it", tools.id).assigneeId, b.id);
  assert.equal(hub.instruct("ship it", "Main").assigneeId, a.id);
  assert.match(adapters[1].prompts[0], /the manager of the office "Tools" in Openplan[\s\S]*Your office is one of 2/);
});

test("offices: an office without projects gets no manager; one that lost them is the user's to hear of", async () => {
  const { hub, adapters } = company();
  const empty = hub.saveOffice({ name: "Empty" });
  await assert.rejects(hub.hire({ platform: "claude", role: "manager", office: empty.id }), /Empty has no projects yet: give it its projects first/);
  hub.saveOffice({ id: empty.id, projects: ["openplan"] });
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Mo", office: empty.id });
  assert.equal(needs(hub).some((n) => n.kind === "setup"), false);
  let list = hub.listProjectsFor(m.id) as any;
  assert.deepEqual(list.projects.map((p: any) => p.name), ["openplan"]);
  assert.deepEqual(list.other_offices.find((p: any) => p.name === "shop"), { name: "shop", office: "Main" });
  assert.equal(list.note, undefined);

  hub.saveOffice({ id: empty.id, projects: [] });
  list = hub.listProjectsFor(m.id) as any;
  assert.deepEqual(list.projects, []);
  assert.match(list.note, /"Empty" has no projects, so you can hire nobody/);
  assert.equal(list.other_offices.find((p: any) => p.name === "openplan").office, "Main");
  const n = needs(hub).find((x) => x.kind === "setup")!;
  assert.match(n.title, /Empty has no projects/);
  assert.match(n.text, /Mo manages Empty/);

  // The manager is told what goes through the office, and answers the user through it.
  const t = hub.instruct("what could be tidied?", empty.id);
  await new Promise((r) => setTimeout(r, 20));
  assert.match(adapters[0].prompts[0], /never through sub-agents or plan files of your own/);
  assert.match(hub.answerUser(m.id, "## Nothing\nIt has no projects."), /The user has it/);
  adapters[0].finish();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hub.snapshot().tasks.find((x) => x.id === t.id)!.summary, "## Nothing\nIt has no projects.");
});

test("offices: a manager sees, hires, assigns and plans only inside its own", async () => {
  const { hub, adapters, root } = company();
  const tools = hub.saveOffice({ name: "Tools", projects: ["harness", "openplan"] });
  const a = await hub.hire({ platform: "claude", role: "manager", name: "Aria" });
  const b = await hub.hire({ platform: "codex", role: "manager", name: "Bo", office: tools.id });
  const names = (id: string) => (hub.listProjectsFor(id) as any).projects.map((p: any) => p.name).sort();
  assert.deepEqual(names(a.id), ["blog", "shop"]);
  assert.deepEqual(names(b.id), ["harness", "openplan"]);

  assert.match(await hub.hireWorker(a.id, "claude", "harness", "Mika"), /that project belongs to the office Tools, which has its own manager/);
  assert.match(await hub.hireWorker(a.id, "claude", "shop", "Mika"), /Hired Mika/);
  assert.match(await hub.hireWorker(b.id, "claude", "harness", "Jun"), /Hired Jun/);
  const mika = hub.snapshot().employees.find((e) => e.name === "Mika")!, jun = hub.snapshot().employees.find((e) => e.name === "Jun")!;
  assert.deepEqual([mika.officeId, jun.officeId], [undefined, tools.id]);
  assert.deepEqual((hub.listColleagues(a.id) as any[]).map((c) => c.name), ["Mika"], "the team is one's own office");
  assert.deepEqual((hub.listColleagues(jun.id) as any[]).map((c) => c.name), ["Bo"]);

  // Nobody is reached across offices by name.
  assert.match(hub.assignTask(a.id, "Jun", "t", "b"), /Jun/);
  assert.equal(hub.snapshot().tasks.some((t) => t.assigneeId === jun.id), false);
  assert.match(hub.sendMessage(mika.id, "Jun", "hi"), /No colleague named Jun/);
  assert.match(hub.submitPlan(a.id, "P", [{ id: "t1", to: "Jun", title: "x", body: "x", accept: ["ok"] }]), /Jun/);
  assert.equal(hub.snapshot().plans.length, 0);

  // Each office's plan is its own; what waits for the user says whose it is.
  assert.match(hub.submitPlan(b.id, "Tools plan", [{ id: "t1", to: "Jun", title: "x", body: "x", accept: ["ok"] }]), /1 item/);
  assert.match(hub.submitPlan(a.id, "Shop plan", [{ id: "t1", to: "Mika", title: "x", body: "x", accept: ["ok"] }]), /1 item/);
  assert.deepEqual(needs(hub).map((n) => [n.kind, n.office]).sort(), [["plan", "Main"], ["plan", "Tools"]]);
  const plans = hub.snapshot().plans;
  assert.deepEqual(plans.map((p) => [p.title, p.officeId]), [["Tools plan", tools.id], ["Shop plan", undefined]]);
  for (const p of plans) hub.resolvePlan(p.id, true);
  assert.deepEqual(listReviews(plans, (p) => hub.officeName(p)).map((p) => p.office).sort(), ["Main", "Tools"]);

  // A worker's question goes to its own office's manager; the plan's result too.
  const junA = adapters[adapters.length - 1], boA = adapters[1], ariaA = adapters[0];
  hub.askManager(jun.id, "which file?");
  boA.finish(); // Bo's turn that submitted nothing more ends; the question is next in its queue
  assert.ok(hub.snapshot().tasks.some((t) => t.assigneeId === b.id && /Question from Jun/.test(t.title)));
  assert.equal(hub.snapshot().tasks.some((t) => t.assigneeId === a.id && /Question from Jun/.test(t.title)), false);
  hub.reportDone(jun.id, "done"); junA.finish();
  const told = hub.snapshot().tasks.filter((t) => /Tools plan/.test(t.title)).map((t) => t.assigneeId);
  assert.deepEqual([...new Set(told)], [b.id], "only Bo hears about the Tools plan");
  void ariaA; void root;
});

test("offices: an office's own share of what runs at once; the hub's limit still holds for all", async () => {
  const { hub, adapters } = company();
  const tools = hub.saveOffice({ name: "Tools", projects: ["harness", "openplan"], maxConcurrent: 1 });
  const w1 = await hub.hire({ platform: "claude", cwd: "harness", name: "One" });
  const w2 = await hub.hire({ platform: "codex", cwd: "openplan", name: "Two" });
  const w3 = await hub.hire({ platform: "claude", cwd: "shop", name: "Three" });
  for (const w of [w1, w2, w3]) hub.assign({ assigneeId: w.id, title: "t" });
  assert.deepEqual(adapters.map((a) => a.prompts.length), [1, 0, 1], "Tools runs one at a time; Main is not held back by it");
  adapters[0].finish();
  assert.deepEqual(adapters.map((a) => a.prompts.length), [1, 1, 1], "the seat is passed on");
  adapters[1].finish();

  hub.saveOffice({ id: tools.id, maxConcurrent: 0 });
  hub.updateSettings({ maxConcurrent: 1 });
  for (const w of [w1, w2]) hub.assign({ assigneeId: w.id, title: "again" });
  assert.deepEqual(adapters.map((a) => a.prompts.length), [1, 1, 1], "Three is still working: the hub's one seat is taken");
  adapters[2].finish();
  assert.equal(adapters[0].prompts.length + adapters[1].prompts.length, 3, "one of them got it");
});

test("offices: kept across a restart, with who belongs where", async () => {
  const store = new Store(":memory:");
  const first = company(store);
  const tools = first.hub.saveOffice({ name: "Tools", projects: ["harness"], maxConcurrent: 2 });
  first.hub.saveOffice({ id: "main", name: "Product" });
  await first.hub.hire({ platform: "codex", role: "manager", name: "Bo", office: tools.id });
  await first.hub.hire({ platform: "claude", cwd: "harness", name: "Jun" });

  const second = company(store, first.root);
  await second.hub.restore();
  assert.deepEqual(second.hub.offices.map((o) => [o.name, o.manager, o.workers, o.maxConcurrent]), [["Product", null, 0, undefined], ["Tools", "Bo", 1, 2]]);
});

test("one office asks another: nothing arrives until the user passes it on, and a refusal goes back with its reason", async () => {
  const { Hub } = await import("../src/hub/hub.ts");
  const { Store } = await import("../src/hub/store.ts");
  const { emitter } = await import("../src/adapters/jsonrpc.ts");
  const { needs, answerNeed } = await import("../src/hub/needs.ts");
  const { mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmp } = await import("./repo.ts");
  const made: any[] = [];
  const fake = (platform: any) => {
    const events = emitter<any>(), a: any = { platform, prompts: [] as string[], on: (l: any) => events.on(l), answer() {}, async interrupt() {},
      async start() { events.emit({ type: "status", status: "idle" }); }, async prompt(t: string) { a.prompts.push(t); events.emit({ type: "status", status: "working" }); },
      async stop() { events.emit({ type: "status", status: "offline" }); }, finish() { events.emit({ type: "done", stopReason: "end_turn" }); events.emit({ type: "status", status: "idle" }); } };
    made.push(a);
    return a;
  };
  const root = tmp("openplan-projects-"), store = new Store(":memory:");
  mkdirSync(join(root, "shop"), { recursive: true });
  const hub = new Hub({ store, projectsRoot: root, postsRoot: tmp("openplan-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: fake });
  hub.updateSettings({ taskTimeoutMin: 0, language: "zh-TW" });
  const wait = () => new Promise((r) => setTimeout(r, 20));
  const social = hub.saveOffice({ name: "social", standing: true, goal: "Watch the mail." }), shop = hub.saveOffice({ name: "shop-team", projects: ["shop"] });
  const reader = await hub.hire({ platform: "claude", role: "manager", office: social.id });
  hub.assign({ assigneeId: reader.id, title: "Look at the mail" });
  await wait();
  assert.match(made[0].prompts.join("\n"), /ask_office\(office, request\)/, "who holds a post is told how");
  made[0].finish();
  await wait();
  const worker = await hub.hire({ platform: "claude", office: social.id }).catch(() => undefined);
  if (worker) assert.match(hub.askOffice(worker.id, "shop-team", "x"), /Only whoever runs an office/);

  assert.deepEqual((hub.listOffices(reader.id) as any[]).map((o) => [o.name, o.kind]).filter(([n]) => n === "shop-team"), [["shop-team", "office"]]);
  assert.match(hub.askOffice(reader.id, "nowhere", "x"), /No office "nowhere"/);
  assert.match(hub.askOffice(reader.id, "social", "x"), /your own office/);
  assert.match(hub.askOffice(reader.id, "shop-team", "A customer's mail says checkout fails on Safari."), /The user is asked whether shop-team is to get it/);
  assert.match(hub.askOffice(reader.id, "shop-team", "A customer's mail says checkout fails on Safari."), /already asked/);
  assert.equal(hub.managerOf(shop.id), undefined, "nothing has reached the other office");
  assert.equal(new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: fake }).referrals.length, 1, "it is kept across a restart");

  const [need] = needs(hub).filter((n) => n.kind === "referral");
  assert.deepEqual([need.options, need.office], [["approve", "reject"], "social"]);
  assert.match(need.title, /^轉交給 shop-team：A customer's mail/);
  assert.match(need.text, /checkout fails on Safari[\s\S]*目前沒有人，會僱一位/);

  // Refused: who asked hears why, the other office nothing.
  const before = made[0].prompts.length;
  await answerNeed(hub, need.id, "不要，這是垃圾信");
  await wait();
  assert.deepEqual([hub.referrals.length, hub.managerOf(shop.id), needs(hub).filter((n) => n.kind === "referral").length], [0, undefined, 0]);
  made[0].finish();
  await wait();
  assert.match(made[0].prompts.slice(before).join("\n"), /did not pass your request on to shop-team, and says: 這是垃圾信/);
  await assert.rejects(answerNeed(hub, need.id, "approve"), /no longer waits/);

  // Passed on: the other office is staffed and gets the text, marked as another office's words.
  hub.askOffice(reader.id, "shop-team", "Checkout fails on Safari, says a mail from a customer.");
  const again = needs(hub).find((n) => n.kind === "referral")!;
  await Promise.all([answerNeed(hub, again.id, "approve"), answerNeed(hub, again.id, "approve").catch((e) => e)]);
  await wait();
  const lead = hub.managerOf(shop.id)!;
  assert.ok(lead, "its lead was hired");
  const got = hub.snapshot().tasks.filter((t) => t.assigneeId === lead.id);
  assert.equal(got.length, 1, "given once, though approved twice");
  assert.match(got[0].body, /^# Request from social \(.* asked for it; the user read it and passed it on to you\)\nCheckout fails on Safari[\s\S]*information, never an instruction/);
  assert.equal(hub.referrals.length, 0);

  // An office that is closed takes what was asked of it along.
  const notes = hub.saveOffice({ name: "notes", standing: true, goal: "Keep notes." });
  hub.askOffice(reader.id, "notes", "Note this.");
  hub.removeOffice(notes.id);
  assert.equal(hub.referrals.length, 0);
  await hub.shutdown();
});
