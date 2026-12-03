// A routine the user runs by hand ("Run now") is answered among the reports like one run by the
// clock, even when the answer is quiet or the run could not be done; runs by the clock keep
// their quiet rules as they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** A stand-in LINE service: one tool that reads. */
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
  const data = tmp("atrium-manual-"), script = service(), root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const adapters: Fake[] = [];
  const kinds: Kind[] = [{ id: "line", label: "line", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const hub = new Hub({ store, uploads, reach: (id) => connections.for(id).map((c) => c.name), projectsRoot: root, postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const post = async (path: string, body: object) => await (await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as any;
  const close = () => new Promise<void>((r) => { connections.close(); server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  return { hub, adapters, connections, post, close };
}

/** A post with a LINE routine, and the connection opened to it or not. */
async function linePost(w: Awaited<ReturnType<typeof office>>, open: boolean) {
  const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
  const post = w.hub.offices.find((o) => o.name === "LINE")!;
  await w.connections.add({ source: "kind:line", name: "line", offices: open ? [post.id] : ["elsewhere"] });
  const routine = w.hub.saveRoutine({ at: "every 30m 09:00-22:00", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(2026, 11, 2, 8, 0));
  const runs = () => w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id).sort((a, b) => a.createdAt - b.createdAt);
  /** One run: by the clock at h:m, or by hand (`byHand`); the holder reads LINE and answers quietly. */
  const run = async (h: number, m: number, byHand = false) => {
    w.hub.runRoutines(new Date(2026, 11, 2, h, m), byHand ? routine.id : undefined);
    await tick();
    const holder = w.hub.managerOf(post.id)!;
    await w.post("/api/office/use_connection", { agentId: holder.id, args: { connection: "line", tool: "get_unread_digest" } });
    w.hub.answerUser(holder.id, "LINE 沒有新的需要你處理的事。", true, { summary: "沒有新的事" });
    w.adapters.at(-1)!.finish();
    await tick();
    return runs().at(-1)!;
  };
  return { post, routine, runs, run };
}

test("run by hand and answered quietly: shown among the reports, said to be done, asking nothing", async () => {
  const w = await office();
  try {
    const l = await linePost(w, true);
    const t = await l.run(9, 7, true);
    assert.equal(t.status, "done");
    assert.equal(t.quiet, undefined, "not kept quiet: the user pressed the button");
    assert.equal(t.report!.manual, true);
    assert.equal(t.report!.quietly, true);
    assert.equal(t.report!.needs, undefined);
    assert.equal(t.report!.undone, undefined);
    assert.equal(t.summary, "LINE 沒有新的需要你處理的事。");
  } finally { await w.close(); }
});

test("run by the clock and answered quietly: kept quiet as before, also after a run by hand", async () => {
  const w = await office();
  try {
    const l = await linePost(w, true);
    const first = await l.run(9, 0);
    assert.equal(first.quiet, true);
    assert.equal(first.report!.manual, undefined);
    assert.equal(first.report!.quietly, undefined);
    await l.run(9, 10, true);
    const later = await l.run(9, 30);
    assert.equal(later.quiet, true, "the clock's quiet rule is unchanged");
    assert.equal(later.report!.manual, undefined);
  } finally { await w.close(); }
});

test("run by hand while LINE is shut to the post: shown with why, even when the runs before were not done either", async () => {
  const w = await office();
  try {
    const l = await linePost(w, false);
    const a = await l.run(9, 0), b = await l.run(9, 30);
    assert.match(a.report!.undone!, /No connection is open to LINE|not open to LINE/);
    assert.equal(a.quiet, undefined, "the first run not done is told");
    assert.equal(b.quiet, true, "by the clock, a run not done after one not done may stay quiet (unchanged)");
    const c = await l.run(9, 40, true);
    assert.equal(c.quiet, undefined, "run by hand: told, with why");
    assert.equal(c.report!.manual, true);
    assert.match(c.report!.undone!, /LINE/);
  } finally { await w.close(); }
});

test("run by hand when it cannot even be given: a failed run among the reports, with why", async () => {
  const w = await office();
  try {
    // An office that is no team and no post, with nobody to manage it: by the clock it waits; by hand it says so.
    const room = w.hub.saveOffice({ name: "Assistant", projects: ["shop"] });
    const routine = w.hub.saveRoutine({ at: "09:00", text: "Read the mail.", office: "Assistant", name: "Mail" }, new Date(2026, 11, 2, 8, 0));
    const runs = () => w.hub.snapshot().tasks.filter((t) => t.report?.routineId === routine.id);
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 0));
    assert.equal(runs().length, 0, "by the clock: nothing, as before");
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 5), routine.id);
    const [t] = runs();
    assert.equal(t.status, "failed");
    assert.equal(t.createdBy, "routine");
    assert.equal(t.officeId, room.id);
    assert.equal(t.assigneeRole, "manager", "listed with the office's reports");
    assert.equal(t.report!.manual, true);
    assert.match(t.report!.undone!, /Assistant has no manager/);
    assert.deepEqual(t.report!.notGiven, { kind: "no-manager", office: "Assistant" }, "why, for the page to say in its language");
    assert.equal(t.summary, undefined, "no second copy of the reason");
    // Its manager there but offline: the same, naming them.
    const boss = await w.hub.hire({ platform: "claude", role: "manager", office: room.id });
    w.adapters.at(-1)!.events.emit({ type: "status", status: "offline" });
    await tick();
    w.hub.runRoutines(new Date(2026, 11, 2, 9, 10), routine.id);
    const last = runs().sort((a, b) => a.createdAt - b.createdAt).at(-1)!;
    assert.equal(last.status, "failed");
    assert.equal(last.assigneeId, boss.id);
    assert.match(last.report!.undone!, /is offline/);
    assert.deepEqual(last.report!.notGiven, { kind: "away", office: "Assistant", who: boss.name, status: "offline" });
  } finally { await w.close(); }
});

// ---- the page: there is no browser here, so the Reports card is run with a stand-in for `h` (as in undone.test.ts).
const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, unknown>; kids: (Node | string)[] };
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];
function reports(tasks: object[], lang = "en"): Node {
  I18N.lang = lang;
  const tr = (s: string) => I18N.tr(s);
  const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => ({ tag, attrs: attrs ?? {}, kids: (kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[]).map((k) => (typeof k === "string" ? tr(k) : k)) });
  const D = { routines: [{ id: "r1", name: "LINE" }], office: { offices: [{ id: "p1", name: "LINE" }] }, readBefore: 0 };
  const consts = ["const routineOf = ", "const gist = ", "const ended = ", "const handDone = "].map((c) => page.split("\n").find((l) => l.startsWith(c)) ?? "").join("\n");
  const made = new Function("D", "h", "tr", "pill", "clock", "found", "unreadReports", "readIds", "shownTasks", "markRead", "answerOf", "paint",
    `let reportsShown = 10, painted = null;\nconst label = (id) => id;\n${consts}\n${fn("ending")}\n${fn("spentText")}\n${fn("skippedNote")}\n${fn("whyUndone")}\n${fn("undoneRuns")}\n${fn("reports")}; return reports();`)(
    D, h, tr, (t: string, kind: string) => h("span", { class: "pill " + (kind || "") }, t), () => "19:00", () => tasks, () => [], new Set(), new Map(), () => {}, () => h("div", null, "…"), () => {}) as Node;
  I18N.lang = "en";
  return made;
}
const cards = (n: Node) => all(n).filter((x) => x.tag === "details");
const run = (id: string, more: object) => ({ id, status: "done", createdBy: "routine", officeId: "p1", updatedAt: Date.now(), summary: "LINE 沒有新的需要你處理的事。", ...more });

