// One thing that waits on the user, as a card: what kind it is, from which office and since when, its
// title, the office's words (long ones folded until asked for) and, where its buttons are not on this
// page yet, that it is decided on the old page. A card that lets something through and has its buttons
// here is need-gates.js's from its words down. Read with need-model.js; every word of the office's or
// of somebody's is text.
//
// Its buttons are need-model.js's actionsOf(); what a press does, and everything that must outlive the
// list being read again (what is half written, what is on its way, why it was not taken), is
// need-store.js's. A box's content is the browser's, never React's: drawn again, the card keeps its
// nodes, so a word being picked in an input method and a selection are not touched.
import { html, useEffect, useRef, useState } from "./lib.js";
import { gated, gate, whole, decides, shapeOf, actionsOf, waiterOf, textOf, titleOf, linkOf, itemsOf, planCut, planCounted, planGateOf, planPageOf, line, NAME_MAX } from "./need-model.js";
import { UNTOUCHED, GONE } from "./need-store.js";
import { Gate } from "./need-gates.js";
import { touchy } from "./keyboard.js";
import { MOVED } from "./place.js";
import { enterToSend } from "../ui/dom.js";

/** A card's kind, in a word. */
/** The button of a card of someone who waits in their terminal, once their terminal is on this page. */
export const OPEN_TERMINAL = "開終端機";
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

/** Said beside the box a plan's other gate is written in: what sending it does. */
export const GATE_SENDS = "送出就是核准這份計畫，並改用這個關卡。", GATE_BOX = "核准後要跑的關卡指令";
/** Said on a plan whose words the office cut short: what is not on the card is read on the plan's own page before it is approved. */
export const PLAN_CUT = "這份計畫太長，卡上放不下全部的項目和關卡。核准前先看完整的計畫。", PLAN_PAGE = "看完整的計畫";
/** The same, from an office that gives the number of items and the gate beside the words: those two are on the card whatever was cut. */
export const PLAN_LONG = "這份計畫太長，卡上放不下全部的項目。核准前先看完整的計畫。", PLAN_GATE = "關卡：", PLAN_NO_GATE = "沒有關卡指令";
/** Where the old page has what this page has not yet: a terminal, the settings. */
export const OLD_TERMINAL = "/app1#board", OLD_SETTINGS = "/app1#set";

// The boxes on the page that hold one card's words (its box in 待辦 and, for a question, its box in the front desk's conversation,
// both in sight on a wide page): what is written in one is in the others at every letter, so that what is sent is what is seen.
const BOXES = new Map();
/** `el` is a box of these words (`of`: the card's id and which words) from now until what this gives back is called. */
export function boxOf(el, of) {
  const set = BOXES.get(of) ?? new Set();
  BOXES.set(of, set.add(el));
  return () => { set.delete(el); if (!set.size && BOXES.get(of) === set) BOXES.delete(of); };
}
/** What was just written in `el` is put in every other box of the same words: their content is the browser's, so nothing is drawn again. */
export function shareWords(el, of) { for (const other of BOXES.get(of) ?? []) if (other !== el && other.value !== el.value) other.value = el.value; }
/** The name of a card's words among the boxes: a reason, a gate's command and an answer are kept apart, as the store keeps them. */
export const wordsOf = (id, kind) => `${kind === "reason" || kind === "gate" ? kind : "own"}\n${id}`;

/**
 * The box of a card: for a reason, or for an answer in the user's own words (`label` and `placeholder` say another use: a rule). Its content is put back from the store when it
 * appears and kept there at every letter. Enter sends as the box under a conversation does (say.js): never while a word is
 * being picked, and on a phone Enter is a new line and the button sends.
 */
export function Write({ need, open, store, busy, label: named = null, placeholder = null }) {
  const box = useRef(null), doing = useRef(null), of = wordsOf(need.id, open.kind);
  doing.current = () => store.press(need, actionsOf(need).find((a) => a.label === open.label) ?? {});
  useEffect(() => {
    const el = box.current;
    el.value = store.draft(need.id, open.kind);
    enterToSend(el, () => doing.current(), { touch: touchy });
    // Opened by a press, it is written in at once. One that was open before the page was loaded again waits to be pressed into.
    if (!open.back) el.focus({ preventScroll: true });
    return boxOf(el, of);
  }, []);
  const label = named ?? (open.kind === "reason" ? `${open.label}的原因` : "用自己的話回答");
  return html`<textarea ref=${box} class="need-box" rows="2" aria-label=${label} placeholder=${placeholder ?? (open.kind === "reason" ? "寫原因…" : "寫你的回答…")} disabled=${busy} onInput=${(e) => { store.keepDraft(need.id, e.currentTarget.value, open.kind); shareWords(e.currentTarget, of); }}></textarea>`;
}

