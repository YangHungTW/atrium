// The box the user asks the front desk with, as the old page's (the same names: 交辦, 說一件要做的事…,
// 交給, 前台（自動分派）), and what was asked and is not in the conversation yet, each with what became
// of it (front-store.js). The box's content is the browser's, never React's: a word being picked in an
// input method (注音) and what is half written are not touched when the page is drawn again every few
// seconds. Enter is the old page's own rule (ui/dom.js): never while a word is being picked, and on a
// phone Enter is a new line and the button sends.
import { html, useEffect, useRef, useState } from "./lib.js";
import { touchy } from "./keyboard.js";
import { ASKED_STATE, listenBack } from "./front-store.js";
import { FileTray, ATTACH, STILL_UP, NOT_UP, acceptOf, carried } from "./front-files.js";
import { enterToSend } from "../ui/dom.js";

export const ASK = "交辦", ASK_HINT = "說一件要做的事…", TO = "交給", DESK = "前台（自動分派）", KEYS = "↵ 送出 · ⇧↵ 換行";
/** Over the box while what is written replies to something: which message (its first line) and whom the reply goes to; and the way out of it. */
export const replyingText = (r) => (r.only ? `正在回：${r.line}（只有這一件在等你）` : `正在回：${r.line}・給 ${r.name}`), NO_REPLY = "取消回覆對象";
/** With nothing replied to: a new matter; or, while two or more things wait that can be replied to, that none is chosen yet, with the way to say it is a new one. */
export const NEW_THING = "新的一件事", unchosenText = (n) => `還沒選對象・${n} 件在等你`;
/** What is asked when the user sends with none chosen, its last answer, and what stands under the answers for what cannot be replied to from here. */
export const WHICH = "這句話是回哪一件？", NONE_OF = "都不是，是新的一件事", MORE = "更多", restText = (n) => `另有 ${n} 件在待辦，這裡回不到，請到待辦處理`;

/**
 * The answers to 這句話是回哪一件？, over the box. `ask`: { items: [{ key, title, line }], shown, rest }, as it was when asked (it
 * does not change while it is open). `on`: { pick(key), pickNew(), noPick(), morePicks() }. Esc, and a press outside it, is noPick.
 */
function Which({ ask, on }) {
  const at = useRef(null);
  useEffect(() => {
    const el = at.current, doc = el?.ownerDocument;
    if (!doc) return undefined;
    if (!touchy()) el.querySelector("button")?.focus();
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); on.noPick?.(); } };
    const out = (e) => { if (!el.contains(e.target)) on.noPick?.(); };
    doc.addEventListener("keydown", key); doc.addEventListener("pointerdown", out, true);
    return () => { doc.removeEventListener("keydown", key); doc.removeEventListener("pointerdown", out, true); };
  }, []);
  const shown = ask.items.slice(0, ask.shown), more = ask.items.length - shown.length;
  return html`<div ref=${at} class="fbox-which" role="dialog" aria-label=${WHICH}>
    <div class="fbox-which-h">${WHICH}</div>
    ${shown.map((x) => html`<button key=${x.key} type="button" class="btn which" onClick=${() => on.pick?.(x.key)}><b>${x.title}</b><span>${x.line}</span></button>`)}
    ${more > 0 ? html`<button type="button" class="btn which more" onClick=${() => on.morePicks?.()}>${MORE} ${more}</button>` : null}
    <button type="button" class="btn which new" onClick=${() => on.pickNew?.()}>${NONE_OF}</button>
    ${ask.rest ? html`<a class="fbox-which-rest" href="#needs">${restText(ask.rest)}</a>` : null}
  </div>`;
}
/** How much of a thing asked is shown while it waits (characters). */
const SHOWN = 4_000;
const count = (n) => Number(n).toLocaleString("en-US");

/** The offices a thing can be given to by name: not the main one (the front desk's), nor a group of posts, nor one that only stands by. */
export const givenTo = (offices) => (Array.isArray(offices) ? offices : []).filter((o) => o && !o.group && !o.standing && o.id !== "main" && typeof o.name === "string" && o.name);

