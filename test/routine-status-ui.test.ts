// The routines lately, above the reports, and the last run on a routine's own row: what each
// routine's last run came to, in words, so that a quiet run that looked is told from one that is
// broken; when it is broken, why and what the user has to do, written out, the post named in full.
// There is no browser here, so the page's functions are run with a stand-in for `h`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nextRun } from "../src/hub/routines.ts";
import type { Routine } from "../src/core/types.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? "";
const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>+*]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, any>; kids: (Node | string)[] };
const text = (n: Node | string | null): string => (n == null ? "" : typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];
const cls = (n: Node, c: string) => String(n.attrs.class ?? "").split(" ").includes(c);

const at = (hour: number, min = 0, daysAgo = 0) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, min, 0, 0); return d.getTime(); };
/** The page's functions, in the language asked for, looking at the office `inside` (none: all of them). */
function page$(lang = "en", opts: { routines?: object[]; tasks?: object[]; inside?: string } = {}) {
  I18N.lang = lang;
  const tr = (s: string) => I18N.tr(s);
  const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => ({ tag, attrs: attrs ?? {}, kids: (kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[]).map((k) => (typeof k === "string" ? tr(k) : k)) });
  const offices = [{ id: "g1", name: "助理", group: true }, { id: "p1", name: "LINE", within: "g1" }, { id: "p2", name: "市場", within: "g1" }, { id: "o9", name: "atrium" }];
  const D = { routines: opts.routines ?? [], office: { offices }, readBefore: 0 };
  const roomOf = (o: any) => (o?.within ? offices.find((x) => x.id === o.within) : o);
  const officeOf = (x: any) => offices.find((o) => o.id === x.officeId);
  const consts = ["const routineOf = ", "const gist = ", "const ended = ", "const handDone = ", "const skippedNow = "].map(line).join("\n");
  const fns = ["ending", "spentText", "skippedNote", "whyUndone", "lastSaid", "saidWhy", "lastHead", "lately", "routinesLately", "openReport", "reports", "reachNotes", "routineRow", "lastLine", "isRead", "unreadReports"].map(fn).join("\n");
  const made = new Function("D", "h", "tr", "pill", "clock", "found", "known", "readIds", "shownTasks", "markRead", "answerOf", "paint", "toggle", "act", "api", "inside", "roomOf", "officeOf",
    `let reportsShown = 10, painted = null;\nconst label = (id) => (id === "claude" ? "Claude Code" : id);\nconst here = (x) => !inside || roomOf(officeOf(x)).id === inside;\n${consts}\n${fns}\nreturn { lastSaid, lately, routinesLately, reports, routineRow, unreadReports, tr };`)(
    D, h, tr, (t: string, kind: string) => h("span", { class: "pill " + (kind || "") }, t), (ms: number) => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); },
    () => opts.tasks ?? [], () => {}, new Set(), new Map(), () => {}, () => h("div", null, "…"), () => {},
    () => h("button", null, "on"), () => {}, () => {}, opts.inside, roomOf, officeOf);
  return made as { lastSaid(r: object): any; lately(r: object, runs: object[]): Node; routinesLately(runs: object[]): Node | null; reports(): Node | null; routineRow(r: object, where: boolean): Node; unreadReports(): { id: string }[] };
}
const routine = (last: object, more: object = {}) => ({ id: "r1", name: "LINE", office: "LINE", officeId: "p1", enabled: true, when: "every 30m 09:00-22:00", text: "x", next: at(11), last: { todayQuiet: 0, todayUndone: 0, officeLabel: "助理 · LINE", at: at(10, 30), ...last }, ...more });
/** A routine's line among the routines lately, rendered alone. */
const row = (lang: string, last: object, more: object = {}, tasks: object[] = []) => page$(lang, { tasks }).lately(routine(last, more), tasks);
const head = (n: Node) => text(all(n).find((x) => cls(x, "rs-head"))!);
const box = (n: Node) => all(n).find((x) => cls(x, "undone")) ?? null;
const CJK = /[一-鿿]/;

