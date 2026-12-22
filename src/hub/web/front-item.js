// One row of the front desk's conversation, drawn from a row of front-model.js's talkOf() and nothing
// else: what the user said (to whom, when, what it replied to, and what became of it), whom it was
// passed to, an answer (as written: md.js), the report the desk put in its own words (a line that
// opens to the original), who is at work on it (a button to them), and the row that folds what came
// before a request's newest answer. A row whose words and state are as they were is not drawn again:
// its nodes stay, and so does what a reader has marked in them.
import { html, memo } from "./lib.js";
import { sentStateOf } from "./front-model.js";
import { Answer } from "./md.js";
import { faceUrl } from "./person.js";
import { timeOf } from "./talk-item.js";

/** The day and the time of `at` (ms), as the reader's clock has them: 12/22 16:36. */
export const dayTime = (at) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()} ${timeOf(at)}`; };
const When = ({ at }) => html`<time dateTime=${new Date(at).toISOString()}>${dayTime(at)}</time>`;

/** The face of whoever a row is of: as the floor has them now, else as the office kept it of someone who left. No badge here. */
function Face({ id, seed, state = "idle" }) {
  return html`<div class=${`av s-${state}`} aria-hidden="true"><img src=${faceUrl(seed ?? id)} alt="" draggable="false" /></div>`;
}

/** The words the row that folds says: closed, and open. */
export const earlierText = (n, open) => (open ? `收起更早的 ${n} 則進度` : `更早的 ${n} 則進度`);
/** What stands where an answer has no words. */
export const noAnswer = (t) => (t.status === "failed" ? "沒有做完" : "結束了，沒有留下回報");

/**
 * `p`: the row. `face`: { seed, state } of whoever it is of (null: none is drawn), `here`: they are on the floor, so
 * their conversation can be opened. `on`: { person(id), fold(of, open) }, the same object from one drawing to the next.
 */
function Row({ p, face = null, here = false, on = {} }) {
  // The row that folds is of no one: it has no task.
  const t = p.t, who = face ? html`<${Face} id=${t.assigneeId} seed=${face.seed} state=${face.state} />` : null;
  if (p.kind === "asked") {
    // Being done, who does it stands under it (a row of its own): only what waits its turn, or was cancelled, is said here.
    const state = t.status === "running" ? null : sentStateOf(t);
    return html`<article class="fi me" aria-label="你說的" data-asked=${t.id}><div class="bub">
      <div class="who">你 → ${p.name} · <${When} at=${p.at} /></div>
      ${t.replyTo?.excerpt ? html`<div class="quoted">${t.replyTo.excerpt}</div>` : null}
      ${p.text ? html`<div class="tx">${p.text}</div>` : null}
      ${state ? html`<div class=${`state${p.cancelled ? " off" : ""}`} role="status">${state}</div>` : null}
    </div></article>`;
  }
  if (p.kind === "passed") return html`<div class="fi passed">→ ${p.name}：${t.title}</div>`;
  if (p.kind === "answer") return html`<article class="fi" aria-label=${`${p.name} 的回答`} data-piece=${p.key} data-of=${p.of ?? null}>${who}<div class="bub">
    <div class="who"><span class="nm">${p.name}</span><${When} at=${p.at} /></div>
    ${t.summary ? html`<${Answer} text=${t.summary} report=${t.report} />` : html`<div class="none">${noAnswer(t)}</div>`}
  </div></article>`;
  if (p.kind === "relayed") return html`<details class="fi passed relayed"><summary>${p.name} 回報了，前台整理給你 · 看原文</summary><div class="bub"><${Answer} text=${t.summary ?? ""} report=${t.report} /></div></details>`;
  if (p.kind === "going") return html`<div class="fi">${who}<button type="button" class="bub going" disabled=${!here} onClick=${() => on.person?.(t.assigneeId)}>
    ${p.name} · ${t.status === "running" ? "處理中…" : "排隊中"}${p.also ? `　另有 ${p.also} 件排隊` : ""}
  </button></div>`;
  if (p.kind === "earlier") return html`<button type="button" class="fi passed fold" data-earlier=${p.of} aria-expanded=${String(p.open)} onClick=${() => on.fold?.(p.of, !p.open)}>${earlierText(p.n, p.open)}</button>`;
  return null;
}

/** What of a row is drawn: while this is the same, the row is. (The rows themselves are made anew each time the office is read.) */
function drawnOf(p) {
  const t = p.t ?? {}, said = p.kind === "answer" || p.kind === "relayed";
  // An answer's words are no part of the row of what was asked: that row stays when they come.
  return [p.key, p.kind, p.name, p.at, p.text, p.also, p.n, p.open, p.cancelled, p.of, t.id, t.assigneeId, t.status, t.title, t.replyTo?.excerpt, ...(said ? [t.summary, t.report?.missing, t.report?.spent?.until] : [])];
}
/** Drawn again only when what it shows is other than it was: every other row's nodes stay as they are. */
export function sameRow(a, b) {
  if (a.on !== b.on || a.here !== b.here || a.face?.seed !== b.face?.seed || a.face?.state !== b.face?.state) return false;
  if (a.p === b.p) return true;
  const x = drawnOf(a.p), y = drawnOf(b.p);
  return x.every((v, i) => v === y[i]);
}
export const FrontRow = memo(Row, sameRow);
