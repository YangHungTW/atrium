// Which things of a person's conversation are a message between people, and from whom to whom
// (src/hub/web/card.js): read in node from the very file the page is served, from items as the hub
// gives them (src/hub/talk.ts). Nothing is drawn here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cardOf, SENDS, SENT_STATE, OFFICE_TOOL, OFFICE_NAME, LEAD, YOU } from "../src/hub/web/card.js";
import { OFFICE, HEADINGS } from "../src/hub/web/talk-item.js";
import { TalkStore } from "../src/hub/web/talk-store.js";
import { fromOffice } from "../src/hub/talk.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const AT = new Date(2027, 0, 15, 9, 5).getTime();
const of = (it: object) => cardOf({ id: "x.0", at: AT, ...it }, "Sora");
const office = (it: object) => of({ kind: "office", text: "內文", noteChars: 0, ...it });
const tool = (name: string, line: string, state = "ok") => of({ kind: "tool", name, line, state, resultChars: 12 });
const came = (from: string, kind: string, relay: boolean, title = "") => ({ way: "in", relay, from, to: "Sora", kind, title, line: "", state: "" });
const went = (to: string, kind: string, more: object = {}) => ({ way: "out", relay: false, from: "Sora", to, kind, title: "", line: "", state: "工具已回覆", ...more });

test("the six kinds of item: only what the office sent in and the office's own sending tools are a message", () => {
  assert.equal(of({ kind: "you", text: "只要數大箱子" }), null);
  assert.deepEqual(of({ kind: "office", what: "task", title: "盤點庫存", text: "把箱子數一遍。", noteChars: 1234 }), came("辦公室", "交辦", false, "盤點庫存"));
  assert.equal(of({ kind: "said", text: "有三箱。" }), null);
  assert.equal(of({ kind: "tool", name: "Bash", line: "ls -la /work/shop", state: "ok", resultChars: 17 }), null);
  assert.deepEqual(of({ kind: "tool", name: "mcp__office__send_message", line: "Mio", state: "ok", resultChars: 17 }), went("Mio", "同事訊息"));
  assert.equal(of({ kind: "compact" }), null);
  assert.equal(of({ kind: "error", text: "API Error: 529" }), null);
  // What is not an item at all.
  for (const none of [null, undefined, {}, "x", { kind: "tool" }, { kind: "tool", name: 7, line: "x" }, { kind: "later" }]) assert.equal(cardOf(none as any, "Sora"), null);
});

