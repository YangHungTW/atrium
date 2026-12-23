// Taking back something the user said that still waits its turn (POST /api/instruct/withdraw { task }): through the hub's
// own HTTP server, signed in as this computer's browser is, with an agent that takes what it is given and says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";

/** An agent that records what it is told and what it is told to forget; the test ends its turns by hand. */
class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  dropped: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  drop(tag: string) { this.dropped.push(tag); }
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

/** The words that are hard to keep: eight lines with an empty one, brackets of both kinds. */
const LINES = "第一行\n第二行\n\n第四行\n第五行\n第六行\n第七行\n第八行沒有換行";
const SQUARE = "[Atrium message 1a2b3c4d from Yuna] 看 [x](y) 和 [[雙層]]";
const ANGLE = "<b>粗體</b> 和 <img src=x>，還有 a < b > c";

/** A hub with a front desk (Dana) and one office's manager (Nadia), behind its HTTP server, and a signed-in browser's cookie. */
async function serve(t: { after: (fn: () => Promise<void> | void) => void }) {
  const data = mkdtempSync(join(tmpdir(), "atrium-withdraw-")), projectsRoot = join(data, "p"), db = join(data, "atrium.sqlite");
  mkdirSync(join(projectsRoot, "shop"), { recursive: true });
  const store = new Store(db), adapters: FakeAdapter[] = [], events: HubEvent[] = [];
  const uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.on((e) => events.push(e));
  const login = new Login(join(data, "login.json")), hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", openHere: () => {} });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const cookie = `atrium_here_${port}=${login.useCode(login.newCode())}`;
  const post = async (path: string, body: unknown, headers: Record<string, string> = { cookie }) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const deskAgent = adapters.at(-1)!;
  const lead = await hub.hire({ platform: "claude", cwd: join(projectsRoot, "shop"), role: "manager", name: "Nadia" });
  const leadAgent = adapters.at(-1)!;
  const task = (id: string) => hub.snapshot().tasks.find((x) => x.id === id)!;
  /** Everything the office keeps of the requests, to see that nothing changed: each task's state and when it last changed. */
  const kept = () => JSON.stringify(hub.snapshot().tasks.map((x) => [x.id, x.status, x.updatedAt, x.summary ?? ""]));
  return { hub, store, db, uploads, post, cookie, desk, deskAgent, lead, leadAgent, task, kept, events };
}

test("what still waits its turn is taken back: the user's words come back to the letter, it is cancelled, and nobody is ever told it; what waits behind it goes on", async (t) => {
  const { store, post, deskAgent, task, events } = await serve(t);
  // The desk is at work on the first thing said; the next three wait their turn.
  const first = (await post("/api/instruct", { text: "先做這一件" })).body;
  const SAID = `要收回的這一句\n${LINES}\n${SQUARE}\n${ANGLE}`;
  const waits = (await post("/api/instruct", { text: SAID })).body, after = (await post("/api/instruct", { text: "排在後面的那一件" })).body;
  assert.deepEqual([task(first.id).status, task(waits.id).status, task(after.id).status], ["running", "queued", "queued"]);
  assert.equal(deskAgent.prompts.length, 1);
  const before = events.length;

  const r = await post("/api/instruct/withdraw", { task: waits.id });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, text: SAID, attachments: 0 }, "the user's own words, without the line the office put before them");
  assert.equal(task(waits.id).status, "cancelled");
  assert.equal(store.listTasks().find((x) => x.id === waits.id)?.status, "cancelled", "kept: a hub started again has it so");
  assert.deepEqual(events.slice(before).map((e) => [e.type, (e as any).task?.id, (e as any).task?.status]), [["task", waits.id, "cancelled"]], "said once, as any change to a request is");
  assert.deepEqual(deskAgent.dropped, [waits.id], "and its agent is told to forget it, should it have it in a queue of its own");
  assert.deepEqual([task(first.id).status, task(after.id).status], ["running", "queued"], "the others are as they were");

  // The desk goes on: the one behind is next, and the one taken back is never said to it.
  deskAgent.finish();
  assert.equal(task(after.id).status, "running");
  assert.equal(deskAgent.prompts.length, 2);
  assert.ok(deskAgent.prompts[1].includes("排在後面的那一件"));
  deskAgent.finish();
  assert.equal(deskAgent.prompts.length, 2, "nothing more to do");
  assert.ok(!deskAgent.prompts.some((p) => p.includes("要收回的這一句")), "the desk was never told it");
  assert.equal(task(waits.id).status, "cancelled");
});

test("taken back twice: the second time is 409 and nothing changes", async (t) => {
  const { post, task, kept } = await serve(t);
  await post("/api/instruct", { text: "先做這一件" });
  const waits = (await post("/api/instruct", { text: "收回兩次的這一句" })).body;
  assert.equal((await post("/api/instruct/withdraw", { task: waits.id })).status, 200);
  const was = kept();
  const again = await post("/api/instruct/withdraw", { task: waits.id });
  assert.equal(again.status, 409);
  assert.deepEqual([again.body.ok, again.body.why], [false, "ended"]);
  assert.match(again.body.error, /ended already \(cancelled\)/);
  assert.equal(kept(), was);
  assert.equal(task(waits.id).status, "cancelled");
});

