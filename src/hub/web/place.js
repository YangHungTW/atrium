// Where the page is: its tabs, which of them are written again, and the same place in the page as it
// was. No drawing here, and nothing of the browser's: a test asks these directly.
import { decides } from "./need-model.js";

/** The phone's tabs, in their order; 設定 comes after them. */
export const TABS = [["board", "工作中"], ["needs", "待辦"], ["chat", "前台"], ["reports", "回報"], ["plan", "計畫"], ["docs", "文件"]];
export const TITLES = { board: "工作中", needs: "待辦", reports: "回報", plan: "計畫", docs: "文件", set: "設定", chat: "前台" };
/** The tabs written again so far: every other one says so and leads to the old page. A part moved adds its tab here. */
export const MOVED = ["board", "talk", "say", "cards", "links", "needs", "states", "gates"];
// The front desk's conversation and its box (front.js). On a line of its own: tests of the parts before it give the page
// the line above with one name taken out, to the letter. Without this line the front desk says it is not moved yet.
MOVED.push("chat");
// The reports (reports.js): the list in the right column and under a phone's 回報. On a line of its own, as the one above
// is. Without this line the reports say they are not moved yet and lead to the old page.
MOVED.push("reports");
// The sixth state, 有新結果 (state.js): someone free with a report of theirs not read. On a line of its own, as the two above
// are. Without this line, or without the one above, a person is in one of the five states, as before.
MOVED.push("fresh");
// Replying to one answer of the front desk's conversation (front.js): 回覆 under each answer, and over the box the line that
// says which one is being replied to. On a line of its own, as the three above are. Without this line there is neither.
MOVED.push("reply");
// Taking back what the user said and nobody has begun to read (front-item.js): 收回 and 改 under what waits its turn in the
// front desk's conversation. On a line of its own, as the four above are. Without this line there is neither button.
MOVED.push("queue");
// A person's panel with its head, and their terminal in it, live and only read (person-head.js, term.js, term-read.js). On a line
// of its own, as the five above are. Without this line the panel is a name, 關閉 and their conversation, as it was.
MOVED.push("person");
// 停止 in the head of that panel, while the person is at work (stop.js). On a line of its own, as the six above are. Without this
// line the head has 說話 and 關閉 alone.
MOVED.push("stop");
/**
 * What is written again and is no tab, by its name in MOVED: "talk" is a person's conversation, in their panel;
 * "say" is the box under it that speaks to them. Without "say" the conversation is read only and says where to answer: the old page.
 * "cards" draws a message between people in it as a card (from whom to whom). Without "cards" each is drawn as it was: the office's as one kind, a tool as a line.
 * "links" gives a card of a message that went out, and that the office took, a button that leads to it where it arrived (the other's conversation). Without "links" the cards are as they were without it.
 * "states" says the state a person on the floor is in as state.js has it (a sign and a word, and a line in Chinese). Without "states" a person is drawn as before.
 * "gates" gives the cards that let something through (allowing what was refused, landing, a pull request) their buttons, kind by kind as each is written again
 * (need-model.js HERE). Without "gates", and for a kind not there yet, such a card says it is decided on the old page and leads there.
 * "fresh" is the sixth state, 有新結果: someone free who has a report not read, on the floor only (it needs "reports" too). Without "fresh" there are five.
 * "reply" is 回覆 under an answer of the front desk's conversation and 正在回 over its box (it needs "chat"). Without "reply" what is said there replies to nothing.
 * "queue" is 收回 and 改 under what the user said there that still waits its turn (it needs "chat"). Without "queue" it waits and cannot be taken back here.
 * "person" is the head of a person's panel and their terminal in it, live and only read (it needs "talk"). Without "person" the panel is their conversation alone.
 * "stop" is 停止 in that head, which asks the office to have someone at work stop (it needs "person"). Without "stop" there is no such button.
 */
export const PARTS = { talk: "個人對話", say: "對一個人說話", cards: "訊息卡", links: "跳到對方的對話", states: "人的狀態", gates: "放行和合併", fresh: "有新結果", reply: "回覆對象", queue: "收回排隊的話", person: "終端機", stop: "停止" };

