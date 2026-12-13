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
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, any>; kids: (Node | string)[] };
const text = (n: Node | string | null): string => (n == null ? "" : typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];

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
const CJK = /[一-鿿]/;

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
