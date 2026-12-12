// A routine's run that could not do its work is not a run that found nothing new: the hub notes
// a connection that was shut to the post itself, whatever the holder answers, and the page counts
// such runs apart, with why and what the user has to do.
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
import { Connections, type Kind, untrusted } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions, Task } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const tick = () => new Promise((r) => setTimeout(r, 20));

/** A chat service that is nobody's: one tool that reads, and what it says. */
function chatServer(mode: "ok" | "isError" | "throw" = "ok", errText = "LINE session expired"): string {
  const file = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "get_unread_digest", description: "What was not read.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") {
    if (${JSON.stringify(mode)} === "isError") return out({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: ${JSON.stringify(errText)} }] } });
    if (${JSON.stringify(mode)} === "throw") return out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: ${JSON.stringify(errText)} } });
    return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "nothing unread" }] } });
  }
});
`);
  return file;
}

async function office(mode: "ok" | "isError" | "throw" = "ok", errText?: string) {
  const data = tmp("atrium-undone-"), script = chatServer(mode, errText);
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const adapters: Fake[] = [];
  const kinds: Kind[] = [{ id: "line", label: "Chat", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const hub = new Hub({ store, uploads, reach: (id) => connections.for(id).map((c) => c.name), projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const tool = async (name: string, agentId: string, args: object = {}) => (await (await fetch(`${base}/api/office/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentId, args }) })).json() as { result: string }).result;
  const state = async () => await (await fetch(`${base}/api/state`)).json() as { tasks: Task[] };
  const close = () => new Promise<void>((r) => { connections.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  return { hub, adapters, connections, tool, state, close };
}

test("a routine's run in which a connection was shut to the post is not done, however quietly it is answered", async () => {
  const w = await office();
  try {
    const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
    w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
    const other = w.hub.saveOffice({ name: "Mail", standing: true, goal: "Watch the mail." });
    const post = w.hub.offices.find((o) => o.name === "LINE")!;
    // The connection is there, open to another post: where it was before the routine moved.
    const line = await w.connections.add({ source: "kind:line", name: "line", offices: [other.id] });
    assert.equal(line.name, "line");
    const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
    const runs = async () => (await w.state()).tasks.filter((t) => t.createdBy === "routine").sort((a, b) => a.createdAt - b.createdAt);
    const round = async (h: number, m: number) => { w.hub.runRoutines(new Date(2026, 11, 2, h, m)); await tick(); return w.hub.managerOf(post.id)!; };
    const end = async () => { w.adapters.at(-1)!.finish(); await tick(); };

    // The holder is told what to do when it cannot do the work.
    let holder = await round(9, 0);
    assert.match(w.adapters.at(-1)!.prompts[0], /When you could not do it[\s\S]*not "nothing new": give undone/);
    assert.match(w.adapters.at(-1)!.prompts[0], /answer_user\(text, quiet, summary, tags, needs, undone\)/);

    // It asks for the chat and is refused: the hub notes it on the run, there and then.
    assert.match(await w.tool("use_connection", holder.id, { connection: "line", tool: "get_unread_digest" }), /Refused: no connection "line" is open to your office/);
    assert.deepEqual((await runs())[0].report, { routineId: routine.id, from: "LINE", counted: true, undone: 'The connection "line" is not open to LINE: the user opens it on the Connect page.', refused: { connection: "line" } });
    // It answers as if there were nothing new. The first run not done is told all the same.
    assert.match(await w.tool("answer_user", holder.id, { text: "Nothing new.", quiet: true }), /The user has it/);
    await end();
    let all = await runs();
    assert.equal(all[0].status, "done");
    assert.equal(all[0].quiet, undefined, "not kept among the runs that found nothing: the user is told");
    assert.match(all[0].report!.undone!, /"line"[\s\S]*LINE[\s\S]*Connect page/, "/api/state says why, with the connection's name");
    assert.deepEqual(all[0].report!.refused, { connection: "line" });

    // The next run, the same: it may stay quiet now, and is still not a run that found nothing new.
    holder = await round(9, 30);
    assert.match(await w.tool("connections", holder.id), /No connection is open to your office/);
    assert.deepEqual((await runs())[1].report!.refused, {}, "nothing is open to it: no name yet");
    await w.tool("use_connection", holder.id, { connection: "LINE", tool: "get_unread_digest" });
    assert.deepEqual((await runs())[1].report!.refused, { connection: "line" }, "the one it asked for by name");
    await w.tool("answer_user", holder.id, { text: "Still nothing.", quiet: true, summary: "Nothing new" });
    await end();
    all = await runs();
    assert.equal(all[1].quiet, true);
    assert.match(all[1].report!.undone!, /The connection "line" is not open to LINE/);

    // The user opens it to the post: a run that reads and finds nothing is as it always was.
    w.connections.update(line.id, { offices: [other.id, post.id] });
    holder = await round(10, 0);
    assert.match(await w.tool("connections", holder.id), /# line \(Chat\)/);
    assert.equal(await w.tool("use_connection", holder.id, { connection: "line", tool: "get_unread_digest" }), untrusted("nothing unread"));
    await w.tool("answer_user", holder.id, { text: "Nothing new.", quiet: true, needs: "Look anyway." });
    await end();
    all = await runs();
    assert.equal(all[2].quiet, true);
    assert.deepEqual(all[2].report, { routineId: routine.id, from: "LINE", counted: true, read: { line: 1 } }, "no reason, nothing for the user to do");

    // A name nobody has, beside what is open, is a slip and no reason; so is anything outside a routine.
    holder = await round(10, 30);
    assert.match(await w.tool("use_connection", holder.id, { connection: "lime", tool: "get_unread_digest" }), /Refused/);
    assert.equal((await runs())[3].report!.undone, undefined);
    // What the holder says itself: undone, with what the user has to do. Told, since the run before was done.
    await w.tool("answer_user", holder.id, { text: "The chat did not answer.", quiet: true, undone: " The chat service\n did not answer ", needs: "Sign in to the chat again." });
    await end();
    all = await runs();
    assert.equal(all[3].quiet, undefined);
    assert.deepEqual(all[3].report, { routineId: routine.id, from: "LINE", counted: true, needs: "Sign in to the chat again.", undone: "The chat service did not answer" });
    // Quiet the next time, and what the user has to do stays with it.
    holder = await round(11, 0);
    await w.tool("answer_user", holder.id, { text: "Still not.", quiet: true, undone: "The chat service did not answer", needs: "Sign in to the chat again." });
    await end();
    all = await runs();
    assert.equal(all[4].quiet, true);
    assert.equal(all[4].report!.needs, "Sign in to the chat again.");
  } finally { await w.close(); }
});

test("shut: a connection that is there and not open to the office, or nothing open at all; a wrong name beside open ones is neither", async () => {
  const w = await office();
  try {
    assert.equal(w.connections.shut("post1"), "", "nothing at all");
    assert.equal(w.connections.shut("post1", "line"), "");
    const line = await w.connections.add({ source: "kind:line", name: "line", offices: ["post2"] });
    assert.equal(w.connections.shut("post1", "Line"), "line");
    assert.equal(w.connections.shut("post1"), "");
    assert.equal(w.connections.shut("post2", "line"), undefined);
    assert.equal(w.connections.shut("post2"), undefined);
    assert.equal(w.connections.shut("post2", "mail"), undefined, "a slip of the asker's");
    // Open to the office, but with no tools checked: shut must agree with for() and name the connection.
    w.connections.update(line.id, { tools: [] });
    assert.equal(w.connections.shut("post2", "line"), "line");
    assert.equal(w.connections.shut("post2"), "");
    w.connections.update(line.id, { tools: ["get_unread_digest"], everyone: true });
    assert.equal(w.connections.shut("post1", "line"), undefined);
    // Outside a routine's run nothing is noted.
    const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
    w.hub.refused(desk.id, "line");
    w.hub.refused("nobody", "line");
    assert.deepEqual((await w.state()).tasks.filter((t) => t.report?.undone), []);
  } finally { await w.close(); }
});

test("connection open to a post with empty tools: use_connection is refused, task gets refused, and routine gets shut", async () => {
  const w = await office();
  try {
    const post = w.hub.saveOffice({ name: "LINE", standing: true, goal: "Watch the chat for me." });
    const line = await w.connections.add({ source: "kind:line", name: "line", offices: [post.id] });
    w.connections.update(line.id, { tools: [] });
    const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "Check LINE", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));

    w.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    await tick();
    const holder = w.hub.managerOf(post.id)!;
    assert.match(await w.tool("use_connection", holder.id, { connection: "line", tool: "get_unread_digest" }), /Refused: the user has not opened "get_unread_digest"/);
    await w.tool("answer_user", holder.id, { text: "Nothing new.", quiet: true });
    w.adapters.at(-1)!.finish();
    await tick();

    const run0 = (await w.state()).tasks.find((t) => t.createdBy === "routine")!;
    assert.equal(run0.quiet, undefined, "first refused run is not hidden as quiet");
    assert.deepEqual(run0.report?.refused, { connection: "line", noTools: true });
    assert.match(run0.report?.undone ?? "", /"line" is open to LINE, but has no tools open/);
    const rView = w.hub.routines.find((r) => r.id === routine.id)!;
    assert.equal(rView.shut?.connection, "line");
    assert.equal(rView.shut?.noTools, true);
    assert.ok((rView.shut?.at ?? 0) > 0);

    // Opening a tool clears shut on the routine immediately.
    w.connections.update(line.id, { tools: ["get_unread_digest"] });
    assert.equal(w.hub.routines.find((r) => r.id === routine.id)!.shut, undefined);
  } finally { await w.close(); }
});

