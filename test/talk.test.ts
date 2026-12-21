// What people say: the hub keeps it and marks what is meant for the user, the agy adapter
// hands over whole messages instead of chunks, and the browser's model counts what is unopened.
// And a colleague's whole conversation, read from Claude Code's own record of it (src/hub/talk.ts): below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reportsOf } from "../src/hub/reports.ts";
import { Hub, type HubEvent } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { ITEMS_MAX, KEEP, PART_MAX, TEXT_MAX, Talks, fromOffice, redact, type Item, type Whose } from "../src/hub/talk.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Decision, Platform, Said, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer(_: string, __: Decision) {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  says(text: string) { this.events.emit({ type: "text", text }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

function makeHub(store = new Store(":memory:")) {
  const adapters: FakeAdapter[] = [];
  const events: HubEvent[] = [];
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; } });
  hub.on((e) => events.push(e));
  return { hub, adapters, events };
}
const said = (hub: Hub): Said[] => hub.snapshot().said;

test("what the manager says is kept, for the user, with the task it was about", async () => {
  const { hub, adapters, events } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const task = hub.instruct("ship the release notes");
  adapters[0].says("  On it.\n");
  adapters[0].says("   ");
  assert.deepEqual(said(hub).map((s) => [s.employeeId, s.text, s.toUser, s.taskId, s.fromUser]), [[m.id, "On it.", true, task.id, undefined]]);
  assert.deepEqual(events.filter((e) => e.type === "said").map((e: any) => e.said), said(hub));
});

test("a worker's words are for the user only when the user is who it is working for", async () => {
  const { hub, adapters } = makeHub();
  const m = await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const w = await hub.hire({ platform: "agy", cwd: "/tmp", name: "Wen" });
  const [, worker] = adapters;

  hub.assignTask(m.id, "Wen", "fix the build", "It is red.");
  worker.says("Fixed for the manager.");
  worker.finish();
  hub.assign({ assigneeId: w.id, title: "rename the flag", body: "" });
  worker.says("Renamed for you.");
  worker.finish();
  hub.assignTask(m.id, "Wen", "another", "");
  worker.says("Back to the manager.");
  assert.deepEqual(said(hub).filter((s) => s.employeeId === w.id).map((s) => [s.text, s.toUser]), [["Fixed for the manager.", false], ["Renamed for you.", true], ["Back to the manager.", false]]);
});

test("what the user says to someone is kept as the user's, and the answer is for the user", async () => {
  const { hub, adapters } = makeHub();
  const w = await hub.hire({ platform: "claude", cwd: "/tmp" });
  await hub.say(w.id, " how is it going? ");
  adapters[0].says("Half way.");
  adapters[0].finish();

  hub.askManager(w.id, "Which database?");
  await hub.reply(hub.snapshot().questions[0].id, "SQLite");
  assert.match(adapters[0].prompts.at(-1)!, /Which database\?[\s\S]*SQLite/);
  // the record shows what was typed, not the wrapper the agent was sent
  assert.deepEqual(said(hub).map((s) => [s.text, Boolean(s.fromUser), s.toUser]), [["how is it going?", true, false], ["Half way.", false, true], ["SQLite", true, false]]);
});

test("times only go up, long words are cut, and the oldest are dropped", async () => {
  const { hub, adapters } = makeHub();
  await hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  for (let i = 0; i < 310; i++) adapters[0].says(`line ${i}`);
  const all = said(hub);
  assert.equal(all.length, 300);
  assert.equal(all[0].text, "line 10");
  assert.ok(all.every((s, i) => i === 0 || s.at > all[i - 1].at), "each one later than the one before, even within a millisecond");

  adapters[0].says("x".repeat(25_000));
  const long = said(hub).at(-1)!.text;
  assert.ok(long.length < 20_100);
  assert.match(long, /cut here; 5000 more characters\)$/);
});

