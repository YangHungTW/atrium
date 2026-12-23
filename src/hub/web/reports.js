// 回報: how each run of a routine ended, as a list. Its head says how many are not read (N 新, 全部已讀). The reports
// that still ask something of the user stand first, in a part of their own (待回覆), each with a button that marks it
// as answered; then the rest, newest first; then 更早的回報 while the office has earlier ones.
//
// What a line says is report-model.js's rowOf(); what was done on the list is report-store.js's. Here it is only
// drawn: every word of a report is text, and nothing of it is read as markup. A line is drawn again only when what
// it shows changed (drawnOf); how long ago it was is said by a part of its own, which counts on without the line.
import { html, memo, useEffect, useState } from "./lib.js";
import { Face } from "./person.js";
import { partsOf, rowOf, drawnOf, since } from "./report-model.js";
import { keyOf } from "./report-store.js";

export const TITLE = "回報", OWED = "待回覆", READ_ALL = "全部已讀", DEALT = "✓ 標示已回覆", EARLIER = "更早的回報", UNREAD = "未讀";
export const NONE = "還沒有回報。例行工作跑完的結果會出現在這裡；同事回答你的話在前台。";
export const NO_EARLIER = "讀不到更早的回報";
/** How many are not read, as the head says it. */
export const newText = (n) => `${n} 新`;
/** What the user has to do, as a line says it. */
export const doText = (needs) => `要你做：${needs}`;

/** How often the time a line says is counted again (ms). */
const AGO_EVERY = 20_000;
/** How long ago, counted on in its own place: the line around it is not drawn again for it. `now`: the time it starts from. */
function Ago({ at, now }) {
  const [t, setT] = useState(now ?? Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), AGO_EVERY); return () => clearInterval(i); }, []);
  return html`<span class="ro ago" data-at=${at}>${since(at, t)}</span>`;
}

/** Whoever a line is of, as the floor has them now; someone who left, as the report kept them: at rest. No badge here. */
const faceOf = (r, who) => ({ id: r.employeeId, seed: who?.seed ?? r.seed, state: who?.state ?? "idle", tag: who?.tag });

/**
 * One report, a button that opens it. `r`: the report; `who`: its person on the floor now (none once they left);
 * `st`: that person's state as state.js has it, when the page says states so; `state`: GET /api/state;
 * `current`: it is the one open; `open(r)`: opens it; `now`: the time its clock starts from.
 */
function Row({ r, who = null, st = null, state, current = false, open, now }) {
  const row = rowOf(r, state, now);
  return html`<button type="button" class=${`report${current ? " on" : ""}${row.read ? "" : " unread"}`} data-id=${row.id} aria-current=${current ? "true" : null} onClick=${open ? () => open(r) : null}>
    <span class=${`report-dot${row.read ? " read" : ""}`} role=${row.read ? null : "img"} aria-label=${row.read ? null : UNREAD}></span>
    <${Face} m=${faceOf(r, who)} st=${st} />
    <span class="report-who"><span class="nm">${row.name}</span><span class="ro">${row.office}</span><${Ago} at=${row.at} now=${now} /></span>
    <span class="report-txt">${row.status ? html`<span class="st bad">${row.status}</span>${" "}` : null}${row.said}</span>
    ${row.needs ? html`<span class="report-txt do">${doText(row.needs)}</span>` : null}
    ${row.tags.length ? html`<span class="report-tags">${row.tags.map((t, i) => html`<span class="tag" key=${i}>#${t}</span>`)}</span>` : null}
  </button>`;
}
/** Drawn again only when what it shows is other than it was: its words, read or not, whether it waits, its person's state, whether it is the one open. */
export function sameReport(a, b) {
  if (a.current !== b.current || a.open !== b.open || a.st?.key !== b.st?.key || a.st?.word !== b.st?.word) return false;
  if (a.r === b.r && a.who === b.who) return true;
  return drawnOf(a.r, a.who) === drawnOf(b.r, b.who) && a.who?.seed === b.who?.seed;
}
export const ReportRow = memo(Row, sameReport);

/** What a line is given, from what the list is given. `people`: a Map of who is on the floor, by id; `states`: of their states as state.js has them, by id. */
export const reportProps = (r, { people, states, state, current, on, now } = {}) =>
  ({ r, who: people?.get?.(r.employeeId) ?? null, st: states?.get?.(r.employeeId) ?? null, state, current: current === r.id, open: on?.open, now });

/**
 * The list. `snap`: report-store.js's snapshot ({ list, more, unread, busy, why, ready }); before a list was read nothing is said,
 * not that there is none. `state`: GET /api/state. `people`, `states`: see reportProps. `current`: the id of the report that is open.
 * `on.open(r)`, `on.readAll()`, `on.dealt(r)`, `on.more()`: what is pressed. `now`: the time the lines' clocks start from.
 */
export function ReportsView({ snap, state, people, states, current = null, on = {}, now }) {
  const list = snap?.list ?? [], busy = snap?.busy ?? {}, why = snap?.why ?? null;
  if (!snap?.ready) return null;
  const { owed, rest } = partsOf(list), row = (r) => html`<${ReportRow} key=${r.id} ...${reportProps(r, { people, states, state, current, on, now })} />`;
  return html`<div class="reports">
    <div class="sec report-head"><span>${TITLE}</span>${snap.unread ? html`<span class="report-new">${newText(snap.unread)}</span><button type="button" class="btn sm report-all" disabled=${!!busy.all} onClick=${on.readAll ?? null}>${READ_ALL}</button>` : null}</div>
    ${why && why.key !== "more" ? html`<div class="report-why" role="alert">${why.text}</div>` : null}
    ${owed.length ? html`<section class="report-owed" aria-label=${OWED}>
      <div class="report-owed-h"><span>${OWED}</span><span class="n">${owed.length}</span></div>
      ${owed.map((r) => html`<div class="report-owedrow" key=${r.id}>${row(r)}<button type="button" class="btn sm" disabled=${!!busy[keyOf("dealt", r)]} onClick=${on.dealt ? () => on.dealt(r) : null}>${DEALT}</button></div>`)}
    </section>` : null}
    ${list.length ? null : html`<div class="report-none">${NONE}</div>`}
    ${rest.map(row)}
    ${snap.more ? html`<button type="button" class="btn report-more" disabled=${!!busy.more} onClick=${on.more ?? null}>${EARLIER}</button>` : null}
    ${why?.key === "more" ? html`<div class="report-why" role="alert">${NO_EARLIER}：${why.text}</div>` : null}
  </div>`;
}
