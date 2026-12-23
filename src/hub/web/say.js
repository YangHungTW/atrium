// Saying something to the person whose conversation is above: the box under it, as the old page's
// (the same names: 對 <name> 說…, 說), and what was said and is not in the conversation yet, each with
// what became of it (say-store.js). The box's content is the browser's, never React's: a word being
// picked in an input method (注音) and what is half written are not touched when the page is drawn
// again every 2 s. Enter is the old page's own rule (ui/dom.js). When nothing can be said, why and what
// to do stand right above the box. Nothing in the other's terminal is cleared before it is sent.
import { html, useEffect, useRef, useState } from "./lib.js";
import { oldPage } from "./place.js";
import { touchy } from "./keyboard.js";
import { SAID_STATE } from "./say-store.js";
import { enterToSend } from "../ui/dom.js";

/** How much of a thing said is shown while it waits (characters): the hub gives no more of an item. */
const SHOWN = 4_000;
const count = (n) => Number(n).toLocaleString("en-US");

/**
 * Why nothing can be said to them now, and what to do: null when it can. `talk`: the conversation as
 * read (talk-store.js). Said to someone at work is not refused: it waits for the end of their turn.
 * `terminal`: their terminal is a view of this panel ("person" in MOVED), so the way to it is a button here (SEE) and not the old page.
 */
export const seeText = (name) => `看 ${name} 的終端機`;
export function whyNoSay(person, talk, terminal = false) {
  const name = person.name;
  if (talk.signIn) return { text: "這個瀏覽器還沒有登入，所以不能說話。", link: ["/login?next=%2Fapp2", "去登入"], then: "登入後回到這一頁就可以說。" };
  if (talk.gone) return { text: `${name} 已經不在辦公室，沒有人收得到。要找別人，關掉這一頁，在「工作中」點那個人。` };
  if (person.state === "offline" && terminal) return { text: `${name} 離線中，現在送不進去。等 ${name} 回到待命再說；急的話可以看 ${name} 的終端機。`, terminal: true };
  if (person.state === "offline") return { text: `${name} 離線中，現在送不進去。等 ${name} 回到待命再說；急的話到舊畫面看 ${name} 的終端機。` };
  if (talk.source === null && talk.error) return { text: "連不到 Atrium，現在送不出去。連上後這裡會自己恢復，寫到一半的字會留著。" };
  return null;
}

/**
 * What was said and is not in the conversation yet, at the end of it. `rows`: the store's.
 * `on`: { resend(key), takeBack(key), forget(key) }. `at`: the place in the old page.
 * `on.terminal()`: to their terminal in this panel, there once it is a view of it; without it the old page is where it can be seen.
 */
export function SaidRows({ rows = [], person, on = {}, at = "board" }) {
  return rows.map((r) => html`<article key=${r.key} class=${`ti you pending s-${r.state}`} aria-label="你剛說的">
    <div class="who"><b>你</b><span class=${`chip${r.state === "failed" ? " bad" : ""}`} role="status">${SAID_STATE[r.state] ?? r.state}</span></div>
    <div class="tx">${r.text.length > SHOWN ? `${r.text.slice(0, SHOWN)}…（還有 ${count(r.text.length - SHOWN)} 字）` : r.text}</div>
    ${r.state === "held" && person.state === "working" ? html`<div class="said-more">${person.name} 正在忙，這一輪結束後才會讀到。</div>` : null}
    ${r.state === "late" && on.terminal ? html`<div class="said-more">可能還在排隊，沒有再送一次。可以看 ${person.name} 的終端機。</div>
      <div class="said-acts"><button type="button" class="btn sm" onClick=${on.terminal}>${seeText(person.name)}</button><button type="button" class="btn sm" onClick=${() => on.forget?.(r.key)}>清掉這一列</button></div>` : null}
    ${r.state === "late" && !on.terminal ? html`<div class="said-more">可能還在排隊，沒有再送一次。到舊畫面可以看 ${person.name} 的終端機。</div>
      <div class="said-acts"><a class="btn sm" href=${oldPage(at)}>開舊畫面的這一頁</a><button type="button" class="btn sm" onClick=${() => on.forget?.(r.key)}>清掉這一列</button></div>` : null}
    ${r.state === "failed" ? html`<div class="said-more" role="alert">${r.why}</div>
      <div class="said-acts">${r.signIn ? html`<a class="btn sm" href="/login?next=%2Fapp2">去登入</a>` : null}<button type="button" class="btn sm" onClick=${() => on.resend?.(r.key)}>重送</button><button type="button" class="btn sm" onClick=${() => on.takeBack?.(r.key)}>放回輸入框</button></div>` : null}
  </article>`);
}

/** What stands in the box's place when it broke: the conversation above goes on; said from the old page meanwhile. */
export function SayBroke({ name, at = "board", again }) {
  return html`<div class="say say-broke" role="alert" aria-label=${`對 ${name} 說話出錯`}>
    <span>輸入框出錯了，上面的對話不受影響。</span>
    <a class="btn" href=${oldPage(at)}>開舊畫面回話</a>
    ${again ? html`<button type="button" class="btn" onClick=${again}>再試一次</button>` : null}
  </div>`;
}

/**
 * The box. `cannot`: whyNoSay()'s answer. `failed`: how many things said were not sent (they are at the
 * end of the conversation, which the reader may have scrolled away from). `on`: { send(text) → { ok, why },
 * draft(), keepDraft(text), toEnd() }. `give`: a ref the box puts { put(text) } in, by which a text is given back to it.
 */
export function SayBox({ person, cannot = null, failed = 0, on = {}, give }) {
  const name = person.name, box = useRef(null), [why, setWhy] = useState(null), doing = useRef(null);
  const send = () => {
    const el = box.current;
    if (!el || el.disabled) return;
    const r = on.send?.(el.value) ?? { ok: false, why: "" };
    if (!r.ok) { if (r.why) setWhy(r.why); else el.focus(); return; }
    el.value = "";
    setWhy(null);
  };
  doing.current = send;
  useEffect(() => {
    const el = box.current;
    // What was half written to them is put back; then Enter as on the old page (never while a word is being picked).
    el.value = on.draft?.() ?? "";
    enterToSend(el, () => doing.current(), { touch: touchy });
    if (give) give.current = { put: (text) => { el.value = el.value.trim() ? `${el.value}\n${text}` : text; on.keepDraft?.(el.value); setWhy(null); el.focus(); } };
    return () => { if (give) give.current = null; };
  }, []);
  const label = `對 ${name} 說…`;
  return html`<div class="say" role="group" aria-label=${`對 ${name} 說話`}>
    ${cannot ? html`<div class="say-why" role="note">${cannot.text}${cannot.link ? html`<a href=${cannot.link[0]}>${cannot.link[1]}</a>` : null}${cannot.then ?? null}${cannot.terminal && on.terminal ? html`<button type="button" class="btn sm" onClick=${on.terminal}>${seeText(name)}</button>` : null}</div>` : null}
    ${!cannot && why ? html`<div class="say-why bad" role="alert">${why}</div>` : null}
    ${failed ? html`<div class="say-why bad" role="status">有 ${failed} 則沒送出，在對話最下面。<button type="button" class="btn sm" onClick=${on.toEnd}>去看</button></div>` : null}
    <div class="say-row">
      <textarea ref=${box} rows="1" placeholder=${label} aria-label=${label} disabled=${!!cannot} onInput=${(e) => { on.keepDraft?.(e.currentTarget.value); if (why) setWhy(null); }}></textarea>
      <button type="button" class="btn sm" disabled=${!!cannot} onClick=${send}>說</button>
    </div>
  </div>`;
}