test("words outlive a restart; a worker's go when it leaves, what a lead reported stays with who it was", async () => {
  const store = new Store(join(tmp(), "office.sqlite"));
  const first = makeHub(store);
  const m = await first.hub.hire({ platform: "codex", cwd: "/tmp", role: "manager" });
  const w = await first.hub.hire({ platform: "agy", cwd: "/tmp" });
  first.adapters[0].says("From the manager.");
  await first.hub.say(w.id, "hello");
  first.adapters[1].says("Hello back.");

  const second = makeHub(store);
  await second.hub.restore();
  assert.deepEqual(said(second.hub).map((s) => s.text), ["From the manager.", "hello", "Hello back."]);
  await second.hub.fire(w.id);
  assert.deepEqual(said(second.hub).map((s) => s.employeeId), [m.id]);
  assert.deepEqual(store.listSaid().map((s) => s.employeeId), [m.id]);

  await second.hub.say(m.id, "thanks");
  await second.hub.fire(m.id);
  const left = store.listSaid();
  assert.deepEqual(left.map((s) => [s.text, s.by?.name, s.by?.role]), [["From the manager.", m.name, "manager"]], "the user's own words to them go");
  assert.deepEqual(said(second.hub), left);
  assert.deepEqual(reportsOf({ ...second.hub.snapshot(), read: [], readBefore: 0 }, { words: true }).reports.map((r) => [r.text, r.name]), [["From the manager.", m.name]]);
});

test("the store keeps only the newest rows", () => {
  const store = new Store(":memory:");
  for (let i = 1; i <= 5; i++) store.saveSaid({ employeeId: "a", text: `t${i}`, at: i, toUser: true }, 3);
  assert.deepEqual(store.listSaid().map((s) => s.text), ["t3", "t4", "t5"]);
  store.forgetSaid("a");
  assert.deepEqual(store.listSaid(), []);
});

// ---- a colleague's conversation read from Claude Code's record of it (src/hub/talk.ts) ----
// What is given and what never is, only what is new at a second reading, a record that is broken or
// huge, keys taken out, and which file may be read at all. The records are made up (test/fixtures/talk):
// none is a real one.
const FIX = join(import.meta.dirname, "fixtures", "talk");
const SID = "aaaaaaaa-1111-4222-8333-444444444444", CWD = "/work/shop";
const T0 = 1_800_000_000_000;
/** A home folder of its own, with `fixture` as the record of SID where Claude Code would keep it for CWD. */
function home(fixture?: string) {
  const root = tmp("atrium-talk-"), dir = join(root, ".claude", "projects", "-work-shop"), path = join(dir, `${SID}.jsonl`);
  mkdirSync(dir, { recursive: true });
  if (fixture) copyFileSync(join(FIX, fixture), path);
  return { root, dir, path, talks: new Talks({ home: root }), who: { id: "e1", platform: "claude", session: SID, cwd: CWD } as Whose };
}
let n = 0;
const line = (type: "user" | "assistant", content: unknown, uuid: string, more: object = {}) =>
  `${JSON.stringify({ parentUuid: null, isSidechain: false, type, message: { role: type, content }, uuid, timestamp: new Date(T0 + ++n * 1000).toISOString(), sessionId: SID, ...more })}\n`;