test("use_connection returning isError or throwing marks the routine run undone with first 200 chars even when answered quietly", async () => {
  const longErr = "LINE session revoked: " + "x".repeat(260);
  const wErr = await office("isError", longErr);
  try {
    const post = wErr.hub.saveOffice({ name: "LINE", standing: true, goal: "Watch the chat for me." });
    await wErr.connections.add({ source: "kind:line", name: "line", offices: [post.id] });
    wErr.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "Check LINE", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));

    const round = async (h: number, m: number) => {
      wErr.hub.runRoutines(new Date(2026, 11, 2, h, m));
      await tick();
      const holder = wErr.hub.managerOf(post.id)!;
      const out = await wErr.tool("use_connection", holder.id, { connection: "line", tool: "get_unread_digest" });
      await wErr.tool("answer_user", holder.id, { text: "沒有新訊息。", quiet: true });
      wErr.adapters.at(-1)!.finish();
      await tick();
      return out;
    };

    const out1 = await round(9, 0);
    assert.match(out1, /line reported an error: LINE session revoked/);
    await round(9, 30);

    const runs = (await wErr.state()).tasks.filter((t) => t.createdBy === "routine").sort((a, b) => a.createdAt - b.createdAt);
    const expectedUndone = `line: ${longErr.slice(0, 200)}`;
    assert.equal(runs[0].report?.undone, expectedUndone);
    assert.equal(runs[0].quiet, undefined, "first tool error is surfaced to the user");
    assert.equal(runs[1].report?.undone, expectedUndone);
    assert.equal(runs[1].quiet, true, "repeat error stays quiet but keeps undone");

    // On the page, neither run counts as "nothing new": the routine's line says the error and what to do, and the run's card shows the reason.
    const routine = { id: runs[0].report!.routineId, name: "LINE", enabled: true, last: { kind: "conn_error", at: at(2), todayQuiet: 0, todayUndone: 2, officeLabel: "LINE", undone: expectedUndone, connError: "line", taskId: runs[1].id } };
    const rendered = card([
      { ...runs[0], updatedAt: at(1) },
      { ...runs[1], updatedAt: at(2) },
    ], "zh-TW", [routine]);
    const notice = all(rendered).filter((n) => String(n.attrs.class) === "undone");
    assert.equal(notice.length, 1, "one red box for the one trouble");
    assert.match(text(rendered), /連線出錯/);
    assert.match(text(rendered), /今天沒做成 2 次/);
    assert.match(text(notice[0]), /LINE session revoked/);
    assert.match(text(notice[0]), /到「連接」頁在本機重新測試或重新登入 line。/);
    assert.doesNotMatch(text(rendered), /沒有新消息|nothing new/);
    const repCards = reps(rendered);
    assert.equal(repCards.length, 1);
    const whyBox = all(repCards[0]).find((n) => String(n.attrs.class) === "why")!;
    assert.ok(whyBox, "the run card shows the undone reason beside the run");
    assert.equal(text(whyBox), expectedUndone);
  } finally { await wErr.close(); }

  // Also when tools/call rejects / throws a JSON-RPC error.
  const wThrow = await office("throw", "transport closed unexpectedly");
  try {
    const post = wThrow.hub.saveOffice({ name: "LINE", standing: true, goal: "Watch the chat for me." });
    await wThrow.connections.add({ source: "kind:line", name: "line", offices: [post.id] });
    wThrow.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "Check LINE", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
    wThrow.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    await tick();
    const holder = wThrow.hub.managerOf(post.id)!;
    assert.match(await wThrow.tool("use_connection", holder.id, { connection: "line", tool: "get_unread_digest" }), /line could not be used: .*transport closed unexpectedly/);
    await wThrow.tool("answer_user", holder.id, { text: "Nothing new.", quiet: true });
    wThrow.adapters.at(-1)!.finish();
    await tick();
    const run0 = (await wThrow.state()).tasks.find((t) => t.createdBy === "routine")!;
    assert.match(run0.report?.undone ?? "", /^line: .*transport closed unexpectedly/);
    assert.equal(run0.quiet, undefined);
  } finally { await wThrow.close(); }
});