test("each kind of last run has its words, in English and in Chinese", () => {
  const cases: [object, string, string][] = [
    [{ kind: "running" }, "Running now", "執行中"],
    [{ kind: "quiet", read: { line: 3 } }, "Looked at line, nothing for you", "看過 line，沒有需要你注意的"],
    [{ kind: "quiet" }, "Nothing new", "沒有新消息"],
    [{ kind: "quiet_unread" }, "Ended quietly, but read no connection this time", "安靜結束，但這次沒有讀任何連線"],
    [{ kind: "reported", taskId: "t9" }, "Reported", "有回報"],
    [{ kind: "refused", refused: { connection: "line" } }, "Could not read line", "讀不到 line"],
    [{ kind: "refused", refused: {} }, "Could not read any connection", "讀不到任何連線"],
    [{ kind: "conn_error", connError: "line", undone: "line: not logged in" }, "Connection error", "連線出錯"],
    [{ kind: "failed" }, "Failed", "執行失敗"],
    [{ kind: "not_given", notGiven: { kind: "no-manager", office: "LINE" } }, "Not given to anyone", "沒能派出去"],
    [{ kind: "spent", spent: { platform: "claude", until: at(12, 20) } }, "Usage limit used up", "額度用完"],
    [{ kind: "none" }, "No run yet", "還沒執行過"],
  ];
  for (const [last, en, zh] of cases) {
    assert.equal(text(all(row("en", last)).find((x) => cls(x, "rs-status"))!), en);
    assert.equal(text(all(row("zh-TW", last)).find((x) => cls(x, "rs-status"))!), zh);
  }
  // Its line: the dot, the name, the state, when, how often today, when next.
  assert.equal(head(row("en", { kind: "quiet", read: { line: 1 }, todayQuiet: 4 })), "LINELooked at line, nothing for you10:304 quiet todaynext run 11:00");
  assert.equal(head(row("zh-TW", { kind: "quiet", read: { line: 1 }, todayQuiet: 4, todayUndone: 1 })), "LINE看過 line，沒有需要你注意的10:30今天安靜 4 次今天沒做成 1 次下次 11:00");
  assert.equal(head(row("en", { kind: "none", at: undefined }, { next: undefined })), "LINENo run yet", "nothing on record: no time, no counts");
  // Its tone, for the dot and the words.
  const tone = (last: object) => page$().lastSaid(routine(last)).tone;
  assert.deepEqual([tone({ kind: "quiet" }), tone({ kind: "reported" }), tone({ kind: "quiet_unread" }), tone({ kind: "running" }), tone({ kind: "failed" }), tone({ kind: "none" })], ["ok", "ok", "warn", "info", "bad", "muted"]);
  assert.ok(all(row("en", { kind: "failed" })).some((x) => x.tag === "span" && cls(x, "dot") && cls(x, "bad")));
  I18N.lang = "en";
});

