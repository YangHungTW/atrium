// The state a person is in, as the page says it: one of five, each a sign of its own shape and a word
// (never the colour alone), and a line in Chinese of what they are at. Worked out from a member of the
// board (buildBoard's) and the cards of 待辦; no drawing here, and nothing of the browser's: a test asks
// these directly. A sixth, 有新結果, comes with the reports: free, with a report of theirs that the user has not read.
//
// The board's own words and the office's English titles are put in the user's words here, when shown:
// the board is Herdr's too and is not changed.
import { needsOf, titleOf, line } from "./need-model.js";

/** The five, in the order they matter to the user: who waits on them first. Each sign is another character, of another shape. */
export const STATES = {
  waiting: { word: "等你", sign: "?" },
  error: { word: "出問題", sign: "!" },
  working: { word: "工作中", sign: "◠" },
  idle: { word: "待命", sign: "–" },
  offline: { word: "離線", sign: "×" },
};
/** The sixth (with "fresh" and "reports" in MOVED, place.js): free, and a report of theirs is not read. A filled circle: no other sign is one. */
export const FRESH = { word: "有新結果", sign: "●" };
/** All six, in the order they matter to the user: 有新結果 after who waits on them and what went wrong, before who is at work. */
export const ORDER = ["waiting", "error", "fresh", "working", "idle", "offline"];
/** How many reports of each person's are not read, by the person's id: a Map. `reports`: the list as the office gave it. */
export function freshOf(reports) {
  const n = new Map();
  for (const r of Array.isArray(reports) ? reports : []) if (r && !r.read && r.employeeId) n.set(r.employeeId, (n.get(r.employeeId) ?? 0) + 1);
  return n;
}
/** From how many minutes free it is said for how long. */
export const LONG_FREE = 10;
const SAYS_MAX = 200;

/** A role's chip as the board has it, in the glossary's words: the lead is 負責人, a check item 驗收. */
export function tagOf(tag) {
  const t = typeof tag === "string" ? tag : "";
  return t === "lead" ? "負責人" : t.replace(/^檢查(?= #\d)/, "驗收");
}

// The office's English titles of what it gives someone to do (src/hub/hub.ts, src/engines/builtin.ts), each with how it is said. What follows the title's own words is somebody's and stays as it is.
const TITLES = [
  [/^Report from (.+?): /, (m) => `${m[1]} 的回報：`], [/^Report from (.+)$/, (m) => `${m[1]} 的回報`],
  [/^Question from (.+)$/, (m) => `${m[1]} 的提問`],
  [/^Message from (.+)$/, (m) => `${m[1]} 的訊息`],
  [/^Meeting results: /, () => "會議結果："], [/^Meeting results$/, () => "會議結果"],
  [/^Meeting: /, () => "會議："], [/^Meeting$/, () => "會議"],
  [/^Routine: /, () => "例行工作："], [/^Routine$/, () => "例行工作"],
  [/^Answer from (.+?): /, (m) => `${m[1]} 的回答：`], [/^Answer from (.+)$/, (m) => `${m[1]} 的回答`],
  [/^Reply from (.+?): /, (m) => `${m[1]} 的回答：`], [/^Reply from (.+)$/, (m) => `${m[1]} 的回答`],
  [/^Review (.+?)'s work: /, (m) => `審查 ${m[1]} 的工作：`], [/^Review:? /, () => "審查："], [/^Review$/, () => "審查"],
  [/^Fix: /, () => "修正："], [/^Fix$/, () => "修正"],
  [/^Briefing$/, () => "到職說明"],
  [/^Handover$/, () => "交接"],
  [/^Plan "(.*)" rejected$/, (m) => `計畫「${m[1]}」被退回`],
  [/^Plan "(.*)" cancelled$/, (m) => `計畫「${m[1]}」已取消`],
  [/^Plan stuck: /, () => "計畫卡住："],
  [/^Plan finished: /, () => "計畫做完了："],
  [/^About the stuck plan /, () => "關於卡住的計畫 "],
  [/^About /, () => "關於 "],
  [/^Not passed on to the other office$/, () => "沒有轉交給另一間辦公室"],
  [/^Not passed on to /, () => "沒有轉交給 "],
];
/** What someone is at, in one line: an English title of the office's in Chinese, the board's own words in the glossary's, anything else as it is. */
export function sayOf(activity) {
  const a = line(activity, SAYS_MAX);
  if (!a) return "";
  if (a === "檢查、整合交出的工作") return "驗證、整合交出的工作";
  for (const [re, to] of TITLES) {
    const m = re.exec(a);
    if (m) return to(m) + a.slice(m[0].length);
  }
  return a;
}

/** How long, for someone free a long time: minutes, then hours. */
export function freeFor(minutes) {
  if (!(minutes >= LONG_FREE)) return "";
  return minutes < 60 ? `${minutes} 分鐘` : `${Math.floor(minutes / 60)} 小時`;
}

/**
 * The state of `m` (a member of the board) with the cards of 待辦 (`needs`; `questions`: the office's, which say who asked):
 * { key, word, sign, says, since, free }. `says`: the line beside it ("" when there is nothing to say). `since`: when the clock
 * beside it began (working, waiting), or null. `free`: for how long they have been free, when that is long.
 *   等你: the board's waiting; says their card's title.
 *   出問題: the board's error, or work of theirs that has not started (a held card): says why.
 *   工作中: at work, or free in their terminal while the office verifies what they handed in.
 *   離線: their terminal is gone. 待命: everything else.
 *   有新結果: 待命, with `fresh` reports of theirs not read (0, as when it is not given: never; the page gives it only with the sixth state on).
 */
export function stateOf(m, needs = [], questions = [], now = Date.now(), fresh = 0) {
  const mine = needsOf(m?.id, needs, questions), is = (key, more = {}) => ({ key, ...STATES[key], says: "", since: null, free: "", ...more });
  if (m?.state === "waiting") {
    const card = mine.find((n) => n.kind !== "held");
    return is("waiting", { says: card ? titleOf(card, now) : sayOf(m.activity), since: m.since ?? null });
  }
  const held = mine.find((n) => n.kind === "held");
  if (m?.state === "error") return is("error", { says: "終端機出錯停住了。點開看對話，或到舊畫面重新啟動。" });
  if (held) return is("error", { says: titleOf(held, now) });
  if (m?.state === "working") return is("working", { says: sayOf(m.activity), since: m.since ?? null });
  if (m?.checking) return is("working", { says: `辦公室驗證中：${sayOf(m.checking.what ?? m.activity)}`, since: m.checking.since ?? null });
  if (m?.state === "offline") return is("offline");
  if (fresh > 0) return { key: "fresh", ...FRESH, says: `有 ${fresh} 則新回報`, since: null, free: "" };
  const minutes = m?.since ? Math.max(0, Math.floor((now - m.since) / 60000)) : null;
  return is("idle", { free: freeFor(minutes) });
}
