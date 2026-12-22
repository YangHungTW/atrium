// 待辦: what waits on the user, in two parts. 要你決定: nothing goes on until they act. 讓你知道: it goes
// on by itself, or there is nothing to do about it now. A part with nothing in it is not drawn. Which
// part a card belongs to is need-model.js's decides(), the same as the hub's own.
//
// Each card is caught on its own: one that breaks says so in its place, and the others stay.
import { html, useEffect, useMemo, useSyncExternalStore } from "./lib.js";
import { Boundary } from "./boundary.js";
import { decides, idOf, namesCard } from "./need-model.js";
import { NeedCard } from "./need-card.js";
import { storeOf } from "./need-store.js";

export const DECIDE = "要你決定", TELL = "讓你知道", NONE = "沒有要你決定的事";
export const NOT_HERE = "這張卡已經不在待辦裡：處理過了，或事情已經往下走了。", ALL = "看全部待辦";

/** Said above the list when the address names a card that is not in it. */
const NotHere = () => html`<div class="needs-gone" role="status"><span>${NOT_HERE}</span><a class="btn" href="#needs">${ALL}</a></div>`;

/** What stands in a card's place once it broke. */
export const NeedBroke = ({ again }) => html`<div class="ti card-broke" role="alert" aria-label="這一張待辦卡出錯">
  <span>這一張卡畫不出來，其他的不受影響。舊畫面看得到它。</span><button type="button" class="btn sm" onClick=${again}>再試一次</button>
</div>`;

const Part = ({ name, cards, now, tell = false, store, done, on, want }) => (cards.length ? html`<section class=${`needs-sec${tell ? " tell" : ""}`} aria-label=${name}>
  <div class="sec"><span>${name}</span><b>${cards.length}</b></div>
  ${cards.map((n) => html`<${Boundary} key=${n.id} what="待辦卡" instead=${(_, again) => html`<${NeedBroke} again=${again} />`}><${NeedCard} need=${n} now=${now} store=${store} s=${done[n.id]} on=${on} current=${n.id === want} /><//>`)}
</section>` : null);

/**
 * `office`: the office as read (office.js). `now`: the time the clocks are read at. Before the hub has answered nothing is said: not that nothing waits.
 * `on.needs()`: the list is to be read again (something was answered); `on.person({ id })`: a person's panel. `store`: a test's own (need-store.js).
 * `hash`: what follows # in the address. #needs/<a card's id> names a card: marked and brought into sight; one that is not in the list (dealt with, or an address that cannot be read) is said so above it, once the list has been read.
 */
export function Needs({ office, now, on = {}, store: given = null, hash = "" }) {
  const store = useMemo(() => given ?? storeOf(globalThis), [given]), done = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const all = (Array.isArray(office.needs) ? office.needs : []).filter((n) => n && typeof n === "object");
  store.reread = on.needs ?? null;
  // The list as read now: what was kept of a card that is gone is dropped, and one the office took something on can be pressed again.
  // (Only once the office has answered: before that no card is in the list, and what a page before this one left half written is not gone.)
  useEffect(() => { if (office.lastOk) store.seen(all.map((n) => n.id)); }, [office.needs, office.lastOk]);
  const want = idOf(hash), gone = office.lastOk && namesCard(hash) && !all.some((n) => n.id === want) ? html`<${NotHere} />` : null;
  if (!all.length) return office.lastOk ? html`${gone}<div class="empty needs-none"><b>${NONE}</b></div>` : null;
  return html`<div class="needs">
    ${gone}
    <${Part} name=${DECIDE} cards=${all.filter(decides)} now=${now} store=${store} done=${done} on=${on} want=${want} />
    <${Part} name=${TELL} cards=${all.filter((n) => !decides(n))} now=${now} tell store=${store} done=${done} on=${on} want=${want} />
  </div>`;
}