test("broken: why and what to do are written under the line, the post named in full, without opening anything", () => {
  const said = (lang: string, last: object, more: object = {}) => text(box(row(lang, last, more)));
  // A connection not ticked for the post: where to tick it, that it is done signed in on this computer or the local network, and the way there.
  const refused = row("en", { kind: "refused", refused: { connection: "line" } });
  assert.equal(text(box(refused)), "The connection line is not open to 助理 · LINE.For you to do: Tick it for 助理 · LINE on the Connect page; that can be done once signed in on this computer or the local network. Open the Connect page");
  assert.equal(all(box(refused)!).find((n) => n.tag === "a")!.attrs.href, "/connect");
  assert.ok(box(refused) && all(refused).find((x) => x.tag === "summary")!.kids.includes(box(refused)!), "in the line's summary: seen while closed");
  assert.equal(said("zh-TW", { kind: "refused", refused: { connection: "line" } }), "line 連線沒有開給「助理 · LINE」。要你處理：到「連接」頁把它勾給「助理 · LINE」，在本機或區網登入後才能勾。 開啟「連接」頁");
  assert.equal(said("zh-TW", { kind: "refused", refused: {} }), "沒有任何連線開給「助理 · LINE」。要你處理：到「連接」頁把它要用的連線勾給「助理 · LINE」，在本機或區網登入後才能勾。 開啟「連接」頁");
  // A connection's tool failed: what it said, and to test it again or sign in again on this computer.
  assert.equal(said("en", { kind: "conn_error", connError: "line", undone: "line: not logged in" }), "line: not logged inFor you to do: On the Connect page, test line again on this computer, or sign in to it again. Open the Connect page");
  assert.equal(said("zh-TW", { kind: "conn_error", connError: "line", undone: "line: not logged in" }), "line: not logged in要你處理：到「連接」頁在本機重新測試或重新登入 line。 開啟「連接」頁");
  // Said not done by its holder, with no connection named: its words, and where to look.
  assert.equal(said("zh-TW", { kind: "conn_error", undone: "LINE 沒登入" }), "LINE 沒登入要你處理：看下方失敗的回報卡，或到排程按「立刻執行」重試。");
  // Failed without a word.
  assert.equal(said("zh-TW", { kind: "failed" }), "它沒做完、也沒說原因就結束了（沒有回報或逾時）。要你處理：看下方失敗的回報卡，或到排程按「立刻執行」重試。");
  // Not given to anyone, by the clock: why, the post in full.
  assert.equal(said("zh-TW", { kind: "not_given", notGiven: { kind: "no-manager", office: "LINE" } }), "「助理 · LINE」沒有主管，排程交不出去。要你處理：先替「助理 · LINE」雇一位主管，再手動執行一次。");
  assert.equal(said("zh-TW", { kind: "not_given", notGiven: { kind: "away", office: "LINE", who: "Jun", status: "offline" } }), "Jun 目前離線，排程沒有交給它。要你處理：等 Jun 恢復，或讓它離開、改雇別人，再手動執行一次。");
  assert.match(said("zh-TW", { kind: "not_given", notGiven: { kind: "nobody", office: "LINE", detail: "x" } }), /^沒辦法替「助理 · LINE」雇到人。要你處理：/);
  // Usage used up: when it starts over, and that it does so by itself.
  assert.equal(said("zh-TW", { kind: "spent", spent: { platform: "claude", until: at(12, 20) } }), "Claude Code 額度用完，12:20 重置要你處理：額度重置後會自動恢復。");
  // Left out right now for the usage: the note that says so is the one box, not a second one for its last run.
  const skipped = row("zh-TW", { kind: "spent", spent: { platform: "claude" } }, { skipped: { platform: "claude", until: Date.now() + 3600_000, at: 1 } });
  assert.equal(box(skipped), null);
  assert.match(text(all(skipped).find((x) => cls(x, "skipped"))!), /額度用完跳過/);
  // Nothing to do: no box. Quiet without reading is marked (its tone), not explained.
  for (const kind of ["quiet", "quiet_unread", "reported", "running", "none"]) assert.equal(box(row("en", { kind })), null, kind);
  // Every one of them, in Chinese, with no English left but names.
  const kinds: object[] = [{ kind: "refused", refused: { connection: "line" } }, { kind: "refused", refused: { connection: "line", noTools: true } }, { kind: "refused", refused: {} }, { kind: "conn_error", connError: "line", undone: "x" }, { kind: "failed" }, { kind: "not_given", notGiven: { kind: "staffing", office: "LINE" } }, { kind: "spent", spent: { platform: "claude" } }];
  for (const last of kinds) {
    const zh = text(row("zh-TW", last)).replace(/line|LINE|Claude Code|\bx\b/g, "");
    assert.doesNotMatch(zh, /[A-Za-z]{3,}/, JSON.stringify(last) + ": " + zh);
  }
  I18N.lang = "en";
});

test("reported: the words lead to its card, which is there to open", () => {
  const r = row("en", { kind: "reported", taskId: "t9" });
  const a = all(r).find((x) => x.tag === "a")!;
  assert.equal(a.attrs.href, "#rep-t9");
  assert.equal(text(a), "Reported");
  assert.match(fn("reports"), /id: "rep-" \+ t\.id/, "each card has the id it is led to by");
  assert.match(fn("openReport"), /card\.open = true;[\s\S]*scrollIntoView/);
});

