// Connections: the user's services, started and kept by the hub, used by agents through the office.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { Connections, impactOf, kinds, reads, widens, type Kind, type Launch, untrusted } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

/** A small MCP server: it reads mail, could send it, and says which secret it was started with. */
function server(): string {
  const file = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "mail_search", description: "Find mail.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "mail_send", description: "Send a mail.", inputSchema: { type: "object", properties: { to: { type: "string" } } } },
    { name: "whoami", description: "Which account this is.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ] } });
  if (m.method === "tools/call") {
    const { name, arguments: a } = m.params;
    if (name === "mail_search") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "found: " + a.query }] } });
    if (name === "whoami") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "token=" + (process.env.FAKE_TOKEN ?? "") + " home=" + (process.env.ATRIUM_SECRET_OF_THE_HUB ?? "none") }] } });
    return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "sent" }] } });
  }
});
`);
  return file;
}

function world() {
  const kept = new Map<string, unknown>(), script = server();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const kinds: Kind[] = [{ id: "fake", label: "Fake mail", note: "For the test.", fields: [{ key: "token", label: "Token", secret: true }], launch: (f) => ({ command: process.execPath, args: [script], env: { FAKE_TOKEN: f.token } }) }];
  const file = () => ({ local: { command: process.execPath, args: [script] }, broken: { command: process.execPath, args: ["-e", "process.exit(3)"] } });
  const make = () => new Connections({ store, file, kinds, callMs: 5000 });
  return { store, kept, make };
}

test("reads: a tool is opened by itself only when it clearly reads", () => {
  for (const name of ["gmail_search", "gmail_get_message", "list_conversations", "get_unread_digest", "API-retrieve-a-page"]) assert.equal(reads({ name }), true, name);
  for (const name of ["gmail_send", "mark_read", "gmail_create_draft", "login", "unsend_message", "collect_messages", "API-post-search"]) assert.equal(reads({ name }), false, name);
  assert.equal(reads({ name: "whoami", annotations: { readOnlyHint: true } }), true);
  assert.equal(reads({ name: "delete_everything", annotations: { readOnlyHint: true } }), false, "a name that changes things is not believed to read");
});

test("a connection: started by the hub with what the user filled in, only its reading tools open, and only to the offices named", async () => {
  process.env.ATRIUM_SECRET_OF_THE_HUB = "do-not-leak";
  const w = world(), c = w.make();
  try {
    assert.deepEqual(c.catalog.map((x) => [x.source, x.connected, x.once]), [["kind:fake", 0, false], ["file:local", 0, true], ["file:broken", 0, true]]);
    await assert.rejects(c.add({ source: "kind:fake", fields: {} }), /Fake mail needs: Token/);
    await assert.rejects(c.add({ source: "kind:shell", fields: {} }), /not something this hub can connect/);

    const mail = await c.add({ source: "kind:fake", name: "Work Mail", fields: { token: "s3cret" }, offices: ["post1"] });
    assert.equal(mail.name, "work-mail");
    assert.deepEqual(mail.tools, ["mail_search", "whoami"], "what sends is known but not opened");
    assert.deepEqual(mail.known.map((t) => [t.name, t.reads]), [["mail_search", true], ["mail_send", false], ["whoami", true]]);
    assert.deepEqual(mail.filled, ["token"]);
    assert.doesNotMatch(JSON.stringify(c.list), /s3cret/, "what signs it in is never shown");
    await assert.rejects(c.add({ source: "kind:fake", name: "work mail", fields: { token: "x" } }), /already a connection/);

    // Its own office uses it; another office does not know it is there.
    assert.match(c.briefing("post1")[0], /Connections \(.*\): work-mail\. Call connections\(\)/);
    assert.deepEqual(c.briefing("main"), []);
    assert.match(c.describe("post1"), /# work-mail \(Fake mail\)\n- mail_search: Find mail\.\n  args: \{"query":\{"type":"string"\}\}; required: query\n- whoami/);
    assert.doesNotMatch(c.describe("post1"), /mail_send/);
    assert.match(c.describe("main"), /No connection is open to your office/);

    assert.equal(await c.call("post1", "work-mail", "mail_search", { query: "invoice" }), untrusted("found: invoice"));
    assert.equal(await c.call("post1", "work-mail", "whoami", {}), untrusted("token=s3cret home=none"), "it gets its own secret and nothing of the hub's");
    assert.match(await c.call("post1", "work-mail", "mail_send", { to: "a@b" }), /^Refused: the user has not opened "mail_send"/);
    assert.match(await c.call("post1", "work-mail", "mail_delete", {}), /^Refused: work-mail has no tool "mail_delete"/);
    assert.match(await c.call("main", "work-mail", "mail_search", { query: "x" }), /^Refused: no connection "work-mail" is open to your office/);

    // The user opens sending, and opens it to everyone; a tool it does not have cannot be opened.
    assert.deepEqual(c.update(mail.id, { tools: ["mail_search", "mail_send", "rm_rf"], everyone: true }).tools, ["mail_search", "mail_send"]);
    assert.equal(await c.call("main", "work-mail", "mail_send", { to: "a@b" }), untrusted("sent"));
    c.update(mail.id, { enabled: false });
    assert.match(await c.call("main", "work-mail", "mail_search", { query: "x" }), /^Refused/);
    assert.deepEqual(c.briefing("main"), []);

    // Kept over a restart of the hub, the secret with it.
    c.update(mail.id, { enabled: true, tools: ["whoami"] });
    c.close();
    const again = w.make();
    try {
      assert.equal(await again.call("main", "work-mail", "whoami", {}), untrusted("token=s3cret home=none"));
      again.forget("post1");
      assert.deepEqual(again.list[0].offices, []);
      again.remove(mail.id);
      assert.deepEqual(again.list, []);
    } finally { again.close(); }
  } finally { c.close(); delete process.env.ATRIUM_SECRET_OF_THE_HUB; }
});

test("disconnected: nobody may use it, what signs it in is kept, and reconnecting gives it back to exactly whom it was open to", async () => {
  const w = world(), c = w.make();
  try {
    const mail = await c.add({ source: "kind:fake", name: "mail", fields: { token: "s3cret" }, offices: ["post1", "post2"] });
    assert.equal(await c.call("post1", "mail", "mail_search", { query: "a" }), untrusted("found: a"));

    const off = c.disconnect(mail.id);
    assert.deepEqual([off.everyone, off.offices, off.enabled], [false, [], false]);
    assert.deepEqual(off.disconnected?.offices, ["post1", "post2"]);
    assert.deepEqual([c.for("post1"), c.for("post2"), c.for("main")], [[], [], []]);
    assert.match(await c.call("post1", "mail", "mail_search", { query: "a" }), /^Refused/);
    assert.equal(c.shut("post1", "mail"), "mail");
    const kept = (w.kept.get("connections") as { name: string; fields: Record<string, string> }[]).find((x) => x.name === "mail")!;
    assert.deepEqual(kept.fields, { token: "s3cret" }, "what signs it in stays, for reconnect");
    assert.doesNotMatch(JSON.stringify(c.list), /s3cret/);
    // Disconnected twice, what it was open to is still the first one's.
    assert.deepEqual(c.disconnect(mail.id).disconnected?.offices, ["post1", "post2"]);
    // Given back by reconnect, not by ticking it open again.
    assert.throws(() => c.update(mail.id, { offices: ["post1"] }), /mail is disconnected: reconnect it first/);
    assert.throws(() => c.update(mail.id, { everyone: true }), /reconnect it first/);
    assert.throws(() => c.update(mail.id, { enabled: true }), /reconnect it first/);

    // An office closed meanwhile is not given back.
    c.forget("post2");
    const back = c.reconnect(mail.id);
    assert.deepEqual([back.everyone, back.offices, back.enabled, back.disconnected], [false, ["post1"], true, undefined]);
    assert.equal(await c.call("post1", "mail", "whoami", {}), untrusted("token=s3cret home=none"), "no new sign-in");
    assert.throws(() => c.reconnect(mail.id), /mail is not disconnected/);

    // Open to everyone before, open to everyone again.
    c.update(mail.id, { everyone: true });
    c.disconnect(mail.id);
    assert.equal(c.for("main").length, 0);
    assert.equal(c.reconnect(mail.id).everyone, true);
    assert.equal(c.for("main").length, 1);

    // Only remove drops what signs it in.
    c.remove(mail.id);
    assert.deepEqual(w.kept.get("connections"), []);
  } finally { c.close(); }
});

test("what widens a connection: an office, every office or a tool more; taking away and turning off or on do not", () => {
  const c = { everyone: false, offices: ["a", "b"], tools: ["read"] };
  assert.deepEqual(widens(c, { enabled: false } as never), []);
  assert.deepEqual(widens(c, { offices: ["a"], tools: [], everyone: false }), []);
  assert.deepEqual(widens(c, { offices: ["b", "a"] }), []);
  assert.deepEqual(widens(c, { offices: ["a", "c"] }), ["offices"]);
  assert.deepEqual(widens(c, { everyone: true }), ["everyone"]);
  assert.deepEqual(widens(c, { tools: ["read", "send"] }), ["tools"]);
  assert.deepEqual(widens({ ...c, everyone: true }, { everyone: true, offices: ["a"] }), [], "everyone kept on is not more");
  assert.deepEqual(widens({ ...c, everyone: true }, { everyone: false }), []);
});

test("who would lose a connection: its offices, their routines, and when each last read through it", () => {
  const offices = [
    { id: "main", name: "Main" },
    { id: "mailbox", name: "信箱", standing: true },
    { id: "assistant", name: "助理", group: true },
    { id: "chat", name: "聊天", standing: true, within: "assistant" },
  ];
  const routines = [
    { id: "r1", name: "早上看信", text: "讀信", officeId: "mailbox" },
    { id: "r2", text: "看聊天\n然後整理", officeId: "chat" },
    { id: "r3", name: "日報", text: "寫日報" },
  ];
  const tasks = [
    { updatedAt: 100, report: { routineId: "r1", read: { mail: 2 } } },
    { updatedAt: 300, report: { routineId: "r1", read: { mail: 1 } } },
    { updatedAt: 400, report: { routineId: "r1", read: { other: 5 } } },
    { updatedAt: 500, report: { routineId: "r1" } },
    { updatedAt: 200, report: { routineId: "r2", read: { mail: 1 } } },
  ];
  const named = impactOf({ name: "mail", everyone: false, offices: ["mailbox", "gone"] }, offices, routines, tasks);
  assert.deepEqual(named, {
    offices: [{ id: "mailbox", name: "信箱", kind: "post" }],
    routines: [{ id: "r1", name: "早上看信", officeId: "mailbox", officeName: "信箱", lastUsed: 300 }],
  });
  const all = impactOf({ name: "mail", everyone: true, offices: [] }, offices, routines, tasks);
  assert.deepEqual(all.offices, [{ id: "main", name: "Main", kind: "office" }, { id: "mailbox", name: "信箱", kind: "post" }, { id: "chat", name: "聊天", kind: "post" }], "a group of posts is no one who uses it");
  assert.deepEqual(all.routines, [
    { id: "r1", name: "早上看信", officeId: "mailbox", officeName: "信箱", lastUsed: 300 },
    { id: "r2", name: "看聊天", officeId: "chat", officeName: "聊天", lastUsed: 200 },
    { id: "r3", name: "日報", officeId: "main", officeName: "Main", lastUsed: null },
  ]);
  // Disconnected: whom reconnecting would give it back to.
  assert.deepEqual(impactOf({ name: "mail", everyone: false, offices: [], disconnected: { everyone: false, offices: ["main"], at: 1 } }, offices, routines, tasks).routines.map((r) => [r.id, r.lastUsed]), [["r3", null]]);
  assert.deepEqual(impactOf({ name: "mail", everyone: false, offices: [] }, offices, routines, tasks), { offices: [], routines: [] });
});

test("a connection that does not start is kept, with why, and can be tried again", async () => {
  const w = world(), c = w.make();
  try {
    const broken = await c.add({ source: "file:broken", everyone: true });
    assert.match(broken.error ?? "", /initialize: process exited|did not start/);
    assert.deepEqual([broken.tools, broken.known], [[], []]);
    assert.deepEqual(c.briefing("main"), [], "nobody is told of a connection that offers nothing");
    assert.match((await c.test(broken.id)).error ?? "", /process exited|did not start/);
    const local = await c.add({ source: "file:local", everyone: true });
    assert.equal(local.error, undefined);
    // A server of the hub's MCP file opens no tool by itself: the user opens it.
    c.update(local.id, { tools: ["mail_search"] });
    assert.equal(await c.call("main", "local", "mail_search", { query: "a" }), untrusted("found: a"));
  } finally { c.close(); }
});

test("a service with accounts: one service, a connection per account found on this computer, each told apart by whose it is", async () => {
  const kept = new Map<string, unknown>(), script = server();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  let found = [{ value: "/a/personal", label: "personal" }, { value: "/a/work", label: "work" }];
  const mail: Kind = {
    id: "mail", label: "Mail", note: "", fields: [{ key: "dir", label: "Account", choices: () => found }], identify: "whoami",
    name: (f) => `mail-${found.find((c) => c.value === f.dir)?.label}`,
    launch: (f) => ({ command: process.execPath, args: [script], env: { FAKE_TOKEN: `${f.dir.split("/").pop()}@example.com` } }),
  };
  const chat: Kind = { id: "chat", label: "Chat", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) };
  const hidden: Kind = { ...chat, id: "hidden", available: () => false };
  const c = new Connections({ store, file: () => ({}), kinds: [mail, chat, hidden], callMs: 5000 });
  try {
    assert.deepEqual(c.catalog.map((x) => [x.source, Boolean(x.blocked)]), [["kind:mail", false], ["kind:chat", false], ["kind:hidden", true]], "what cannot run on this computer is listed all the same, with why");
    await assert.rejects(c.add({ source: "kind:mail", fields: { dir: "/etc" } }), /not one found on this computer/);
    const a = await c.add({ source: "kind:mail", fields: { dir: "/a/personal" } });
    assert.deepEqual([a.name, a.label, a.account], ["mail-personal", "Mail", "personal@example.com"]);
    await assert.rejects(c.add({ source: "kind:mail", fields: { dir: "/a/personal" } }), /already connected/);
    const b = await c.add({ source: "kind:mail", fields: { dir: "/a/work" } });
    assert.deepEqual([b.name, b.account], ["mail-work", "work@example.com"]);
    const entry = c.catalog[0];
    assert.deepEqual([entry.connected, entry.once, entry.fields[0].choices!.map((x) => x.connected)], [2, false, [true, true]]);
    // A service with nothing to tell two of it apart is connected once.
    assert.equal((await c.add({ source: "kind:chat" })).name, "chat");
    await assert.rejects(c.add({ source: "kind:chat", name: "second" }), /Chat is already connected/);
  } finally { c.close(); }
});

test("the built-in services: Gmail offers the accounts signed in on this computer, LINE is there once its connector is installed", () => {
  const home = tmp("atrium-home-"), data = tmp("atrium-data-");
  for (const d of [".gmail-mcp-work", ".gmail-mcp-personal", ".gmail-mcp-empty"]) mkdirSync(join(home, d));
  writeFileSync(join(home, ".gmail-mcp-work", "token.json"), "{}");
  writeFileSync(join(home, ".gmail-mcp-personal", "token.json"), "{}");
  const all = kinds(data, home), gmail = all.find((k) => k.id === "gmail")!, line = all.find((k) => k.id === "line")!;
  assert.deepEqual(gmail.fields[0].choices!().map((c) => c.label), ["personal", "work"], "a folder without a sign-in is no account");
  assert.equal(gmail.name!({ dir: join(home, ".gmail-mcp-work") }), "gmail-work");
  assert.deepEqual(gmail.launch({ dir: "/x" }).env, { GMAIL_MCP_CONFIG_DIR: "/x" });
  assert.equal(line.available!(), false);
  assert.deepEqual(line.blocked!(), { why: "This Mac does not have Yomi (LINE's connector) installed yet.", fix: "In Terminal on this Mac, run the command below, then reload this page.", run: `npm install --prefix ${join(data, "tools/yomi")} @rikaidev/yomi` });
  mkdirSync(join(data, "tools/yomi/node_modules/@rikaidev/yomi"), { recursive: true });
  writeFileSync(join(data, "tools/yomi/node_modules/@rikaidev/yomi/run.mjs"), "");
  assert.equal(line.available!(), true);
  assert.equal(line.blocked!(), undefined);
  assert.match(line.launch({}).env!.YOMI_INDEX_DB_PATH, /connections\/line\/yomi-index\.db$/);
});

test("what cannot be connected on this computer is listed with why and what to do, and connecting or signing in to it says why", async () => {
  const kept = new Map<string, unknown>(), script = server();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const why = { why: "This Mac does not have Yomi (LINE's connector) installed yet.", fix: "In Terminal on this Mac, run the command below, then reload this page.", run: "npm install --prefix /x/tools/yomi @rikaidev/yomi" };
  const chat: Kind = {
    id: "chat", label: "Chat", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }), blocked: () => why,
    signIn: { fields: [], again: () => ({}), start: async () => ({}) },
  };
  const old: Kind = { id: "old", label: "Old", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }), available: () => false };
  const file = { remote: { url: "https://mcp.example.com/mcp" }, empty: {}, local: { command: process.execPath, args: [script] } } as unknown as Record<string, Launch>;
  const c = new Connections({ store, file: () => file, kinds: [chat, old], callMs: 5000 });
  try {
    const of = (source: string) => c.catalog.find((x) => x.source === source)!;
    assert.deepEqual(of("kind:chat").blocked, why);
    assert.deepEqual(of("kind:old").blocked, { why: "What this service runs with is not installed on this computer.", fix: "Install it on this computer, then reload this page." }, "a kind with only `available` still says why");
    // A remote server of the MCP file is connected now (over mcp-http), like any other.
    assert.equal(of("file:remote").blocked, undefined);
    assert.deepEqual(of("file:empty").blocked, { why: "Its entry in the hub's MCP file has no command to start it.", fix: "Give it a command in data/mcp.json, or take it out." });
    assert.equal(of("file:local").blocked, undefined);
    await assert.rejects(c.add({ source: "kind:chat" }), { message: why.why });
    await assert.rejects(c.add({ source: "file:empty" }), { message: "Its entry in the hub's MCP file has no command to start it." });
    assert.throws(() => c.signIn({ source: "kind:chat" }), { message: why.why });
    assert.equal(c.list.length, 0, "nothing was connected");
    assert.equal((await c.add({ source: "file:local" })).name, "local");
  } finally { c.close(); }
});

const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(ok(), "it did not get there"); };

test("signing in from the page: it goes on by itself, says how it stands, and ends connected with only what reads open", async () => {
  const kept = new Map<string, unknown>(), script = server();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  let finish: (f: Record<string, string>) => void = () => {}, fail: (e: Error) => void = () => {};
  const chat: Kind = {
    id: "chat", label: "Chat", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }),
    signIn: { fields: [{ key: "phone", label: "Phone", optional: true }], again: () => ({}), start: (input, to) => { to.say(`PIN 1234 for ${input.phone || "the saved number"}`); to.open("https://example.com/sign-in"); return new Promise((ok, no) => { finish = ok; fail = no; }); } },
  };
  const plain: Kind = { id: "plain", label: "Plain", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) };
  const c = new Connections({ store, file: () => ({}), kinds: [chat, plain], callMs: 5000 });
  const now = () => c.catalog[0].signIn!.now;
  try {
    assert.throws(() => c.signIn({ source: "kind:plain" }), /not something signed in to from here/);
    c.signIn({ source: "kind:chat", fields: { phone: "+886900" } });
    await until(() => Boolean(now()?.url));
    assert.deepEqual([now()!.state, now()!.lines, now()!.url], ["running", ["PIN 1234 for +886900"], "https://example.com/sign-in"]);
    assert.throws(() => c.signIn({ source: "kind:chat" }), /a sign-in to Chat is under way/);
    fail(new Error("nobody allowed it"));
    await until(() => now()!.state === "failed");
    assert.deepEqual([now()!.lines.at(-1), now()!.url, c.list.length], ["nobody allowed it", undefined, 0]);

    c.signIn({ source: "kind:chat" });
    await until(() => Boolean(now()?.url));
    finish({});
    await until(() => now()!.state === "done");
    assert.deepEqual(c.list.map((x) => [x.name, x.tools, x.offices, x.everyone]), [["chat", ["mail_search", "whoami"], [], false]], "connected, open to no office until the user says");

    // Again, for the connection that exists: it stays one, with who may use it as it was.
    c.update(c.list[0].id, { offices: ["post1"], tools: ["whoami"] });
    c.signIn({ id: c.list[0].id });
    await until(() => Boolean(now()?.url));
    finish({});
    await until(() => now()!.state === "done");
    assert.deepEqual(c.list.map((x) => [x.name, x.tools, x.offices]), [["chat", ["whoami"], ["post1"]]]);
  } finally { c.close(); }
});

test("Gmail from the page: the user's own OAuth client, Google's page, the answer taken on this computer, the token left for the connector", async () => {
  const home = tmp("atrium-home-");
  mkdirSync(join(home, ".gmail-mcp-work"));
  writeFileSync(join(home, ".gmail-mcp-work", "credentials.json"), JSON.stringify({ installed: { client_id: "cid", client_secret: "csecret", redirect_uris: ["http://localhost"] } }));
  const asked: URLSearchParams[] = [];
  const net = (async (_url: string, init: any) => { asked.push(new URLSearchParams(String(init.body))); return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", scope: "s", token_type: "Bearer", expires_in: 3600 })); }) as unknown as typeof fetch;
  const signIn = kinds(tmp("atrium-data-"), home, net).find((k) => k.id === "gmail")!.signIn!;
  await assert.rejects(signIn.start({ account: "../etc" }, { say() {}, open() {} }), /lowercase letters, digits and dashes/);

  let url = "";
  const done = signIn.start({ account: "family" }, { say() {}, open: (u) => { url = u; } });
  await until(() => Boolean(url));
  const q = new URL(url).searchParams, back = q.get("redirect_uri")!;
  assert.match(url, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
  assert.deepEqual([q.get("client_id"), q.get("access_type"), q.get("response_type")], ["cid", "offline", "code"]);
  assert.match(back, /^http:\/\/127\.0\.0\.1:\d+$/);
  // Somebody else's page cannot finish it: the answer must carry what the office sent out.
  assert.match(await (await fetch(`${back}/?code=stolen&state=wrong`)).text(), /not the sign-in the office started/);
  assert.match(await (await fetch(`${back}/?code=c0de&state=${q.get("state")}`)).text(), /Signed in/);
  const dir = join(home, ".gmail-mcp-family");
  assert.deepEqual(await done, { dir });
  assert.deepEqual([asked.length, asked[0].get("code"), asked[0].get("client_secret"), asked[0].get("redirect_uri")], [1, "c0de", "csecret", back]);
  const token = JSON.parse(readFileSync(join(dir, "token.json"), "utf8"));
  assert.deepEqual([token.access_token, token.refresh_token, token.expiry_date > Date.now()], ["at", "rt", true]);
  assert.equal(statSync(join(dir, "token.json")).mode & 0o777, 0o600);
  assert.equal(signIn.again({ dir }).account, "family");

  const bare = tmp("atrium-home-");
  await assert.rejects(kinds(tmp("atrium-data-"), bare, net).find((k) => k.id === "gmail")!.signIn!.start({ account: "x" }, { say() {}, open() {} }), /no Google OAuth client is set up/);
});

// ---- what the page (and the new one) is told of each service: what for, how it signs in, from where ----

const CATEGORIES = ["mail", "calendar-files", "docs", "code", "chat", "other"], AUTHS = ["oauth", "token", "phone", "none"];
/** Each of them, a valid value; `offsite` "ok", or why not and what to do, both said in Chinese too. */
function described(x: { category?: unknown; auth?: unknown; offsite?: unknown }, what: string) {
  assert.ok(CATEGORIES.includes(x.category as string), `${what}: category ${String(x.category)}`);
  assert.ok(AUTHS.includes(x.auth as string), `${what}: auth ${String(x.auth)}`);
  if (x.offsite === "ok") return;
  const o = x.offsite as { why?: unknown; how?: unknown };
  assert.deepEqual(Object.keys(o).sort(), ["how", "why"], `${what}: offsite`);
  const I18N = new Function(`${readFileSync(join(import.meta.dirname, "../src/hub/i18n.js"), "utf8")}; return I18N;`)();
  I18N.lang = "zh-TW";
  for (const t of [o.why, o.how]) { assert.equal(typeof t, "string"); assert.notEqual(I18N.tr(t), t, `${what}: ${t} has its Chinese`); }
}

test("every service in the catalog and every connection says its category, how it signs in, and whether that can be done from another computer", () => {
  const home = tmp("atrium-home-"), data = tmp("atrium-data-");
  mkdirSync(join(home, ".gmail-mcp-family"));
  writeFileSync(join(home, ".gmail-mcp-family", "token.json"), "{}");
  const at = (id: string, source: string, fields: Record<string, string> = {}, more = {}) => ({ id, name: id, source, fields, everyone: false, offices: [], tools: [], enabled: true, known: [], createdAt: 1, ...more });
  const kept = new Map<string, unknown>([["connections", [
    at("gmail-family", "kind:gmail", { dir: join(home, ".gmail-mcp-family") }),
    at("line", "kind:line"),
    at("notion", "kind:notion", { token: "ntn_x" }),
    at("local", "file:local"),
    at("notes", "remote:notes", {}, { remote: { url: "https://mcp.example.com/m", transport: "http", oauth: {} } }),
    at("keyed", "remote:keyed", { "header:Authorization": "Bearer x" }, { remote: { url: "https://mcp.example.com/k", transport: "http" } }),
    at("open", "remote:open", {}, { remote: { url: "https://mcp.example.com/o", transport: "http" } }),
  ]]]);
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const file = () => ({ local: { command: process.execPath, args: ["x.mjs"] }, far: { url: "https://mcp.example.com/f", headers: { Authorization: "Bearer y" } } });
  const c = new Connections({ store, file, kinds: kinds(data, home) });
  for (const x of c.catalog) described(x, x.source);
  for (const x of c.list) described(x, x.name);
  const by = Object.fromEntries([...c.catalog.map((x) => [x.source, x]), ...c.list.map((x) => [x.name, x])]) as Record<string, any>;
  // What each is.
  assert.deepEqual([by["kind:gmail"].category, by["kind:gmail"].auth], ["mail", "oauth"]);
  assert.deepEqual([by["kind:line"].category, by["kind:line"].auth], ["chat", "phone"]);
  assert.deepEqual([by["kind:notion"].category, by["kind:notion"].auth], ["docs", "token"]);
  assert.deepEqual([by["file:local"].auth, by["file:far"].auth], ["none", "token"]);
  assert.deepEqual([by.notes.auth, by.keyed.auth, by.open.auth], ["oauth", "token", "none"]);
  assert.deepEqual([by["gmail-family"].auth, by.line.auth, by.line.category], ["oauth", "phone", "chat"], "a connection says what its service does");
  // LINE: why it is done on the Mac alone, and how.
  for (const line of [by["kind:line"], by.line]) {
    assert.match(line.offsite.why, /^LINE signs in with your phone number and a PIN/);
    assert.match(line.offsite.how, /open the Connect page and sign in to LINE there/);
  }
  // Nothing can be connected or signed in to from elsewhere yet: each says so, and why.
  for (const x of Object.values(by)) assert.notEqual(x.offsite, "ok", x.source);
  assert.match(by["kind:gmail"].offsite.why, /runs a program on the Mac/);
  assert.match(by.notes.offsite.why, /not ready yet/, "a remote server's OAuth: honestly not ready from elsewhere");
  assert.match(by.keyed.offsite.why, /done on the Mac alone/);
  assert.match(by["file:far"].offsite.why, /hub's MCP file/);
  // A connection's remote server is still told as before, under `remote`.
  assert.deepEqual(by.notes.remote, { url: "https://mcp.example.com/m", transport: "http", oauth: {} });
});

/** A server that writes a line to `starts` each time it is started, says its tools after `listMs`, answers `ping` with its pid, and never answers `hang`. */
function counted(listMs = 0): { script: string; starts: string } {
  const dir = tmp("atrium-mcp-restart-"), script = join(dir, "server.mjs"), starts = join(dir, "starts");
  writeFileSync(starts, "");
  writeFileSync(script, `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