test("a made-up record: each item, field for field", async () => {
  const { talks, who, path } = home("conversation.jsonl");
  const t = await talks.read(who);
  const at = (k: number) => T0 + k * 10_000;
  const note = (text: string) => text.length;
  const worker = `You are Sora, an engineer in the Atrium office, running on Claude Code.\nColleagues:\n- Mio (Claude Code, manager, idle, project /work/shop)\nOffice tools (MCP server "office"): list_colleagues, send_message(to, text), report_done(summary).\nWork in /work/shop.`;
  const tail = `Deleting files: what this task made, you delete as you need.\nWhen finished call report_done with a short summary.\n\nLanguage: the user reads Traditional Chinese.`;
  const lead = `You are Mio, the lead of the team for the project shop in Atrium (the program the user runs their agents with), running on Claude Code in read-only mode.\nRules:\n- one worker per task.`;
  const expected: Item[] = [
    { id: "u-task.0", at: at(1), kind: "office", what: "task", title: "盤點庫存", text: "把倉庫裡的箱子數一遍，寫成清單。\n第二行說明。", noteChars: note(`${worker}\n\n${tail}`) },
    { id: "a-1.1", at: at(2), kind: "said", text: "我先看一下倉庫。" },
    { id: "a-1.2", at: at(2), kind: "tool", name: "Bash", line: "ls -la /work/shop/warehouse", state: "ok", resultChars: 17 },
    { id: "a-2.0", at: at(4), kind: "said", text: "有三箱。" },
    { id: "a-2.1", at: at(4), kind: "tool", name: "Read", line: "/work/shop/warehouse/list.md", state: "error", resultChars: 20 },
    { id: "a-2.2", at: at(4), kind: "tool", name: "mcp__office__send_message", line: "Mio", state: "ok", resultChars: 17 },
    { id: "u-you.0", at: at(6), kind: "you", text: "只要數大箱子就好" },
    { id: "u-answer.0", at: at(7), kind: "office", what: "answer", fromName: "manager", text: `Answer from the manager to your question "小箱子要不要算":\n不用，只算大箱子。`, noteChars: 0 },
    { id: "u-message.0", at: at(8), kind: "office", what: "message", fromName: "Mio", text: "清單放在 docs 資料夾。", noteChars: note(`${worker}\n\n${tail}`) },
    { id: "u-report.0", at: at(9), kind: "office", what: "report", fromName: "Kai", text: `Task "數箱子" ended with status: done.\nSummary: 三箱。`, noteChars: note(lead) },
    { id: "u-meeting.0", at: at(10), kind: "office", what: "meeting", title: "怎麼分工", text: "The manager wants a proposal from you.", noteChars: note(lead) },
    { id: "u-question.0", at: at(11), kind: "office", what: "question", fromName: "Kai", text: "question_id: q1\n\n可以刪舊清單嗎", noteChars: note(lead) },
    { id: "u-other.0", at: at(12), kind: "office", what: "other", title: "Handover", text: "上一位留下的筆記。", noteChars: note(lead) },
    { id: "u-goon.0", at: at(13), kind: "office", what: "continue", text: "The user changed the model you run on, which cut your turn short; this is the same conversation.", noteChars: 0 },
    { id: "u-compact.0", at: at(15), kind: "compact" },
    { id: "a-err.0", at: at(16), kind: "error", text: "API Error: 529 overloaded" },
    { id: "u-image.0", at: at(17), kind: "you", text: "看這張圖\n［圖片］" },
    { id: "a-long.0", at: at(22), kind: "said", text: "長".repeat(TEXT_MAX), textMore: 100 },
  ];
  assert.deepEqual(t.items, expected);
  assert.deepEqual({ source: t.source, why: t.why, reset: t.reset, more: t.more, skipped: t.skipped }, { source: "claude", why: undefined, reset: false, more: false, skipped: 0 });
  assert.equal(t.cursor, `${SID}:${readFileSync(path).length}`, "the conversation and the byte the reading ended at");
  // The parts that are asked for one by one.
  assert.deepEqual(await talks.part(who, "a-1.2", "result"), { text: "box-a\nbox-b\nbox-c" });
  assert.deepEqual(await talks.part(who, "a-2.2", "result"), { text: "Delivered to Mio." }, "the result that is its own, of two in one line");
  assert.deepEqual(await talks.part(who, "u-task.0", "note"), { text: `${worker}\n\n${tail}` });
  assert.deepEqual(await talks.part(who, "u-task.0", "text"), { text: "把倉庫裡的箱子數一遍，寫成清單。\n第二行說明。" });
  assert.deepEqual(await talks.part(who, "a-long.0", "text"), { text: "長".repeat(4100) });
  assert.equal(await talks.part(who, "a-1.1", "result"), undefined, "what it said has no result");
  assert.equal(await talks.part(who, "u-you.0", "note"), undefined);
  assert.equal(await talks.part(who, "nobody.0", "text"), undefined);
});

