// One row of the front desk's conversation, drawn from a row of front-model.js's talkOf() and nothing
// else: what the user said (to whom, when, what it replied to, and what became of it), whom it was
// passed to, an answer (as written: md.js), the report the desk put in its own words (a line that
// opens to the original), who is at work on it (a button to them), and the row that folds what came
// before a request's newest answer. A row whose words and state are as they were is not drawn again:
// its nodes stay, and so does what a reader has marked in them.
//
// And what someone asks the user (AskRow): a question with its answers as buttons and a box for the
// user's own words, or a choice their terminal waits on, which has the buttons alone. The same question
// has a card in 待辦 (need-card.js); what is half written, what is on its way and why it was not taken
// are need-store.js's, one record for the two of them. The box's content is the browser's, never React's.
import { beforeSaid } from "./things.js";
import { html, memo, useEffect, useRef, useState, useSyncExternalStore } from "./lib.js";
import { sentStateOf } from "./front-model.js";
import { ASKED_STATE, isLate, firstLine, withdraw, takenBack, keepTakenBack, giveBack, NOT_BACK } from "./front-store.js";
import { MOVED } from "./place.js";
import { Md, Answer } from "./md.js";
import { SentFiles, DocCards } from "./front-files.js";
import { faceUrl } from "./person.js";
import { timeOf } from "./talk-item.js";
import { line, OPTION_MAX } from "./need-model.js";
import { UNTOUCHED, GONE } from "./need-store.js";
import { boxOf, shareWords, wordsOf } from "./need-card.js";
import { touchy } from "./keyboard.js";
import { enterToSend } from "../ui/dom.js";