// ---- the page: there is no browser here, so what it is made of is run with a stand-in for `h`.
const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>+*]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, unknown>; kids: (Node | string)[] };
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];

/** The Reports card of a post, from its routine's runs of today and its routines (with what the hub says of their last run), in the language asked for. */
function card(tasks: object[], lang = "en", routines: object[] = [{ id: "r1", name: "LINE" }]): Node {
  I18N.lang = lang;
  const tr = (s: string) => I18N.tr(s);
  // As the page's `h`: text is put in the language in use on its way to the screen.
  const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => ({ tag, attrs: attrs ?? {}, kids: (kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[]).map((k) => (typeof k === "string" ? tr(k) : k)) });
  const D = { routines, office: { offices: [{ id: "p1", name: "LINE" }] }, readBefore: 0 };
  const consts = ["const routineOf = ", "const gist = ", "const ended = ", "const handDone = ", "const skippedNow = "].map((c) => page.split("\n").find((l) => l.startsWith(c)) ?? "").join("\n");
  const fns = ["ending", "spentText", "skippedNote", "whyUndone", "lastSaid", "saidWhy", "lastHead", "lately", "routinesLately", "openReport", "reports"].map(fn).join("\n");
  const made = new Function("D", "h", "tr", "pill", "clock", "found", "unreadReports", "readIds", "shownTasks", "markRead", "answerOf", "paint",
    `let reportsShown = 10, painted = null;\nconst label = (id) => id;\nconst here = () => true;\n${consts}\n${fns}; return reports();`)(
    D, h, tr, (t: string, kind: string) => h("span", { class: "pill " + (kind || "") }, t), () => "19:00", () => tasks, () => [], new Set(), new Map(), () => {}, () => h("div", null, "…"), () => {}) as Node;
  I18N.lang = "en";
  return made;
}
/** The report cards in it (the routines lately are details too). */
const reps = (n: Node) => all(n).filter((x) => x.tag === "details" && String(x.attrs.class).startsWith("rep"));
const at = (hour: number, min = 0) => { const d = new Date(); d.setHours(hour, min, 0, 0); return d.getTime(); };
const run = (hour: number, more: object) => ({ id: "t" + hour, status: "done", createdBy: "routine", officeId: "p1", updatedAt: at(hour), summary: "x", ...more });
const shut = { routineId: "r1", from: "LINE", undone: 'The connection "line" is not open to LINE: the user opens it on the Connect page.', refused: { connection: "line" } };
const routine = (last: object) => ({ id: "r1", name: "LINE", enabled: true, office: "LINE", last: { todayQuiet: 0, todayUndone: 0, officeLabel: "助理 · LINE", at: at(3), ...last } });