test("thinking, the copies of what was sent to the model and what is not the conversation: in nothing that is given", async () => {
  const { talks, who } = home("conversation.jsonl");
  const record = readFileSync(join(FIX, "conversation.jsonl"), "utf8");
  const never = [...new Set(record.match(/[A-Z-]+-NEVER-SENT/g))];
  assert.deepEqual(never.sort(), ["ACCOUNT-UUID-NEVER-SENT", "AGENT-NAME-NEVER-SENT", "ATTACHMENT-NEVER-SENT", "BRIDGE-NEVER-SENT", "COPY-OF-RESULT-NEVER-SENT", "COPY-OF-THINKING-NEVER-SENT", "FILE-HISTORY-NEVER-SENT", "IMAGE-BYTES-NEVER-SENT", "META-NEVER-SENT", "NOTIFICATION-NEVER-SENT", "ONLY-THINKING-NEVER-SENT", "ORG-UUID-NEVER-SENT", "PRIVATE-THINKING-NEVER-SENT", "SIDECHAIN-NEVER-SENT", "SUMMARY-OF-EARLIER-NEVER-SENT", "TOOL-USE-RESULT-COPY-NEVER-SENT"], "the record has them all");
  const t = await talks.read(who);
  let out = JSON.stringify(t);
  for (const item of t.items) for (const what of ["text", "note", "result"] as const) out += JSON.stringify(await talks.part(who, item.id, what) ?? "");
  for (const word of never) assert.ok(!out.includes(word), `${word} is given`);
  assert.ok(!/thinking|signature|accountUuid|base64/.test(out));
  assert.ok(out.includes("box-a") && out.includes("You are Sora"), "and what may be asked for is there");
});

test("two lines more: with the cursor only those two; a tool's result changes its item; a record cut short starts over", async () => {
  const { talks, who, path } = home("conversation.jsonl");
  const first = await talks.read(who);
  assert.deepEqual((await talks.read(who, first.cursor)).items, [], "nothing new");
  appendFileSync(path, line("user", "再數一次", "n-1") + line("assistant", [{ type: "text", text: "好。" }, { type: "tool_use", id: "tu-9", name: "Bash", input: { command: "ls" } }], "n-2"));
  const second = await talks.read(who, first.cursor);
  assert.deepEqual(second.items.map((i) => [i.id, i.kind]), [["n-1.0", "you"], ["n-2.0", "said"], ["n-2.1", "tool"]], "the two lines, and nothing from before");
  assert.deepEqual([second.reset, second.more, (second.items[2] as any).state], [false, false, "running"]);
  assert.ok(Number(second.cursor.split(":")[1]) > Number(first.cursor.split(":")[1]));
  // A line that is not whole yet waits; when it is, the tool it answers is given again, changed.
  const result = line("user", [{ type: "tool_result", tool_use_id: "tu-9", content: "a\nb" }], "n-3");
  appendFileSync(path, result.slice(0, 40));
  const half = await talks.read(who, second.cursor);
  assert.deepEqual([half.items, half.cursor, half.skipped], [[], second.cursor, 0], "half a line is not read, nor counted as broken");
  appendFileSync(path, result.slice(40));
  const third = await talks.read(who, second.cursor);
  assert.deepEqual(third.items.map((i: any) => [i.id, i.state, i.resultChars]), [["n-2.1", "ok", 3]]);
  // Without a cursor: all of it, and no reset to speak of.
  const all = await talks.read(who);
  assert.deepEqual([all.reset, all.items.length], [false, first.items.length + 3]);
  // A cursor of another conversation, or one that is no cursor: everything again.
  for (const bad of ["bbbbbbbb-1111-4222-8333-444444444444:10", "nonsense", `${SID}:999999999`]) {
    const again = await talks.read(who, bad);
    assert.deepEqual([again.reset, again.items.length], [true, all.items.length], bad);
  }
  // The record got shorter than what was read of it (written anew): read from its start.
  truncateSync(path, 0);
  writeFileSync(path, line("user", "新的開始", "z-1"));
  const cut = await talks.read(who, third.cursor);
  assert.equal(cut.reset, true);
  assert.deepEqual(cut.items.map((i) => i.id), ["z-1.0"]);
});