test("each kind of what the office sent in: from whom, to whom, what it is called, and whether the office passed it on", () => {
  // The hub has eleven kinds (talk.ts OfficeKind): every one is here, and none besides.
  const cases: Record<string, [object, object]> = {
    task: [{ what: "task", title: "盤點庫存" }, came("辦公室", "交辦", false, "盤點庫存")],
    meeting: [{ what: "meeting", title: "要不要分兩批" }, came("辦公室", "會議", false, "要不要分兩批")],
    results: [{ what: "results", title: "要不要分兩批" }, came("辦公室", "會議結果", true, "要不要分兩批")],
    report: [{ what: "report", fromName: "Mio" }, came("Mio", "回報", true)],
    question: [{ what: "question", fromName: "Mio" }, came("Mio", "提問", false)],
    message: [{ what: "message", fromName: "Mio" }, came("Mio", "同事訊息", false)],
    answer: [{ what: "answer", fromName: "manager" }, came("負責人", "回答", false)],
    request: [{ what: "request" }, came("你", "使用者的要求", false)],
    reply: [{ what: "reply", fromName: "Market" }, came("Market", "回覆", false)],
    continue: [{ what: "continue" }, came("辦公室", "接著做", true)],
    other: [{ what: "other" }, came("辦公室", "辦公室訊息", true)],
  };
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(OFFICE).sort(), "every kind the page has a name for");
  const kinds = /export type OfficeKind = ([^;]+);/.exec(readFileSync(join(HERE, "..", "src", "hub", "talk.ts"), "utf8"))![1].split("|").map((k) => k.trim().replace(/"/g, ""));
  assert.deepEqual(Object.keys(cases).sort(), kinds.sort(), "every kind the hub has");
  for (const [what, [it, card]] of Object.entries(cases)) assert.deepEqual(office(it), card, what);

  // A request the heading names someone for (another office's, a post's) is theirs, not the user's.
  assert.deepEqual(office({ what: "request", fromName: "Market" }), came("Market", "使用者的要求", false));
  assert.deepEqual(office({ what: "request", title: "(through the front desk)" }), came("你", "使用者的要求", false, "(through the front desk)"));
  // An answer: the lead's is the lead's; another office's (its heading names it) was passed on; the user's own is no card.
  assert.deepEqual(office({ what: "answer", fromName: "Shop (Kai)" }), came("Shop (Kai)", "回答", true));
  assert.deepEqual(office({ what: "answer" }), came("辦公室", "回答", true));
  assert.equal(office({ what: "answer", fromName: "user" }), null, "the user's own answer stays the user's");
  // Whoever is not named is the office: nobody is guessed. An empty name is no name.
  assert.equal(office({ what: "task", title: "數箱子" })!.from, OFFICE_NAME);
  assert.equal(office({ what: "task", title: "數箱子", fromName: "" })!.from, OFFICE_NAME);
  assert.equal(office({ what: "question" })!.from, OFFICE_NAME);
  // A heading with no kind of its own is called what the page calls it, and taken off the title.
  for (const [en, zh] of HEADINGS) assert.deepEqual(office({ what: "other", title: `${en}: 每天早上` }), came("辦公室", zh, true, "每天早上"), en);
  assert.deepEqual(office({ what: "other", title: "Something new" }), came("辦公室", "辦公室訊息", true, "Something new"));
  // A kind of a later hub's: the office's, passed on.
  assert.deepEqual(office({ what: "later" }), came("辦公室", "辦公室訊息", true));
  // Whose conversation it is, is whom it is for.
  assert.equal(cardOf({ id: "q.0", at: AT, kind: "office", what: "question", fromName: "Mio", text: "", noteChars: 0 }, "Ren")!.to, "Ren");
});

test("what the hub itself reads from a message it sent: the same from and kind", () => {
  const item = (text: string) => { const o = fromOffice(text)!; return office({ what: o.what, ...(o.title ? { title: o.title } : {}), ...(o.fromName ? { fromName: o.fromName } : {}) }); };
  const NOTE = "You are Sora, an engineer in the Atrium office, running on Claude Code.\nWork in /work/shop.\n\n";
  assert.deepEqual(item(`${NOTE}# Task: 數箱子\n把箱子數一遍。`), came("辦公室", "交辦", false, "數箱子"));
  assert.deepEqual(item(`${NOTE}# Task: Message from Mio\nMessage from your colleague Mio (Claude Code):\n清單好了`), came("Mio", "同事訊息", false));
  assert.deepEqual(item(`Answer from the manager to your question "幾箱？":\n三箱`), came("負責人", "回答", false));
  assert.equal(item(`Answer from the user to your question "幾箱？":\n三箱`), null);
  assert.deepEqual(item("# Go on\n接著做第二項"), came("辦公室", "接著做", true));
});

test("the fifteen tools of the office that hand words to someone, each: whom it is for, and what the hub's one line of it is", () => {
  const cases: Record<string, [string, object]> = {
    // The line is whom it is for.
    send_message: ["Mio", went("Mio", "同事訊息")],
    assign_task: ["Mio", went("Mio", "交辦")],
    ask_office: ["Market", went("Market", "給別的辦公室的要求")],
    give_to_team: ["shop", went("shop", "轉交給團隊")],
    give_to_post: ["Mail", went("Mail", "轉交給崗位")],
    // The line is how it begins.
    ask_manager: ["要數小箱子嗎？", went("負責人", "提問", { line: "要數小箱子嗎？" })],
    ask_user: ["要數小箱子嗎？", went("你", "提問", { line: "要數小箱子嗎？" })],
    answer_user: ["一共三箱。", went("你", "回答", { line: "一共三箱。" })],
    report_done: ["數完了，三箱。", went("辦公室", "回報", { line: "數完了，三箱。" })],
    propose: ["分兩批數", went("會議", "會議提案", { line: "分兩批數" })],
    hand_over: ["清單在 notes.md", went("接手的人", "交接", { line: "清單在 notes.md" })],
    // The line is its title.
    convene_meeting: ["要不要分兩批", went("團隊", "召開會議", { title: "要不要分兩批" })],
    submit_plan: ["盤點庫存", went("你", "計畫", { title: "盤點庫存" })],
    // The line is a number that says nothing to a reader: it is nowhere in what comes back.
    answer_question: ["q-3f9a1c77", went("提問的人", "回答")],
    reply_office: ["r-77c1a9f3", went("提出要求的辦公室", "給別的辦公室的回覆")],
  };
  assert.equal(SENDS.size, 15);
  assert.deepEqual(Object.keys(cases).sort(), [...SENDS.keys()].sort());
  for (const [name, [line, card]] of Object.entries(cases)) {
    assert.deepEqual(tool(`${OFFICE_TOOL}${name}`, line), card, name);
    assert.equal(tool(name, line), null, `${name} without the office's server before it`);
  }
  for (const name of ["answer_question", "reply_office"]) assert.ok(!JSON.stringify(tool(`mcp__office__${name}`, "q-3f9a1c77")).includes("q-3f9a1c77"), name);
  // Every one of them is a tool the office has (src/hub/office-mcp.ts), by name.
  const mcp = readFileSync(join(HERE, "..", "src", "hub", "office-mcp.ts"), "utf8");
  for (const name of SENDS.keys()) assert.ok(mcp.includes(`name: "${name}"`), `${name} is one of the office's tools`);
  // Nobody named where the line should name one: the office, not a guess.
  assert.deepEqual(tool("mcp__office__send_message", ""), went("辦公室", "同事訊息"));
  assert.deepEqual(of({ kind: "tool", name: "mcp__office__send_message", state: "ok", resultChars: 0 }), went("辦公室", "同事訊息"));
});

test("how a message that went out stands: sending, answered (never said to be sent: the office answers a refusal the same way), failed", () => {
  assert.deepEqual(SENT_STATE, { running: "送出中…", ok: "工具已回覆", error: "工具出錯，沒有送出" });
  assert.equal(tool("mcp__office__send_message", "Mio", "running")!.state, "送出中…");
  assert.equal(tool("mcp__office__send_message", "Mio", "ok")!.state, "工具已回覆");
  assert.equal(tool("mcp__office__send_message", "Mio", "error")!.state, "工具出錯，沒有送出");
  assert.equal(tool("mcp__office__send_message", "Mio", "later")!.state, "工具已回覆");
  assert.ok(!Object.values(SENT_STATE).some((s) => s.includes("已送出")), "nothing here says it arrived");
  // Why: the office's MCP server answers every call as text and marks none as an error.
  assert.ok(!/isError|is_error/.test(readFileSync(join(HERE, "..", "src", "hub", "office-mcp.ts"), "utf8")), "the office marks no answer as an error: a refusal is 'ok' in the record");
});

test("what is not one of them: another server's tool of the same name, Bash, the office's tools that only look something up", () => {
  for (const name of ["mcp__other__send_message", "mcp__office2__send_message", "mcp__playwright__send_message", "send_message", "Bash", "Read", "Agent",
    "mcp__office__list_colleagues", "mcp__office__read_skill", "mcp__office__list_offices", "mcp__office__connections", "mcp__office__use_connection", "mcp__office__share_doc",
    "mcp__office__", "mcp__office__send_message ", "mcp__office__send_message2", "MCP__OFFICE__send_message", " mcp__office__send_message", "mcp__office__mcp__office__send_message",
    "mcp__office__constructor", "mcp__office__toString", "mcp__office____proto__", ""]) assert.equal(tool(name, "Mio"), null, JSON.stringify(name));
});

test("the made-up record of test/fixtures/talk: its send_message, named and given as Claude Code records it, is a message that went out", () => {
  const line = readFileSync(join(HERE, "fixtures", "talk", "conversation.jsonl"), "utf8").split("\n").find((l) => l.includes("mcp__office__send_message"))!;
  const use = JSON.parse(line).message.content.find((b: any) => b.type === "tool_use" && b.name.startsWith("mcp__"));
  assert.deepEqual([use.name, use.input.to], ["mcp__office__send_message", "Mio"]);
  assert.deepEqual(tool(use.name, use.input.to), went("Mio", "同事訊息"));
});

test("a megabyte with no space in it, wherever it stands: done within a second, and another reading goes on as ever", async () => {
  const BIG = "x".repeat(1024 * 1024);
  const win = { fetch: async () => ({ status: 200, ok: true, json: async () => ({ source: "claude", cursor: "s:1", reset: true, more: false, skipped: 0, items: [{ id: "a.0", at: AT, kind: "said", text: "有三箱。" }] }) }), sessionStorage: { getItem: () => null, setItem() {} } };
  const store = new TalkStore(win as any, "sora");
  const reading = store.load();
  const start = performance.now();
  const cards = [
    tool(BIG, "Mio"), tool(`mcp__office__${BIG}`, "Mio"), tool(`${"mcp__office__".repeat(80_000)}send_message`, "Mio"), tool(`${"mcp__".repeat(200_000)}office__send_message`, "Mio"),
    tool("mcp__office__send_message", BIG), tool("mcp__office__ask_manager", BIG), tool("mcp__office__submit_plan", BIG), tool("mcp__office__answer_question", BIG),
    office({ what: "task", title: BIG }), office({ what: "other", title: BIG }), office({ what: "other", title: `Routine: ${BIG}` }), office({ what: "other", title: "Routine".repeat(150_000) }),
    office({ what: "question", fromName: BIG }), office({ what: "answer", fromName: BIG }), office({ what: BIG }), cardOf({ id: "x", at: AT, kind: "office", what: "task", text: BIG, noteChars: 0 }, BIG),
  ];
  const took = performance.now() - start;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
  await reading;
  assert.deepEqual(store.now.items.map((i: any) => i.text), ["有三箱。"], "the other reading came back whole");
  assert.deepEqual(cards.slice(0, 4), [null, null, null, null]);
  assert.equal(cards[4]!.to, BIG);
  assert.equal(cards[5]!.line, BIG);
  assert.equal(cards[6]!.title, BIG);
  assert.deepEqual(cards[7], went("提問的人", "回答"));
  assert.equal(cards[8]!.title, BIG);
  assert.equal(cards[10]!.kind, "例行工作");
  assert.equal(cards[10]!.title, BIG);
  assert.equal(cards[12]!.from, BIG);
  assert.equal(cards[13]!.relay, true);
  assert.equal(cards[14]!.kind, "辦公室訊息");
  assert.equal(cards[15]!.to, BIG);
});

test("card.js as a page's file: nothing of the browser's, no rule that could try a stretch again", () => {
  const src = readFileSync(join(HERE, "..", "src", "hub", "web", "card.js"), "utf8");
  assert.ok(!/new RegExp|\.match\(|\.replace\(|\.test\(|\.exec\(|\.search\(/.test(src), "no pattern is looked for: names are compared whole");
  assert.ok(!/innerHTML|document\.|window\.|alert\(|confirm\(|prompt\(/.test(src));
  assert.deepEqual([...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["./talk-item.js"]);
  assert.equal(LEAD, "負責人");
  assert.equal(YOU, "你");
});
