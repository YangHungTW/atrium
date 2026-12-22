// The front desk's conversation on /app2, worked out and not drawn: its rows (the old page's own
// conversation() and fold() of ui/talk.js, so the two pages read the office alike), what became of a
// thing the user said, where every project stands (現況), where the conversation rests once it is drawn
// again, and which answers came to an earlier request and have not been in sight. Functions of what
// they are given and nothing of the browser's: a test asks them directly (test/web-front.test.ts).
import { conversation, fold } from "../ui/talk.js";

/** How many requests are shown before 更早的對話 is pressed, and how many more each press shows (the old page's). */
export const SHOWN = 30, SHOWN_STEP = 30;

/**
 * The conversation as it is drawn. `state`: GET /api/state. `office`: only that office's (its id), `shown`: how many
 * requests in the user's own words. `open`: the requests whose earlier news is unfolded; `keep(p)`: a piece never folded.
 * Answers { offices, more, pieces, rows }: `pieces` as conversation() gives them, `rows` as fold() does.
 */
export function talkOf(state, { office = null, shown = SHOWN, open = new Set(), keep = () => false } = {}) {
  const talk = conversation(state ?? {}, { office, shown });
  return { offices: talk.offices, more: talk.more, pieces: talk.pieces, rows: fold(talk.pieces, { open, keep }) };
}

/** What a thing the user said has come to, in a word under it: null while it is being done, or once it is. */
export function sentStateOf(task) {
  if (task?.status === "queued") return "排隊中";
  if (task?.status === "running") return "處理中…";
  if (task?.status === "cancelled") return "已取消，沒有做";
  return null;
}

const PLAN_NOW = { proposed: "計畫等你核准", gating: "跑關卡中", blocked: "計畫卡住了" };
/**
 * 現況: where every project stands, a line each, from the office's own state and not from anyone's words.
 * `board`: buildBoard()'s answer (null: not read); `needs`: the cards of 待辦. A line is { id, name, text, waits }.
 */
export function nowLines(board, needs = []) {
  if (!board) return [];
  return [...(board.offices ?? []), ...(board.quiet ?? [])].flatMap((c) => {
    const bits = [], members = c.members ?? [];
    if (c.plan) bits.push(PLAN_NOW[c.plan.status] ?? `計畫 ${c.plan.done}/${c.plan.total} 項完成`);
    const working = members.filter((m) => m.state === "working").map((m) => m.name), checked = members.filter((m) => m.checking).map((m) => m.name);
    if (working.length) bits.push(`${working.join("、")} 在做`);
    if (checked.length && c.plan?.status !== "gating") bits.push(`${checked.join("、")} 的工作在驗證`);
    const mine = needs.filter((n) => n.office === c.name), land = mine.filter((n) => n.kind === "land" || n.kind === "branch" || n.kind === "pr").length;
    if (land) bits.push("做完了，等你合併");
    if (mine.length - land) bits.push(`${mine.length - land} 件等你`);
    return bits.length ? [{ id: c.id, name: c.name, text: bits.join(" · "), waits: mine.length > 0 }] : [];
  });
}

/** How far under the conversation's top what the user said last rests (px). */
export const REST = 8;
/**
 * Where the conversation is put once it is drawn again: its scrollTop, or null to leave it where it is.
 * `listHeight`, `viewHeight`: the list's scrollHeight and clientHeight. `lastTop`, `lastHeight`: what the user said
 * last, from the top of the list's content (null: nothing said). `noteHeight`: how far down the view 較早的要求有新回答
 * reaches where it stands over those words (0: not there, or beside them). `scrolledUp`: the reader went up to read,
 * and stays there. `wasAtEnd` with `sawLast` false: 最新 was pressed past those words, and the end is kept.
 * Else: those words no more than a view from the end, it rests at the end; further, at those words, REST under
 * the top. The note over them then: down by no more than shows them whole under it.
 */
export function landing({ lastTop = null, lastHeight = 0, listHeight, viewHeight, noteHeight = 0, wasAtEnd = false, scrolledUp = false, sawLast = true }) {
  if (scrolledUp) return null;
  const end = Math.max(0, listHeight - viewHeight), within = (top) => Math.max(0, Math.min(end, top));
  if (lastTop == null || (wasAtEnd && !sawLast)) return end;
  const at = listHeight - lastTop <= viewHeight ? end : within(lastTop - REST);
  // Where the words stand in the view once put there: under the note, they come down to stand whole under it.
  const top = lastTop - at, covered = noteHeight > 0 && top < noteHeight && top + lastHeight > 0;
  return covered ? within(lastTop - REST - noteHeight) : at;
}
/** How far from its end a list is (px): what a place in it is measured by, whatever is put above. */
export const fromEnd = ({ scrollHeight, scrollTop, clientHeight }) => scrollHeight - scrollTop - clientHeight;

/** The kinds of row that are news of a request. A question follows from no request, and has its card in 待辦. */
const NEWS_KINDS = new Set(["answer"]);
/** How many of what has not been in sight are kept for the tab, and how long a key may be. */
export const NEWS_MOST = 500, NEWS_KEY = 200;
/**
 * The answers that came to a request before the last one and are news: their keys, first to last. `rows`: the
 * conversation as drawn (what is folded into 更早的 N 則進度 is not among them, and is none). `known`: the keys there
 * when the page first had the office's state (null: not yet, so nothing is news); `seen`: those that have been in sight.
 * The last request's own answers are none: where the conversation rests, and 最新, are for them.
 */
export function newsOf(rows, known, seen = new Set()) {
  if (!known) return [];
  const last = (rows ?? []).findLast((p) => p.kind === "asked")?.t.id ?? null;
  return (rows ?? []).filter((p) => NEWS_KINDS.has(p.kind) && p.of && p.of !== last && !known.has(p.key) && !seen.has(p.key)).map((p) => p.key);
}
/** Whether a row has been in sight: 24px of it, or all of a shorter one, between the view's top (under the note) and its bottom. */
export function inSight({ top, bottom }, view, noteHeight = 0) {
  const shows = Math.min(bottom, view.bottom) - Math.max(top, view.top + noteHeight);
  return shows >= Math.min(24, bottom - top);
}
/** What the tab kept of the news not seen (sessionStorage's text), read: a value that is no list of keys is none. */
export function keptNews(text) {
  try { const list = JSON.parse(text ?? "[]"); return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.length <= NEWS_KEY).slice(-NEWS_MOST) : []; } catch { return []; }
}
/** What the row over the conversation says of `n` answers not seen. */
export const newsText = (n) => (n > 1 ? `較早的要求有 ${n} 則新回答` : "較早的要求有新回答");