test("a broken line and a kind that is not known are counted and left out: the rest is read", async () => {
  const { talks, who } = home("broken.jsonl");
  const t = await talks.read(who);
  assert.equal(t.source, "claude");
  assert.deepEqual(t.items.map((i: any) => [i.id, i.kind, i.text]), [["a-strange.1", "said", "這一句看得懂。"], ["u-last.0", "you", "最後一句是你打的"]]);
  assert.equal(t.skipped, 5, "not JSON, an unknown kind of line, content that is no text, an unknown part of a message, a line with no id");
  // A record that cannot be read at all (a folder in its place) says so, and throws nothing.
  const none = home();
  mkdirSync(none.path);
  assert.deepEqual(await none.talks.read(none.who), { source: "none", why: "no-file", cursor: "", reset: false, more: false, skipped: 0, items: [] });
});

test("a result of 1 MB is not kept: its item has only its length, and it is given by part, cut", async () => {
  const { talks, who, path } = home();
  const big = "結果".repeat(262_144) + "END-OF-BIG"; // 524,298 characters, more than 1.5 MB as bytes
  writeFileSync(path, line("assistant", [{ type: "tool_use", id: "tu-big", name: "Bash", input: { command: "cat big.txt" } }], "b-1")
    + line("user", [{ type: "tool_result", tool_use_id: "tu-big", content: big }], "b-2")
    + line("assistant", [{ type: "text", text: "讀完了。" }], "b-3"));
  assert.ok(Buffer.byteLength(big) > 1_000_000);
  const t = await talks.read(who);
  assert.deepEqual(t.items, [
    { id: "b-1.0", at: T0 + (n - 2) * 1000, kind: "tool", name: "Bash", line: "cat big.txt", state: "ok", resultChars: big.length },
    { id: "b-3.0", at: T0 + n * 1000, kind: "said", text: "讀完了。" },
  ]);
  assert.ok(JSON.stringify(t).length < 1000, "what is given holds none of the result");
  // Nor does what the reader keeps: everything it holds, written out, is small.
  assert.ok(talks.held(who.id) > 100 && talks.held(who.id) < 1000, `${talks.held(who.id)} characters held`);
  const part = (await talks.part(who, "b-1.0", "result"))!;
  assert.deepEqual([part.text.length, part.cut], [PART_MAX, big.length - PART_MAX]);
  assert.ok(part.text.startsWith("結果結果") && !part.text.includes("END-OF-BIG"));
  // Many lines: only the last KEEP are kept and ITEMS_MAX given at once, with `more`.
  const many = home();
  writeFileSync(many.path, Array.from({ length: KEEP + 50 }, (_x, i) => line("user", `第 ${i} 句`, `m-${i}`)).join(""));
  const m = await many.talks.read(many.who);
  assert.deepEqual([m.items.length, m.more, m.items.at(-1)!.id, m.items[0].id], [ITEMS_MAX, true, `m-${KEEP + 49}.0`, `m-${KEEP + 50 - ITEMS_MAX}.0`]);
  assert.equal(await many.talks.part(many.who, "m-0.0", "text"), undefined, "what is no longer kept is not given by part");
});