/**
 * Where the keyboard is while a button waits for its second press: on the way out of it (先不要, 取消), so that Enter pressed twice sends
 * nothing; and, once out of it by that button or by Escape, on the button that asked again, not on the page. `ask`: what waits (the store's),
 * `cancel`: the way out. Gives `out`, the ref of the way out; `at(name)`, the ref of a button that may ask, by what the store calls its question;
 * `keys`, what the row does with a key. A card drawn with its question already there takes the keyboard from nowhere, and neither does a list read again.
 */
export function useAsked(ask, cancel) {
  const out = useRef(null), buttons = useRef({}), was = useRef(ask);
  useEffect(() => {
    const from = was.current;
    was.current = ask;
    if (ask) { if (ask !== from) out.current?.focus({ preventScroll: true }); return; }
    // Back on the button that asked, unless the keyboard has gone somewhere else meanwhile. Sent, that button is disabled and takes nothing.
    const b = buttons.current[from], doc = b?.ownerDocument;
    if (b?.isConnected && (!doc.activeElement || doc.activeElement === doc.body)) b.focus({ preventScroll: true });
  }, [ask]);
  return {
    out,
    at: (name) => (el) => { if (el) buttons.current[name] = el; },
    keys: (e) => { if (ask && e.key === "Escape") { e.stopPropagation(); cancel(); } },
  };
}

/**
 * What can be done on a card: its buttons, the box one of them opens, what waits for a second press, and what came of a press.
 * Beside what cannot be done here, why and where it can. `s`: the card's state in the store. `on.person({ id })` opens a person's panel.
 * `on.terminal({ id })` opens it at their terminal, where someone waits to be answered (with "person" in MOVED; without, the old page is where that is).
 */
function Acts({ need: n, s, store, on = {} }) {
  const shape = shapeOf(n), acts = actionsOf(n), busy = !!s.sending || s.locked, who = n.kind === "waiting" ? waiterOf(n) : null, name = who?.name || "對方";
  const press = (a) => () => store.press(n, a), cancel = () => store.cancel(n.id), asking = useAsked(s.ask, cancel);
  // A button that asks to be pressed again stands where it stood: the second press of a double press is not taken for the answer (as need-gates.js's Asked).
  // Options are somebody's words, one to a line; the office's own answers stand in a row.
  const column = shape === "question" || shape === "waiting-choice";
  const button = (a) => {
    const asked = a.twice && s.ask === a.label, opened = s.open?.label === a.label;
    return html`<button key=${a.label} ref=${a.twice || a.dismiss ? asking.at(a.dismiss ? "skip" : a.label) : null} type="button" class=${`btn${a.danger ? " danger" : ""}${opened || asked ? " primary" : ""}`} disabled=${busy} aria-busy=${s.sending === a.label ? "true" : null} aria-expanded=${a.reason || a.own || a.gate ? String(opened) : null} onClick=${(e) => { if (!(asked && e?.detail > 1)) press(a)(); }}>${asked ? a.sure ?? `確定${a.label}？` : opened && (a.own || a.gate) ? "送出" : a.label}</button>`;
  };
  const skip = acts.find((a) => a.dismiss), any = acts.length || who || shape === "doc" || shape === "setup";
  if (!any) return null;
  const gating = s.open?.kind === "gate", count = shape === "plan" ? itemsOf(n) : null, cut = shape === "plan" && planCut(n), page = cut ? planPageOf(n) : null;
  // Cut short, with the office's own number: the gate is said here too (in words that were not cut it is their last line).
  const told = cut && planCounted(n), planGate = told ? planGateOf(n) : null;
  return html`
    ${shape === "waiting-terminal" ? html`<p class="need-note" role="note">要在 ${name} 的終端機裡回答。</p>` : null}
    ${cut ? html`<p class="need-how" role="note">${told ? PLAN_LONG : PLAN_CUT}${page ? html`<a href=${page} target="_blank" rel="noopener">${PLAN_PAGE}</a>` : null}</p>` : null}
    ${count ? html`<p class="need-how need-count">共 ${count} 個項目</p>` : null}
    ${told ? html`<p class="need-how need-gate">${planGate ? `${PLAN_GATE}${planGate}` : PLAN_NO_GATE}</p>` : null}
    ${s.open ? html`<${Write} key=${s.open.label} need=${n} open=${s.open} store=${store} busy=${busy} label=${gating ? GATE_BOX : null} placeholder=${gating ? "例如 npm test" : null} />` : null}
    ${gating ? html`<p class="need-how" role="note">${GATE_SENDS}</p>` : null}
    ${s.note ? html`<div class="need-say bad" role="alert">${s.note}</div>` : null}
    ${s.ask === "skip" ? html`<div class="need-acts" role="group" aria-label="確認略過" onKeyDown=${asking.keys}>
      <button type="button" class="btn primary" disabled=${busy} onClick=${press(skip)}>先不處理，這張卡收起來</button><button ref=${asking.out} type="button" class="btn" disabled=${busy} onClick=${cancel}>取消</button>
    </div>` : html`<div class=${`need-acts${column ? " col" : ""}`} role="group" aria-label="這張卡可以做的事" onKeyDown=${asking.keys}>
      ${shape === "doc" ? html`<button type="button" class="btn" disabled=${busy} aria-busy=${s.sending === "打開文件" ? "true" : null} onClick=${() => store.openDoc(n)}>打開文件</button>` : null}
      ${acts.map(button)}
      ${s.open || (s.ask && s.ask !== "skip") ? html`<button ref=${s.open ? null : asking.out} type="button" class="btn" disabled=${busy} onClick=${cancel}>${s.open ? "取消" : "先不要"}</button>` : null}
      ${who?.id ? html`<button type="button" class="btn" onClick=${() => on.person?.({ id: who.id })}>看 ${name} 的對話</button>` : null}
      ${who?.id && on.terminal && MOVED.includes("person") ? html`<button type="button" class="btn" onClick=${() => on.terminal({ id: who.id })}>${OPEN_TERMINAL}</button>`
        : who ? html`<a class="btn" href=${OLD_TERMINAL}>到舊畫面開終端機</a>` : null}
      ${shape === "setup" ? html`<a class="btn" href=${OLD_SETTINGS}>去設定這間辦公室</a>` : null}
      ${shape === "held" ? html`<a class="btn" href=${OLD_SETTINGS}>去設定</a>` : null}
    </div>`}
    ${s.sending ? html`<div class="need-say" role="status">送出中…</div>` : null}
    ${s.sent && !s.sending ? html`<div class="need-say" role="status">${s.locked ? `已送出「${s.sent}」` : `已送出「${s.sent}」，辦公室收下了。`}</div>` : null}
    ${s.why ? html`<div class="need-say bad" role="alert">${s.why}</div>` : null}`;
}