test("the page: a routine not done says it once, on its line among the routines lately, with the post's full name and what to do", () => {
  const tasks = [run(0, { quiet: true, report: { routineId: "r1", from: "LINE" } }), run(1, { report: shut }), run(2, { quiet: true, report: shut }), run(3, { quiet: true, report: shut })];
  const r = routine({ kind: "refused", refused: { connection: "line" }, todayQuiet: 1, todayUndone: 3, taskId: "t3" });
  const made = card(tasks, "en", [r]);
  const notice = all(made).filter((n) => String(n.attrs.class) === "undone");
  assert.equal(notice.length, 1, "no second red box above the reports");
  assert.equal(text(notice[0]), "The connection line is not open to 助理 · LINE.For you to do: Tick it for 助理 · LINE on the Connect page; that can be done once signed in on this computer or the local network. Open the Connect page");
  assert.equal(all(notice[0]).find((n) => n.tag === "a")!.attrs.href, "/connect");
  assert.match(text(made), /Could not read line/);
  assert.match(text(made), /3 not done today/);
  assert.doesNotMatch(text(made), /nothing new \d+ times/, "the gray line at the bottom is gone");
  // The run that was told has its card, marked.
  const cards = reps(made);
  assert.equal(cards.length, 1);
  assert.match(text(cards[0]), /not done/);

  // In Chinese, whole.
  const zh = text(all(card(tasks, "zh-TW", [r])).find((n) => String(n.attrs.class) === "undone")!);
  assert.equal(zh, "line 連線沒有開給「助理 · LINE」。要你處理：到「連接」頁把它勾給「助理 · LINE」，在本機或區網登入後才能勾。 開啟「連接」頁");

  // Connection open to the post, but with zero tools opened: its own reason and what to do, in both languages.
  const nt = routine({ kind: "refused", refused: { connection: "line", noTools: true }, todayUndone: 1 });
  const noToolsReport = { routineId: "r1", from: "LINE", undone: 'The connection "line" is open to LINE, but has no tools open: the user opens its reading tools on the Connect page.', refused: { connection: "line", noTools: true } };
  const ntEn = card([run(1, { report: noToolsReport })], "en", [nt]);
  assert.equal(text(all(ntEn).find((n) => String(n.attrs.class) === "undone")!), "The connection line is open to 助理 · LINE, but has no tools open.For you to do: Open the reading tools for line on the Connect page. Open the Connect page");
  assert.equal(text(all(ntEn).find((n) => String(n.attrs.class) === "why")!), "The connection line is open to LINE, but has no tools open.", "the card says it as it was then");
  const ntZh = card([run(1, { report: noToolsReport })], "zh-TW", [nt]);
  assert.equal(text(all(ntZh).find((n) => String(n.attrs.class) === "undone")!), "line 連線已經開給「助理 · LINE」，但一個工具都沒有開。要你處理：到「連接」頁打開 line 要用的讀取工具。 開啟「連接」頁");
  assert.equal(text(all(ntZh).find((n) => String(n.attrs.class) === "why")!), "line 連線已經開給「LINE」，但一個工具都沒有開。");
});