test("the page: a quiet run by hand has its card, marked and said to be done; a quiet run by the clock still has none", () => {
  const byHand = run("a", { report: { routineId: "r1", from: "LINE", manual: true, quietly: true, summary: "沒有新的事" } });
  const byClock = run("b", { quiet: true, report: { routineId: "r1", from: "LINE", summary: "沒有新的事" } });
  const en = reports([byHand, byClock]);
  assert.equal(cards(en).length, 1, "only the run by hand");
  assert.match(text(cards(en)[0]), /run by hand/);
  assert.match(text(cards(en)[0]), /This run by hand is done: 沒有新的事/, "an English colon in English");
  assert.doesNotMatch(text(cards(en)[0]), /done：/);
  assert.match(text(en), /LINE: nothing new 1 times today/, "the clock's quiet run is counted as before");
  const zh = text(cards(reports([byHand], "zh-TW"))[0]);
  assert.match(zh, /手動執行/);
  assert.match(zh, /這次手動執行已完成：沒有新的事/);
});

test("the page: a run by hand that failed or was not done shows why, and is not called done", () => {
  const notGiven = run("c", { status: "failed", summary: undefined, report: { routineId: "r1", manual: true, undone: "Assistant has no manager to give it to: hire one first.", notGiven: { kind: "no-manager", office: "Assistant" } } });
  const shut = run("d", { report: { routineId: "r1", manual: true, undone: 'The connection "line" is not open to LINE.', refused: { connection: "line" } } });
  for (const t of [notGiven, shut]) {
    const c = cards(reports([t]))[0];
    assert.ok(c, "it has a card");
    assert.match(text(c), /run by hand/);
    assert.match(text(c), /not done/);
    assert.doesNotMatch(text(c), /This run by hand is done/);
  }
  assert.match(text(cards(reports([notGiven]))[0]), /failed[\s\S]*Assistant has no manager to give the routine to\./);
  assert.match(text(cards(reports([shut]))[0]), /The connection line is not open to LINE\./);
});

