// 待辦: what waits on the user, in two parts. 要你決定: nothing goes on until they act. 讓你知道: it goes
// on by itself, or there is nothing to do about it now. A part with nothing in it is not drawn. Which
// part a card belongs to is need-model.js's decides(), the same as the hub's own.
//
// Each card is caught on its own: one that breaks says so in its place, and the others stay.
import { html } from "./lib.js";
import { Boundary } from "./boundary.js";
import { decides } from "./need-model.js";
import { NeedCard } from "./need-card.js";

export const DECIDE = "要你決定", TELL = "讓你知道", NONE = "沒有要你決定的事";

/** What stands in a card's place once it broke. */
export const NeedBroke = ({ again }) => html`<div class="ti card-broke" role="alert" aria-label="這一張待辦卡出錯">
  <span>這一張卡畫不出來，其他的不受影響。舊畫面看得到它。</span><button type="button" class="btn sm" onClick=${again}>再試一次</button>
</div>`;

const Part = ({ name, cards, now, tell = false }) => (cards.length ? html`<section class=${`needs-sec${tell ? " tell" : ""}`} aria-label=${name}>
  <div class="sec"><span>${name}</span><b>${cards.length}</b></div>
  ${cards.map((n) => html`<${Boundary} key=${n.id} what="待辦卡" instead=${(_, again) => html`<${NeedBroke} again=${again} />`}><${NeedCard} need=${n} now=${now} /><//>`)}
</section>` : null);

/** `office`: the office as read (office.js). `now`: the time the clocks are read at. Before the hub has answered nothing is said: not that nothing waits. */
export function Needs({ office, now }) {
  const all = (Array.isArray(office.needs) ? office.needs : []).filter((n) => n && typeof n === "object");
  if (!all.length) return office.lastOk ? html`<div class="empty needs-none"><b>${NONE}</b></div>` : null;
  return html`<div class="needs">
    <${Part} name=${DECIDE} cards=${all.filter(decides)} now=${now} />
    <${Part} name=${TELL} cards=${all.filter((n) => !decides(n))} now=${now} tell />
  </div>`;
}
