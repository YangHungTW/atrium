// The head of a person's panel on /app2: the face with its state, the name and the role, the state's sign and word and
// its clock, what they run on and the office they are in, what they are given and their branch; and the buttons 說話
// and 關閉, and between them 停止 while they are at work (stop.js; "stop" in MOVED). What it says is worked out elsewhere
// (term-model.js headOf, state.js stateOf) and only drawn here.
// Someone who is no longer on the floor: said so, with 關閉.
//
// A title and a branch are text and only text: nothing in them is read as markup. The head is drawn again only when
// what it shows changed (sameHead): the clock's digits change in their place, no element is put in another's.
import { html, memo, useContext } from "./lib.js";
import { Icon } from "./icon.js";
import { Face, Fresh } from "./person.js";
import { tagClass } from "../ui/people.js";
import { clock } from "../ui/needs.js";
import { stateOf } from "./state.js";
import { headOf } from "./term-model.js";
import { MOVED } from "./place.js";
import { STOP, useStop } from "./stop.js";

export const GONE = "這個人已經不在辦公室了", SAY = "說話", CLOSE = "關閉";

/**
 * What the head shows, as strings and nothing else: headOf's, the person's state (stateOf: key, word, sign) and the clock
 * as it reads at `now` ("" where none runs). Two heads that show the same are the same head.
 */
export function shownOf({ m, state, board, needs = [], questions = [], fresh = 0, now = Date.now() }) {
  const h = headOf(m, state, board), st = stateOf(m, needs, questions, now, fresh);
  return { ...h, key: st.key, word: st.word, sign: st.sign, clock: st.since ? clock(st.since, now) : "", seed: String(m?.seed ?? m?.id ?? ""), platform: String(m?.platform ?? "") };
}
const said = (p) => (p.m ? JSON.stringify(shownOf(p)) : "");
/** Whether a head is not drawn again: the same person, showing the same, with the same buttons. */
export function sameHead(a, b) {
  return a.m?.id === b.m?.id && said(a) === said(b) && a.on?.say === b.on?.say && a.on?.close === b.on?.close && a.stop === b.stop;
}

/**
 * `m`: the member of the board (buildBoard's), or nothing once they are not on the floor. `state`: GET /api/state.
 * `board`: the board. `needs`, `questions`: the cards of 待辦 and who asked (a state is read with them). `fresh`: how
 * many reports of theirs are not read (given only with the sixth state on). `now`: the time the clock is read at.
 * `on.say()`: 說話 pressed (the page puts the caret in the box they are spoken to in). `on.close()`: 關閉.
 * `stop`: what stands between the two buttons in place of the head's own 停止, which is there while they are at work (not while they
 * wait for the user, are free or are offline); what came of pressing it is a line of the head, under the rest.
 */
function Head({ m, state, board, needs = [], questions = [], fresh = 0, now = Date.now(), on = {}, stop = null }) {
  const close = html`<button type="button" class="btn sm" onClick=${on.close ?? null}>${CLOSE}</button>`;
  const key = m ? stateOf(m, needs, questions, now, fresh).key : "", asked = useStop(m?.id, m?.name, key);
  if (!m) return html`<div class="who-head plain person-head gone"><div class="meta">${GONE}</div>${close}</div>`;
  const h = headOf(m, state, board), st = stateOf(m, needs, questions, now, fresh), time = st.since ? clock(st.since, now) : "";
  return html`<div class="who-head person-head" data-id=${m.id}>
    <${Face} m=${m} st=${st} />
    <div class="nm"><span>${h.name}</span>${h.role ? html`<span class=${`chip ${tagClass({ ...m, tag: m.tag ?? "" })}`}>${h.role}</span>` : null}
      <span class=${`st st-${st.key}`}><span class="st-sign" aria-hidden="true">${st.sign}</span><span class="st-word">${st.word}</span><b class="tick">${time}</b></span></div>
    <div class="btns"><button type="button" class="btn sm" aria-label=${SAY} onClick=${on.say ?? null}><${Icon} name="chat" /><span>${SAY}</span></button>${stop ?? (MOVED.includes("stop") && st.key === "working"
      ? html`<button type="button" class="btn sm person-head-stop" aria-label=${STOP} disabled=${asked.busy} aria-busy=${asked.busy ? "true" : null} onClick=${asked.press}><span class="person-head-stop-i" aria-hidden="true">■</span><span>${STOP}</span></button>` : null)}${close}</div>
    <div class="meta person-head-runs">${[h.runs, h.office].filter(Boolean).join(" · ")}</div>
    <div class="meta person-head-task"><span class=${h.working ? "task" : "task none"}>${h.working ? `› ${h.task}` : h.task}</span>${h.branch ? html`<span class="branch">${h.branch}</span>` : null}</div>
    ${asked.said ? html`<div class="person-head-said" role=${asked.said.ok ? "status" : "alert"}>${asked.said.text}</div>` : null}
  </div>`;
}
const Kept = memo(Head, sameHead);

/** The head, with how many of their reports are not read taken from the floor (person.js Fresh) when it is not given. */
export function PersonHead(props) {
  const fresh = useContext(Fresh);
  return html`<${Kept} ...${props} fresh=${props.fresh ?? (props.m ? fresh?.get(props.m.id) ?? 0 : 0)} />`;
}
