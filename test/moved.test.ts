// A routine moved to another post does not take the old post's connections along, and nothing
// opens them for it: the hub says which ones stayed behind, and goes on saying that a run was
// refused one until the user opens it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));

/** A service that is nobody's: one tool that reads. */
function service(): string {
  const file = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "get_unread_digest", description: "What was not read.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "nothing unread" }] } });
});
`);
  return file;
}

async function office() {
  const data = tmp("atrium-moved-"), script = service();
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const adapters: Fake[] = [];
  const kinds: Kind[] = ["line", "mail", "notes"].map((id) => ({ id, label: id, note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }));
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  // As the hub is made in server.ts: it may ask which connections an office can use, and no more.
  const hub = new Hub({ store, uploads, reach: (id) => connections.for(id).map((c) => c.name), projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const post = async (path: string, body: object) => await (await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as any;
  const close = () => new Promise<void>((r) => { connections.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  return { hub, adapters, connections, post, close };
}

test("a routine moved to a post without its old post's connections: the answer names them, and nothing is opened", async () => {
  const w = await office();
  try {
    const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
    const old = w.hub.saveOffice({ name: "Social", standing: true, goal: "Mail and chat." });
    const line = await w.connections.add({ source: "kind:line", name: "line", offices: [old.id] });
    await w.connections.add({ source: "kind:mail", name: "mail-work", offices: [old.id] });
    const everyone = await w.connections.add({ source: "kind:notes", name: "notes", everyone: true });
    const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "What is new on the chat?", office: "Social", name: "LINE" }, new Date(2026, 11, 1, 8, 0));
    assert.equal(w.hub.routines[0].lacks, undefined, "where it was made, it lacks nothing");

    // The desk makes the new post: it is told which connections did not come along, by name, and that it cannot open them.
    const made = w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
    assert.match(made, /Made the post "LINE"[\s\S]*No connection was opened to it: line, mail-work are open to other offices and not to LINE\.[\s\S]*tell the user to open it to LINE on the Connect page/);
    assert.doesNotMatch(made, /notes/, "what is open to everyone is open to it");
    const post = w.hub.offices.find((o) => o.name === "LINE")!;

    // The routine goes to the new post: the answer says which connections its old post has and this one has not.
    const grants = () => w.connections.list.map((c) => [c.name, c.everyone, [...c.offices]]);
    const before = grants();
    const moved = await w.post("/api/routines", { id: routine.id, office: "LINE" });
    assert.deepEqual(moved.routines[0].lacks, { from: "Social", connections: ["line", "mail-work"] });
    assert.equal(moved.routines[0].office, "LINE");
    assert.deepEqual(grants(), before, "who may use which connection is as it was");
    assert.deepEqual(before, [["line", false, [old.id]], ["mail-work", false, [old.id]], ["notes", true, []]]);
    assert.deepEqual((w.hub.routinesFor(desk.id) as any[])[0].lacks_connections, ["line", "mail-work"], "the desk sees it too");
    // Changed otherwise, it still says so; a routine set anew for the post is told the same in words.
    assert.deepEqual((await w.post("/api/routines", { id: routine.id, name: "Chat" })).routines[0].lacks.connections, ["line", "mail-work"]);
    assert.match(w.hub.setRoutine(desk.id, "LINE", "08:00", "Morning digest"), /Set for LINE: 08:00[\s\S]*line, mail-work are open to other offices and not to LINE/);

    // The user opens the one it needs: what is left is said, and nothing else was touched.
    w.connections.update(line.id, { offices: [old.id, post.id] });
    assert.deepEqual(w.hub.routines[0].lacks, { from: "Social", connections: ["mail-work"] });
    // It does not need the other: read, and gone. Nothing was opened by that either.
    const read = await w.post("/api/routines", { id: routine.id, reminded: true });
    assert.equal(read.routines[0].lacks, undefined);
    assert.deepEqual(grants(), [["line", false, [old.id, post.id]], ["mail-work", false, [old.id]], ["notes", true, []]]);
    assert.equal(everyone.everyone, true);

    // Moved away and back again: nothing to say.
    w.connections.update(line.id, { offices: [post.id] });
    assert.deepEqual((await w.post("/api/routines", { id: routine.id, office: "Social" })).routines[0].lacks, { from: "LINE", connections: ["line"] });
    assert.equal((await w.post("/api/routines", { id: routine.id, office: "LINE" })).routines[0].lacks, undefined);
  } finally { await w.close(); }
});

test("a routine whose run was refused a connection says so until the connection is opened to its post", async () => {
  const w = await office();
  try {
    const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
    w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
    const post = w.hub.offices.find((o) => o.name === "LINE")!;
    const line = await w.connections.add({ source: "kind:line", name: "line", offices: ["elsewhere"] });
    const routine = w.hub.saveRoutine({ at: "every 30m", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
    const mine = () => w.hub.routines.find((r) => r.id === routine.id)!;
    assert.equal(mine().shut, undefined);
    const run = async (h: number, m: number, refused: boolean) => {
      w.hub.runRoutines(new Date(2026, 11, 2, h, m));
      await tick();
      const holder = w.hub.managerOf(post.id)!;
      if (refused) await w.post("/api/office/use_connection", { agentId: holder.id, args: { connection: "line", tool: "get_unread_digest" } });
      else await w.post("/api/office/connections", { agentId: holder.id, args: {} });
      w.hub.answerUser(holder.id, "Nothing new.", true);
      w.adapters.at(-1)!.finish();
      await tick();
    };
    await run(9, 0, true);
    assert.equal(mine().shut!.connection, "line");
    assert.ok(mine().shut!.at > 0);
    assert.equal((w.hub.routinesFor(desk.id) as any[])[0].refused_connection, "line");
    await run(9, 30, true);
    assert.equal(mine().shut!.connection, "line", "for as long as it is shut");
    // Opened: gone at once, before the next run comes.
    w.connections.update(line.id, { offices: [post.id] });
    assert.equal(mine().shut, undefined);
    // Shut again and no run since: the last run is still the refused one.
    w.connections.update(line.id, { offices: [] });
    assert.equal(mine().shut!.connection, "line");
    // A run that was refused nothing: gone, whatever is open.
    w.connections.update(line.id, { offices: [post.id] });
    await run(10, 0, false);
    w.connections.update(line.id, { offices: [] });
    assert.equal(mine().shut, undefined);
  } finally { await w.close(); }
});

// ---- the page: what a routine's row is made of, run with a stand-in for `h`.
const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>+*]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, any>; kids: (Node | string)[] };
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];
function row(r: object, lang: string, sent: object[] = []): Node {
  const tr = (s: string) => (I18N.lang = lang, I18N.tr(s));
  const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => ({ tag, attrs: attrs ?? {}, kids: (kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[]).map((k) => (typeof k === "string" ? tr(k) : k)) });
  const made = new Function("h", "tr", "toggle", "act", "api", "clock", `${fn("whyUndone")}\n${fn("reachNotes")}\n${fn("routineRow")}; return routineRow;`)(
    h, tr, () => h("button", null, "on"), (f: () => void) => f(), (_path: string, body: object) => void sent.push(body), () => "09:30") as (r: object, where: boolean) => Node;
  const out = made(r, false);
  I18N.lang = "en";
  return out;
}
const base = { id: "r1", enabled: true, name: "LINE", when: "every 30m 09:00-22:00", text: "x", office: "LINE" };

test("the page: a moved routine's row names the connections that stayed behind, until the user says they have read it", () => {
  const sent: object[] = [];
  const moved = { ...base, lacks: { from: "Social", connections: ["line", "mail-work"] } };
  const note = all(row(moved, "en", sent)).find((n) => n.attrs.class === "skipped")!;
  assert.equal(text(note), "Moved here from Social. These connections are open there and not to LINE: line, mail-work.If it needs them, open them to LINE on the Connect page. Open the Connect page Dismiss");
  assert.equal(all(note).find((n) => n.tag === "a")!.attrs.href, "/connect");
  all(note).find((n) => n.tag === "button")!.attrs.onclick();
  assert.deepEqual(sent, [{ id: "r1", reminded: true }], "read: said to the hub, which opens nothing");
  assert.equal(text(all(row(moved, "zh-TW")).find((n) => n.attrs.class === "skipped")!), "從「Social」搬來。那裡有開、「LINE」沒開的連線：line, mail-work。需要的話，到「連接」頁把它們勾給「LINE」。 開啟「連接」頁 略過");
  // A routine with nothing to say is the row it always was.
  assert.equal(row(base, "en").kids.length, 2);
});

test("the page: a routine whose last run was refused a connection says which, and what to do, on its row", () => {
  const shut = all(row({ ...base, shut: { connection: "line", at: 1 } }, "en")).find((n) => n.attrs.class === "undone")!;
  assert.equal(text(shut), "Its last run was refused, 09:30The connection line is not open to LINE.Open it to LINE on the Connect page. Open the Connect page");
  assert.equal(text(all(row({ ...base, shut: { connection: "line", at: 1 } }, "zh-TW")).find((n) => n.attrs.class === "undone")!), "最近一次執行被拒（09:30）line 連線沒有開給「LINE」。到「連接」頁把它勾給「LINE」。 開啟「連接」頁");
  assert.equal(text(all(row({ ...base, shut: { connection: "line", noTools: true, at: 1 } }, "en")).find((n) => n.attrs.class === "undone")!), "Its last run was refused, 09:30The connection line is open to LINE, but has no tools open.Open the reading tools for line on the Connect page. Open the Connect page");
  assert.equal(text(all(row({ ...base, shut: { connection: "line", noTools: true, at: 1 } }, "zh-TW")).find((n) => n.attrs.class === "undone")!), "最近一次執行被拒（09:30）line 連線已經開給「LINE」，但一個工具都沒有開。到「連接」頁打開 line 要用的讀取工具。 開啟「連接」頁");
  assert.match(text(all(row({ ...base, shut: { at: 1 } }, "en")).find((n) => n.attrs.class === "undone")!), /No connection is open to LINE\./);
  // Both at once: each has its own note, and they break their lines on a narrow screen.
  assert.equal(row({ ...base, shut: { connection: "line", at: 1 }, lacks: { from: "Social", connections: ["line"] } }, "en").kids.length, 4);
  for (const box of [".skipped", ".undone"]) { assert.match(rule(box), /min-width: 0/); assert.match(rule(box), /overflow-wrap: anywhere/); }
  assert.match(rule(".undone .do a, .skipped .do a"), /white-space: nowrap/);
});