/** The tab an address names (#plan/<id> is 計畫; #ask is the front desk's, as on the old page); 工作中 when it names none. */
export function tabOf(hash) {
  const t = String(hash ?? "").replace(/^#/, "").split("/")[0];
  return t === "ask" ? "chat" : TITLES[t] ? t : "board";
}
/** Wide, 待辦 and 回報 are the right column and the front desk the middle: on the screen already, so the floor shows 工作中. */
export const shownTab = (tab, wide) => (wide && (tab === "needs" || tab === "reports" || tab === "chat") ? "board" : tab);
/** The tabs of the bar at the side: wide, only what is not on the screen already. */
export const sideTabs = (wide) => (wide ? ["board", "plan", "docs"] : ["board", "needs", "chat", "plan", "docs"]);
/** The same place in the page as it was: /app1 with what follows # unchanged (a tab, or a plan by its id). */
export function oldPage(hash) {
  const at = String(hash ?? "").replace(/^#/, "");
  return at ? `/app1#${at}` : "/app1";
}
/**
 * How many wait on a tab: the cards of 待辦 that are the user's to decide (what only tells is not counted); the reports that want an
 * answer, else the unread ones. Without "reports" in `moved` the reports are not here to be read or answered, and their tab has no
 * number (待辦 keeps its own without "needs": its cards still wait, on the old page).
 */
export function countOf(tab, office, moved = MOVED) {
  if (tab === "needs") return office.needs.filter(decides).length;
  if (tab === "reports") return moved.includes("reports") ? office.reports.filter((r) => r.owed).length || office.unread : 0;
  return 0;
}
/** What the mark at the top says of the line to the hub. */
export function liveText(office, now) {
  if (office.error || office.signIn) return "離線";
  const ago = office.lastOk ? Math.round((now - office.lastOk) / 1000) : null;
  return ago == null ? "連線中…" : ago < 6 || office.live ? "LIVE" : `${ago} 秒前`;
}
/** Why /app could not be changed over, and what to do, in the user's words: by what the hub answered (or that it did not). */
export function whyNot(status) {
  if (!status) return "連不到 Atrium，所以沒有改。等上面的燈回到 LIVE 再按一次。";
  if (status === 401) return "這個瀏覽器還沒有登入，所以不能改 /app 開哪個畫面。先開舊畫面，照畫面上的指示登入，再回來按一次。";
  if (status === 403) return "Atrium 拒絕了這次更改：從這個網址或這台裝置不能改設定。請在裝 Atrium 的那台 Mac 上，用瀏覽器開這一頁再按一次。";
  return `Atrium 回了 ${status}，沒有改。再按一次；還是不行就先用舊畫面。`;
}

/**
 * The board as the floor shows it. Main is the hub's own fallback and no office of the user's: on the floor only while someone works there.
 * `reports`: the office's reports as read. With the sixth state on ("fresh" and "reports" in `moved`), an office where everyone is free
 * and someone has a report not read (they are 有新結果) is not among the folded ones: it stands after the offices at work, so that who
 * has something new is seen without unfolding. Once the reports are read it is folded again.
 */
/** The states in which someone is not free (state.js stateOf): one of these, or work of theirs being verified, and they are not 有新結果. */
const BUSY = new Set(["waiting", "error", "working", "offline"]);
export function onTheFloor(board, { reports = null, moved = MOVED } = {}) {
  const quiet = board.quiet.filter((c) => c.id !== "main" || c.members.length);
  if (!moved.includes("fresh") || !moved.includes("reports")) return { ...board, quiet };
  const news = new Set((Array.isArray(reports) ? reports : []).filter((r) => r && !r.read && r.employeeId).map((r) => r.employeeId));
  const up = news.size ? quiet.filter((c) => c.members.some((m) => news.has(m.id) && !BUSY.has(m.state) && !m.checking)) : [];
  return up.length ? { ...board, offices: [...board.offices, ...up], quiet: quiet.filter((c) => !up.includes(c)) } : { ...board, quiet };
}
