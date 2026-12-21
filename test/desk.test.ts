// The front desk: the user says what they want and names no team; the desk gives it to the
// project's team, which is made and staffed for it and let go, after a handover, when quiet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { excerptOf, Hub, partOf, QUOTE_EXCERPT, QUOTE_TEXT, quoteText } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { tryGit } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  stopped = false;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.stopped = true; this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const tick = () => new Promise((r) => setTimeout(r, 20));

function company() {
  const root = tmp("atrium-projects-");
  for (const p of ["shop", "blog"]) mkdirSync(join(root, p), { recursive: true });
  const adapters: Fake[] = [], gh: string[][] = [];
  const hub = new Hub({
    store: new Store(":memory:"), projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
    gh: (args) => { gh.push(args); return { ok: true, out: "https://github.com/me/site", err: "" }; },
  });
  hub.updateSettings({ independentChecks: false });
  return { hub, adapters, root, gh };
}

test("front desk: a request names no team; the desk gives it to the project's team, made and staffed for it", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.equal(adapters[0].started!.readOnly, true);
  assert.equal(adapters[0].started!.space, "Front desk");
  await assert.rejects(hub.hire({ platform: "claude", role: "desk" }), /already a front desk: Dana/);

  const t = hub.instruct("the shop's cart loses items");
  assert.equal(t.assigneeId, desk.id);
  await tick();
  assert.match(adapters[0].prompts[0], /You are Dana, the front desk of Atrium[\s\S]*# Request from the user\nthe shop's cart loses items/);

  const list = hub.deskProjects(desk.id) as any;
  assert.deepEqual(list.projects.map((p: any) => [p.name, p.team]).sort(), [["blog", null], ["shop", null]]);

  assert.match(await hub.giveToTeam(desk.id, "nope", "x"), /No such project/);
  const said = await hub.giveToTeam(desk.id, "shop", "the shop's cart loses items; cause first, then the fix");
  assert.match(said, /Given to the team of shop: its lead \S+ was hired for it/);
  const office = hub.offices.find((o) => o.name === "shop")!;
  assert.equal(office.team, true);
  const lead = hub.managerOf(office.id)!;
  assert.equal(lead.officeId, office.id);
  await tick();
  assert.match(adapters[1].prompts[0], /the lead of the team for the project \S+shop in Atrium[\s\S]*Requests reach you from the front desk[\s\S]*# Request from the user \(through the front desk\)\nthe shop's cart loses items; cause first/);
  assert.equal((hub.deskProjects(desk.id) as any).projects.find((p: any) => p.name === "shop").team.lead, lead.name);

  // The desk stays the one the user talks to; a team is reached by naming it.
  assert.equal(hub.instruct("and the blog?").assigneeId, desk.id);
  assert.equal(hub.instruct("more", office.id).assigneeId, lead.id);
  // A second request for the same project goes to the team that is there.
  assert.match(await hub.giveToTeam(desk.id, "shop", "one more thing"), /its lead \S+ plans it/);
  assert.equal(hub.offices.filter((o) => o.team).length, 1);
});

test("front desk: a new project is a git repository with a first commit; GitHub only when asked", async () => {
  const { hub, root, gh } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  assert.match(hub.createProject(desk.id, "../x"), /A project's name is its folder's name/);
  assert.match(hub.createProject(desk.id, "shop"), /already exists/);
  assert.match(hub.createProject(desk.id, "site"), /not on GitHub/);
  assert.ok(existsSync(join(root, "site", "README.md")));
  assert.equal(tryGit(join(root, "site"), ["rev-list", "--count", "HEAD"]).out.trim(), "1");
  assert.equal(gh.length, 0);
  assert.match(hub.createProject(desk.id, "site2", true), /its private GitHub repository/);
  assert.deepEqual(gh[0].slice(0, 4), ["repo", "create", "site2", "--private"]);
  const m = await hub.hire({ platform: "claude", role: "manager" });
  assert.match(hub.createProject(m.id, "nope"), /Only the front desk/);
});

test("a plan in one project with a gate starts without the user when the setting says so; any other waits", async () => {
  const { hub } = company();
  const m = await hub.hire({ platform: "claude", role: "manager" });
  assert.match(await hub.hireWorker(m.id, "claude", "shop", "Wim"), /Hired Wim/);
  const item = [{ id: "t1", to: "Wim", title: "x", body: "x", accept: ["ok"] }];
  assert.match(hub.submitPlan(m.id, "Asked", item, "true"), /Plan submitted to the user/);
  hub.updateSettings({ autoApprove: true });
  assert.match(hub.submitPlan(m.id, "Bare", item), /waits for their approval because it has no gate/);
  assert.match(hub.submitPlan(m.id, "Proved", item, "true"), /Plan started: it stays in one project/);
  assert.deepEqual(hub.snapshot().plans.map((p) => [p.title, p.status]).sort(), [["Asked", "proposed"], ["Bare", "proposed"], ["Proved", "running"]]);
});

test("a quiet team hands over and is let go; the next lead of the project reads the handover", async () => {
  const { hub, adapters } = company();
  hub.updateSettings({ teamIdleMin: 10, taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  const office = hub.offices.find((o) => o.name === "shop")!, lead = hub.managerOf(office.id)!;
  assert.match(await hub.hireWorker(lead.id, "claude", "shop", "Wim"), /Hired Wim/);
  await tick();
  const now = Date.now();
  hub.sweep(now + 60 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false, "the lead is still on the request");
  adapters[1].finish();
  await tick();
  hub.sweep(now + 5 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false, "not quiet for long enough");

  hub.sweep(now + 60 * 60_000);
  await tick();
  assert.match(adapters[1].prompts.at(-1)!, /# Handover[\s\S]*Call hand_over\(notes\) once/);
  hub.sweep(now + 61 * 60_000);
  assert.equal(hub.snapshot().employees.length, 3, "nobody leaves before the handover is written");
  assert.match(hub.handOver(lead.id, "The cart bug was a stale cache key. Tests: npm test."), /Kept for whoever leads/);
  adapters[1].finish();
  await tick();
  hub.sweep(now + 62 * 60_000);
  await tick();
  assert.deepEqual(hub.snapshot().employees.map((e) => e.role), ["desk"]);
  assert.ok(adapters[1].stopped && adapters[2].stopped);
  assert.equal(hub.offices.find((o) => o.name === "shop")!.handover!.by, lead.name);

  await hub.giveToTeam(desk.id, "shop", "now the checkout");
  await tick();
  assert.match(adapters.at(-1)!.prompts[0], new RegExp(`Handover from ${lead.name}[\\s\\S]*stale cache key[\\s\\S]*now the checkout`));
});

test("a team whose result waits for the user is not let go", async () => {
  const { hub, adapters } = company();
  hub.updateSettings({ teamIdleMin: 10, autoApprove: false });
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  const lead = hub.managerOf(hub.offices.find((o) => o.name === "shop")!.id)!;
  await hub.hireWorker(lead.id, "claude", "shop", "Wim");
  hub.submitPlan(lead.id, "P", [{ id: "t1", to: "Wim", title: "x", body: "x", accept: ["ok"] }]);
  await tick();
  adapters[1].finish();
  await tick();
  hub.sweep(Date.now() + 60 * 60_000);
  assert.equal(hub.snapshot().tasks.some((t) => t.title === "Handover"), false);
});

test("a finished plan keeps its team until it is landed, or the user put away the card that says there is nothing to land", async () => {
  // As the hub finds them when it starts: a plan that is done, its branch gone or still there.
  const asked = async (branch: "gone" | "there", away: boolean) => {
    const root = tmp("atrium-projects-"), shop = join(root, "shop"), store = new Store(":memory:"), adapters: Fake[] = [];
    mkdirSync(shop);
    const git = (...args: string[]) => assert.ok(tryGit(shop, ["-c", "user.name=t", "-c", "user.email=t@t", ...args]).ok, args.join(" "));
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    if (branch === "there") { git("switch", "-q", "-c", "atrium/plan-p1"); git("commit", "-q", "--allow-empty", "-m", "two"); git("switch", "-q", "main"); }
    store.set("offices", [{ id: "shop", name: "shop", projects: [shop], team: true }]);
    store.savePlan({ id: "p1", title: "P", proposedBy: "x", officeId: "shop", status: "done", items: [], createdAt: 1, updatedAt: 1, branch: "atrium/plan-p1", repos: [shop], landed: { at: 0, commits: {} } } as any);
    const hub = new Hub({ store, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
    hub.updateSettings({ teamIdleMin: 10 });
    await hub.hire({ platform: "claude", role: "manager", office: "shop" });
    if (away) hub.dismiss("land:p1");
    hub.sweep(Date.now() + 60 * 60_000);
    return hub.snapshot().tasks.some((t) => t.title === "Handover");
  };
  assert.equal(await asked("gone", false), false, "the user has not seen it to yet");
  assert.equal(await asked("gone", true), true);
  assert.equal(await asked("there", true), false, "there is something to land: putting the card away loses no work");
});

// A reply to a message of the conversation goes to whoever has to read it now, worked out from the message itself.
async function answered(hub: Hub, adapters: Fake[], who: string, task: string, text: string) {
  await tick();
  assert.match(hub.answerUser(who, text), /The user has it|The front desk \(\w+\) has it and tells the user/);
  adapters.find((a) => a.started?.office.agentId === who)!.finish();
  await tick();
  const t = hub.snapshot().tasks.find((x) => x.id === task)!;
  assert.equal(t.status, "done");
  return t;
}

test("a reply goes to whoever leads the office the quoted message was said in, whatever office the page has", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const asked = hub.instruct("the shop's cart loses items");
  await hub.giveToTeam(desk.id, "shop", "the shop's cart loses items");
  const deskSaid = await answered(hub, adapters, desk.id, asked.id, "The shop's team has it.");
  const shop = hub.offices.find((o) => o.name === "shop")!, lead = hub.managerOf(shop.id)!;
  const theirs = hub.snapshot().tasks.find((t) => t.assigneeId === lead.id)!;
  const leadSaid = await answered(hub, adapters, lead.id, theirs.id, "Two questions:\n1. Keep the old cart?\n2. Which payment first?");

  // No office named: the page is on the desk's conversation, and still the team's lead gets it.
  const r = await hub.instructReply("1 A, 2 A", { task: leadSaid.id, part: 2 });
  assert.equal(r.assigneeId, lead.id);
  assert.match(r.body, /^# Instruction from the user\n1 A, 2 A$/, "what the user typed, as it is: the quote is kept beside it");
  assert.deepEqual(r.replyTo, { kind: "answer", id: leadSaid.id, part: 2, officeId: shop.id, from: lead.name, at: leadSaid.updatedAt, excerpt: "2. Which payment first?", text: leadSaid.summary, about: leadSaid.title });
  assert.equal(hub.snapshot().tasks.find((t) => t.id === r.id)!.replyTo!.id, leadSaid.id, "kept on the task");
  // The office named, rightly: the same.
  assert.equal((await hub.instructReply("ok", { task: leadSaid.id }, shop.name)).assigneeId, lead.id);

  // What the front desk said goes to the front desk.
  const d = await hub.instructReply("and the blog?", { task: deskSaid.id });
  assert.equal(d.assigneeId, desk.id);
  assert.match(d.body, /^# Request from the user\n/);
  assert.equal(d.replyTo!.from, "Dana");
  // The user's own words, not answered yet: to the office that has them, quoted without their header.
  const own = await hub.instructReply("also the wishlist", { task: d.id });
  assert.equal(own.assigneeId, desk.id);
  assert.deepEqual([own.replyTo!.kind, own.replyTo!.from, own.replyTo!.text], ["ask", "user", "and the blog?"]);

  // A worker's task: to the lead of its office, never to the worker.
  assert.match(await hub.hireWorker(lead.id, "claude", "shop", "Wim"), /Hired Wim/);
  assert.match(hub.assignTask(lead.id, "Wim", "Find the cause", "cart"), /Wim/);
  const work = hub.snapshot().tasks.find((t) => t.title === "Find the cause")!;
  assert.equal((await hub.instructReply("look at the cache", { task: work.id })).assigneeId, lead.id);
});

test("a reply to a team that was let go staffs it again; one an office took over stays with the office that does it", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  const shop = hub.offices.find((o) => o.name === "shop")!, lead = hub.managerOf(shop.id)!;
  const theirs = hub.snapshot().tasks.find((t) => t.assigneeId === lead.id)!;
  const said = await answered(hub, adapters, lead.id, theirs.id, "Fixed: the cache key was stale.");
  await hub.fire(lead.id);
  assert.equal(hub.managerOf(shop.id), undefined);
  const r = await hub.instructReply("and the checkout?", { task: said.id });
  const next = hub.managerOf(shop.id)!;
  assert.ok(next && next.id !== lead.id, "a new lead was hired");
  assert.equal(r.assigneeId, next.id);
  assert.equal(r.replyTo!.from, lead.name, "said by whoever said it then");
  await answered(hub, adapters, next.id, r.id, "Looking at it.");

  // The main office asks the shop's; the user passes it on; the shop's lead answers. A reply goes to the shop, not to who asked.
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Mona" });
  assert.match(hub.askOffice(m.id, "shop", "export the orders"), /The user is asked/);
  await hub.resolveReferral(hub.referrals[0].id, true);
  const taken = hub.snapshot().tasks.find((t) => t.title === "export the orders")!;
  assert.equal(taken.assigneeId, next.id);
  const back = await answered(hub, adapters, next.id, taken.id, "Exported to orders.csv.");
  const reply = await hub.instructReply("thanks, also last year", { task: back.id });
  assert.equal(reply.assigneeId, next.id);
  assert.equal(reply.replyTo!.officeId, shop.id);
  assert.equal(hub.referrals.length, 0, "nothing is asked of the user for it: the user says it to that office");
});

test("a reply is not quietly sent elsewhere: a wrong office or a message that is not there sends nothing", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  await hub.giveToTeam(desk.id, "blog", "new theme");
  const shop = hub.offices.find((o) => o.name === "shop")!, lead = hub.managerOf(shop.id)!;
  const theirs = hub.snapshot().tasks.find((t) => t.assigneeId === lead.id)!;
  const said = await answered(hub, adapters, lead.id, theirs.id, "Done.");
  const count = hub.snapshot().tasks.length;
  await assert.rejects(hub.instructReply("x", { task: said.id }, "blog"), /belongs to shop: a reply to it goes there, not to blog/);
  await assert.rejects(hub.instructReply("x", { task: "nope" }), /no message nope/);
  await assert.rejects(hub.instructReply("x", { question: "nope" }), /no question nope/);
  await assert.rejects(hub.instructReply("x", { task: said.id, part: 0 }), /part is the number of a question/);
  await assert.rejects(hub.instructReply("  ", { task: said.id }), /say what you want/);
  assert.equal(hub.snapshot().tasks.length, count, "no task was made");
});

test("a reply keeps a short line of what it quotes for the page, and the words, cut in the middle when long, for whoever gets it", async () => {
  const long = "a".repeat(1600) + "b".repeat(1000) + "c".repeat(300);
  const kept = quoteText(long);
  assert.ok(kept.length <= QUOTE_TEXT);
  assert.ok(kept.startsWith("a".repeat(1500) + "\n"));
  assert.ok(kept.endsWith("\n" + "c".repeat(300)));
  assert.match(kept, /… \(1100 characters left out\) …/);
  assert.equal(quoteText("short\n"), "short");
  assert.equal(excerptOf("x".repeat(500)).length, QUOTE_EXCERPT);
  assert.equal(excerptOf("one\n\n two"), "one two");
  assert.equal(partOf("Intro\n1. A or B?\n   more of it\n2. C or D?", 1), "1. A or B?\n   more of it");
  assert.equal(partOf("1) x\n2) y", 2), "2) y");
  assert.equal(partOf("nothing numbered", 1), undefined);

  const { hub, adapters } = company();
  const m = await hub.hire({ platform: "claude", role: "manager" });
  const t = hub.instruct("write it all");
  const said = await answered(hub, adapters, m.id, t.id, long);
  const r = await hub.instructReply("ok", { task: said.id });
  assert.ok(r.replyTo!.excerpt.length <= QUOTE_EXCERPT && r.replyTo!.text.length <= QUOTE_TEXT);
  assert.equal(r.replyTo!.text, kept);
});

test("whoever gets a reply reads what it answers before the user's words: desk, post, manager and worker alike; without a quote nothing changes", async () => {
  const root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"));
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: root, postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ independentChecks: false });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.match(hub.createPost(desk.id, "Mail", "read the mail"), /Made the post "Mail"/);
  assert.match(await hub.giveToPost(desk.id, "Mail", "anything new?"), /Given to the post Mail/);
  const post = hub.managerOf(hub.offices.find((o) => o.name === "Mail")!.id)!;
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Mona" });
  assert.match(await hub.hireWorker(m.id, "claude", "shop", "Wim"), /Hired Wim/);
  const wim = hub.snapshot().employees.find((e) => e.name === "Wim")!;
  const adapterOf = (id: string) => adapters.find((a) => a.started?.office.agentId === id)!;
  const end = async (id: string) => { await tick(); adapterOf(id).finish(); await tick(); };
  await end(post.id);

  const at = new Date(2026, 11, 8, 12, 3).getTime();
  const long = Array.from({ length: 30 }, (_, i) => `${String(i + 1).padStart(2, "0")} ${"x".repeat(97)}`).join("\n");
  const replyTo = { kind: "answer" as const, id: "t-q", part: 2, officeId: "o-shop", from: "Rina", at, excerpt: "2. Which payment first?", text: quoteText(long), about: "the shop's cart" };
  assert.equal(long.length, 3029);
  const block = ["# Replying to", `The user is replying to Rina's answer of 2026-12-08 12:03 about their request "the shop's cart", to question 2 of it:`, ...quoteText(long).split("\n").map((l) => `> ${l}`), "Read the user's message below as their reply to that (question 2).", "", ""].join("\n");
  for (const [who, body] of [[desk, "# Request from the user\n2 A"], [post, "# Request from the user (through the front desk)\n2 A"], [m, "# Instruction from the user\n2 A"], [wim, "# Instruction from the user\n2 A"]] as const) {
    const a = adapterOf(who.id);
    const p = hub.assign({ assigneeId: who.id, title: "2 A", body });
    await tick();
    const plain = a.prompts.at(-1)!;
    await end(who.id);
    const t = hub.assign({ assigneeId: who.id, title: "2 A", body, replyTo });
    await tick();
    const quoted = a.prompts.at(-1)!;
    await end(who.id);
    assert.ok(quoted.includes(block + body), `${who.role}: the quote stands just before the user's words`);
    // Each has the hub's line with its own message's number before it: but for that number, the quote is all that is added.
    const mark = (id: string) => `\n\n[Atrium message ${id.slice(0, 8)} from the user]\n`;
    assert.ok(plain.includes(mark(p.id)) && quoted.includes(mark(t.id)) && p.id.slice(0, 8) !== t.id.slice(0, 8), `${who.role}: each its own number`);
    assert.equal(quoted.replace(block, ""), plain.replace(mark(p.id), mark(t.id)), `${who.role}: the quote is all that is added`);
    assert.ok(!plain.includes("# Replying to"), `${who.role}: nothing without a quote`);
    assert.equal(t.body, body, "the task keeps only what the user typed");
    // The long quote is its head and tail, and says how much was left out.
    assert.match(quoted, /> 15 x+\n> … \(1229 characters left out\) …\n> {2}x+\n> 29 x+\n> 30 x+\n/);
    assert.ok(!quoted.includes("> 16 "), "the middle is left out");
  }
  const own = hub.assign({ assigneeId: m.id, title: "and bold", body: "# Instruction from the user\nand bold", replyTo: { kind: "ask", id: "t-o", from: "user", at, excerpt: "make the logo bigger", text: "make the logo bigger" } });
  await tick();
  assert.match(adapterOf(m.id).prompts.at(-1)!, /# Replying to\nThe user is replying to their own message of 2026-12-08 12:03:\n> make the logo bigger\nRead the user's message below as their reply to that\.\n\n# Instruction from the user\nand bold/);
  assert.equal(own.body, "# Instruction from the user\nand bold");
});

test("what a team the front desk gave work to answers goes back to the desk, which tells the user; without the desk, to the user as it is", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const asked = hub.instruct("the shop's cart loses items");
  await tick();
  assert.match(await hub.giveToTeam(desk.id, "shop", "the shop's cart loses items"), /comes back to you, and you tell the user/);
  await answered(hub, adapters, desk.id, asked.id, "The shop's team has it.");
  const lead = hub.managerOf(hub.offices.find((o) => o.name === "shop")!.id)!;
  const theirs = hub.snapshot().tasks.find((t) => t.assigneeId === lead.id)!;
  await tick();
  assert.match(hub.answerUser(lead.id, "Fixed: the cart kept a stale id. Land it from 待辦."), /^The front desk \(Dana\) has it/);
  const kept = hub.snapshot().tasks.find((t) => t.id === theirs.id)!;
  assert.equal(kept.report?.relayed, true);
  assert.equal(kept.summary, "Fixed: the cart kept a stale id. Land it from 待辦.");
  const relay = hub.snapshot().tasks.find((t) => t.assigneeId === desk.id && t.title.startsWith("Answer from shop"))!;
  assert.equal(relay.forTask, asked.id, "a follow-up of the user's request to the desk: the desk's answer is shown under it");
  assert.match(relay.body, /^# Answer from shop \(\w+\)\nTo the user's request "the shop's cart loses items"/);
  assert.match(relay.body, /Fixed: the cart kept a stale id/);
  const fake = (id: string) => adapters.find((a) => a.started?.office.agentId === id)!;
  fake(lead.id).finish(); await tick();
  await answered(hub, adapters, desk.id, relay.id, "The cart is fixed; land it from 待辦.");
  // The user replies to what the desk passed on: it goes to the team that answered, quoting the lead's words, not round the desk again.
  assert.equal(hub.snapshot().tasks.find((t) => t.id === relay.id)!.report?.relayOf, theirs.id);
  const back = await hub.instructReply("which id was stale?", { task: relay.id });
  assert.equal(back.assigneeId, lead.id);
  assert.equal(back.replyTo?.id, theirs.id);
  assert.match(back.replyTo?.excerpt ?? "", /Fixed: the cart kept a stale id/);
  await tick(); fake(lead.id).finish(); await tick();
  // The desk gone (its CLI ended) when the answer comes: it goes to the user as it is.
  const more = hub.instruct("and the wishlist"); await tick();
  await hub.giveToTeam(desk.id, "shop", "the wishlist too");
  await answered(hub, adapters, desk.id, more.id, "Given to the shop's team.");
  fake(desk.id).events.emit({ type: "status", status: "offline" }); await tick();
  assert.match(hub.answerUser(lead.id, "Wishlist done."), /The user has it/);
});

test("a question may come with answers to tap: kept with it, on its card, and passed on to the lead with a worker's", async () => {
  const { hub } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.askManager(desk.id, "Which project?", ["shop", "blog", " shop ", ""]);
  const q = hub.snapshot().questions.at(-1)!;
  assert.deepEqual(q.options, ["shop", "blog"], "said once, none empty");
  const { needs } = await import("../src/hub/needs.ts");
  assert.deepEqual(needs(hub).find((n) => n.id === `question:${q.id}`)!.options, ["shop", "blog"]);
  hub.askManager(desk.id, "Open?", ["only one"]);
  assert.equal(hub.snapshot().questions.at(-1)!.options, undefined, "one is no choice");
});