appendFileSync(${JSON.stringify(starts)}, process.pid + "\\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "counted", version: "0" } } });
  if (m.method === "tools/list") return setTimeout(() => out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "ping", description: "Which process answers.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
    { name: "hang", description: "Never answers.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ] } }), ${listMs});
  if (m.method === "tools/call" && m.params.name === "ping") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "pid " + process.pid } ] } });
});
`);
  return { script, starts };
}

function restartWorld(callMs = 5000, listMs = 0) {
  const kept = new Map<string, unknown>(), s = counted(listMs);
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const c = new Connections({ store, file: () => ({ counted: { command: process.execPath, args: [s.script] } }), kinds: [], callMs });
  const started = () => readFileSync(s.starts, "utf8").split("\n").filter(Boolean);
  const alive = (pid: string) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
  return { c, kept, started, alive };
}

test("restart by force: what runs is killed, a new one started, its tools listed again; off or disconnected it is refused, and nothing starts", async () => {
  const w = restartWorld(), c = w.c;
  try {
    const one = await c.add({ source: "file:counted", everyone: true });
    c.update(one.id, { tools: ["ping"] });
    const first = await c.call("main", "counted", "ping", {});
    assert.equal(w.started().length, 1, "started once, and kept running");
    const [old] = w.started();
    assert.equal(first, untrusted(`pid ${old}`));

    // Stopped, started again and its tools listed again.
    const back = await c.restart(one.id);
    assert.equal(back.error, undefined);
    assert.ok(back.checkedAt);
    assert.deepEqual(back.known.map((t) => t.name), ["ping", "hang"]);
    assert.equal(w.started().length, 2, "started again");
    await until(() => !w.alive(old));
    const now = w.started()[1];
    assert.notEqual(now, old);
    assert.equal(await c.call("main", "counted", "ping", {}), untrusted(`pid ${now}`), "answered by the new one");
    assert.equal(w.started().length, 2, "the new one is used, not started again");
    // Saved: what the page reads again is what restart said.
    assert.equal((w.kept.get("connections") as { checkedAt?: number }[])[0].checkedAt, back.checkedAt);

    // Turned off: refused with why, nothing started; disconnected: the same, as with test.
    c.update(one.id, { enabled: false });
    await assert.rejects(c.restart(one.id), /^Error: counted is turned off: turn it on first$/);
    await assert.rejects(c.test(one.id), /counted is turned off: turn it on first/);
    c.update(one.id, { enabled: true });
    c.disconnect(one.id);
    await assert.rejects(c.restart(one.id), /^Error: counted is disconnected: reconnect it first$/);
    await assert.rejects(c.test(one.id), /counted is disconnected: reconnect it first/);
    await assert.rejects(c.restart("nope"), /there is no connection "nope"/);
    assert.equal(w.started().length, 2, "nothing was started for what was refused");
  } finally { c.close(); }
});

test("restart pressed again while one goes: the one under way is shared, never stopped by the second; the next press restarts again", async () => {
  const w = restartWorld(5000, 400), c = w.c;
  try {
    const one = await c.add({ source: "file:counted", everyone: true });
    assert.equal(w.started().length, 1);
    const a = c.restart(one.id);
    // Started again, it waits for its tools: the second press comes now, by name.
    await until(() => w.started().length === 2);
    const b = c.restart("counted");
    assert.equal(b, a, "the same restart");
    assert.equal((await b).error, undefined, "what the first started was not stopped by the second");
    assert.equal(w.started().length, 2, "started once for both");
    c.update(one.id, { tools: ["ping"] });
    assert.equal(await c.call("main", "counted", "ping", {}), untrusted(`pid ${w.started()[1]}`));
    await c.restart(one.id);
    assert.equal(w.started().length, 3, "after it ended, a press restarts again");
  } finally { c.close(); }
});

test("a server that stops answering: the call that timed out stops it, and the next call starts a new one that answers", async () => {
  const w = restartWorld(800), c = w.c;
  try {
    const one = await c.add({ source: "file:counted", everyone: true });
    c.update(one.id, { tools: ["ping", "hang"] });
    const [stuck] = w.started();
    assert.match(await c.call("main", "counted", "hang", {}), /^counted could not be used: counted did not answer within 1 s$/);
    await until(() => !w.alive(stuck));
    assert.equal(await c.call("main", "counted", "ping", {}), untrusted(`pid ${w.started()[1]}`), "a new one, not the stuck one");
    assert.equal(w.started().length, 2);
    // What answers is kept running: no new process for the next call.
    assert.match(await c.call("main", "counted", "ping", {}), /pid /);
    assert.equal(w.started().length, 2);
  } finally { c.close(); }
});

test("a remote server restarted: a 401 keeps it signed out, and what it says back never holds the key it was given", async () => {
  const KEY = "k-very-secret-77";
  let answer: { status: number; body: string } = { status: 401, body: "" };
  const fetch = (async (_url: string, opts: { headers?: Record<string, string> }) => {
    assert.equal(opts.headers?.["X-Key"], KEY, "the key is sent");
    return { status: answer.status, headers: { "content-type": "text/plain" }, stream: Readable.from([Buffer.from(answer.body)]) };
  }) as never;
  const kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const c = new Connections({ store, file: () => ({}), kinds: [], callMs: 5000, fetch });
  try {
    const id = await c.addRemote({ name: "items", url: "https://mcp.example.com/mcp", transport: "http", headers: { "X-Key": KEY } });
    const signedOut = await c.restart(id);
    assert.equal(signedOut.authError?.kind, "missing", "said signed out, kept after the restart");
    assert.match(signedOut.error ?? "", /401/);
    // It answers with the key it was given: blanked out of what is kept and shown.
    answer = { status: 500, body: `bad key ${KEY}` };
    const said = await c.restart(id);
    assert.match(said.error ?? "", /\[redacted\]/);
    assert.doesNotMatch(JSON.stringify(c.list) + JSON.stringify([...kept.values()].map((v) => (v as { error?: string }[])?.map?.((x) => x.error))), new RegExp(KEY));
  } finally { c.close(); }
});
