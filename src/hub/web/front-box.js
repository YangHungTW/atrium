// The box the user asks the front desk with, as the old page's (the same names: 交辦, 說一件要做的事…,
// 交給, 前台（自動分派）), and what was asked and is not in the conversation yet, each with what became
// of it (front-store.js). The box's content is the browser's, never React's: a word being picked in an
// input method (注音) and what is half written are not touched when the page is drawn again every few
// seconds. Enter is the old page's own rule (ui/dom.js): never while a word is being picked, and on a
// phone Enter is a new line and the button sends.
import { html, useEffect, useRef, useState } from "./lib.js";
import { touchy } from "./keyboard.js";
import { ASKED_STATE } from "./front-store.js";
import { enterToSend } from "../ui/dom.js";

export const ASK = "交辦", ASK_HINT = "說一件要做的事…", TO = "交給", DESK = "前台（自動分派）", KEYS = "↵ 送出 · ⇧↵ 換行";
/** How much of a thing asked is shown while it waits (characters). */
const SHOWN = 4_000;
const count = (n) => Number(n).toLocaleString("en-US");

/** The offices a thing can be given to by name: not the main one (the front desk's), nor a group of posts, nor one that only stands by. */
export const givenTo = (offices) => (Array.isArray(offices) ? offices : []).filter((o) => o && !o.group && !o.standing && o.id !== "main" && typeof o.name === "string" && o.name);

/**
 * What was asked and is not in the conversation yet, at the end of it. `rows`: the store's.
 * `on`: { resend(key), takeBack(key) }.
 */
export function AskedRows({ rows = [], on = {} }) {
  return rows.map((r) => html`<article key=${r.key} class=${`fi me pending s-${r.state}`} aria-label="你剛交辦的"><div class="bub">
    <div class="who">你 → ${r.office || "前台"} · <span class=${`chip${r.state === "failed" ? " bad" : ""}`} role="status">${ASKED_STATE[r.state] ?? r.state}</span></div>
    <div class="tx">${r.text.length > SHOWN ? `${r.text.slice(0, SHOWN)}…（還有 ${count(r.text.length - SHOWN)} 字）` : r.text}</div>
    ${r.state === "failed" ? html`<div class="say bad" role="alert">${r.why}</div>
      <div class="asked-acts">${r.signIn ? html`<a class="btn sm" href="/login?next=%2Fapp2">去登入</a>` : null}<button type="button" class="btn sm" onClick=${() => on.resend?.(r.key)}>重送</button><button type="button" class="btn sm" onClick=${() => on.takeBack?.(r.key)}>放回輸入框</button></div>` : null}
  </div></article>`);
}

/**
 * The box. `offices`: the office's own list (state.offices). `on`: { send(text, office) → { ok, why }, draft() → { text, office },
 * keepDraft(text, office) }. `give`: a ref the box puts { put(text, office) } in, by which what was not sent is given back to it.
 */
export function FrontBox({ offices = [], on = {}, give }) {
  const box = useRef(null), doing = useRef(null), names = givenTo(offices).map((o) => o.name);
  // Whom it is given to, as chosen (or as a page before this one left it): shown once the office's list has that name.
  const [want, setWant] = useState(() => on.draft?.()?.office ?? ""), to = names.includes(want) ? want : "", chosen = useRef(to);
  chosen.current = to;
  const send = () => {
    const el = box.current;
    if (!el) return;
    const r = on.send?.(el.value, chosen.current) ?? { ok: false, why: "" };
    if (!r.ok) return void el.focus();
    el.value = "";
  };
  doing.current = send;
  useEffect(() => {
    const el = box.current;
    // What was half written is put back; then Enter as on the old page.
    el.value = on.draft?.()?.text ?? "";
    enterToSend(el, () => doing.current(), { touch: touchy });
    if (give) give.current = { put: (text, office = "") => { el.value = el.value.trim() ? `${el.value}\n${text}` : text; setWant(office); on.keepDraft?.(el.value, office); el.focus(); } };
    return () => { if (give) give.current = null; };
  }, []);
  return html`<div class="fbox" role="group" aria-label="交辦給前台">
    <div class="fbox-row">
      <textarea ref=${box} rows="1" placeholder=${ASK_HINT} aria-label=${ASK} enterkeyhint=${touchy() ? "enter" : "send"} onInput=${(e) => on.keepDraft?.(e.currentTarget.value, chosen.current)}></textarea>
      <button type="button" class="btn primary" onClick=${send}>${ASK}</button>
    </div>
    <div class="fbox-foot">
      <label>${TO}<select value=${to} onChange=${(e) => { setWant(e.currentTarget.value); on.keepDraft?.(box.current?.value ?? "", e.currentTarget.value); }}>
        <option value="">${DESK}</option>${names.map((n) => html`<option key=${n} value=${n}>${n}</option>`)}
      </select></label>
      <span class="fbox-keys" aria-hidden="true">${KEYS}</span>
    </div>
  </div>`;
}