/**
 * What was asked and is not in the conversation yet, at the end of it. `rows`: the store's.
 * `on`: { resend(key), takeBack(key) }.
 * No page draws this: the conversation's end is front-item.js's SaidRows. It stays for the one thing only it does, and a test still
 * measures: a very long thing asked is shown in part (SHOWN characters) and says how much more there is; SaidRows shows it whole.
 */
export function AskedRows({ rows = [], on = {} }) {
  return rows.map((r) => html`<article key=${r.key} class=${`fi me pending s-${r.state}`} aria-label="你剛交辦的"><div class="bub">
    <div class="who">你 → ${r.office || "前台"} · <span class=${`chip${r.state === "failed" ? " bad" : ""}`} role="status">${ASKED_STATE[r.state] ?? r.state}</span></div>
    ${r.text ? html`<div class="tx">${r.text.length > SHOWN ? `${r.text.slice(0, SHOWN)}…（還有 ${count(r.text.length - SHOWN)} 字）` : r.text}</div>` : null}
    ${r.files?.length ? html`<div class="asked-files">附了 ${r.files.length} 個檔案：${r.files.map((f) => f.name).join("、")}</div>` : null}
    ${r.state === "failed" ? html`<div class="say bad" role="alert">${r.why}</div>
      <div class="asked-acts">${r.signIn ? html`<a class="btn sm" href="/login?next=%2Fapp2">去登入</a>` : null}<button type="button" class="btn sm" onClick=${() => on.resend?.(r.key)}>重送</button><button type="button" class="btn sm" onClick=${() => on.takeBack?.(r.key)}>放回輸入框</button></div>` : null}
  </div></article>`);
}

/**
 * The box. `offices`: the office's own list (state.offices). `on`: { send(text, office) → { ok, why }, draft() → { text, office },
 * keepDraft(text, office) }. `give`: a ref the box puts { put(text, office, files) } in, by which what was not sent is given back to it.
 * `files`: the files of the box (front-files.js's Files; without one nothing can be attached), and `rules`: what the office takes
 * (hub.uploads of GET /api/state). With files, on.send is given them too: on.send(text, office, { files: [{ id, name, size }] }).
 * `reply`: what is written replies to ({ line, name }; null: nothing). Then a line over the box says so, × (on.unreply()) ends it,
 * and 交給 is not chosen: it shows whom the reply goes to. The button's name stays 交辦. `give` has { focus(), send() } too.
 * `unchosen`: with no reply, what stands in that line's place: { is: "new" } says 新的一件事; { is: "pick" | "none", n } says that
 * none is chosen and how many wait: "pick" with 新的一件事 to press (on.fresh()), "none" (nothing there can be chosen) without. Undefined: nothing stands there.
 * `ask`: the user is being asked which thing they mean (Which above); on.send answered { ok: false, asked: true } and sent nothing.
 */
