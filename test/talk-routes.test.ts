// A person's whole conversation over HTTP: GET /api/person/<id>/talk (what src/hub/talk.ts reads of
// Claude Code's record) and /talk/part (one part of one item in full), for whoever may read
// /api/person/<id> and nobody else. And /web/ (the new page's files) sent smaller and not sent again
// when unchanged, while the old page and what it is served stay byte for byte what they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type AddressInfo } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, SESSION_COOKIE } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { turnsWith } from "../src/hub/person.ts";
import { createHubHttpServer, appPage, PAGE_CSP } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

const HERE = dirname(fileURLToPath(import.meta.url)), WEB = join(HERE, "..", "src", "hub", "web");
const PASSWORD = "test-password-1";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

/** A hub that listens, with a home folder of its own for Claude Code's records, and a session that is signed in. */
async function office(t: { after: (fn: () => Promise<void> | void) => void }) {
  const dir = tmp("atrium-talk-routes-"), home = join(dir, "home");
  const store = new Store(join(dir, "atrium.sqlite"));
  const login = new Login(join(dir, "login.json"));
  login.setPassword(PASSWORD);
  const hosts = new Set<string>();
  const hub = new Hub({ store, projectsRoot: dir, postsRoot: join(dir, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", claudeHome: home, createAdapter: (p) => new Fake(p) });
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(base.slice(7));
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const ask = (path: string, opts: { cookie?: string; headers?: Record<string, string>; body?: object } = {}) => new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer; json: any }>((done, fail) => {
    const data = opts.body ? Buffer.from(JSON.stringify(opts.body)) : undefined;
    const req = request({ host: "127.0.0.1", port, path, method: data ? "POST" : "GET", headers: { ...(data ? { "content-type": "application/json", "content-length": String(data.length), origin: base } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const body = Buffer.concat(chunks); let json: any; try { json = JSON.parse(body.toString()); } catch { /* not JSON */ } done({ status: res.statusCode ?? 0, headers: res.headers, body, json }); });
    });
    req.on("error", fail);
    req.end(data);
  });
  const signedIn = await ask("/api/login", { body: { password: PASSWORD } });
  assert.equal(signedIn.status, 200, signedIn.body.toString());
  const cookie = `${SESSION_COOKIE}=${/=([^;]+)/.exec([signedIn.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${SESSION_COOKIE}=`)) ?? "")?.[1]}`;
  /** Claude Code's record of `session`, as it would keep it: made up here, line by line. */
  const record = join(home, ".claude", "projects", "-made-up");
  mkdirSync(record, { recursive: true });
  let n = 0;
  const line = (type: "user" | "assistant", content: unknown, uuid: string) => `${JSON.stringify({ parentUuid: null, isSidechain: false, type, message: { role: type, content }, uuid, timestamp: new Date(1_800_000_000_000 + ++n * 1000).toISOString() })}\n`;
  const write = (session: string, text: string) => appendFileSync(join(record, `${session}.jsonl`), text);
  return { hub, ask, cookie, line, write, signed: (path: string, headers?: Record<string, string>) => ask(path, { cookie, headers }) };
}
const NOTE = "You are Sora, an engineer in the Atrium office, running on Claude Code.\nWork in /work/shop.";

test("the two addresses are for who is signed in, and for someone who is in the office", async (t) => {
  const { hub, ask, signed, cookie } = await office(t);
  const sora = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-routes-p-") });
  for (const path of [`/api/person/${sora.id}/talk`, `/api/person/${sora.id}/talk?after=x`, `/api/person/${sora.id}/talk/part?item=a.0&what=text`, "/api/person/nobody/talk", "/api/person/nobody/talk/part?item=a.0&what=text"]) {
    // The answer of the hub's one gate, which every reading of the office passes: what /api/person/<id> and /api/screen/<id> get too
    // (on this computer its words are the gate's for this computer; from elsewhere "sign in first").
    const r = await ask(path), gate = await ask(`/api/person/${sora.id}`), screen = await ask(`/api/screen/${sora.id}`);
    assert.equal(r.status, 401, path);
    assert.match(r.json.error, /^sign in/, path);
    assert.deepEqual([r.json, r.json], [gate.json, screen.json], path);
    assert.deepEqual([gate.status, screen.status], [401, 401]);
    const forged = await ask(path, { cookie: `${SESSION_COOKIE}=not-a-session` });
    assert.equal(forged.status, 401, path);
  }
  for (const path of ["/api/person/nobody/talk", "/api/person/nobody/talk/part?item=a.0&what=text", "/api/person/..%2f..%2fetc%2fpasswd/talk", `/api/person/${sora.id}%2f..%2fnobody/talk`]) {
    const r = await signed(path);
    assert.deepEqual([r.status, r.json], [404, { error: "they are not in the office any more" }], path);
  }
  // Only reading: nothing else answers there.
  const posted = await ask(`/api/person/${sora.id}/talk`, { cookie, body: {} });
  assert.notEqual(posted.status, 200);
});

test("who is not on Claude Code has no conversation to read, and one who has not spoken yet has no record", async (t) => {
  const { hub, signed } = await office(t);
  const codex = await hub.hire({ platform: "codex", cwd: tmp("atrium-talk-routes-p-") });
  const r = await signed(`/api/person/${codex.id}/talk`);
  assert.deepEqual([r.status, r.json], [200, { source: "none", why: "platform", cursor: "", reset: false, more: false, skipped: 0, items: [] }]);
  assert.equal(r.headers["cache-control"], "no-store");
  const part = await signed(`/api/person/${codex.id}/talk/part?item=a.0&what=text`);
  assert.deepEqual([part.status, part.json], [404, { error: "that part is not in the conversation any more" }]);
  const sora = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-routes-p-") });
  assert.deepEqual((await signed(`/api/person/${sora.id}/talk`)).json, { source: "none", why: "no-file", cursor: "", reset: false, more: false, skipped: 0, items: [] });
});

test("a conversation: all of it, then with the cursor only what is new; each of the three parts; what is not theirs and what is no part", async (t) => {
  const { hub, signed, line, write } = await office(t);
  const sora = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-routes-p-") }), kai = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-routes-p-") });
  const session = hub.snapshot().employees.find((e) => e.id === sora.id)!.session!, other = hub.snapshot().employees.find((e) => e.id === kai.id)!.session!;
  write(session, line("user", `${NOTE}\n\n# Task: 數箱子\n把箱子數一遍。`, "u-1")
    + line("assistant", [{ type: "thinking", thinking: "NEVER-SENT" }, { type: "text", text: "長".repeat(4100) }, { type: "tool_use", id: "tu-1", name: "Bash", input: { command: "ls" } }], "a-1")
    + line("user", [{ type: "tool_result", tool_use_id: "tu-1", content: "box-a\nbox-b" }], "u-2"));
  write(other, line("user", "這是 Kai 的對話", "k-1"));
  const at = `/api/person/${sora.id}/talk`;
  const first = await signed(at);
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.json).sort(), ["cursor", "items", "more", "reset", "skipped", "source"]);
  assert.deepEqual([first.json.source, first.json.reset, first.json.more, first.json.skipped], ["claude", false, false, 0]);
  assert.deepEqual(first.json.items.map((i: any) => [i.id, i.kind]), [["u-1.0", "office"], ["a-1.1", "said"], ["a-1.2", "tool"]]);
  assert.deepEqual(first.json.items[0], { id: "u-1.0", at: first.json.items[0].at, kind: "office", what: "task", title: "數箱子", text: "把箱子數一遍。", noteChars: NOTE.length });
  assert.ok(!first.body.includes("NEVER-SENT"));
  // With the cursor: nothing, then only what came since.
  const cursor = encodeURIComponent(first.json.cursor);
  assert.deepEqual((await signed(`${at}?after=${cursor}`)).json.items, []);
  write(session, line("user", "再數一次", "u-3") + line("assistant", [{ type: "text", text: "好。" }], "a-2"));
  const second = await signed(`${at}?after=${cursor}`);
  assert.deepEqual([second.json.reset, second.json.items.map((i: any) => i.id)], [false, ["u-3.0", "a-2.0"]]);
  assert.notEqual(second.json.cursor, first.json.cursor);
  const lost = await signed(`${at}?after=${encodeURIComponent(`${other}:5`)}`);
  assert.deepEqual([lost.json.reset, lost.json.items.length], [true, 5], "a cursor of another conversation: everything again");
  // The three parts.
  const part = (item: string, what: string, whose = sora.id) => signed(`/api/person/${whose}/talk/part?item=${encodeURIComponent(item)}&what=${what}`);
  assert.deepEqual([(await part("a-1.1", "text")).status, (await part("a-1.1", "text")).json], [200, { text: "長".repeat(4100) }]);
  assert.deepEqual((await part("u-1.0", "note")).json, { text: NOTE });
  assert.deepEqual((await part("a-1.2", "result")).json, { text: "box-a\nbox-b" });
  // Not in this person's conversation (it is in another's), not there at all, or no such part of it: 404.
  for (const [item, what, whose] of [["k-1.0", "text", sora.id], ["u-3.0", "text", kai.id], ["nothing.0", "text", sora.id], ["", "text", sora.id], ["a-1.1", "result", sora.id], ["../../etc/passwd", "text", sora.id]]) {
    const r = await part(item, what, whose);
    assert.deepEqual([r.status, r.json], [404, { error: "that part is not in the conversation any more" }], `${item} ${what}`);
  }
  assert.deepEqual((await part("k-1.0", "text", kai.id)).json, { text: "這是 Kai 的對話" }, "and their own they have");
  // A `what` that is none of the three: 400.
  for (const what of ["thinking", "", "TEXT", "text,note"]) assert.equal((await part("a-1.1", what)).status, 400, what);
  assert.equal((await signed(`/api/person/${sora.id}/talk/part?item=a-1.1`)).status, 400, "no what at all");
  // A long result: no more than 100,000 characters, and how many were left out.
  write(session, line("assistant", [{ type: "tool_use", id: "tu-2", name: "Bash", input: { command: "cat big" } }], "a-3") + line("user", [{ type: "tool_result", tool_use_id: "tu-2", content: "大".repeat(150_000) }], "u-4"));
  const big = await part("a-3.0", "result");
  assert.deepEqual([big.json.text.length, big.json.cut], [100_000, 50_000]);
  // A megabyte with no space in it (base64, a minified file): given as fast, and the hub answers others meanwhile (it once held the whole hub for minutes).
  write(session, line("assistant", [{ type: "tool_use", id: "tu-3", name: "Bash", input: { command: "base64 big" } }], "a-4") + line("user", [{ type: "tool_result", tool_use_id: "tu-3", content: "a".repeat(1_000_000) }], "u-5"));
  const began = performance.now(), [run, state] = await Promise.all([part("a-4.0", "result"), signed("/api/state")]);
  assert.deepEqual([run.status, run.json.text.length, run.json.cut, state.status], [200, 100_000, 900_000, 200]);
  assert.ok(performance.now() - began < 3000, `${Math.round(performance.now() - began)} ms`);
});

