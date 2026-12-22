// The front desk's conversation on /app2: what the user asked the front desk and the leads, every
// answer to it, and who is still at work on it, a row each (front-item.js) in the order front-model.js
// puts them. Drawn from what it is given and nothing else: a test draws it in node.
//
// Over it, 現況 (FrontNow): where every office stands, a line each; a line pressed shows that office's
// conversation alone, and then a line over the conversation says so (OnlyOne), with the way back.
import { html } from "./lib.js";
import { FrontRow, AskRow } from "./front-item.js";
import { waiterOf } from "./need-model.js";

/** The old page's names, which the tests of both pages find these by. */
export const TALK = "和前台的對話", EARLIER = "更早的對話";
export const EMPTY = ["還沒有對話", "在下面的框說一件要做的事，前台和各負責人的回答會出現在這裡"];
/** The kinds of row drawn here. */
const DRAWN = new Set(["asked", "passed", "answer", "relayed", "going", "earlier", "question"]);
export const NOW = "現況", ALL = "看全部";
export const nowTitle = (n) => (n ? `${NOW} · ${n} 個地方有事` : `${NOW} · 沒有進行中的工作`);
export const onlyText = (name) => `只看 ${name} 的對話，其他的沒有顯示`;

/**
 * 現況. `lines`: nowLines()'s (front-model.js). `office`: the id of the one whose conversation alone is shown (null: all).
 * `open`: whether it is unfolded, kept by whoever draws it (`on.now(open)`), so that it stays as it was left when drawn again.
 * `on.office(id | null)`: a line pressed shows that office alone; the one shown, pressed again, shows all.
 */
export function FrontNow({ lines = [], office = null, open = true, on = {} }) {
  return html`<details class="front-now" open=${open} onToggle=${(e) => on.now?.(e.currentTarget.open)}>
    <summary>${nowTitle(lines.length)}</summary>
    ${lines.map((l) => html`<button key=${l.id} type="button" class=${`nowline${l.waits ? " waits" : ""}${office === l.id ? " on" : ""}`} aria-pressed=${String(office === l.id)} title=${office === l.id ? "看全部的對話" : `只看 ${l.name} 的對話`} onClick=${() => on.office?.(office === l.id ? null : l.id)}><b>${l.name}</b><span>${l.text}</span></button>`)}
  </details>`;
}
/** Over the conversation while one office's alone is shown: said in a line of its own, not only by a line of 現況 being marked. */
export const OnlyOne = ({ name, on = {} }) => html`<div class="front-only" role="status"><span>${onlyText(name)}</span><button type="button" class="btn sm" onClick=${() => on.office?.(null)}>${ALL}</button></div>`;

/**
 * The choices people's terminals wait on (cards of 待辦 of kind waiting that have answers), as rows of the conversation: they
 * stand after it, as on the old page. `only`: the name of the office whose conversation alone is shown.
 */
export function terminalRows(needs, { people, only = null } = {}) {
  return (Array.isArray(needs) ? needs : []).filter((n) => n?.kind === "waiting" && Array.isArray(n.options) && n.options.length && (!only || n.office === only)).map((n) => {
    const who = waiterOf(n);
    return { key: n.id, kind: "question", terminal: true, need: n.id, q: { id: n.id, text: n.text ?? "", options: n.options }, t: { id: n.id, assigneeId: who.id }, at: n.since, name: people?.get(who.id)?.name ?? (who.name || "有人") };
  });
}


/**
 * What a row is given besides itself: the face of whoever it is of, and whether they are on the floor.
 * `people`: the board's members by id (a Map); `faces`: the faces the office kept of who left (state.faces).
 */
export function rowProps(p, { people, faces, on } = {}) {
  const id = p.t?.assigneeId, m = people?.get(id);
  const faced = p.kind === "answer" || p.kind === "going" || p.kind === "question";
  return { p, on, here: !!m, face: faced ? { seed: m?.seed ?? faces?.[id] ?? id, state: m?.state ?? "idle" } : null };
}

/**
 * `rows`, `more`: talkOf()'s (front-model.js). `on`: { person(id), fold(of, open), earlier() }, the same object from one
 * drawing to the next (a row is drawn again when it is another). `people`, `faces`: see rowProps.
 * `store`: need-store.js's, which a question is answered through (without one it is only read).
 */
export function FrontView({ rows = [], more = false, on = {}, people = null, faces = null, store = null }) {
  const drawn = rows.filter((p) => DRAWN.has(p.kind));
  return html`<div class="front" role="group" aria-label=${TALK}>
    ${more ? html`<button type="button" class="btn sm front-earlier" onClick=${on.earlier}>${EARLIER}</button>` : null}
    ${drawn.length ? drawn.map((p) => (p.kind === "question"
      ? html`<${AskRow} key=${p.key} p=${p} face=${rowProps(p, { people, faces }).face} store=${store} />`
      : html`<${FrontRow} key=${p.key} ...${rowProps(p, { people, faces, on })} />`)) : html`<div class="front-empty"><b>${EMPTY[0]}</b><span>${EMPTY[1]}</span></div>`}
  </div>`;
}