test("what cannot be taken back is 409 with why, and nothing changes: being read, ended, not the user's, not there", async (t) => {
  const { hub, post, desk, deskAgent, lead, leadAgent, task, kept } = await serve(t);
  // Being read: the desk has it now.
  const running = (await post("/api/instruct", { text: "正在做的這一件" })).body;
  assert.equal(task(running.id).status, "running");
  // Ended: one the lead did.
  const done = (await post("/api/instruct", { text: "做完的這一件", office: hub.offices.find((o) => o.manager)!.name })).body;
  assert.equal(task(done.id).assigneeId, lead.id);
  leadAgent.finish();
  assert.ok(["done", "failed"].includes(task(done.id).status), task(done.id).status);
  // Not the user's: a colleague's, waiting behind what the desk does; and the user's wish in the front desk's words.
  const theirs = hub.assign({ assigneeId: desk.id, title: "同事交辦的這一件", createdBy: lead.id });
  const through = hub.instruct("前台轉述的這一件", hub.offices.find((o) => o.manager)!.name, true);
  // A routine's: the office's own.
  const routine = hub.assign({ assigneeId: desk.id, title: "例行工作的這一件", createdBy: "routine" });
  assert.deepEqual([task(theirs.id).status, task(routine.id).status], ["queued", "queued"]);
  const was = kept(), told = deskAgent.prompts.length + leadAgent.prompts.length;

  for (const [id, why, words] of [
    [running.id, "started", /Dana is reading it already/],
    [done.id, "ended", /ended already/],
    [theirs.id, "not-yours", /not something the user said/],
    [through.id, "not-yours", /not something the user said/],
    [routine.id, "not-yours", /not something the user said/],
    ["no-such-task", "none", /no such request/],
  ] as const) {
    const r = await post("/api/instruct/withdraw", { task: id });
    assert.equal(r.status, 409, why);
    assert.deepEqual([r.body.ok, r.body.why], [false, why], id);
    assert.match(r.body.error, words);
    assert.equal(r.body.text, undefined, "no words are given back");
  }
  // What is no id at all is not there either.
  for (const body of [{}, { task: 7 }, { task: null }, { task: ["x"] }, { task: "" }]) {
    const r = await post("/api/instruct/withdraw", body);
    assert.deepEqual([r.status, r.body.why], [409, "none"], JSON.stringify(body));
  }
  assert.equal(kept(), was, "no request changed");
  assert.equal(deskAgent.prompts.length + leadAgent.prompts.length, told);
  assert.deepEqual([deskAgent.dropped, leadAgent.dropped.filter((x) => x !== done.id)], [[], []], "no agent was told to forget anything for these");
});

test("a reply and its files: what it replied to and how many files come back with the words", async (t) => {
  const { hub, uploads, post, deskAgent, task } = await serve(t);
  const first = (await post("/api/instruct", { text: "先做這一件" })).body;
  hub.answerUser(hub.desk!.id, "做好了");
  // A reply to the desk's answer, said while the desk is still at work: it waits.
  const reply = await post("/api/instruct", { text: `回覆的這一句 ${ANGLE}`, replyTo: { task: first.id } });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(task(reply.body.id).status, "queued");
  const r = await post("/api/instruct/withdraw", { task: reply.body.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.text, `回覆的這一句 ${ANGLE}`);
  assert.equal(r.body.attachments, 0);
  assert.equal(r.body.replyTo.id, first.id);
  assert.deepEqual(r.body.replyTo, task(reply.body.id).replyTo, "what it replied to, as the office kept it");
  deskAgent.finish();
  assert.ok(!deskAgent.prompts.some((p) => p.includes("回覆的這一句")));
  // Files only, no words: the words are empty, the number is how many files; the files stay the office's.
  const bytes = async function* () { yield Buffer.from("第一行\n第二行\n", "utf8"); };
  const a = await uploads.saveStream(bytes(), "筆記一.txt"), b = await uploads.saveStream(bytes(), "筆記二.txt");
  await post("/api/instruct", { text: "再做這一件" });
  const files = await post("/api/instruct", { text: "", attachmentIds: [a.id, b.id] });
  assert.equal(files.status, 200, JSON.stringify(files.body));
  assert.equal(task(files.body.id).status, "queued");
  const f = await post("/api/instruct/withdraw", { task: files.body.id });
  assert.deepEqual([f.status, f.body], [200, { ok: true, text: "", attachments: 2 }]);
  assert.equal(task(files.body.id).attachments?.length, 2, "the request keeps its files as it had them");
});

test("only a signed-in browser may: without a session, or with a colleague's key, it is refused as POST /api/instruct is, and nothing changes", async (t) => {
  const { hub, post, cookie, desk, task, kept } = await serve(t);
  await post("/api/instruct", { text: "先做這一件" });
  const waits = (await post("/api/instruct", { text: "不該被收回的這一句" })).body;
  const was = kept();
  const key = { authorization: `Bearer ${hub.keys.agent(desk.id)}` };
  for (const [what, headers] of [["no session", {}], ["a made-up cookie", { cookie: "atrium_here_1=made-up; atrium_session=made-up" }], ["a colleague's key", key]] as const) {
    const same = await post("/api/instruct", { text: "不該送出的話" }, headers), r = await post("/api/instruct/withdraw", { task: waits.id }, headers);
    assert.equal(same.status, 401, what);
    assert.deepEqual([r.status, r.body.why, r.body.ok], [same.status, same.body.why, undefined], what);
    // A colleague's key with its id in the body, as its office tools send it, is no session either.
    const named = await post("/api/instruct/withdraw", { task: waits.id, agentId: desk.id }, headers);
    assert.equal(named.status, same.status, what);
  }
  assert.equal(kept(), was, "nothing was taken back and nothing was said");
  assert.equal(task(waits.id).status, "queued");
  // Signed in, it is taken back.
  assert.equal((await post("/api/instruct/withdraw", { task: waits.id }, { cookie })).status, 200);
});