test("what was there before is as it was: /api/person/<id>, the fields of /api/state, and /app and /app1 byte for byte", async (t) => {
  const { hub, signed, ask } = await office(t);
  const sora = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-routes-p-") }), codex = await hub.hire({ platform: "codex", cwd: tmp("atrium-talk-routes-p-") });
  hub.heardSession(codex.id, "5125d0ae-4d87-41d0-9196-f25a11a6dc14");
  const person = await signed(`/api/person/${sora.id}`);
  assert.equal(person.status, 200);
  assert.equal(person.body.toString(), JSON.stringify(turnsWith(hub.snapshot(), sora.id)), "what person.ts makes of the office, and nothing added");
  assert.deepEqual([person.headers["content-type"], person.headers["cache-control"], typeof person.headers.etag], ["application/json", "private, no-cache", "string"]);
  assert.deepEqual((await signed("/api/person/nobody")).json, { error: "they are not in the office any more" });
  assert.equal((await ask(`/api/person/${sora.id}`)).status, 401);
  // /api/state: the fields it had (written out here from the hub before these addresses were added), no more and no fewer.
  const state = (await signed("/api/state")).json;
  assert.deepEqual(Object.keys(state).sort(), STATE_FIELDS);
  const people = Object.fromEntries(state.employees.map((e: any) => [e.id, Object.keys(e).sort()]));
  assert.deepEqual(people[sora.id], people[codex.id], "someone on Claude Code has the fields anyone has");
  assert.deepEqual(people[sora.id], EMPLOYEE_FIELDS);
  // The old page: what appPage() makes, under the headers it had, whatever the browser says it takes.
  for (const path of ["/app", "/app1"]) for (const headers of [undefined, { "accept-encoding": "gzip, br" }]) {
    const r = await ask(path, { headers });
    assert.equal(r.status, 200);
    assert.ok(r.body.equals(Buffer.from(appPage())), `${path}: not the old page byte for byte`);
    assert.deepEqual([r.headers["content-type"], r.headers["cache-control"], r.headers["content-security-policy"], r.headers["content-encoding"], r.headers.etag], ["text/html; charset=utf-8", "no-store", PAGE_CSP, undefined, undefined], path);
  }
  // /ui/ (the old page's files) is sent as it was: whole, not kept, whatever is asked.
  const ui = await ask("/ui/theme.css", { headers: { "accept-encoding": "gzip", "if-none-match": "*" } });
  assert.ok(ui.body.equals(readFileSync(join(WEB, "..", "ui", "theme.css"))));
  assert.deepEqual([ui.status, ui.headers["cache-control"], ui.headers["content-encoding"], ui.headers.etag], [200, "no-store", undefined, undefined]);
});
const STATE_FIELDS = JSON.parse(readFileSync(join(HERE, "fixtures", "talk", "state-fields.json"), "utf8")).state as string[];
const EMPLOYEE_FIELDS = JSON.parse(readFileSync(join(HERE, "fixtures", "talk", "state-fields.json"), "utf8")).employee as string[];