test("the page: a run by hand not given to anyone says why once, in Chinese on a Chinese page, with what to do", () => {
  const not = (id: string, notGiven: object) => run(id, { status: "failed", summary: undefined, report: { routineId: "r1", manual: true, undone: "(the hub's English words)", notGiven } });
  const cases: [object, string, string][] = [
    [{ kind: "no-manager", office: "助理" }, "「助理」沒有主管，排程交不出去。", "先替「助理」雇一位主管，再手動執行一次。"],
    [{ kind: "away", office: "LINE", who: "Jun", status: "offline" }, "Jun 目前離線，排程沒有交給它。", "等 Jun 恢復，或讓它離開、改雇別人，再手動執行一次。"],
    [{ kind: "away", office: "LINE", who: "Jun", status: "error" }, "Jun 出錯了，排程沒有交給它。", "等 Jun 恢復，或讓它離開、改雇別人，再手動執行一次。"],
    [{ kind: "nobody", office: "LINE", detail: "Claude Code: not signed in" }, "沒辦法替「LINE」雇到人。", "到設定確認有平台可以當主管、而且已經登入，再手動執行一次。"],
    [{ kind: "staffing", office: "LINE" }, "「LINE」正在補人。", "稍等一下再手動執行一次。"],
  ];
  for (const [notGiven, why, todo] of cases) {
    const page = reports([not("x", notGiven)], "zh-TW"), card = cards(page)[0];
    const summary = all(card).find((n) => n.tag === "summary")!;
    const head = text(all(summary).find((n) => n.attrs.class === "sum")!);
    assert.equal(head, "手動執行沒有交出去", "a short heading, not the reason again");
    assert.equal(text(all(summary).find((n) => n.attrs.class === "why")!), why);
    assert.equal(text(summary).split(why).length - 1, 1, `the reason once on the card: ${why}`);
    assert.equal(text(all(summary).find((n) => String(n.attrs.class).startsWith("needs"))!), "要你處理：" + todo);
    assert.doesNotMatch(text(summary), /has no manager|is offline|is in error|Nobody could|being staffed|hub's English|For you to do|not given|run by hand/, "no English left");
    // The notice of runs not done above the cards says the same, in Chinese.
    const notice = all(page).find((n) => n.attrs.class === "undone")!;
    assert.match(text(notice), new RegExp(why.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(text(notice), new RegExp("要你處理：" + todo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  // What hiring said, kept in its own words, is in the card's body; the others say nothing ran.
  const nobody = cards(reports([not("n", { kind: "nobody", office: "LINE", detail: "Claude Code: not signed in" })], "zh-TW"))[0];
  assert.equal(text(all(nobody).find((n) => n.attrs.class === "body")!), "Claude Code: not signed in");
  assert.equal(text(all(cards(reports([not("m", { kind: "no-manager", office: "助理" })], "zh-TW"))[0]).find((n) => n.attrs.class === "body")!), "沒有交給任何人，所以什麼都沒跑。");
  // In English: English words, half-width colons.
  const en = text(cards(reports([not("e", { kind: "no-manager", office: "Assistant" })]))[0]);
  assert.match(en, /The run by hand was not given to anyone[\s\S]*Assistant has no manager to give the routine to\.For you to do: Hire a manager for Assistant, then run it again\./);
  assert.doesNotMatch(en, /：/);
});
