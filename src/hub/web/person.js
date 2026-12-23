// A person on the floor, as the old page draws one (ui/kit.js, ui/avatar.js): the face with its ring and
// the platform's badge, the name and the role's chip, what they do now, and their clock. What is shown
// is worked out by the files the old page and Herdr's board share (ui/signals.js, ui/people.js).
import { html, createContext, useContext } from "./lib.js";
import { avatar } from "../vendor/dicebear/dicebear.js";
import { tone, restOf } from "../ui/signals.js";
import { PLATFORMS, platformTitle, tagClass } from "../ui/people.js";
import { clock } from "../ui/needs.js";
import { MOVED } from "./place.js";
import { stateOf, tagOf } from "./state.js";

/**
 * How many reports of each person's are not read (state.js freshOf: a Map by id), for the people drawn inside: the floor gives it
 * (board.js) when the sixth state is on. Nothing given: nobody has any, and a person is in one of the five states.
 */
export const Fresh = createContext(null);

const urls = new Map();
/** The face's picture as a blob: URL (the pages' policy allows no data: images), made once a seed. */
export function faceUrl(seed) {
  const key = String(seed);
  if (!urls.has(key)) urls.set(key, URL.createObjectURL(new Blob([avatar(key)], { type: "image/svg+xml" })));
  return urls.get(key);
}

/** What a face's ring says, for who cannot see it. */
export const STATE = { working: "工作中", waiting: "等你", idle: "待命", offline: "離線" };

/**
 * A face for a member of buildBoard(): its state's ground and ring, and the platform's badge.
 * `st`: the person's state as state.js has it (with "states" in MOVED): the ring is that state's, and the face is named by its word.
 */
export function Face({ m, st = null }) {
  const check = (m.tag ?? "").startsWith("檢查");
  return html`<div class=${`av s-${st ? st.key : m.state}${check ? " check" : ""}`} role="img" aria-label=${st ? st.word : STATE[m.state] ?? m.state}>
    <img src=${faceUrl(m.seed ?? m.id)} alt="" draggable="false" />
    ${m.platform ? html`<span class=${`pf pf-${m.platform}`} title=${platformTitle(m.platform, m.model)}>${PLATFORMS[m.platform]?.mark ?? "?"}</span>` : null}
  </div>`;
}

const HAND = "M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-7.5a1.5 1.5 0 0 1 3 0V12m0-6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.6-2.2L4.2 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14.5";
/** What the readout in a person's corner says: 等你 and how long, their clock, or how long they have been free. */
function Readout({ m, now }) {
  if (m.state === "waiting") return html`<span class="bubble"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d=${HAND} /></svg><span class="tick">等你 ${clock(m.since, now)}</span></span>`;
  if (m.state === "working") return html`<span class="ro"><b class="tick">${clock(m.since, now) || "…"}</b></span>`;
  // The office runs the tests on what they handed in: not idle, though their terminal is.
  if (m.checking) return html`<span class="ro checking">測試中 <b class="tick">${clock(m.checking.since, now) || "…"}</b></span>`;
  const r = restOf(m, now);
  return html`<span class="ro">${r.minutes == null ? "待命" : r.asleep ? `z  ${r.minutes}m` : `待命 ${r.minutes}m`}</span>`;
}

/**
 * A person with their state said as state.js has it: beside the name a sign and a word (工作中, 等你, 出問題, 待命, 離線), the clock
 * where one runs, and under them a line in Chinese of what they are at. The board's own words (lead, 檢查 #n) are put in the glossary's.
 */
function PersonNow({ m, now, open, needs, questions }) {
  const st = stateOf(m, needs, questions, now, useContext(Fresh)?.get(m.id) ?? 0), r = restOf(m, now), time = st.since ? clock(st.since, now) : "";
  return html`<button type="button" class=${`node k-${tone(m)} st-${st.key}${r.asleep ? " asleep" : ""}`} data-id=${m.id} onClick=${open ? () => open(m) : null}>
    <${Face} m=${m} st=${st} />
    <span class="nm"><span>${m.name}</span>${m.tag ? html`<span class=${`chip ${tagClass(m)}`}>${tagOf(m.tag)}</span>` : null}</span>
    <span class=${`st st-${st.key}`}><span class="st-sign" aria-hidden="true">${st.sign}</span><span class="st-word">${st.word}</span>${time ? html`<b class="tick">${time}</b>` : null}${st.free ? html`<span class="st-free">${st.free}</span>` : null}</span>
    ${st.says ? html`<span class="act">${st.says}${st.key === "working" && m.state === "working" ? html`<span class="cursor" aria-hidden="true"></span>` : null}</span>` : null}
  </button>`;
}

/**
 * `m`: a member of buildBoard(). `now`: the time the clocks are read at. `open(m)`: pressed.
 * `needs`, `questions`: the cards of 待辦 and who asked (state.js reads a person's state with them).
 * `states`: whether the states are written again ("states" in MOVED); without it a person is drawn as before, to the letter.
 */
export function Person({ states = MOVED.includes("states"), ...given }) {
  return states ? html`<${PersonNow} ...${given} />` : html`<${PersonWas} ...${given} />`;
}

/** A person as drawn before the states were written again. */
function PersonWas({ m, now, open }) {
  const r = restOf(m, now);
  return html`<button type="button" class=${`node k-${tone(m)}${r.asleep ? " asleep" : ""}`} data-id=${m.id} onClick=${open ? () => open(m) : null}>
    <${Face} m=${m} />
    <span class="nm"><span>${m.name}</span>${m.tag ? html`<span class=${`chip ${tagClass(m)}`}>${m.tag}</span>` : null}</span>
    <${Readout} m=${m} now=${now} />
    ${m.state !== "idle" && m.activity ? html`<span class="act">${`› ${m.activity}`}${m.state === "working" ? html`<span class="cursor" aria-hidden="true"></span>` : null}</span>` : null}
  </button>`;
}