export function FrontBox({ offices = [], on = {}, give, files = null, rules = null, reply = null, unchosen = undefined, ask = null }) {
  const box = useRef(null), doing = useRef(null), picker = useRef(null), names = givenTo(offices).map((o) => o.name);
  // What is said over the box: why a file is not taken, or why nothing was sent. It goes with the next thing done.
  const [note, setNote] = useState(null), [dropping, setDropping] = useState(false), now = useRef(null);
  now.current = { files, rules, offices };
  const add = (list) => { const { files, rules } = now.current; if (!files || !list.length) return; const no = files.add(list, rules); setNote(no.length ? no.join("；") : null); };
  // Whom it is given to, as chosen (or as a page before this one left it): shown once the office's list has that name.
  const [want, setWant] = useState(() => on.draft?.()?.office ?? ""), to = names.includes(want) ? want : "", chosen = useRef(to);
  chosen.current = to;
  const send = () => {
    const el = box.current;
    if (!el) return;
    const mine = now.current.files;
    // A file still on its way, or one that did not get there, would be left behind: nothing is sent, and why is said.
    if (mine?.busy()) return void setNote(STILL_UP);
    if (mine?.failed()) return void setNote(NOT_UP);
    const up = mine?.up() ?? [];
    const r = on.send?.(el.value, chosen.current, ...(up.length ? [{ files: up }] : [])) ?? { ok: false, why: "" };
    // Asked which thing is meant: nothing is sent and the words stay; on a phone the keys go, so that the answers are seen.
    if (r.asked) return void (touchy() ? el.blur() : null);
    if (!r.ok) return void el.focus();
    el.value = "";
    mine?.sent();
    setNote(null);
  };
  doing.current = send;
  useEffect(() => {
    const el = box.current;
    // What was half written is put back; then Enter as on the old page.
    el.value = on.draft?.()?.text ?? "";
    enterToSend(el, () => doing.current(), { touch: touchy });
    if (give) give.current = { put: (text, office = "", back = []) => { el.value = el.value.trim() && text ? `${el.value}\n${text}` : el.value.trim() ? el.value : text; setWant(office); on.keepDraft?.(el.value, office); now.current.files?.restore(back); el.focus(); }, focus: () => el.focus(), send: () => doing.current() };
    // Words taken back from the queue (front-item.js's 改) come here, after what is written already.
    const off = listenBack((w) => give?.current?.put(w.text, now.current.offices?.find((o) => o.id === w.officeId)?.name ?? ""));
    return () => { off(); if (give) give.current = null; };
  }, []);
  const has = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  return html`<div class=${`fbox${dropping ? " dropping" : ""}`} role="group" aria-label="交辦給前台"
      onDragEnter=${files ? (e) => { if (has(e)) { e.preventDefault(); setDropping(true); } } : null} onDragOver=${files ? (e) => { if (has(e)) { e.preventDefault(); setDropping(true); } } : null}
      onDragLeave=${files ? (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); } : null}
      onDrop=${files ? (e) => { if (!has(e)) return; e.preventDefault(); setDropping(false); add(carried(e.dataTransfer)); } : null}>
    ${note ? html`<div class="fbox-note" role="alert">${note}</div>` : null}
    ${files ? html`<${FileTray} files=${files} />` : null}
    ${reply ? html`<div class="fbox-reply"><span role="status">${replyingText(reply)}</span><button type="button" class="btn" aria-label=${NO_REPLY} title=${NO_REPLY} onClick=${() => { on.unreply?.(); box.current?.focus(); }}>×</button></div>`
    : unchosen?.is === "new" ? html`<div class="fbox-new" role="status">${NEW_THING}</div>`
    : unchosen?.is === "none" ? html`<div class="fbox-new" role="status">${unchosenText(unchosen.n)}</div>`
    : unchosen ? html`<div class="fbox-new unchosen"><span role="status">${unchosenText(unchosen.n)}</span><button type="button" class="btn" onClick=${() => { on.fresh?.(); box.current?.focus(); }}>${NEW_THING}</button></div>` : null}
    ${ask ? html`<${Which} ask=${ask} on=${on} />` : null}
    <div class="fbox-row">
      ${files ? html`<button type="button" class="btn fbox-clip" aria-label=${ATTACH} title=${ATTACH} onClick=${() => { const el = picker.current; const accept = acceptOf(now.current.rules); if (accept) el.accept = accept; el.click(); }}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5 12.5 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8" /></svg>
      </button><input ref=${picker} type="file" multiple hidden tabIndex="-1" aria-hidden="true" onChange=${(e) => { add([...e.currentTarget.files]); e.currentTarget.value = ""; }} />` : null}
      <textarea ref=${box} rows="1" placeholder=${ASK_HINT} aria-label=${ASK} enterkeyhint=${touchy() ? "enter" : "send"} onInput=${(e) => { on.keepDraft?.(e.currentTarget.value, chosen.current); if (note) setNote(null); }}
        onPaste=${files ? (e) => { const got = carried(e.clipboardData); if (!got.length) return; if (!e.clipboardData.getData("text/plain")) e.preventDefault(); add(got); } : null}></textarea>
      <button type="button" class="btn primary" onClick=${send}>${ASK}</button>
    </div>
    <div class="fbox-foot">
      <label>${TO}${reply ? html`<select key="reply" disabled value="reply"><option value="reply">${reply.name}</option></select>`
      : html`<select key="to" value=${to} onChange=${(e) => { setWant(e.currentTarget.value); on.keepDraft?.(box.current?.value ?? "", e.currentTarget.value); }}>
        <option value="">${DESK}</option>${names.map((n) => html`<option key=${n} value=${n}>${n}</option>`)}
      </select>`}</label>
      <span class="fbox-keys" aria-hidden="true">${KEYS}</span>
    </div>
  </div>`;
}