test("the page: once a run does its work the red box is gone, and runs that read and found nothing are said on the routine's line", () => {
  const mended = card([run(1, { quiet: true, report: shut }), run(2, { quiet: true, report: { routineId: "r1", read: { line: 1 }, summary: "沒有新的事" } })], "en", [routine({ kind: "quiet", read: { line: 1 }, todayQuiet: 1, todayUndone: 1 })]);
  assert.equal(all(mended).filter((n) => String(n.attrs.class) === "undone").length, 0);
  assert.match(text(mended), /Looked at line, nothing for you/);
  assert.match(text(mended), /1 quiet today/);
  // Nothing to read: the routines lately, then that there is nothing to read; no gray line at the bottom.
  const quiet = [run(1, { quiet: true, report: { routineId: "r1" } }), run(2, { quiet: true, report: { routineId: "r1" } })];
  const plain = card(quiet, "en", [routine({ kind: "quiet", todayQuiet: 2 })]);
  assert.equal(all(plain).filter((n) => String(n.attrs.class) === "undone").length, 0);
  assert.deepEqual(plain.kids.map((k) => (typeof k === "string" ? "" : String(k.attrs.class ?? k.tag))), ["row", "lately", "muted"]);
  assert.equal(text(plain.kids.at(-1)!), "Nothing to read yet.");
  // A routine that is off is not among them; with no runs and none on, there is no card at all.
  assert.equal(card([], "en", [{ ...routine({ kind: "none" }), enabled: false }]), null);
});

test("the page's rules: the notice breaks its lines and its head wraps, so nothing runs past a narrow screen", () => {
  assert.match(rule(".undone"), /min-width: 0/);
  assert.match(rule(".undone"), /overflow-wrap: anywhere/);
  assert.match(rule(".rep .why"), /min-width: 0/);
  assert.match(rule(".rep .why"), /overflow-wrap: anywhere/);
  assert.match(rule(".undone .head"), /display: flex;[^}]*flex-wrap: wrap/);
  assert.match(rule(".undone .head > span"), /min-width: 0/);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("line: tool error"), "line：工具發生錯誤");
  I18N.lang = "en";
  assert.equal(I18N.tr("line: tool error"), "line: tool error");
});