test("what looks like a key is taken out of everything given; a long path and a commit's id are not", async () => {
  // Made here and not written in a file of the repository: nothing in it has the shape of a key.
  const a = (s: string, k: number) => s.repeat(k);
  const keys: Record<string, string> = {
    openai: `sk-${a("Ab1", 12)}`, anthropic: `sk-ant-api03-${a("Cd2_", 10)}`, github: `ghp_${a("Ef3", 12)}`, pat: `github_pat_${a("Gh4_", 10)}`,
    slack: `xoxb-${a("1234", 3)}-${a("Ij5", 6)}`, aws: `AKIA${a("Q7", 8)}`, google: `AIza${a("Kl6", 12)}`, jwt: `eyJ${a("Mn7", 6)}.${a("Op8", 8)}.${a("Qr9", 8)}`,
    bearer: a("St0", 10), named: a("Uv1x", 6), password: `hunter2-${a("Wx", 4)}`, json: a("Yz3", 6), flag: a("Ab5", 6), pem: a("MIIEvQ", 12),
  };
  const text = [
    `OPENAI ${keys.openai} and ${keys.anthropic}`, `gh ${keys.github} ${keys.pat}`, `slack ${keys.slack} aws ${keys.aws} google ${keys.google}`, `jwt ${keys.jwt}`,
    `Authorization: Bearer ${keys.bearer}`, `API_KEY=${keys.named}`, `db_password: "${keys.password}"`, `{"client_secret": "${keys.json}"}`, `curl --token ${keys.flag} https://example.test`,
    `-----BEGIN RSA PRIVATE KEY-----\n${keys.pem}\n-----END RSA PRIVATE KEY-----`,
  ].join("\n");
  const plain = [
    "/Users/someone/Projects/atrium/data/worktrees/theo-c3004170/src/hub/a-very-long-file-name-for-a-module.ts",
    "commit 2b67a70c1e5d4f3a9b8c7d6e5f4a3b2c1d0e9f8a", "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "aaaaaaaa-1111-4222-8333-444444444444", "the token is read from process.env.GITHUB_TOKEN", "TOKEN=$GITHUB_TOKEN", "secret_file: ./config/secret.json", "https://example.test/a/b/c?page=2&sort=token",
    "node --test test/keys.test.ts test/loop.test.ts", "max_tokens: 4096",
  ].join("\n");
  assert.equal(redact(plain), plain, "nothing of this is a key");
  const { talks, who, path } = home();
  writeFileSync(path, line("user", `你看\n${text}\n${plain}`, "k-1")
    + line("assistant", [{ type: "text", text: `我看到 ${text}` }, { type: "tool_use", id: "tu-k", name: "Bash", input: { command: `curl -H "Authorization: Bearer ${keys.bearer}" https://example.test/${keys.github}` } }], "k-2")
    + line("user", [{ type: "tool_result", tool_use_id: "tu-k", content: `${text}\n${plain}` }], "k-3")
    + line("user", `You are Sora, an engineer in the Atrium office, running on Claude Code.\nAPI_KEY=${keys.named}\n\n# Task: 用 ${keys.openai}\n${text}\n\nDeleting files: ${keys.github}`, "k-4"));
  const t = await talks.read(who);
  assert.deepEqual(t.items.map((i) => i.kind), ["you", "said", "tool", "office"]);
  let out = JSON.stringify(t);
  for (const item of t.items) for (const what of ["text", "note", "result"] as const) out += JSON.stringify(await talks.part(who, item.id, what) ?? "");
  for (const [name, key] of Object.entries(keys)) assert.ok(!out.includes(key), `${name} is given`);
  assert.ok(out.includes("［已遮蔽］"));
  for (const kept of plain.split("\n")) assert.ok(out.includes(JSON.stringify(kept).slice(1, -1)), `${kept} was taken out`);
});