test("opened, a line lists each of today's quiet runs of its routine, with when and what it said; nothing else", () => {
  const run = (id: string, more: object) => ({ id, status: "done", createdBy: "routine", officeId: "p1", summary: "x", report: { routineId: "r1" }, ...more });
  const tasks = [
    run("a", { quiet: true, updatedAt: at(9, 0), report: { routineId: "r1", summary: "LINE 沒有需要你處理的新訊息" } }),
    run("b", { quiet: true, updatedAt: at(10, 30), report: { routineId: "r1", summary: "只有 7-11 促銷和預備團的練習影片" } }),
    run("c", { quiet: true, updatedAt: at(10, 0), report: { routineId: "r1", undone: "line: x" } }), // not done: not quiet
    run("d", { quiet: true, updatedAt: at(9, 0, 1), report: { routineId: "r1", summary: "yesterday" } }), // yesterday
    run("e", { quiet: true, updatedAt: at(9, 30), report: { routineId: "r2", summary: "another routine" } }),
    run("f", { updatedAt: at(11, 0), report: { routineId: "r1", summary: "told" } }), // reported: a card of its own
    run("g", { updatedAt: at(11, 30), report: { routineId: "r1", manual: true, quietly: true, summary: "by hand, nothing new" } }),
  ];
  const r = row("en", { kind: "quiet", todayQuiet: 3 }, {}, tasks);
  assert.equal(r.tag, "details", "it opens");
  assert.equal(r.attrs.open, false, "closed until opened");
  const today = all(r).find((x) => cls(x, "rs-today"))!;
  assert.deepEqual(today.kids.map((k) => text(k as Node)), ["09:00LINE 沒有需要你處理的新訊息", "10:30只有 7-11 促銷和預備團的練習影片", "11:30by hand, nothing new"]);
  assert.equal(text(all(row("zh-TW", { kind: "quiet" }, {}, [])).find((x) => cls(x, "rs-today"))!), "今天沒有安靜結束的執行。");
  // The list is shown only: quiet runs are no unread reports.
  const p = page$("en", { tasks: [run("q", { quiet: true, updatedAt: at(9) }), run("t", { updatedAt: at(10) })] });
  assert.deepEqual(p.unreadReports().map((t) => t.id), ["t"]);
  I18N.lang = "en";
});

test("the routines lately: on top of the reports, open, one line for each routine that is on where the user looks", () => {
  const routines = [
    routine({ kind: "quiet" }),
    routine({ kind: "reported" }, { id: "r2", name: "市場", officeId: "p2", office: "市場" }),
    routine({ kind: "failed" }, { id: "r3", name: "off", enabled: false }),
    routine({ kind: "none" }, { id: "r4", name: "Gate", officeId: "o9", office: "atrium" }),
  ];
  const names = (n: Node | null) => (n ? all(n).filter((x) => cls(x, "rs-name")).map(text) : []);
  assert.deepEqual(names(page$("en", { routines }).routinesLately([])), ["LINE", "市場", "Gate"], "all offices: every routine on");
  assert.deepEqual(names(page$("en", { routines, inside: "g1" }).routinesLately([])), ["LINE", "市場"], "inside 助理: its posts' routines");
  assert.deepEqual(names(page$("en", { routines, inside: "o9" }).routinesLately([])), ["Gate"]);
  assert.equal(page$("en", { routines: [routines[2]] }).routinesLately([]), null, "none on: nothing");
  const lately = page$("zh-TW", { routines }).routinesLately([])!;
  assert.equal(lately.attrs.open, true, "open unless closed");
  assert.equal(text(all(lately).find((x) => x.tag === "h3")!), "排程近況");
  // In the reports: first under the heading, before any card; no gray line at the bottom; no box above it.
  const tasks = [{ id: "t1", status: "done", createdBy: "routine", officeId: "p1", updatedAt: at(10), summary: "x", report: { routineId: "r2", summary: "told" } }, { id: "t2", status: "done", quiet: true, createdBy: "routine", officeId: "p1", updatedAt: at(9), summary: "x", report: { routineId: "r1" } }];
  const rep = page$("en", { routines, tasks }).reports()!;
  const kinds = rep.kids.map((k) => (typeof k === "string" ? k : String(k.attrs.class ?? k.tag).split(" ")[0]));
  assert.deepEqual(kinds.slice(0, 3), ["row", "lately", "rep"]);
  assert.doesNotMatch(text(rep), /nothing new \d+ times today/);
  assert.equal(page$("en", { routines: [], tasks: [] }).reports(), null);
  I18N.lang = "en";
});

