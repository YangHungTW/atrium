// The front desk's conversation on /app2: what the user asked the front desk and the leads, every
// answer to it, and who is still at work on it, a row each (front-item.js) in the order front-model.js
// puts them. Drawn from what it is given and nothing else: a test draws it in node.
import { html } from "./lib.js";
import { FrontRow } from "./front-item.js";

/** The old page's names, which the tests of both pages find these by. */
export const TALK = "和前台的對話", EARLIER = "更早的對話";
export const EMPTY = ["還沒有對話", "在下面的框說一件要做的事，前台和各負責人的回答會出現在這裡"];
/** The kinds of row drawn here. */
const DRAWN = new Set(["asked", "passed", "answer", "relayed", "going", "earlier"]);

/**
 * What a row is given besides itself: the face of whoever it is of, and whether they are on the floor.
 * `people`: the board's members by id (a Map); `faces`: the faces the office kept of who left (state.faces).
 */
export function rowProps(p, { people, faces, on } = {}) {
  const id = p.t?.assigneeId, m = people?.get(id);
  const faced = p.kind === "answer" || p.kind === "going";
  return { p, on, here: !!m, face: faced ? { seed: m?.seed ?? faces?.[id] ?? id, state: m?.state ?? "idle" } : null };
}

/**
 * `rows`, `more`: talkOf()'s (front-model.js). `on`: { person(id), fold(of, open), earlier() }, the same object from one
 * drawing to the next (a row is drawn again when it is another). `people`, `faces`: see rowProps.
 */
export function FrontView({ rows = [], more = false, on = {}, people = null, faces = null }) {
  const drawn = rows.filter((p) => DRAWN.has(p.kind));
  return html`<div class="front" role="group" aria-label=${TALK}>
    ${more ? html`<button type="button" class="btn sm front-earlier" onClick=${on.earlier}>${EARLIER}</button>` : null}
    ${drawn.length ? drawn.map((p) => html`<${FrontRow} key=${p.key} ...${rowProps(p, { people, faces, on })} />`) : html`<div class="front-empty"><b>${EMPTY[0]}</b><span>${EMPTY[1]}</span></div>`}
  </div>`;
}