test("a megabyte with no space in it (base64, a minified file) is gone through at once: no rule tries a stretch again from each place in it", async () => {
  // Found by the check of this plan: 40,000 letters in a row took 0.7 s and a megabyte some eight minutes, in the hub's one thread.
  const N = 1_000_000, rep = (s: string) => s.repeat(Math.ceil(N / s.length)).slice(0, N);
  const hard: Record<string, string> = {
    letters: rep("a"), mixed: rep("aB3xY9"), hex: rep("0123456789abcdef"), base64: rep("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo+/"), underscores: rep("_"), dots: rep("."), hyphens: rep("-"), quotes: rep('"'),
    "the words themselves": rep("token"), "words and what joins them": rep("secret.key-token_"), "a name with no value": rep("key="), "a name and spaces": `api_key${rep(" ")}`, "names far apart": rep("password:x "),
    "flags": rep("--a"), "the start of a JWT, again and again": rep("eyJabcdefgh-"), "and with dots": rep("eyJabcdefgh."), "the start of other keys": rep("sk-") + rep("ghp_") + rep("xoxb-") + rep("AKIA"), "the head of a private key": rep("-----BEGIN A"), bearer: rep("Bearer "),
  };
  // A second for each is a hundred times what it takes (some 30 ms at most here), and a five-hundredth of what it took.
  for (const [what, text] of Object.entries(hard)) {
    const at = performance.now();
    redact(text);
    assert.ok(performance.now() - at < 1000, `${what}: ${Math.round(performance.now() - at)} ms for a megabyte`);
  }
  assert.equal(redact(hard.letters), hard.letters, "and what is no key is left as it is");
  // As a tool's result, and as what was said: the part is given (cut), the item drawn, and the hub answers.
  const { talks, who, path } = home();
  writeFileSync(path, line("assistant", [{ type: "text", text: hard.mixed }, { type: "tool_use", id: "tu-run", name: "Bash", input: { command: `echo ${hard.hex}` } }], "r-1") + line("user", [{ type: "tool_result", tool_use_id: "tu-run", content: hard.letters }], "r-2"));
  const at = performance.now(), t = await talks.read(who), part = (await talks.part(who, "r-1.1", "result"))!, text = (await talks.part(who, "r-1.0", "text"))!;
  assert.ok(performance.now() - at < 3000, `${Math.round(performance.now() - at)} ms to read it and give two parts`);
  assert.deepEqual(t.items.map((i: any) => [i.kind, i.text?.length, i.textMore, i.line?.length, i.resultChars]), [["said", TEXT_MAX, N - TEXT_MAX, undefined, undefined], ["tool", undefined, undefined, 160, N]]);
  assert.deepEqual([part.text.length, part.cut, part.text === hard.letters.slice(0, PART_MAX)], [PART_MAX, N - PART_MAX, true]);
  assert.deepEqual([text.text.length, text.cut], [PART_MAX, N - PART_MAX]);
  // The names are still seen with whatever stands before the word, and as an option of a command.
  const v = (s: string) => s.repeat(6);
  for (const [text, key] of [[`MY_SERVICE_API_KEY=${v("Ab1x")}`, v("Ab1x")], [`aws.secret-access-key: "${v("Cd2y")}"`, v("Cd2y")], [`gh --auth-token ${v("Ef3z")} list`, v("Ef3z")], [`-password=${v("Gh4w")}`, v("Gh4w")], [`${"x".repeat(300)}_token = ${v("Ij5v")}`, v("Ij5v")]] as const) {
    assert.ok(!redact(text).includes(key) && redact(text).includes("［已遮蔽］"), text.slice(0, 40));
  }
});