test("/web/: smaller when the browser takes gzip, not sent again when unchanged, and new at the next request after a change", async (t) => {
  const { ask } = await office(t);
  const name = `zz-talk-routes-${process.pid}.js`, file = join(WEB, name);
  t.after(() => rmSync(file, { force: true }));
  const one = `export const text = "${"one ".repeat(400)}";\n`, two = `export const text = "${"two ".repeat(400)}";\n`;
  writeFileSync(file, one);
  // Asked for plainly: the file as it is.
  const plain = await ask(`/web/${name}`);
  assert.deepEqual([plain.status, plain.headers["content-encoding"], plain.headers["cache-control"], plain.headers.vary], [200, undefined, "no-cache", "accept-encoding"]);
  assert.equal(plain.body.toString(), one);
  // With gzip: the same content, smaller on the way.
  const zipped = await ask(`/web/${name}`, { headers: { "accept-encoding": "gzip, deflate, br" } });
  assert.deepEqual([zipped.status, zipped.headers["content-encoding"], zipped.headers["content-type"]], [200, "gzip", "text/javascript; charset=utf-8"]);
  assert.equal(gunzipSync(zipped.body).toString(), one);
  assert.ok(zipped.body.length < one.length / 5, `${zipped.body.length} of ${one.length} bytes`);
  assert.notEqual(zipped.headers.etag, plain.headers.etag, "each form has its own ETag");
  assert.equal((await ask(`/web/${name}`, { headers: { "accept-encoding": "br, deflate" } })).headers["content-encoding"], undefined, "a browser that does not take gzip gets it plain");
  // With the ETag it had: 304 and nothing; with the other form's or a stale one: the file.
  for (const [r, gzip] of [[plain, false], [zipped, true]] as const) {
    const again = await ask(`/web/${name}`, { headers: { "if-none-match": String(r.headers.etag), ...(gzip ? { "accept-encoding": "gzip" } : {}) } });
    assert.deepEqual([again.status, again.body.length, again.headers.etag], [304, 0, r.headers.etag]);
  }
  assert.equal((await ask(`/web/${name}`, { headers: { "if-none-match": String(zipped.headers.etag) } })).status, 200);
  // Changed on the disk: the next request has the new content, with no restart.
  writeFileSync(file, two);
  const changed = await ask(`/web/${name}`, { headers: { "accept-encoding": "gzip", "if-none-match": String(zipped.headers.etag) } });
  assert.equal(changed.status, 200);
  assert.equal(gunzipSync(changed.body).toString(), two);
  assert.notEqual(changed.headers.etag, zipped.headers.etag);
  // The page's own files, all of them: the same bytes once unzipped.
  for (const f of ["lib.js", "app.js", "shell.css"]) {
    const r = await ask(`/web/${f}`, { headers: { "accept-encoding": "gzip" } });
    assert.ok(gunzipSync(r.body).equals(readFileSync(join(WEB, f))), f);
  }
  assert.equal((await ask("/web/nothing.js", { headers: { "accept-encoding": "gzip" } })).status, 404);
});

