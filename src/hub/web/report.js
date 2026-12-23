// One report, opened: in the column where a person's panel opens (the middle, wide; a sheet over the page, narrower).
// Who said it and when, with 找他 while they are on the floor; then, in the old page's order: its tags, what went wrong
// in the run (what it came to, why, what to do), what it asks of the user (待回覆 or 已回覆, with the button that
// changes it), its text as its author wrote it (md.js), and the documents shared with it (front-files.js).
// Opening a report that is not read marks it read (report-store.js). Closed by 關閉 or Esc.
//
// Every word of a report is text: the text itself is drawn by md.js, which makes a link only of an address that
// begins with http, and nothing else of it is read as markup.
import { html, useEffect, useMemo, useSyncExternalStore } from "./lib.js";
import { Icon } from "./icon.js";
import { Face } from "./person.js";
import { Md } from "./md.js";
import { DocCards } from "./front-files.js";
import { listOf, roleOf, troubleOf } from "./report-model.js";
import { keyOf, storeOf } from "./report-store.js";
import { Ago, OWED, DEALT } from "./reports.js";

export const ANSWERED = "已回覆", UNDO = "改回待回覆", FIND = "找他", CLOSE = "關閉";
export const NOT_HERE = "這則回報不在最近的清單裡了", NO_TEXT = "結束了，沒有留下回報。";
/** The whole time of a report, as the old page writes it. */
export const wholeTime = (at) => new Date(at).toLocaleString("zh-TW", { hour12: false });

const everyone = (board) => (board ? [...(board.desk ?? []), ...(board.offices ?? []).flatMap((c) => c.members ?? []), ...(board.quiet ?? []).flatMap((c) => c.members ?? [])] : []);

/**
 * The report as it is drawn. `r`: the report (null: it is not in the list any more). `who`: its person on the floor now
 * (none once they left: no 找他). `state`: GET /api/state. `busy`, `why`: report-store.js's, what is on its way and why
 * the last press was not taken. `on.close()`, `on.find(who)`, `on.dealt(r)`, `on.undo(r)`. `now`: the time its clock starts from.
 */
export function ReportView({ r, who = null, state, busy = {}, why = null, on = {}, now }) {
  const close = html`<button type="button" class="btn sm" onClick=${on.close ?? null}>${CLOSE}</button>`;
  if (!r) return html`<div class="who-head plain report-open"><div class="meta">${NOT_HERE}</div>${close}</div>`;
  const bad = troubleOf(r), key = keyOf(r.owed ? "dealt" : "undo", r), tags = (Array.isArray(r.tags) ? r.tags : []).filter((t) => typeof t === "string");
  const said = why && (why.key === keyOf("dealt", r) || why.key === keyOf("undo", r)) ? why.text : null;
  return html`<div class="who-head report-open">
    <${Face} m=${{ id: r.employeeId, seed: who?.seed ?? r.seed, state: who?.state ?? "idle", tag: who?.tag }} />
    <div class="nm"><span>${r.name}</span><span class="chip c-dim">${roleOf(r, state)}</span><${Ago} at=${r.at} now=${now} /></div>
    <div class="btns">${who ? html`<button type="button" class="btn sm" onClick=${on.find ? () => on.find(who) : null}><${Icon} name="chat" /><span>${FIND}</span></button>` : null}${close}</div>
    <div class="meta">${r.role === "desk" ? "前台" : r.office ?? ""}</div><div class="meta">${wholeTime(r.at)}</div>
  </div>
  <div class="col-body report-full" role="group" aria-label="回報內容">
    ${tags.length ? html`<div class="report-tags">${tags.map((t, i) => html`<span class="tag" key=${i}>#${t}</span>`)}</div>` : null}
    ${bad ? html`<div class="report-block bad" role="group" aria-label="出錯">
      <div class="h st bad">${bad.status}</div>${bad.why ? html`<div class="note bad">${bad.why}</div>` : null}${bad.todo ? html`<div class="note">${bad.todo}</div>` : null}
    </div>` : null}
    ${r.needs ? html`<div class=${`report-block${r.owed ? " owed" : ""}`} role="group" aria-label=${r.owed ? OWED : ANSWERED}>
      <div class="h">${r.owed ? OWED : ANSWERED}</div><div class="note">${r.needs}</div>
      <div class="line"><button type="button" class=${`btn sm${r.owed ? " primary" : ""}`} disabled=${!!busy[key]} onClick=${r.owed ? (on.dealt ? () => on.dealt(r) : null) : on.undo ? () => on.undo(r) : null}>${r.owed ? DEALT : UNDO}</button></div>
      ${said ? html`<div class="report-why" role="alert">${said}</div>` : null}
    </div>` : null}
    ${r.text ? html`<${Md} text=${r.text} />` : bad ? null : html`<div class="report-none">${NO_TEXT}</div>`}
    <${DocCards} docs=${r.docs} />
  </div>`;
}

/**
 * The part of the page: the report of this `id`, from the list as report-store.js has it. `office`: the office as read;
 * `board`: buildBoard()'s answer. `on.closeReport()`, `on.person(m)` (their panel, which takes this one's place),
 * `on.reports()` (the office's reports are to be read again: something was marked). `store`: a test's own.
 */
export function Report({ id, office, board = null, on = {}, now, store: given = null }) {
  const store = useMemo(() => given ?? storeOf(globalThis), [given]), snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const list = snap.ready ? snap.list : listOf(office?.reports, []), r = list.find((x) => x.id === id) ?? null;
  const who = r ? everyone(board).find((m) => m.id === r.employeeId) ?? null : null;
  const told = () => on.reports?.();
  // Opened is read: said to the office once, when it is opened not read (and the list has been taken in).
  useEffect(() => { if (snap.ready && r && !r.read) void store.read([id]).then((ok) => { if (ok) told(); }); }, [id, snap.ready, !!r]);
  // Esc closes it, wherever the keys go; not while something of the page's own asks for the key (a box that is open, a picture looked at).
  useEffect(() => {
    const keys = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !document.querySelector("dialog[open]")) on.closeReport?.(); };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [on.closeReport]);
  const acts = useMemo(() => ({
    close: () => on.closeReport?.(), find: (m) => on.person?.(m),
    dealt: (x) => void store.dealt(x).then((ok) => { if (ok) told(); }), undo: (x) => void store.undo(x).then((ok) => { if (ok) told(); }),
  }), [store, on.closeReport, on.person, on.reports]);
  if (!snap.ready && !office?.lastOk) return null;
  return html`<${ReportView} r=${r} who=${who} state=${office?.state ?? null} busy=${snap.busy} why=${snap.why} on=${acts} now=${now} />`;
}