/** The day and the time of `at` (ms), as the reader's clock has them: 12/22 16:36. */
export const dayTime = (at) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()} ${timeOf(at)}`; };
const When = ({ at }) => html`<time dateTime=${new Date(at).toISOString()}>${dayTime(at)}</time>`;

/** The face of whoever a row is of: as the floor has them now, else as the office kept it of someone who left. No badge here. */
function Face({ id, seed, state = "idle" }) {
  return html`<div class=${`av s-${state}`} aria-hidden="true"><img src=${faceUrl(seed ?? id)} alt="" draggable="false" /></div>`;
}

/** Why a thing said waits its turn, and the way to who has it: their own conversation, where it is seen to have got to them. */
export const busyText = (name) => `${name} 正在忙，輪到這一則才會讀`, seeText = (name) => `看 ${name} 的對話`;
/** The words the row that folds says: closed, and open. */
export const earlierText = (n, open) => (open ? `收起更早的 ${n} 則進度` : `更早的 ${n} 則進度`);
/** What stands where an answer has no words. */
export const noAnswer = (t) => (t.status === "failed" ? "沒有做完" : "結束了，沒有留下回報");

/**
 * Over the first of the rows of one matter that stand together: the matter's number and name (things.js), on a ground that is one
 * of six, so that two matters are told apart by words and not by colour alone. `mine`: it stands over what the user said, at the right.
 */
export const ThingTag = ({ x, mine = false }) => html`<div class=${`thing-tag c${x.colour}${mine ? " mine" : ""}`} data-thing=${x.id}><span class="no">${x.no}</span>${x.name}</div>`;

/** The button under an answer that replies to it: the old page's own names. An answer the front desk passed on names the lead who gave it, to whom the office sends the reply. */
/** Over an answer that was written before what the user said next of the same matter (things.js): it may not have taken that in. `at`: when that was said. */
export const lateText = (at) => `寫於你 ${timeOf(at)} 那句話之前`;
export const REPLY = "回覆", replyText = (lead) => (lead ? `${REPLY} ${lead}` : REPLY);
/** What a reply to an answer is kept as (front-store.js's replyOf): the office's id of it, its first line, and whom the reply goes to. */
export const replyTo = (p, lead = null) => ({ task: p.t.id, line: firstLine(p.t.summary || noAnswer(p.t)), name: lead || p.name });

/**
 * `p`: the row. `face`: { seed, state } of whoever it is of (null: none is drawn), `here`: they are on the floor, so
 * their conversation can be opened. `on`: { person(id), fold(of, open), reply(what) }, the same object from one drawing to the next:
 * with on.reply an answer has 回覆 under it. `lead`: the name of the lead whose answer the front desk passed on in this one.
 */
/** Under what the user said that still waits its turn ("queue" in MOVED): the two buttons, what is asked before it is taken back, and what stands there once it is. */
export const TAKE_BACK = "收回", EDIT = "改", NOT_NOW = "先不要", TAKEN_BACK = "已收回，沒有送出", EDIT_NOTE = "改好再送出會排到最後";
export const takeBackAsk = (name) => `收回這一則？${name} 還沒讀到。`, filesAgain = (n) => `原本附的 ${n} 個檔要重新附`;
/** What a request taken back replied to, as the box takes a reply (front-store.js's replyOf): null when it replied to nothing that is still there to reply to. */
export const backTo = (replyTo, name) => (!replyTo || typeof replyTo.id !== "string" || replyTo.kind === "question" ? null : { task: replyTo.id, line: firstLine(replyTo.excerpt ?? ""), name });

/**
 * `p`: the row of what the user said. While it waits its turn: 收回 (asked once: 收回 and 先不要, the latter focused) and 改 (taken
 * back, and its words given back to the box with what it replied to: on.reply). What the office answered when it could not be is
 * said here and stays; so does what is said of one taken back to be written again. Nothing is drawn of a row that never waited.
 */
function Queued({ p, on = {} }) {
  const t = p.t, [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [why, setWhy] = useState(null), [done, setDone] = useState(null), no = useRef(null);
  useEffect(() => { if (ask) no.current?.focus(); }, [ask]);
  const take = async (edit) => {
    setAsk(false); setBusy(true);
    const r = await withdraw(t.id);
    setBusy(false);
    if (!r.ok) return void setWhy((NOT_BACK[r.why] ?? NOT_BACK.failed)(p.name));
    setWhy(null);
    const kept = { edit, files: edit ? r.attachments : 0 };
    keepTakenBack(t.id, kept); setDone(kept);
    if (!edit) return;
    giveBack({ text: r.text, officeId: t.assigneeRole === "desk" || r.replyTo ? "" : t.officeId });
    const to = backTo(r.replyTo, p.name);
    if (to) on.reply?.(to);
  };
  const was = done ?? (t.status === "cancelled" ? takenBack()[t.id] ?? null : null), waits = t.status === "queued" && !done;
  if (!waits && !why && !was?.edit) return null;
  return html`<div class="queued">
    ${why ? html`<div class="queued-why" role="alert">${why}</div>` : null}
    ${was?.edit ? html`<div class="queued-note" role="status">${EDIT_NOTE}${was.files ? `；${filesAgain(was.files)}` : ""}</div>` : null}
    ${!waits ? null : ask ? html`<div class="queued-ask" role="group" aria-label=${TAKE_BACK}><span>${takeBackAsk(p.name)}</span>
        <button type="button" class="btn sm" onClick=${() => take(false)}>${TAKE_BACK}</button><button ref=${no} type="button" class="btn sm" onClick=${() => setAsk(false)}>${NOT_NOW}</button></div>`
      : html`<div class="queued-acts"><button type="button" class="btn sm" disabled=${busy} onClick=${() => setAsk(true)}>${TAKE_BACK}</button><button type="button" class="btn sm" disabled=${busy} onClick=${() => take(true)}>${EDIT}</button></div>`}
  </div>`;
}

function Row({ p, face = null, here = false, on = {}, lead = null }) {
  // The row that folds is of no one: it has no task.
  const t = p.t, who = face ? html`<${Face} id=${t.assigneeId} seed=${face.seed} state=${face.state} />` : null;
  if (p.kind === "asked") {
    // Being done, who does it stands under it (a row of its own): only what waits its turn, or was cancelled, is said here.
    const queue = MOVED.includes("queue"), state = t.status === "running" ? null : queue && t.status === "cancelled" && takenBack()[t.id] ? TAKEN_BACK : sentStateOf(t);
    return html`<article class="fi me" aria-label="你說的" data-asked=${t.id}><div class="bub">
      <div class="who">你 → ${p.name} · <${When} at=${p.at} /></div>
      ${t.replyTo?.excerpt ? html`<div class="quoted">${t.replyTo.excerpt}</div>` : null}
      ${p.text ? html`<div class="tx">${p.text}</div>` : null}
      <${SentFiles} list=${t.attachments} />
      ${state ? html`<div class=${`state${p.cancelled ? " off" : ""}`} role="status">${state}</div>` : null}
      ${t.status === "queued" ? html`<div class="state-why">${busyText(p.name)}${here ? html`<button type="button" class="btn sm" onClick=${() => on.person?.(t.assigneeId)}>${seeText(p.name)}</button>` : null}</div>` : null}
      ${queue ? html`<${Queued} p=${p} on=${on} />` : null}
    </div></article>`;
  }
  if (p.kind === "passed") return html`<div class="fi passed">→ ${p.name}：${t.title}</div>`;
  const late = p.kind === "answer" ? beforeSaid(t) : null;
  if (p.kind === "answer") return html`<article class=${late ? "fi late" : "fi"} aria-label=${`${p.name} 的回答`} data-piece=${p.key} data-of=${p.of ?? null}>${who}<div class="bub">
    <div class="who"><span class="nm">${p.name}</span><${When} at=${p.at} /></div>
    ${late ? html`<div class="late-note" role="note">${lateText(late)}</div>` : null}
    ${t.summary ? html`<${Answer} text=${t.summary} report=${t.report} />` : html`<div class="none">${noAnswer(t)}</div>`}
    <${DocCards} docs=${t.report?.docs} />
    ${on.reply ? html`<button type="button" class="btn sm reply-to" onClick=${() => on.reply(replyTo(p, lead))}>${replyText(lead)}</button>` : null}
  </div></article>`;
  if (p.kind === "relayed") return html`<details class="fi passed relayed"><summary>${p.name} 回報了，前台整理給你 · 看原文</summary><div class="bub"><${Answer} text=${t.summary ?? ""} report=${t.report} /></div></details>`;
  if (p.kind === "going") return html`<div class="fi">${who}<button type="button" class="bub going" disabled=${!here} onClick=${() => on.person?.(t.assigneeId)}>
    ${p.name} · ${t.status === "running" ? "處理中…" : "排隊中"}${p.also ? `　另有 ${p.also} 件排隊` : ""}
  </button></div>`;
  if (p.kind === "earlier") return html`<button type="button" class="fi passed fold" data-earlier=${p.of} aria-expanded=${String(p.open)} onClick=${() => on.fold?.(p.of, !p.open)}>${earlierText(p.n, p.open)}</button>`;
  return null;
}

/** What of a row is drawn: while this is the same, the row is. (The rows themselves are made anew each time the office is read.) */
function drawnOf(p) {
  const t = p.t ?? {}, said = p.kind === "answer" || p.kind === "relayed";
  // An answer's words are no part of the row of what was asked: that row stays when they come.
  const files = p.kind === "asked" ? (t.attachments ?? []).map((a) => a.id).join("\n") : "", docs = p.kind === "answer" ? (t.report?.docs ?? []).map((d) => `${d.root}\n${d.path}`).join("\n") : "";
  return [p.key, p.kind, p.name, p.at, p.text, p.also, p.n, p.open, p.cancelled, p.of, t.id, t.assigneeId, t.status, t.title, t.replyTo?.excerpt, files, docs, ...(said ? [t.summary, t.report?.missing, t.report?.spent?.until, beforeSaid(p.t)] : [])];
}
/** Drawn again only when what it shows is other than it was: every other row's nodes stay as they are. */
export function sameRow(a, b) {
  if (a.on !== b.on || a.here !== b.here || (a.lead ?? null) !== (b.lead ?? null) || a.face?.seed !== b.face?.seed || a.face?.state !== b.face?.state) return false;
  if (a.p === b.p) return true;
  const x = drawnOf(a.p), y = drawnOf(b.p);
  return x.every((v, i) => v === y[i]);
}
export const FrontRow = memo(Row, sameRow);

// ---- what someone asks the user ----

/** The card of 待辦 a row of the conversation is: a question's (the office's id for it), or the terminal's own. */
export const needOf = (p) => ({ id: p.need ?? `question:${p.q.id}`, kind: p.terminal ? "waiting" : "question" });
/** The answers offered, each as a button of the store's: named as its card in 待辦 names it, and sending the answer whole. */
export const picksOf = (p) => (Array.isArray(p.q?.options) ? p.q.options : []).filter((o) => typeof o === "string" && o).map((o) => ({ label: line(o, OPTION_MAX) || o.slice(0, OPTION_MAX), send: o, shown: o }));
/** The user's own words: sent from the box that is always there, as the card in 待辦 sends them from the one it opens. */
export const OWN = Object.freeze({ label: "用自己的話", send: "", own: true, always: true });
/** What is half written on this question, wherever it was written, put in the box; a box that has it already is left alone (the caret stays). */
export function fill(el, store, id) { const kept = store.draft(id, "own"); if (el && el.value !== kept) el.value = kept; }

function Ask({ p, face = null, store = null }) {
  const need = needOf(p), box = useRef(null), send = useRef(null);
  const s = useSyncExternalStore(store?.subscribe ?? (() => () => {}), () => store?.of(need.id) ?? UNTOUCHED, () => store?.of(need.id) ?? UNTOUCHED);
  const busy = !store || !!s.sending || s.locked || s.gone, picks = picksOf(p);
  send.current = () => store?.press(need, OWN);
  useEffect(() => {
    const el = box.current;
    if (!el || !store) return;
    fill(el, store, need.id);
    enterToSend(el, () => send.current(), { touch: touchy });
    // Its box in 待辦, when that is open beside this one, has the same words at every letter (need-card.js).
    return boxOf(el, wordsOf(need.id, "own"));
  }, [store, need.id]);
  // Why it was not taken goes once it is written on again, in 待辦 or here; then what is in the box may be the other one's: taken up when the box is come to.
  return html`<article class="fi ask" aria-label=${`${p.name} ${p.terminal ? "在終端機裡等你選" : "問你"}`} data-piece=${p.key}>
    ${face ? html`<${Face} id=${p.t?.assigneeId} seed=${face.seed} state=${face.state} />` : null}
    <div class="bub">
      <div class="who"><span class="nm">${p.name} ${p.terminal ? "在終端機裡等你選" : "問你"}</span>${p.at ? html` · <${When} at=${p.at} />` : null}</div>
      ${p.terminal ? html`<div class="tx">${p.q.text}</div>` : html`<${Md} text=${p.q.text} />`}
      ${picks.length ? html`<div class="picks" role="group" aria-label="可以選的回答">
        ${picks.map((a, i) => html`<button key=${i} type="button" class="btn pick" disabled=${busy} aria-busy=${s.sending === a.label ? "true" : null} onClick=${() => store.press(need, a)}>${a.shown}</button>`)}
      </div>` : null}
      ${p.terminal ? null : html`<div class="own">
        <textarea ref=${box} rows="1" aria-label="用自己的話回答" placeholder=${picks.length ? "或用自己的話回答" : "你的回答"} disabled=${busy} onFocus=${(e) => fill(e.currentTarget, store, need.id)} onInput=${(e) => { store.keepDraft(need.id, e.currentTarget.value, "own"); shareWords(e.currentTarget, wordsOf(need.id, "own")); }}></textarea>
        <button type="button" class="btn" disabled=${busy} aria-busy=${s.sending === OWN.label ? "true" : null} onClick=${() => send.current()}>送出</button>
      </div>`}
      ${s.note ? html`<div class="say bad" role="alert">${s.note}</div>` : null}
      ${s.sending ? html`<div class="say" role="status">送出中…</div>` : null}
      ${s.sent && !s.sending ? html`<div class="say" role="status">已送出</div>` : null}
      ${s.gone ? html`<div class="say bad" role="alert">${GONE}</div>` : null}
      ${s.why ? html`<div class="say bad" role="alert">${s.why}</div>` : null}
    </div>
  </article>`;
}
/** Drawn again when the question is another, or its state in the store is (the row subscribes to its own record and to no other). */
export function sameAsk(a, b) {
  if (a.store !== b.store || a.face?.seed !== b.face?.seed || a.face?.state !== b.face?.state) return false;
  if (a.p === b.p) return true;
  const x = a.p, y = b.p, xo = x.q?.options ?? [], yo = y.q?.options ?? [];
  return x.key === y.key && x.name === y.name && x.at === y.at && !!x.terminal === !!y.terminal && x.need === y.need && x.q?.id === y.q?.id && x.q?.text === y.q?.text && xo.length === yo.length && xo.every((o, i) => o === yo[i]);
}
export const AskRow = memo(Ask, sameAsk);

// ---- what the user has just said and is not in the conversation yet ----

export const JUST_SAID = "你剛說的", LATE = "辦公室收下了，還沒在對話裡看到", RELOAD = "重新整理";
/**
 * At the end of the conversation: each thing just said, as written, with what became of it: being sent; taken by the office (it
 * leaves once the conversation has it, by the office's id for it: the same words are never drawn twice), and said to be missing
 * when that takes over a minute; or not sent, with why, and 重送 and 放回輸入框. Nothing is sent again by itself.
 * `rows`: the store's (front-store.js). `on`: { resend(key), takeBack(key), reload() }. `now`: the time (ms).
 */
export function SaidRows({ rows = [], on = {}, now = 0 }) {
  return rows.map((r) => {
    const late = isLate(r, now);
    return html`<article key=${r.key} class=${`fi me pending s-${r.state}`} aria-label=${JUST_SAID} data-said=${r.key}><div class="bub">
      <div class="who">你 → ${r.reply?.name || r.office || "前台"} · <span class=${`chip${r.state === "failed" ? " bad" : ""}`} role="status">${ASKED_STATE[r.state] ?? r.state}</span></div>
      ${r.reply?.line ? html`<div class="quoted">${r.reply.line}</div>` : null}
      ${r.text ? html`<div class="tx">${r.text}</div>` : null}
      ${r.files?.length ? html`<div class="asked-files">附了 ${r.files.length} 個檔案：${r.files.map((f) => f.name).join("、")}</div>` : null}
      ${late ? html`<div class="say" role="status">${LATE}</div><div class="asked-acts"><button type="button" class="btn sm" onClick=${() => on.reload?.()}>${RELOAD}</button></div>` : null}
      ${r.state === "failed" ? html`<div class="say bad" role="alert">${r.why}</div>
        <div class="asked-acts">${r.signIn ? html`<a class="btn sm" href="/login?next=%2Fapp2">去登入</a>` : null}<button type="button" class="btn sm" onClick=${() => on.resend?.(r.key)}>重送</button><button type="button" class="btn sm" onClick=${() => on.takeBack?.(r.key)}>放回輸入框</button></div>` : null}
    </div></article>`;
  });
}
