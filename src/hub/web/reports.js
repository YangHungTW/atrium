// 回報: how each run of a routine ended, as a list. Its head says how many are not read (N 新, 全部已讀). The reports
// that still ask something of the user stand first, in a part of their own (待回覆), each with a button that marks it
// as answered; then the rest, newest first; then 更早的回報 while the office has earlier ones.
//
// What a line says is report-model.js's rowOf(); what was done on the list is report-store.js's. Here it is only
// drawn: every word of a report is text, and nothing of it is read as markup. A line is drawn again only when what
// it shows changed (drawnOf); how long ago it was is said by a part of its own, which counts on without the line.
import { html, memo, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "./lib.js";
import { Face } from "./person.js";
import { listOf, partsOf, rowOf, drawnOf, since } from "./report-model.js";
import { keyOf, storeOf } from "./report-store.js";

export const TITLE = "回報", OWED = "待回覆", READ_ALL = "全部已讀", DEALT = "✓ 標示已回覆", EARLIER = "更早的回報", UNREAD = "未讀";
export const NONE = "還沒有回報。例行工作跑完的結果會出現在這裡；同事回答你的話在前台。";
export const NO_EARLIER = "讀不到更早的回報";
/** How many are not read, as the head says it. */
export const newText = (n) => `${n} 新`;
/** What the user has to do, as a line says it. */
export const doText = (needs) => `要你做：${needs}`;

/** How often the time the lines say is counted again (ms): one timer for all of them, running only while a line is on the page. */
const AGO_EVERY = 1000;
const told = new Set();
let ticking = null;
function everySecond(fn) {
  told.add(fn);
  ticking ??= setInterval(() => { for (const f of told) f(); }, AGO_EVERY);
  return () => { told.delete(fn); if (!told.size) { clearInterval(ticking); ticking = null; } };
}
/**
 * How long ago, counted on in its own place: only this is drawn again, and only when what it says is another (5m, then 6m);
 * the line around it stays. `now`: the time it is said at where nothing counts (drawn to a string).
 */
export function Ago({ at, now }) {
  const said = useSyncExternalStore(everySecond, () => since(at, Date.now()), () => since(at, now ?? Date.now()));
  return html`<span class="ro ago" data-at=${at}>${said}</span>`;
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
 * What is on its way cannot be pressed again. Why the office did not take something is said beside what was pressed
 * (role=alert): under the head for 全部已讀, in its own line of 待回覆 for ✓ 標示已回覆, under 更早的回報 for that.
 * `at`: a ref the list's own element is put in.
 */
export function ReportsView({ snap, state, people, states, current = null, on = {}, now, at = null }) {
  const list = snap?.list ?? [], busy = snap?.busy ?? {}, why = snap?.why ?? null;
  if (!snap?.ready) return null;
  const { owed, rest } = partsOf(list), whyAt = (key) => (why?.key === key ? html`<div class="report-why" role="alert">${why.text}</div>` : null);
  const inLine = why && owed.some((r) => keyOf("dealt", r) === why.key);
  const row = (r) => html`<${ReportRow} key=${r.id} ...${reportProps(r, { people, states, state, current, on, now })} />`;
  return html`<div class="reports" ref=${at}>
    <div class="sec report-head"><span>${TITLE}</span>${snap.unread ? html`<span class="report-new">${newText(snap.unread)}</span><button type="button" class="btn sm report-all" disabled=${!!busy.all} onClick=${on.readAll ?? null}>${READ_ALL}</button>` : null}</div>
    ${why && why.key !== "more" && !inLine ? html`<div class="report-why" role="alert">${why.text}</div>` : null}
    ${owed.length ? html`<section class="report-owed" aria-label=${OWED}>
      <div class="report-owed-h"><span>${OWED}</span><span class="n">${owed.length}</span></div>
      ${owed.map((r) => html`<div class="report-owedrow" key=${r.id}>${row(r)}<button type="button" class="btn sm" disabled=${!!busy[keyOf("dealt", r)]} onClick=${on.dealt ? () => on.dealt(r) : null}>${DEALT}</button>${whyAt(keyOf("dealt", r))}</div>`)}
    </section>` : null}
    ${list.length ? null : html`<div class="report-none">${NONE}</div>`}
    ${rest.map(row)}
    ${snap.more ? html`<button type="button" class="btn report-more" disabled=${!!busy.more} onClick=${on.more ?? null}>${EARLIER}</button>` : null}
    ${why?.key === "more" ? html`<div class="report-why" role="alert">${NO_EARLIER}：${why.text}</div>` : null}
  </div>`;
}

/** What the list scrolls in: the nearest part around it that scrolls by itself (the right column, a phone's tab). */
function scrollerOf(el) {
  for (let x = el?.parentElement; x; x = x.parentElement) { const o = getComputedStyle(x).overflowY; if ((o === "auto" || o === "scroll") && x.scrollHeight > x.clientHeight) return x; }
  return null;
}
/**
 * Where the reader is in the list, before it is drawn again: the first line in sight (of those after 待回覆: one marked answered
 * there goes to its own place, and is not followed) and how far it is from the top of what the list scrolls in. Null while the
 * head of the list is in sight: the reader is at its top, where what comes new is to be seen.
 */
export function placeOf(root) {
  const frame = scrollerOf(root);
  if (!frame) return null;
  const top = frame.getBoundingClientRect().top;
  if (root.getBoundingClientRect().top >= top - 1) return null;
  for (const row of root.querySelectorAll(":scope > button[data-id]")) { const r = row.getBoundingClientRect(); if (r.bottom > top) return { frame, id: row.dataset.id, at: r.top - top }; }
  return null;
}
/** Puts the reader back there once the list is drawn again: that line is where it was, whatever came over it or went. Not left to the browser (Safari keeps no place). */
export function putBack(root, place) {
  const row = place && [...root.querySelectorAll(":scope > button[data-id]")].find((b) => b.dataset.id === place.id);
  if (!row) return;
  const moved = row.getBoundingClientRect().top - place.frame.getBoundingClientRect().top - place.at;
  if (Math.abs(moved) >= 0.5) place.frame.scrollTop += moved;
}

const everyone = (board) => (board ? [...(board.desk ?? []), ...(board.offices ?? []).flatMap((c) => c.members ?? []), ...(board.quiet ?? []).flatMap((c) => c.members ?? [])] : []);

/**
 * The part of the page: the list, of the reports the office gave (office.js reads the newest every few seconds and when
 * told of a change) and of what was done on them here (report-store.js). `office`: the office as read; `board`:
 * buildBoard()'s answer (null: not read); `now`: the time the lines' clocks start from. `store`: a test's own.
 * `report`: the id of the report that is open (report.js); `on.report(r)` opens one; `on.reports()`: the office's reports
 * are to be read again (something was marked here: the numbers the frame says are the office's own).
 */
export function Reports({ office, board = null, now, on: page = {}, report = null, store: given = null }) {
  const store = useMemo(() => given ?? storeOf(globalThis), [given]), snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  // The newest reports as read now, once the office has answered: before that there is no list, which is not an empty one.
  // While the reader is down the list, the reports that newer ones push out of the newest thirty are kept: the list grows over the reader, and the line read stays.
  const root = useRef(null), place = useRef(null), drawn = useRef(null);
  useEffect(() => { if (office?.lastOk) store.take({ reports: office.reports, more: office.more, unread: office.unread }, { keep: !!(root.current && placeOf(root.current)) }); }, [office?.reports, office?.unread, office?.more, !!office?.lastOk]);
  // The list is other than the one on the page: where the reader is in that one is taken before this is drawn, and given back after.
  if (root.current && snap !== drawn.current) place.current = placeOf(root.current);
  useLayoutEffect(() => { drawn.current = snap; if (root.current && place.current) putBack(root.current, place.current); place.current = null; });
  const people = useMemo(() => new Map(everyone(board).map((m) => [m.id, m])), [board]);
  const on = useMemo(() => {
    const told = (ok) => { if (ok) page.reports?.(); };
    return { open: page.report ? (r) => page.report(r) : undefined, readAll: () => void store.readAll().then(told), dealt: (r) => void store.dealt(r).then(told), more: () => void store.more() };
  }, [store, page.report, page.reports]);
  // Until the store has taken a list (the first drawing, and one drawn to a string), the office's own is shown as it is.
  const first = useMemo(() => (office?.lastOk ? { list: listOf(office.reports, []), more: !!office.more, unread: office.unread ?? 0, busy: {}, why: null, ready: true } : null), [office?.reports, office?.unread, office?.more, !!office?.lastOk]);
  return html`<${ReportsView} snap=${snap.ready ? snap : first} state=${office?.state ?? null} people=${people} current=${report} on=${on} now=${now} at=${root} />`;
}