// ---- where a message is, by its number ----
test("GET /api/person/talk/find?ref=: whose conversation the message with that number came into and which item of it; 404 when none has it, 400 when it is not a number, 401 when not signed in; /api/state is as it was", async (t) => {
  const { hub, ask, signed, cookie, line, write } = await office(t);
  const idle = await hub.hire({ platform: "claude", name: "Nia", cwd: tmp("atrium-talk-routes-p-") });
  const mona = await hub.hire({ platform: "claude", role: "manager", name: "Mona", cwd: tmp("atrium-talk-routes-p-") }), sora = await hub.hire({ platform: "claude", name: "Sora", cwd: tmp("atrium-talk-routes-p-") }), codex = await hub.hire({ platform: "codex", name: "Cody", cwd: tmp("atrium-talk-routes-p-") });
  const sessionOf = (id: string) => hub.snapshot().employees.find((e) => e.id === id)!.session!;
  const before = (await signed("/api/state")).body.toString();

  // A message sent with a tool: its answer has the number, and the hub's line before it where it arrives has the same.
  const answer = hub.sendMessage(mona.id, "Sora", "清單放在 docs。");
  const ref = / \(message ([0-9a-f]{8})\)$/.exec(answer)![1];
  const task = hub.snapshot().tasks.find((x) => x.assigneeId === sora.id)!;
  assert.equal(ref, task.id.slice(0, 8));
  // Not yet in what Claude Code kept of the conversation: the person, and no item.
  assert.deepEqual((await signed(`/api/person/talk/find?ref=${ref}`)).json, { employeeId: sora.id, name: "Sora" });
  // As Claude Code keeps it: after something else, the message with the line.
  write(sessionOf(sora.id), line("user", `${NOTE}\n\n[Atrium message 0a1b2c3d from Mona]\n# Task: 別的\n別的事。`, "u-0") + line("assistant", [{ type: "text", text: "好。" }], "a-0")
    + line("user", `${NOTE}\n\n[Atrium message ${ref} from Mona]\n# Task: Message from Mona\nMessage from your colleague Mona (Claude Code):\n清單放在 docs。`, "u-1"));
  // The same number typed by the user, and standing in another's conversation as words: neither is the message.
  write(sessionOf(mona.id), line("user", `[Atrium message ${ref} from Mona]\n我自己打的`, "m-1") + line("assistant", [{ type: "tool_use", id: "tu-1", name: "mcp__office__send_message", input: { to: "Sora", text: "清單放在 docs。" } }], "m-2") + line("user", [{ type: "tool_result", tool_use_id: "tu-1", content: answer }], "m-3"));
  const found = await signed(`/api/person/talk/find?ref=${ref}`);
  assert.equal(found.status, 200);
  assert.deepEqual(found.json, { employeeId: sora.id, name: "Sora", item: "u-1.0" });
  assert.deepEqual([found.headers["content-type"], found.headers["cache-control"]], ["application/json", "no-store"]);
  // And that item is the message: the conversation gives it under the same id, with the number; the sender's tool has it too.
  const there = (await signed(`/api/person/${sora.id}/talk`)).json.items.find((i: any) => i.id === "u-1.0");
  assert.deepEqual([there.kind, there.what, there.fromName, there.ref, there.text], ["office", "message", "Mona", ref, "清單放在 docs。"]);
  const sent = (await signed(`/api/person/${mona.id}/talk`)).json.items.find((i: any) => i.kind === "tool");
  assert.deepEqual([sent.to, sent.text, sent.ref, sent.taken], ["Sora", "清單放在 docs。", ref, true]);

  // To someone who is not on Claude Code: who it came to, and no item (nothing of theirs is read).
  const other = / \(message ([0-9a-f]{8})\)$/.exec(hub.sendMessage(mona.id, "Cody", "嗨"))![1];
  assert.deepEqual((await signed(`/api/person/talk/find?ref=${other}`)).json, { employeeId: codex.id, name: "Cody" });
  // An answer to a question: the question's number, with whoever asked.
  hub.askManager(mona.id, "幾箱？");
  const q = hub.snapshot().questions[0];
  assert.deepEqual((await signed(`/api/person/talk/find?ref=${q.id.slice(0, 8)}`)).json, { employeeId: mona.id, name: "Mona" });
  await hub.reply(q.id, "三箱", "user");
  // In her record: the tool she asked with, answered with that number, then the answer. The message is the answer, not the tool.
  write(sessionOf(mona.id), line("assistant", [{ type: "tool_use", id: "tu-2", name: "mcp__office__ask_user", input: { question: "幾箱？" } }], "m-q") + line("user", [{ type: "tool_result", tool_use_id: "tu-2", content: `The user has been asked. (message ${q.id.slice(0, 8)})` }], "m-r")
    + line("user", `[Atrium message ${q.id.slice(0, 8)} from the user]\nAnswer from the user to your question "幾箱？":\n三箱`, "m-4"));
  assert.equal((await signed(`/api/person/${mona.id}/talk`)).json.items.find((i: any) => i.id === "m-q.0").ref, q.id.slice(0, 8));
  assert.deepEqual((await signed(`/api/person/talk/find?ref=${q.id.slice(0, 8)}`)).json, { employeeId: mona.id, name: "Mona", item: "m-4.0" }, "still found once it is answered");

  // No message has it: 404. (A number that only stands in a record, typed or made up, is nobody's message.)
  for (const none of ["0a1b2c3d", "ffffffff", "00000000"]) {
    const r = await signed(`/api/person/talk/find?ref=${none}`);
    assert.deepEqual([r.status, r.json], [404, { error: "no message with that number is in anyone's conversation here" }], none);
  }
  // Whoever it came to has left: 404.
  await hub.fire(codex.id);
  assert.equal((await signed(`/api/person/talk/find?ref=${other}`)).status, 404);
  // Not a number: 400, whatever it is.
  for (const bad of ["", ref.slice(0, 7), `${ref}0`, ref.toUpperCase() === ref ? "0A1B2C3D" : ref.toUpperCase(), "0a1b2c3g", `${ref.slice(0, 7)}%0A`, "%20".repeat(8), `${ref}&ref=${ref}`.slice(0, 7), "../../x1", task.id]) {
    const r = await signed(`/api/person/talk/find?ref=${bad}`);
    assert.deepEqual([r.status, r.json], [400, { error: "ref is the 8 characters (0-9, a-f) a message is known by" }], JSON.stringify(bad));
  }
  assert.equal((await signed("/api/person/talk/find")).status, 400, "no ref at all");
  // Not signed in: 401, for a number that is there and for one that is not, and nothing of either is told.
  for (const any of [ref, "ffffffff", "x"]) {
    const r = await ask(`/api/person/talk/find?ref=${any}`);
    assert.equal(r.status, 401, any);
    assert.ok(!r.body.toString().includes(sora.id) && !r.body.toString().includes("Sora"));
  }
  assert.equal((await ask(`/api/person/${sora.id}/talk`)).status, 401, "as the conversation itself");
  // The addresses of one person are as they were: nobody is called "talk".
  assert.deepEqual((await signed("/api/person/talk")).json, { error: "they are not in the office any more" });
  assert.equal((await signed("/api/person/talk/talk")).status, 404);
  assert.equal((await signed(`/api/person/${sora.id}/talk`)).status, 200);
  // Only read: writing to it is no address.
  const posted = await ask(`/api/person/talk/find?ref=${ref}`, { cookie, body: {} });
  assert.ok(posted.status >= 400 && !posted.body.toString().includes(sora.id), `a POST is ${posted.status}`);

  // /api/state: asking where a message is changes nothing in it, and it has the fields it had; a task's id is written as ever.
  const state = await signed("/api/state");
  assert.deepEqual(Object.keys(state.json).sort(), STATE_FIELDS);
  assert.deepEqual(Object.keys(state.json.employees.find((e: any) => e.id === idle.id)).sort(), EMPLOYEE_FIELDS);
  for (const x of state.json.tasks) assert.match(x.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const again = await signed("/api/state");
  for (let k = 0; k < 5; k++) await signed(`/api/person/talk/find?ref=${ref}`);
  assert.equal((await signed("/api/state")).body.toString(), again.body.toString(), "byte for byte the same after asking");
  assert.ok(before.length > 0 && !before.includes("(message ") && !again.body.toString().includes("(message "), "no tool's answer is in it");
});

test("a megabyte with no space in it as the number: answered within a second, and another request goes on as ever", async (t) => {
  const { hub, signed } = await office(t);
  const sora = await hub.hire({ platform: "claude", name: "Sora", cwd: tmp("atrium-talk-routes-p-") });
  const state = signed("/api/state");
  // As much as the server takes in an address (Node refuses a longer one itself, before any of this is run), and a megabyte.
  for (const [n, statuses] of [[8_000, [400]], [1_000_000, [400, 431]]] as const) for (const fill of ["a", "0a1b2c3d", "%0A", "("]) {
    const at = performance.now();
    const r = await signed(`/api/person/talk/find?ref=${fill.repeat(Math.ceil(n / fill.length)).slice(0, n)}`).catch((err) => ({ status: err?.code === "ECONNRESET" || err?.code === "EPIPE" ? 431 : 0 }));
    assert.ok(performance.now() - at < 1000, `${n} of ${fill}: ${Math.round(performance.now() - at)} ms`);
    assert.ok((statuses as readonly number[]).includes(r.status), `${n} of ${fill}: refused (${r.status})`);
  }
  assert.equal((await state).status, 200, "the other request came back");
  assert.equal((await signed(`/api/person/${sora.id}/talk`)).status, 200, "and the next one is answered");
  // In the hub itself (no address in between): a megabyte is told from a number by its length.
  for (const fill of ["a", "0a1b2c3d", "(", "\n"]) {
    const at = performance.now();
    assert.equal(await hub.findMessage(fill.repeat(1_000_000 / fill.length)), undefined);
    assert.ok(performance.now() - at < 1000);
  }
});
