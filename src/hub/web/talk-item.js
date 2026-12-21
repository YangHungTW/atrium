// One thing in a person's conversation, drawn from an item of the hub's (src/hub/talk.ts) and nothing
// else: what the user typed, what the office sent in (never drawn as the user's), what they said, a
// tool they used as one line, where the conversation was made shorter, an error of the model's. What is
// long, the office's notes and a tool's result are a button until pressed: their text is not on the
// page before (the hub is asked for it then). With "cards" in MOVED (place.js) a message between people is
// talk-card.js's instead, which draws its text and its buttons with what is here.
import { html, memo } from "./lib.js";

/** What the office sent in, by its kind, in the user's words. */
export const OFFICE = { task: "交辦", meeting: "會議", results: "會議結果", report: "回報", question: "提問", message: "同事訊息", answer: "回答", request: "使用者的要求", reply: "回覆", continue: "接著做", other: "辦公室訊息" };
/** The office's messages that have no kind of their own (the hub says "other" and gives the heading as the title): by how the heading begins. */
export const HEADINGS = [["Routine", "例行工作"], ["Briefing", "行前說明"], ["Handover", "交接"], ["Plan rejected by the user", "計畫被退回"], ["Review before it is landed", "合併前檢查"], ["Not passed on", "沒有轉交"], ["The user on the stuck plan", "使用者談卡住的計畫"], ["The user on the document", "使用者談文件"], ["Yours", "你的工作"]];
/** Headings of the hub as it was before (a record is kept longer than a version of the hub). */
const WAS = [["Gate passed", "檢查通過"], ["Gate failed", "檢查沒過"]];
/** What an office message is called, and its title: a heading known here is said in Chinese and taken off the title. */
export function officeName(item) {
  const head = item.what === "other" && item.title ? [...HEADINGS, ...WAS].find(([en]) => item.title === en || item.title.startsWith(`${en}: `)) : null;
  return head ? { kind: head[1], title: item.title.slice(head[0].length + 2) } : { kind: OFFICE[item.what] ?? OFFICE.other, title: item.title ?? "" };
}
export const TOOL_STATE = { running: "執行中", ok: "完成", error: "失敗" };
const two = (n) => String(n).padStart(2, "0");
/** The time of day of `at` (ms), as the reader's clock has it. */
export const timeOf = (at) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const When = ({ at }) => (at ? html`<time dateTime=${new Date(at).toISOString()}>${timeOf(at)}</time>` : null);
export const count = (n) => Number(n).toLocaleString("en-US");

/**
 * A part kept back until asked for. `p`: what the store has of it (undefined: never pressed).
 * `show`, `hide`: the button's words. Its text is in the page only while it is open.
 */
export function Fold({ p, show, hide, press }) {
  const open = !!p?.open;
  return html`<div class="fold">
    <button type="button" class="btn sm" aria-expanded=${open ? "true" : "false"} disabled=${!!p?.loading} onClick=${press}>${p?.loading ? "讀取中…" : open && p?.text != null ? hide : show}</button>
    ${open && p?.error ? html`<span class="fold-err" role="alert">${p.error}</span>` : null}
    ${open && p?.text != null ? html`<pre class="part">${p.text || "（空的）"}</pre>` : null}
    ${open && p?.cut ? html`<span class="fold-cut">後面還有 ${count(p.cut)} 字沒有顯示。</span>` : null}
  </div>`;
}
/** A text, and when the hub kept some of it back, the button that fetches all of it in its place. */
export function Text({ item, p, press, skip = 0 }) {
  const full = p?.open && p.text != null;
  // `skip`: how much of the text's start is not shown (a card leaves out the hub's line before an answer), in full too.
  return html`<div class="tx">${(full ? p.text : item.text).slice(skip)}</div>
    ${item.textMore ? html`<div class="fold">
      <button type="button" class="btn sm" aria-expanded=${full ? "true" : "false"} disabled=${!!p?.loading} onClick=${press}>${p?.loading ? "讀取中…" : full ? "收起全文" : `看全文（還有 ${count(item.textMore)} 字）`}</button>
      ${p?.open && p.error ? html`<span class="fold-err" role="alert">${p.error}</span>` : null}
      ${full && p.cut ? html`<span class="fold-cut">後面還有 ${count(p.cut)} 字沒有顯示。</span>` : null}
    </div>` : null}`;
}

/**
 * `item`: one of the hub's six kinds. `name`: whose conversation it is. `parts`: what was fetched of
 * this item, { text, note, result } (each as talk-store.js keeps it). `open(id, what)`: a part pressed.
 */
export function Item({ item, name, parts = {}, open }) {
  const press = (what) => () => open?.(item.id, what);
  if (item.kind === "you") return html`<article class="ti you" aria-label="你說的">
    <div class="who"><b>你</b><${When} at=${item.at} /></div><${Text} item=${item} p=${parts.text} press=${press("text")} />
  </article>`;
  const office = item.kind === "office" ? officeName(item) : null;
  if (office) return html`<article class="ti office" aria-label=${`辦公室送來的${office.kind}`}>
    <div class="who"><span class="chip">${office.kind}</span>${item.fromName ? html`<b>${item.fromName}</b>` : null}${office.title ? html`<span class="ttl">${office.title}</span>` : null}<${When} at=${item.at} /></div>
    ${item.text ? html`<${Text} item=${item} p=${parts.text} press=${press("text")} />` : null}
    ${item.noteChars ? html`<${Fold} p=${parts.note} show=${`看辦公室說明（${count(item.noteChars)} 字）`} hide="收起辦公室說明" press=${press("note")} />` : null}
  </article>`;
  if (item.kind === "said") return html`<article class="ti said" aria-label=${`${name} 說的`}>
    <div class="who"><b>${name}</b><${When} at=${item.at} /></div><${Text} item=${item} p=${parts.text} press=${press("text")} />
  </article>`;
  if (item.kind === "tool") return html`<div class=${`ti tool s-${item.state}`} role="group" aria-label=${`工具 ${item.name}`}>
    <div class="tool-line"><span class="tn">${item.name}</span><code>${item.line}</code><span class="ts">${TOOL_STATE[item.state] ?? item.state}</span></div>
    ${item.state !== "running" ? html`<${Fold} p=${parts.result} show=${`看結果（${count(item.resultChars)} 字）`} hide="收起結果" press=${press("result")} />` : null}
  </div>`;
  if (item.kind === "compact") return html`<div class="ti compact" role="separator" aria-label="這之前的對話被壓縮過"><span>這之前的對話被壓縮過</span></div>`;
  if (item.kind === "error") return html`<div class="ti error" role="group" aria-label="模型出錯"><b>模型出錯</b><span>${item.text}</span></div>`;
  return null;
}
/** Drawn again only when its own item or its own parts are others: every other item's nodes stay as they are. */
export const sameItem = (a, b) => a.item === b.item && a.name === b.name && a.open === b.open && a.parts?.text === b.parts?.text && a.parts?.note === b.parts?.note && a.parts?.result === b.parts?.result;
export const TalkItem = memo(Item, sameItem);
