// A message between people in a person's conversation, as a card: its first line says from whom to
// whom, what it is and when (card.js reads that from the hub's item). What came in keeps its text and
// the office's notes as talk-item.js draws them (long text and notes a button until pressed). What
// went out has its words too when the hub gives them (long ones a button, as any text), and what the
// office did with it; from a hub that gives one line of it only, that line, and that the whole of it is
// in their terminal.
//
// Each card is caught on its own: one that breaks says so in its place, and the conversation goes on.
// Without "cards" in MOVED (place.js) nothing here is drawn: every item is talk-item.js's, as before.
import { html, memo } from "./lib.js";
import { Boundary } from "./boundary.js";
import { cardOf } from "./card.js";
import { Item, Text, Fold, When, count, sameItem } from "./talk-item.js";

/** What stands in a card's place once it broke: this one alone, the others as they were. */
export const CardBroke = ({ again }) => html`<div class="ti card-broke" role="alert" aria-label="這一則訊息出錯">
  <span>這一則訊息畫不出來，其他對話不受影響。</span><button type="button" class="btn sm" onClick=${again}>再試一次</button>
</div>`;

/** The first line: from → to, its kind, its title, when. Names are whole: the line wraps. */
const Head = ({ card, at }) => html`<div class="who">
  <span class="ft"><b>${card.from}</b><span class="arrow" aria-hidden="true">→</span><b>${card.to}</b></span><span class="chip">${card.kind}</span>${card.title ? html`<span class="ttl">${card.title}</span>` : null}<${When} at=${at} />
</div>`;

/** `card`: what card.js read of `item`. `name`: whose conversation it is. `parts`, `open`: as talk-item.js has them. */
export function TalkCard({ item, card, name, parts = {}, open }) {
  const press = (what) => () => open?.(item.id, what);
  const label = `${card.from} 給 ${card.to} 的${card.kind}`;
  if (card.way === "in") return html`<article class=${`ti card ${card.relay ? "c-relay" : "c-in"}`} aria-label=${label}>
    <${Head} card=${card} at=${item.at} />
    ${item.text ? html`<${Text} item=${item} p=${parts.text} press=${press("text")} />` : null}
    ${item.noteChars ? html`<${Fold} p=${parts.note} show=${`看辦公室說明（${count(item.noteChars)} 字）`} hide="收起辦公室說明" press=${press("note")} />` : null}
  </article>`;
  // Its words, when the hub gave them: nothing is said to be elsewhere then. Not taken: said in words, with where the reason is.
  const words = card.full && item.text ? html`<${Text} item=${item} p=${parts.text} press=${press("text")} />` : card.line ? html`<div class="tx">${card.line}</div>` : null;
  return html`<article class=${`ti card c-out s-${item.state}${card.taken === false ? " s-refused" : ""}`} aria-label=${label}>
    <${Head} card=${card} at=${item.at} />
    ${words}
    ${card.full && item.text ? null : html`<div class="card-more">${card.line ? "只有開頭一行" : "內文不在這裡"}，完整內容在 ${name} 的終端機。</div>`}
    <div class="card-state">${card.taken === false ? html`<b>${card.state}</b><span class="card-why">原因在工具回覆裡，按「看工具回覆」看。</span>` : card.state}</div>
    ${item.state !== "running" ? html`<${Fold} p=${parts.result} show=${`看工具回覆（${count(item.resultChars)} 字）`} hide="收起工具回覆" press=${press("result")} />` : null}
  </article>`;
}

/** One thing of the conversation: a card when it is a message between people, else as talk-item.js draws it. */
function Entry(props) {
  const card = cardOf(props.item, props.name);
  if (!card) return html`<${Item} ...${props} />`;
  return html`<${Boundary} what="訊息卡" instead=${(_, again) => html`<${CardBroke} again=${again} />`}><${TalkCard} ...${props} card=${card} /></${Boundary}>`;
}
/** Drawn again only when its own item or its own parts are others, as TalkItem is. */
export const TalkEntry = memo(Entry, sameItem);
