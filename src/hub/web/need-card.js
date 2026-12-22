// One thing that waits on the user, as a card: what kind it is, from which office and since when, its
// title, the office's words (long ones folded until asked for) and, where its buttons are not on this
// page yet, that it is decided on the old page. Read with need-model.js; every word of the office's or
// of somebody's is text. Nothing is answered here yet: the buttons come with their own part.
import { html, useState } from "./lib.js";
import { gated, decides, textOf, titleOf, line, NAME_MAX } from "./need-model.js";

/** A card's kind, in a word. */
export const KIND = { plan: "計畫", land: "合併", stuck: "卡住", pr: "PR", question: "提問", waiting: "終端機", referral: "轉交", refused: "被擋下", branch: "分支", setup: "設定", doc: "文件", held: "排隊" };
/** Words longer than this many lines or characters are folded: their beginning, and a button for all of them. */
export const FOLD_LINES = 3, FOLD_CHARS = 140;
/** Where a card whose buttons are not here yet is decided. */
export const OLD_NEEDS = "/app1#needs";

/** Why a referral waits on the user instead of going straight to the other office: the old page's words (ui/log.js whyWaited), by the office's code. */
export function whyWaited(why) {
  const office = line(why?.office, NAME_MAX), n = (v) => (Number.isFinite(v) ? v : "");
  switch (why?.code) {
    case undefined: return "";
    case "untrusted": return `「${office || "其中一間"}」沒有開放直接交辦，所以先問你。`;
    case "attachments": return "帶著你的檔案，所以先問你。";
    case "outside": return "事情是外面來的（值班、信件、訊息），所以先問你。";
    case "thread": return `同一件事來回 ${n(why.round)} 次了（上限 ${n(why.limit)}），可能在繞圈子，所以先問你。`;
    case "hour": return `這兩間一小時內互相交辦 ${n(why.count)} 次了（上限 ${n(why.limit)}），所以先問你。`;
    case "no-lead": return "另一間找不到人接，所以先問你。";
    default: return "先問過你。";
  }
}

/** How long it has waited, in words; nothing when the office does not say since when. */
export function waited(since, now) {
  if (!Number.isFinite(since) || !Number.isFinite(now)) return "";
  const min = Math.floor(Math.max(0, now - since) / 60_000);
  if (min < 1) return "剛剛";
  if (min < 60) return `等了 ${min} 分鐘`;
  return min < 48 * 60 ? `等了 ${Math.floor(min / 60)} 小時` : `等了 ${Math.floor(min / 1440)} 天`;
}

/** The beginning of words that are folded: FOLD_LINES lines and FOLD_CHARS characters at most, then "…". Words that fit are given back as they are. */
export function shortOf(text) {
  let end = -1;
  for (let i = 0; i < FOLD_LINES; i++) { end = text.indexOf("\n", end + 1); if (end < 0) break; }
  const lines = end < 0 ? text : text.slice(0, end);
  if (lines.length <= FOLD_CHARS) return lines === text ? text : `${lines}\n…`;
  return `${lines.slice(0, FOLD_CHARS)}…`;
}

/** `need`: one card of GET /api/needs. `now`: the time its clock is read at. */
export function NeedCard({ need: n, now }) {
  const [open, setOpen] = useState(false);
  const kind = KIND[n.kind] ?? line(n.kind, 20), title = titleOf(n, now) || kind, office = line(n.office, NAME_MAX), since = waited(n.since, now);
  const text = textOf(n), short = shortOf(text), why = n.kind === "referral" ? whyWaited(n.why) : "";
  return html`<article class=${`need ${decides(n) ? "n-decide" : "n-tell"}`} aria-label=${title}>
    <div class="need-meta"><span class="chip">${kind}</span>${office ? html`<span class="need-office">${office}</span>` : null}${since ? html`<span class="need-since">${since}</span>` : null}</div>
    <h3 class="need-title">${title}</h3>
    ${text ? html`<div class="need-text">${open ? text : short}</div>` : null}
    ${short !== text ? html`<button type="button" class="btn sm need-more" aria-expanded=${String(open)} onClick=${() => setOpen(!open)}>${open ? "收起" : "看全部"}</button>` : null}
    ${why ? html`<div class="need-why">${why}</div>` : null}
    ${gated(n) ? html`<p class="need-note" role="note">合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。</p><a class="btn need-old" href=${OLD_NEEDS}>到舊畫面處理</a>` : null}
  </article>`;
}