test("only the record of the id that is known, a plain file under Claude Code's folder: else nothing is read", async () => {
  const { talks, who, root, dir, path } = home("conversation.jsonl");
  const none = (why: string, reset = false) => ({ source: "none", why, cursor: "", reset, more: false, skipped: 0, items: [] });
  assert.equal((await talks.read(who)).source, "claude");
  // Outside the folder: a file the id would reach if it were taken as a path.
  writeFileSync(join(root, "outside.jsonl"), readFileSync(path));
  writeFileSync(join(root, ".claude", "projects", "top.jsonl"), readFileSync(path));
  for (const session of ["../../../outside", "..", "../top", `../-work-shop/${SID}`, `${SID}/../${SID}`, "/etc/passwd", `${SID}.jsonl`, "not-a-uuid", "aaaaaaaa-1111-4222-8333-44444444444g", "", undefined])
    assert.deepEqual(await talks.read({ ...who, id: "e2", session }), none("no-session"), String(session));
  assert.deepEqual(await talks.part({ ...who, id: "e2", session: "../../../outside" }, "u-you.0", "text"), undefined);
  // Not .jsonl: the same id under another ending is not its record.
  const other = "bbbbbbbb-1111-4222-8333-444444444444";
  writeFileSync(join(dir, `${other}.json`), readFileSync(path));
  writeFileSync(join(dir, other), readFileSync(path));
  assert.deepEqual(await talks.read({ ...who, id: "e3", session: other }), none("no-file"));
  // A link, to a record outside or to one inside: not read.
  const linked = "cccccccc-1111-4222-8333-444444444444";
  symlinkSync(join(root, "outside.jsonl"), join(dir, `${linked}.jsonl`));
  assert.deepEqual(await talks.read({ ...who, id: "e4", session: linked }), none("no-file"));
  const inside = "dddddddd-1111-4222-8333-444444444444";
  symlinkSync(path, join(dir, `${inside}.jsonl`));
  assert.deepEqual(await talks.read({ ...who, id: "e5", session: inside }), none("no-file"));
  // A folder of records that is itself a link out of Claude Code's folder.
  const away = join(root, "away"), far = "eeeeeeee-1111-4222-8333-444444444444";
  mkdirSync(away);
  writeFileSync(join(away, `${far}.jsonl`), readFileSync(path));
  symlinkSync(away, join(root, ".claude", "projects", "-linked"));
  assert.deepEqual(await talks.read({ ...who, id: "e6", session: far, cwd: "/linked" }), none("no-file"));
  // Another platform, no conversation yet, no record yet; a cursor then says to start over.
  assert.deepEqual(await talks.read({ ...who, id: "e7", platform: "codex" }), none("platform"));
  assert.deepEqual(await talks.read({ ...who, id: "e8", session: "ffffffff-1111-4222-8333-444444444444" }, `${SID}:10`), none("no-file", true));
  // Started in another directory than the hub has for them: found by its id in Claude Code's folder.
  assert.equal((await talks.read({ ...who, id: "e9", cwd: "/somewhere/else" })).items.length, 18);
});

test("what the office sent in is told from what the user typed", () => {
  assert.equal(fromOffice("幫我看一下這個"), undefined);
  assert.equal(fromOffice("# Task: 這是我自己打的標題\n內容"), undefined, "a heading alone is the user's own");
  assert.equal(fromOffice("You are right, do it"), undefined);
  const desk = fromOffice(`You are Ava, the front desk of Atrium (the program that runs teams), running on Claude Code in read-only mode.\nRules.\n\n# Request from the user\n幫我訂位\n\nLanguage: the user reads Traditional Chinese.`)!;
  assert.deepEqual([desk.what, desk.title, desk.fromName, desk.text], ["request", undefined, undefined, "幫我訂位"]);
  assert.ok(desk.note.startsWith("You are Ava") && desk.note.endsWith("Traditional Chinese."));
  const post = fromOffice(`You hold nothing`);
  assert.equal(post, undefined);
  const holder = fromOffice(`You are Rin. You hold the post "市場" in Atrium, running on Claude Code.\nThe goal.\n\n# Routine: 每天早上\n看盤`)!;
  assert.deepEqual([holder.what, holder.title, holder.text], ["other", "Routine: 每天早上", "看盤"]);
  const answer = fromOffice(`You are Ava, the front desk of Atrium, running on Claude Code.\n\n# Answer from shop (Mio)\n做好了`)!;
  assert.deepEqual([answer.what, answer.fromName, answer.text], ["answer", "shop", "做好了"]);
  const later = fromOffice(`You are Mio, the manager of the office in Atrium, running on Claude Code.\nRules.\n\n# Gate passed\n可以往下做了`)!;
  assert.deepEqual([later.what, later.title, later.text], ["other", "Gate passed", "可以往下做了"], "a heading of another version of the hub");
  // Not any line with a # in the notes: they hold the user's own texts (what they want remembered, a skill).
  const memo = fromOffice(`You are Mio, the manager of the office in Atrium, running on Claude Code.\nWhat the user wants everyone to know:\n# atrium 的規矩\n# 2026 計畫\nno heading of the hub's here`)!;
  assert.deepEqual([memo.what, memo.title, memo.text], ["other", undefined, ""]);
  const bare = fromOffice(`You are Mio, the manager of the office in Atrium, running on Claude Code.\nno heading here`)!;
  assert.deepEqual([bare.what, bare.text, bare.note.length > 0], ["other", "", true]);
});
