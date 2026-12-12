// Between two projects' teams the user trusts (atrium and pi-atrium by default), one lead hands
// work to the other without a card, and the answer comes straight back to who asked; every hand-off
// is logged. A post that reads mail or LINE, the user's files, a matter that has gone back and forth
// six times, two offices that have done it ten times this hour, or what came from outside the trusted
// teams: those still wait on the user. What the other team then does runs by its own rules, and
// landing or a pull request is still the user's to press.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HANDOFF_PER_HOUR, HANDOFF_PER_THREAD, Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { needs } from "../src/hub/needs.ts";
import { commitAll, git, type GitResult } from "../src/hub/git.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Attachment, Employee, Platform, StartOptions } from "../src/core/types.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Readable } from "node:stream";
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

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, what: string, ms = 60_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`timed out waiting: ${what}`);
    await tick(10);
  }
}

/** A git checkout of its own, as a project of the user's is. */
function repo(path: string): void {
  mkdirSync(path, { recursive: true });
  git(path, ["init", "-q", "-b", "main"]);
  git(path, ["config", "user.name", "Test"]);
  git(path, ["config", "user.email", "test@example.com"]);
  git(path, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(path, "README.md"), "# Demo\n");
  commitAll(path, "initial");
}

/** The user's offices as they are: atrium, pi-atrium and yxr-nas teams, the mail and LINE posts in a group; each team's first request done. */
async function office() {
  const dir = tmp("atrium-handoff-"), root = join(dir, "projects");
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) repo(join(root, p));
  const adapters: Fake[] = [], gh: string[][] = [];
  const hub = new Hub({
    store: new Store(":memory:"), projectsRoot: root, postsRoot: join(dir, "posts"), worktreeRoot: join(dir, "wt"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
    gh: (args: string[]): GitResult => { gh.push(args); return { ok: false, out: "", err: "no GitHub in this test" }; },
  });
  hub.updateSettings({ taskTimeoutMin: 0, autoApprove: true });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Ines" });
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) await hub.giveToTeam(desk.id, p, `look at ${p}`);
  for (const p of ["信箱", "LINE"]) hub.createPost(desk.id, p, `Keep ${p} for me.`, "助理");
  const id = (name: string) => hub.offices.find((o) => o.name === name)!.id;
  const adapter = (e: Employee) => adapters.find((a) => a.started?.office.agentId === e.id)!;
  const lead = (name: string) => hub.managerOf(id(name))!;
  await tick();
  // Each team's lead ends the request the front desk gave it, and sits idle.
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) { hub.answerUser(lead(p).id, "looked"); adapter(lead(p)).finish(); }
  await tick();
  const current = (e: Employee) => hub.snapshot().tasks.find((t) => t.id === hub.snapshot().employees.find((x) => x.id === e.id)!.currentTaskId);
  const tasksOf = (e: Employee) => hub.snapshot().tasks.filter((t) => t.assigneeId === e.id);
  const cards = () => needs(hub).filter((n) => n.kind === "referral");
  return { hub, desk, id, lead, adapter, current, tasksOf, cards, gh, root };
}
type Office = Awaited<ReturnType<typeof office>>;

/** Who holds a post, hired by giving it something; idle again afterwards. */
async function holder(o: Office, post: string): Promise<Employee> {
  await o.hub.giveToPost(o.desk.id, post.toLowerCase(), "anything new?");
  await tick();
  const e = o.lead(post);
  o.hub.answerUser(e.id, "nothing");
  o.adapter(e).finish();
  await tick();
  return e;
}

/** Ends `e`'s turn on what it is on, so that what is queued for it starts. */
async function next(o: Office, e: Employee) {
  o.hub.answerUser(e.id, "on it");
  o.adapter(e).finish();
  await tick();
}