test("a routine's row says its last run, and when broken why and what to do, once", () => {
  const p = page$("zh-TW");
  const ok = p.routineRow(routine({ kind: "quiet", read: { line: 2 } }), false);
  const last = all(ok).find((x) => cls(x, "rlast"))!;
  assert.equal(text(last), "最近一次看過 line，沒有需要你注意的10:30今天安靜 0 次下次 11:00");
  assert.equal(box(ok), null);
  // Refused: the hub also says it is still shut (`shut`); one red box, the last run's.
  const refused = p.routineRow(routine({ kind: "refused", refused: { connection: "line" } }, { shut: { connection: "line", at: 1 } }), false);
  const boxes = all(refused).filter((x) => cls(x, "undone"));
  assert.equal(boxes.length, 1);
  assert.match(text(boxes[0]), /在本機或區網登入後才能勾/);
  assert.equal(all(boxes[0]).find((n) => n.tag === "a")!.attrs.href, "/connect");
  // A row from a hub that says nothing of its last run is as it was.
  assert.equal(p.routineRow({ id: "r9", enabled: true, when: "09:00", text: "x", office: "Main" }, false).kids.length, 2);
  // Both places draw the same line.
  assert.match(fn("routineRow"), /r\.last \? lastLine\(r\) : null/);
  I18N.lang = "en";
});

test("the rules: every line breaks on a narrow screen, and the way to the Connect page is big enough for a finger", () => {
  assert.match(rule(".rs-head"), /display: flex; flex-wrap: wrap;[^}]*min-width: 0; overflow-wrap: anywhere/);
  assert.match(rule(".rs-head > *"), /min-width: 0/);
  assert.match(rule(".rs"), /min-width: 0/);
  assert.match(rule(".rs-run"), /overflow-wrap: anywhere/);
  assert.match(rule(".undone"), /min-width: 0; overflow-wrap: anywhere/, "the reason and what to do wrap whole");
  assert.match(rule(".rs .do a, .rlast .do a"), /min-height: 44px/);
  assert.match(rule(".rs-status a"), /padding: 4px 0/);
});

test("i18n: what the routines lately say has Chinese, and an old string ends as a sentence", () => {
  I18N.lang = "zh-TW";
  for (const s of ["Routines lately", "Last run", "4 quiet today", "2 not done today", "next run 11:00", "No run ended quietly today.", "For you to do: ", "It starts again by itself once the usage resets."]) assert.match(I18N.tr(s), CJK, s);
  assert.equal(I18N.tr("Open the reading tools for line on the Connect page."), "到「連接」頁打開 line 要用的讀取工具。");
  I18N.lang = "en";
  assert.equal(I18N.tr("4 quiet today"), "4 quiet today");
});

test("when a routine runs next, by the clock the hub runs it by", () => {
  const r = (more: Partial<Routine>): Routine => ({ id: "r", text: "x", at: "", enabled: true, ...more });
  const d = (h: number, m: number, day = 4) => new Date(2026, 11, day, h, m);
  // Every 30 minutes inside 09:00-22:00, last at 10:30:04: next at 11:00, on the minute.
  assert.equal(nextRun(r({ every: 30, from: "09:00", to: "22:00", lastAt: d(10, 30).getTime() + 4000 }), d(10, 47)), d(11, 0).getTime());
  // After the window: the next morning.
  assert.equal(nextRun(r({ every: 30, from: "09:00", to: "22:00", lastAt: d(21, 50).getTime() }), d(22, 5)), d(9, 0, 5).getTime());
  // Times of day, weekdays: Friday 21:30 done, next Monday 08:30.
  assert.equal(nextRun(r({ at: "08:30,21:30", days: [1, 2, 3, 4, 5], lastRun: "2026-12-04 21:30" }), d(21, 40)), new Date(2026, 11, 7, 8, 30).getTime());
  // Owed now (its time passed while the hub was off): now.
  assert.equal(nextRun(r({ at: "09:00", lastRun: "2026-12-03 09:00" }), d(10, 0)), d(10, 0).getTime());
  assert.equal(nextRun(r({ at: "09:00", enabled: false }), d(8, 0)), undefined);
});