/**
 * `need`: one card of GET /api/needs. `now`: the time its clock is read at. `store`: need-store.js's, and `s` this card's state in it; without a store the card is only read.
 * `current`: the address names this card: it is marked, its words are all shown, and it is brought into sight once (not again when the list is read).
 */
export function NeedCard({ need: n, now, store = null, s = UNTOUCHED, on, current = false }) {
  // What is decided by is in the card's words (the files that clash, what the office ran on a branch): they are shown whole from the start, where the card is decided here.
  const clash = whole(n);
  const [open, setOpen] = useState(current || clash), el = useRef(null), link = linkOf(n.id);
  useEffect(() => { if (clash) setOpen(true); }, [clash]);
  useEffect(() => {
    if (!current) return;
    setOpen(true);
    el.current?.scrollIntoView({ block: "start" });
  }, [current]);
  const kind = KIND[n.kind] ?? line(n.kind, 20), title = titleOf(n, now) || kind, office = line(n.office, NAME_MAX), since = waited(n.since, now);
  const text = textOf(n), short = shortOf(text), why = n.kind === "referral" ? whyWaited(n.why) : "";
  return html`<article ref=${el} class=${`need ${decides(n) ? "n-decide" : "n-tell"}${current ? " current" : ""}`} aria-label=${title} aria-current=${current ? "true" : null}>
    <div class="need-meta"><span class="chip">${kind}</span>${office ? html`<span class="need-office">${office}</span>` : null}${since ? html`<span class="need-since">${since}</span>` : null}${link ? html`<a class="need-link" href=${link} aria-label="這張卡的網址" title="這張卡的網址">#</a>` : null}</div>
    <h3 class="need-title">${title}</h3>
    ${text ? html`<div class="need-text">${open ? text : short}</div>` : null}
    ${short !== text ? html`<button type="button" class="btn sm need-more" aria-expanded=${String(open)} onClick=${() => setOpen(!open)}>${open ? "收起" : "看全部"}</button>` : null}
    ${why ? html`<div class="need-why">${why}</div>` : null}
    ${gated(n) ? html`<p class="need-note" role="note">合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。</p><a class="btn need-old" href=${OLD_NEEDS}>到舊畫面處理</a>` : null}
    ${gate(n) ? html`<${Gate} need=${n} s=${s} store=${store} />`
    : s.gone ? html`<div class="need-say bad" role="alert">${GONE}</div>` : store && !gated(n) ? html`<${Acts} need=${n} s=${s} store=${store} on=${on} />` : null}
  </article>`;
}