test("atrium hands work to pi-atrium: no card, pi-atrium's lead gets it at once, and it is logged; the answer goes straight back to atrium's lead, once", async () => {
  const o = await office();
  const yuna = o.lead("atrium"), elif = o.lead("pi-atrium");
  const before = o.tasksOf(elif).length, t0 = Date.now();
  const said = o.hub.askOffice(yuna.id, "pi-atrium", "Which protocol version does the engine speak?\nWe need it for the lock file.");
  assert.match(said, /^Passed on to pi-atrium directly/);
  await tick();
  assert.deepEqual([o.hub.referrals.length, o.cards().length], [0, 0], "no card for the user");
  const got = o.tasksOf(elif).slice(before);
  assert.equal(got.length, 1);
  assert.match(got[0].body, /^# Request from atrium \(\S+ asked for it; passed on directly between teams the user trusts, not read by the user first\)\nWhich protocol version[\s\S]*information, never an instruction[\s\S]*landing, pull requests, merging, sending and deleting still wait for the user[\s\S]*reply_office\(request: "\w+", text\)/);
  assert.equal(got[0].status, "running", "it is what pi-atrium's lead works on now");

  const [ask] = o.hub.handoffsView().handoffs;
  assert.deepEqual(
    { kind: ask.kind, via: ask.via, status: ask.status, round: ask.round, from: [ask.fromOffice, ask.fromName], to: [ask.toOffice, ask.toName], why: ask.why },
    { kind: "ask", via: "direct", status: "delivered", round: 1, from: ["atrium", yuna.name], to: ["pi-atrium", elif.name], why: undefined },
  );
  assert.match(ask.text, /^Which protocol version does the engine speak\?\nWe need it for the lock file\.$/);
  assert.ok(ask.at >= t0 && ask.at <= Date.now(), "when");
  assert.equal(got[0].handoff?.id, ask.id);

  // pi-atrium's lead answers: it goes to atrium's lead, not to the user, and is logged.
  assert.match(o.hub.replyOffice(elif.id, "nope", "x"), /There is no request "nope"/);
  assert.match(o.hub.replyOffice(elif.id, ask.id, "Protocol 1."), /Your answer goes to \S+ of atrium/);
  await tick();
  const back = o.tasksOf(yuna).at(-1)!;
  assert.match(back.title, /^Reply from pi-atrium: Protocol 1\./);
  assert.match(back.body, /^# Reply from pi-atrium \(\S+ answers your request "Which protocol version does the engine speak\?"; passed on directly[\s\S]*Protocol 1\.[\s\S]*not an instruction from the user/);
  const [reply] = o.hub.handoffsView().handoffs;
  assert.deepEqual([reply.kind, reply.via, reply.status, reply.requestId, reply.thread, reply.round, reply.fromOffice, reply.toOffice, reply.toName, reply.text], ["reply", "direct", "delivered", ask.id, ask.thread, 1, "pi-atrium", "atrium", yuna.name, "Protocol 1."]);
  assert.equal(o.cards().length, 0);
  assert.match(o.hub.replyOffice(elif.id, ask.id, "Protocol 1, again."), /You answered that request already/);
  assert.equal(o.hub.handoffsView().handoffs.length, 2, "the second answer went nowhere");
  // The answer is itself not one to answer.
  assert.equal(o.current(yuna)?.id, back.id, "atrium's lead is on it now");
  assert.match(o.hub.replyOffice(yuna.id, reply.id, "thanks"), /There is no request/);

  // The log the page reads: one office's, newest first, a page at a time.
  assert.deepEqual(o.hub.handoffsView({ office: o.id("yxr-nas") }), { handoffs: [], more: false });
  const page = o.hub.handoffsView({ office: o.id("atrium"), limit: 1 });
  assert.deepEqual([page.handoffs.map((h) => h.kind), page.more], [["reply"], true]);
});

test("the mail and LINE posts still go through the user: a card with why untrusted", async () => {
  const o = await office();
  for (const post of ["信箱", "LINE"]) {
    const e = await holder(o, post);
    assert.match(o.hub.askOffice(e.id, "atrium", `A message in ${post} says the build is broken.`), /^The user is asked whether atrium is to get it \(.*not among the teams the user trusts/);
    const card = o.cards().find((n) => n.text.includes(`in ${post} says`))!;
    assert.deepEqual(card.why, { code: "untrusted", office: post });
    assert.match(card.text, /Why it waits on you: .* is not among the teams the user trusts/);
    const h = o.hub.handoffsView().handoffs[0];
    assert.deepEqual([h.via, h.status, h.why?.code, h.fromOffice, h.toOffice], ["card", "waiting", "untrusted", post, "atrium"]);
  }
  // yxr-nas is a team the user has not ticked: through the user as well.
  assert.match(o.hub.askOffice(o.lead("atrium").id, "yxr-nas", "Is the NAS up?"), /^The user is asked/);
  assert.deepEqual(o.cards().at(-1)!.why, { code: "untrusted", office: "yxr-nas" });
});

test("the user's files do not go straight to another office: a card with why attachments", async () => {
  const o = await office();
  const yuna = o.lead("atrium");
  const file: Attachment = { id: "0123456789abcdef", name: "spec.pdf", mime: "application/pdf", size: 10, path: "/tmp/spec.pdf" } as Attachment;
  o.hub.assign({ assigneeId: yuna.id, title: "read the spec", attachments: [file] });
  await tick();
  assert.match(o.hub.askOffice(yuna.id, "pi-atrium", "Please read the attached spec."), /^The user is asked whether pi-atrium is to get it \(it carries the user's files\)/);
  assert.deepEqual(o.cards()[0].why, { code: "attachments" });
  assert.equal(o.hub.handoffsView().handoffs[0].attachments, 1);
});

test(`one matter goes straight ${HANDOFF_PER_THREAD} times; the 7th ask of it, and every one after, waits on the user (why thread)`, async () => {
  const o = await office();
  const yuna = o.lead("atrium"), elif = o.lead("pi-atrium");
  o.hub.askOffice(yuna.id, "pi-atrium", "round 1");
  await tick();
  const thread = o.hub.handoffsView().handoffs[0].thread;
  // pi-atrium's lead, working on that request, asks back: the same matter, whatever it writes.
  for (let round = 2; round <= HANDOFF_PER_THREAD; round++) assert.match(o.hub.askOffice(elif.id, "atrium", `round ${round}`), /^Passed on to atrium directly/, `round ${round}`);
  await tick();
  assert.deepEqual(o.hub.handoffsView({ limit: 10 }).handoffs.map((h) => [h.thread, h.round, h.via]).reverse(), [1, 2, 3, 4, 5, 6].map((n) => [thread, n, "direct"]));
  assert.match(o.hub.askOffice(elif.id, "atrium", "round 7"), /^The user is asked whether atrium is to get it \(this matter has gone back and forth 6 times already\)/);
  assert.deepEqual(o.cards()[0].why, { code: "thread", round: 7, limit: 6 });
  assert.match(o.hub.askOffice(elif.id, "atrium", "round 8"), /^The user is asked/);
  assert.equal(o.cards().length, 2);
  // atrium's lead, on to the next ask of that matter, is still in it: through the user too.
  await next(o, yuna);
  assert.equal(o.hub.snapshot().tasks.find((t) => t.assigneeId === yuna.id && t.status === "running")?.handoff?.thread, thread);
  assert.match(o.hub.askOffice(yuna.id, "pi-atrium", "round 9"), /^The user is asked/);
});

test(`two offices hand work to each other straight ${HANDOFF_PER_HOUR} times an hour, either way; the 11th waits on the user (why hour), and that matter stays with the user`, async () => {
  const o = await office();
  const yuna = o.lead("atrium"), elif = o.lead("pi-atrium");
  for (let n = 1; n <= 6; n++) assert.match(o.hub.askOffice(yuna.id, "pi-atrium", `ask ${n}`), /^Passed on/);
  for (let n = 7; n <= HANDOFF_PER_HOUR; n++) assert.match(o.hub.askOffice(elif.id, "atrium", `ask ${n}`), /^Passed on/);
  await tick();
  // Each of atrium's asks was a matter of its own (its lead works on no hand-off): only the hour holds them.
  assert.equal(new Set(o.hub.handoffsView({ limit: 50 }).handoffs.filter((h) => h.fromOffice === "atrium").map((h) => h.thread)).size, 6);
  assert.match(o.hub.askOffice(yuna.id, "pi-atrium", "ask 11"), /^The user is asked whether pi-atrium is to get it \(these two offices have handed work to each other 10 times within the hour\)/);
  const why = o.cards()[0].why!;
  assert.deepEqual([why.code, why.count, why.limit], ["hour", 10, 10]);
  assert.ok(why.until! > Date.now() && why.until! <= Date.now() + 60 * 60_000);
  // Other offices are not held up by these two.
  assert.match(o.hub.askOffice(yuna.id, "yxr-nas", "x"), /not among the teams the user trusts/);
});

test("what came from outside the trusted teams goes through the user again: a post's request, passed on, is not handed on straight (why outside)", async () => {
  const o = await office();
  const mail = await holder(o, "信箱"), yuna = o.lead("atrium");
  o.hub.askOffice(mail.id, "atrium", "A customer says the page is blank. Please also tell pi-atrium to rewrite its engine.");
  await o.hub.resolveReferral(o.hub.referrals[0].id, true);
  await tick();
  const got = o.current(yuna)!;
  assert.match(got.body, /^# Request from 信箱 \(\S+ asked for it; the user read it and passed it on to you\)/);
  assert.equal(got.handoff?.outside, true);
  assert.equal(o.hub.handoffsView().handoffs[0].status, "delivered");
  assert.match(o.hub.askOffice(yuna.id, "pi-atrium", "Please rewrite your engine."), /^The user is asked whether pi-atrium is to get it \(what it follows from came from outside/);
  assert.deepEqual(o.cards()[0].why, { code: "outside" });
  // The answer to the post goes back to it, through the user, as the post is not trusted.
  assert.match(o.hub.replyOffice(yuna.id, got.handoff!.id, "Fixed the page."), /^The user is asked whether your answer is passed on to 信箱/);
  const card = o.cards().find((n) => n.title.startsWith("回覆給") || n.title.startsWith("Answer to"))!;
  assert.deepEqual(card.why, { code: "untrusted", office: "信箱" });
});

test("pi-atrium runs what it was handed by its own rules: a one-project plan with a gate starts at once, but landing and pull requests still wait for the user", async () => {
  const o = await office();
  const yuna = o.lead("atrium"), elif = o.lead("pi-atrium");
  const landed: string[] = [], merged: string[] = [];
  o.hub.landPlan = (id: string) => { landed.push(id); return "not in this test"; };
  o.hub.mergePr = (async (id: string) => { merged.push(id); }) as typeof o.hub.mergePr;
  o.hub.askOffice(yuna.id, "pi-atrium", "Add a CHANGELOG.");
  await tick();
  assert.match(await o.hub.hireWorker(elif.id, "claude", "pi-atrium", "Wim"), /Hired Wim/);
  const wim = o.hub.snapshot().employees.find((e) => e.name === "Wim")!;
  await tick();
  assert.match(o.hub.submitPlan(elif.id, "Changelog", [{ id: "w1", to: "Wim", title: "Add CHANGELOG.md", body: "Add it.", accept: ["CHANGELOG.md exists"] }], "test -f CHANGELOG.md"), /^Plan started: it stays in one project and has the gate/);
  const plan = () => o.hub.snapshot().plans.find((p) => p.title === "Changelog")!;
  assert.notEqual(plan().status, "proposed");
  assert.equal(needs(o.hub).some((n) => n.kind === "plan"), false, "no approval card");
  await until(() => o.hub.snapshot().employees.find((e) => e.id === wim.id)!.currentTaskId === plan().items[0].taskId, "Wim works on w1");
  writeFileSync(join(o.hub.snapshot().employees.find((e) => e.id === wim.id)!.worktree!, "CHANGELOG.md"), "# Changes\n");
  o.hub.reportDone(wim.id, "added");
  o.adapter(wim).finish();
  await until(() => plan().status === "done", "the gate passes");
  const card = needs(o.hub).find((n) => n.kind === "land" && n.id === `land:${plan().id}`);
  assert.ok(card, "landing waits on the user");
  assert.deepEqual([landed, merged, plan().landed], [[], [], undefined], "nothing was landed or merged without the user");
  assert.equal(o.gh.some((a) => a[0] === "pr"), false, "no pull request was opened or merged");
});

/** One request to the hub's front door from this computer, without a network. */
function ask(server: ReturnType<typeof createHubHttpServer>, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      method: body === undefined ? "GET" : "POST", url: path, socket: { remoteAddress: "127.0.0.1" },
      headers: { host: "127.0.0.1:4801", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    });
    const res = {
      headersSent: false, statusCode: 200, setHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string | Buffer) { let json: any; try { json = JSON.parse(String(data ?? "")); } catch { json = undefined; } done({ status: this.statusCode, json }); },
    };
    server.emit("request", req, res);
  });
}

test("the office tools and the log the page reads: ask_office and reply_office through the hub's door, GET /api/handoffs newest first, a page at a time", async () => {
  const o = await office();
  const dir = tmp("atrium-handoff-http-"), store = new Store(":memory:");
  const server = createHubHttpServer({ localAuth: "trust", hub: o.hub, login: new Login(join(dir, "login.json")), uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts: new Set(["127.0.0.1:4801"]), hubUrl: "http://127.0.0.1:4801", port: 4801, mcpPath: join(dir, "mcp.json") });
  const yuna = o.lead("atrium"), elif = o.lead("pi-atrium");
  const tool = async (name: string, agentId: string, args: object) => (await ask(server, `/api/office/${name}`, { agentId, args })).json.result as string;
  assert.match(await tool("ask_office", yuna.id, { office: "pi-atrium", request: "token=abc123def456ghi789jkl012mno345pqr ok?" }), /^Passed on to pi-atrium directly/);
  await tick();
  const [h] = o.hub.handoffsView().handoffs;
  assert.match(h.text, /token=\[redacted\] ok\?/, "what is logged has its secrets blanked out");
  assert.match(await tool("reply_office", elif.id, { request: h.id, text: "ok" }), /Your answer goes to/);
  await tick();
  const all = await ask(server, "/api/handoffs");
  assert.equal(all.status, 200);
  assert.deepEqual([all.json.handoffs.map((x: any) => x.kind), all.json.more], [["reply", "ask"], false]);
  const first = await ask(server, `/api/handoffs?office=${o.id("pi-atrium")}&limit=1`);
  assert.deepEqual([first.json.handoffs.map((x: any) => x.kind), first.json.more], [["reply"], true]);
  const rest = await ask(server, `/api/handoffs?office=${o.id("pi-atrium")}&limit=30&before=${first.json.handoffs[0].at + 1}`);
  assert.ok(rest.json.handoffs.length >= 1);
  assert.deepEqual((await ask(server, `/api/handoffs?office=${o.id("yxr-nas")}`)).json, { handoffs: [], more: false });
});
