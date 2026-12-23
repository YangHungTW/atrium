// The page's frame, drawn from what it is given and nothing else (a test draws it in node): the row
// above, the bar at the side, the three columns (wide) or the one column with tabs (a phone), each part
// in a boundary of its own. A part written again is named in `views`; every other says it is not yet.
import { html, useEffect, useMemo, useState } from "./lib.js";
import { TITLES, MOVED, PARTS, shownTab, liveText, countOf } from "./place.js";
import { Icon } from "./icon.js";
import { SideBar, TabBar } from "./nav.js";
import { TwoBar } from "./two-bar.js";
import { NotYet } from "./not-yet.js";
import { Boundary } from "./boundary.js";
import { PLATFORMS } from "../ui/people.js";
import { Report } from "./report.js";
import { PersonHead } from "./person-head.js";
import { useScreen } from "./screen-store.js";
import { TermRead, toldOf, TIDY, RAW } from "./term-read.js";
import { freshOf } from "./state.js";
import { Term } from "./term.js";
import { termState } from "./term-model.js";

/** The mark of the line to the hub: a light, and LIVE, 連線中…, how long ago, or 離線. */
function Live({ office, now }) {
  const off = office.error || office.signIn;
  return html`<span class="live"><span class=${`led k-${off ? "wait" : "work"}${off ? "" : " blink"}`} aria-hidden="true"></span><span class="livetext">${liveText(office, now)}</span></span>`;
}
/** How many are at work (of the board), then how many things wait on the user to decide: beside the title, wide and on a phone alike. */
const Working = ({ board }) => (board?.counts.working ? html`<span class="chip c-work">${board.counts.working} 運作</span>` : null);
const Waiting = ({ office }) => { const n = countOf("needs", office); return n ? html`<span class="chip c-wait">${n} 等你</span>` : null; };

/** One part of the page: the component that draws it once it is written again, else that it is not yet. */
function Part({ name, at, views, ...given }) {
  const View = MOVED.includes(name) ? views[name] : null;
  // Pressed on the floor, a person's panel opens at the view a panel opens in. From anywhere else (看 X 的對話, 找他) it is their conversation.
  if (name !== "board" && given.on?.talkTo) given.on = { ...given.on, person: given.on.talkTo };
  return html`<${Boundary} what=${TITLES[name]} at=${at}>${View ? html`<${View} ...${given} />` : html`<${NotYet} what=${TITLES[name]} at=${at} />`}<//>`;
}
/**
 * Whether Esc closes a person's panel now, as 關閉 does. Not where the key means something else, and when in doubt not:
 * with another key held; while words are being composed (`composing`: the page saw a composition begin and not end, for the browsers
 * that do not say it on the key); with the keys in the live terminal (Esc is the terminal's); in a box that has anything typed in it,
 * a list to choose from or text being edited (nothing typed is lost by a slip; in an empty box it closes); while something of the
 * page's own waits for the key: a box or a picture opened over the page, the front desk asking which matter is answered, a card of
 * 待辦 asking again or with its box open. `e`: the key as the browser gives it; `doc`: the document.
 */
export function escCloses(e, doc, composing = false) {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || composing) return false;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const at = doc.activeElement ?? null, tag = at?.tagName ?? "";
  if (at?.closest?.(".term-live")) return false;
  if (tag === "SELECT" || at?.isContentEditable) return false;
  if ((tag === "TEXTAREA" || tag === "INPUT") && String(at.value ?? "") !== "") return false;
  if (doc.querySelector('dialog[open], [role="dialog"], .need-acts[aria-label="確認略過"]')) return false;
  return ![...doc.querySelectorAll(".need-acts button")].some((b) => ESC_TAKEN.includes(b.textContent));
}
/** What a card of 待辦 offers only while it asks again or has its box open (need-card.js): Esc is the card's then. */
const ESC_TAKEN = ["先不要", "取消"];
/** A person's panel: their conversation once that is written again (in a boundary of its own: broken, it alone says so), else that it is not yet. */
function Panel({ person, views, jump, mark, office, now, toNeed }) {
  const View = MOVED.includes("talk") ? views.talk : null, what = `${person.name} 的${View ? PARTS.talk : "面板"}`;
  return html`<${Boundary} key=${person.id} what=${what} at="board">${View ? html`<${View} person=${person} at="board" jump=${jump} mark=${mark} office=${office} now=${now} toNeed=${toNeed} />` : html`<div class="col-body"><${NotYet} what=${what} at="board" /></div>`}<//>`;
}
/** The views of a person's panel, as their buttons say them, and the name of the row they stand in. At the conversation the row says nothing (TALK_NOW): 對話, pressed, says it. */
export const TALK = "對話", TERMINAL = "終端機", VIEWS = "檢視", TALK_NOW = "", READ_NOW = "終端機・唯讀", LIVE_VIEW = "即時", READ_VIEW = "唯讀", AGAIN = "重新連線";
/** What is said when the live terminal's program did not load: why, and that the terminal is only read meanwhile. */
export const notLive = (why) => `${why}，所以先用唯讀的。按「${LIVE_VIEW}」再試一次。`;
/** A person's terminal, only read (term-read.js), asked for while it is the view that is open (screen-store.js). */
function Screen({ person, office, raw }) {
  const [snap, store] = useScreen(person.id), on = useMemo(() => ({ retry: () => void store.retry() }), [store]);
  const emp = (office.state?.employees ?? []).find((e) => e.id === person.id);
  return html`<${TermRead} snap=${snap} name=${person.name} raw=${raw} platform=${person.platform ?? ""} working=${!!emp?.currentTaskId} told=${toldOf(office.state, person.id)} on=${on} />`;
}
/**
 * A person's panel with its head (person-head.js) and its views: the conversation, or their terminal, live (term.js) or only read.
 * `panel`: { view: "talk" | "live" | "read", raw, why, canLive, setView(view), setRaw(raw), term(), failed(why), say() }, the page's
 * (app.js): which view is open is kept there, with who is. The conversation stays on the page under the terminal (out of sight), so
 * its place and what is being typed to them are not lost. The live terminal is on the page only while it is the view: one line to the
 * office at a time. 重新連線 puts it on the page anew.
 */
function PersonPanel({ person, panel, views, on, mark, office, board, now }) {
  const [line, setLine] = useState("connecting"), [again, setAgain] = useState(0), [ended, setEnded] = useState(null);
  // Why the live line ended before it was live (term.js whyEnded) is said under the row while it is ended, and forgotten with the next try.
  const termOn = useMemo(() => ({ state: (s) => { setLine(s); if (s !== "ended") setEnded(null); }, why: setEnded, failed: (why) => panel.failed?.(why) }), [panel.failed]);
  const View = MOVED.includes("talk") ? views.talk : null, lives = panel.view === "live" && !!View, reads = panel.view === "read" && !!View, fresh = MOVED.includes("fresh") && MOVED.includes("reports") ? freshOf(office.reports).get(person.id) ?? 0 : 0;
  // Another view, or another person: what was said of a line that is no longer there is forgotten, so the next one begins with nothing said.
  useEffect(() => { if (!lives) { setLine("connecting"); setEnded(null); } }, [lives, person.id]);
  // Not signed in is said once: where the page says it already (over the floor, with the way to sign in), not here too.
  const why = lives && line === "ended" && ended && !(ended.signIn && office.signIn) ? ended : null;
  const pick = (is, label, press) => html`<button type="button" class="btn sm" aria-pressed=${is ? "true" : "false"} onClick=${press}>${label}</button>`;
  return html`<${Boundary} key=${`head ${person.id}`} what=${`${person.name} 的面板`} at="board">
      <${PersonHead} m=${person} state=${office.state} board=${board} needs=${office.needs} questions=${office.state?.questions} fresh=${fresh} now=${now} on=${{ say: panel.say, close: on.closePerson }} />
    <//>
    <div class="person-tools" role="group" aria-label=${VIEWS}>
      <span class="person-tools-now" role=${lives ? "status" : null}>${lives ? termState(line) : reads ? READ_NOW : TALK_NOW}</span>
      ${lives && line === "ended" ? html`<button type="button" class="btn sm" onClick=${() => { setLine("connecting"); setEnded(null); setAgain((n) => n + 1); }}>${AGAIN}</button>` : null}
      ${reads ? html`<span class="person-tools-set" role="group" aria-label=${READ_NOW}>${pick(!panel.raw, TIDY, () => panel.setRaw(false))}${pick(panel.raw, RAW, () => panel.setRaw(true))}</span>` : null}
      ${(lives || reads) && panel.canLive ? html`<span class="person-tools-set" role="group" aria-label=${TERMINAL}>${pick(lives, LIVE_VIEW, () => panel.setView("live"))}${pick(reads, READ_VIEW, () => panel.setView("read"))}</span>` : null}
      <span class="person-tools-set">${pick(!reads && !lives, TALK, () => panel.setView("talk"))}${pick(reads || lives, TERMINAL, () => { if (!reads && !lives) panel.term(); })}</span>
    </div>
    ${reads && panel.why ? html`<div class="person-tools-why" role="status">${notLive(panel.why)}</div>` : null}
    ${why ? html`<div class="person-tools-why" role="status">${why.why}${why.signIn ? html`<a href="/login?next=%2Fapp2">去登入</a>` : null}</div>` : null}
    <${Boundary} key=${person.id} what=${`${person.name} 的${PARTS.talk}`} at="board">
      ${View ? html`<${View} person=${person} at="board" jump=${on.jump} mark=${mark && mark.who === person.id ? mark : null} office=${office} now=${now} toNeed=${on.toNeed} toTerminal=${panel.terminal}
        screen=${reads ? html`<${Boundary} key=${`screen ${person.id}`} what=${`${person.name} 的${TERMINAL}`} at="board"><${Screen} person=${person} office=${office} raw=${panel.raw} /><//>`
        : lives ? html`<${Boundary} key=${`live ${person.id} ${again}`} what=${`${person.name} 的${TERMINAL}`} at="board"><${Term} id=${person.id} on=${termOn} /><//>` : null} />`
      : html`<div class="col-body"><${NotYet} what=${`${person.name} 的面板`} at="board" /></div>`}
    <//>`;
}
/** A report that is opened (report.js), in a boundary of its own: broken, it alone says so, with the way to close it. */
function Opened({ id, office, board, on, now }) {
  if (on?.talkTo) on = { ...on, person: on.talkTo };
  return html`<${Boundary} key=${id} what="這一則回報" at="reports"><${Report} id=${id} office=${office} board=${board} on=${on} now=${now} /><//>`;
}
/** The platforms' badges, named: beside 工作中's title. */
const Legend = () => html`<div class="legend">${["claude", "agy", "pi"].map((pf) => html`<span key=${pf}><span class=${`pf pf-${pf}`}>${PLATFORMS[pf].mark}</span>${PLATFORMS[pf].name}</span>`)}</div>`;

/**
 * `at`: what follows # in the address. `wide`, `phone`: the width's two steps (1280 and up; 760 and down).
 * `office`: the office as read (office.js). `two`, `on`: the row above (two-bar.js), and `on.go(tab)`, `on.reload()`.
 * `views`: the components of the parts written again, by tab. `board`: buildBoard()'s answer for the office (null: not read).
 * `person`: the person pressed on the floor (a member of the board), whose panel takes the middle; `on.person(m)`, `on.closePerson()`.
 * `on.retry()`: asked again after signing in (signed out, the page asks nothing by itself).
 * `report`: the id of the report that is opened, in the same column as a person's panel (one of the two at a time); `on.report(r)`, `on.closeReport()`.
 * `on.jump({ employeeId, item })`: from a card to its message in another's conversation (true: their panel is opened); `mark`: { who, item }, what was come to so.
 * `on.talkTo(m)`: their panel at their conversation, which is what every part but the floor is given as `on.person`.
 * `panel`: the views of a person's panel (PersonPanel), given once that is written again ("person" in MOVED); without it the panel is as it was.
 */
export function Shell({ tab, at, wide, phone, office, board = null, person = null, report = null, mark = null, now, two, on, views = {}, panel = null }) {
  const shown = shownTab(tab, wide), place = shown === tab && at ? at : shown;
  const given = { office, board, now, phone, on, hash: at, report }, opened = !person && report && MOVED.includes("reports") ? report : null, over = (person || opened) && !wide;
  return html`<div class="page">
    <${TwoBar} two=${two} on=${on} at=${place} />
    <div class="app" data-tab=${shown}>
      <div class=${`scrim${over ? " open" : ""}`} onClick=${person ? on.closePerson : on.closeReport}></div>
      <header class="phead">
        <img class="mark" src="/icon.svg" alt="" width="28" height="28" /><h1>Atrium</h1>
        <${Live} office=${office} now=${now} /><span class="pcounts"><${Working} board=${board} /><${Waiting} office=${office} /></span>
        <span class="pacts"><button type="button" class="btn" aria-label="重新整理" onClick=${on.reload}><${Icon} name="reload" /></button></span>
      </header>
      <${SideBar} tab=${shown} wide=${wide} office=${office} go=${on.go} reload=${on.reload} />
      <section class="col floor" aria-label="主欄">
        <div class="col-head"><h2>${TITLES[shown]}</h2><${Live} office=${office} now=${now} /><${Working} board=${board} /><${Waiting} office=${office} />${shown === "board" ? html`<${Legend} />` : null}</div>
        ${office.signIn ? html`<div class="banner" style=${{ margin: "12px" }}>這個瀏覽器還沒有登入，讀不到辦公室。<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁會自己恢復，或按<button type="button" class="btn sm" onClick=${on.retry}>再試一次</button></div>` : null}
        ${office.error && !office.signIn ? html`<div class="banner" style=${{ margin: "12px" }}>${office.error}：連上後會自己更新。</div>` : null}
        <div class="col-body"><${Part} key=${shown} name=${shown} at=${place} views=${views} ...${given} /></div>
      </section>
      <section class=${`col focus${over ? " open" : ""}`} aria-label="詳情">
        ${person && panel ? html`<${PersonPanel} person=${person} panel=${panel} views=${views} on=${on} mark=${mark} office=${office} board=${board} now=${now} />`
        : person ? html`<div class="who-head plain"><div class="nm"><span>${person.name}</span></div><button type="button" class="btn sm" onClick=${on.closePerson}>關閉</button></div>
          <${Panel} person=${person} views=${views} jump=${on.jump} mark=${mark && mark.who === person.id ? mark : null} office=${office} now=${now} toNeed=${on.toNeed} />`
        : opened ? html`<${Opened} id=${opened} office=${office} board=${board} on=${on} now=${now} />`
        : wide ? html`<div class="who-head plain"><div class="nm"><span>前台</span></div><div class="meta">你和前台、各負責人</div></div>
          <div class="col-body"><${Part} name="chat" at="chat" views=${views} ...${given} /></div>` : null}
      </section>
      <aside class="col right" aria-label="待辦">
        <div class="col-head"><div class="sec">待辦</div></div>
        ${phone ? null : html`<div class="col-body" style=${{ gap: "10px" }}>
          <${Part} name="needs" at="needs" views=${views} ...${given} />
          <div class="sec">回報</div>
          <${Part} name="reports" at="reports" views=${views} ...${given} />
        </div>`}
      </aside>
      <${TabBar} tab=${shown} office=${office} go=${on.go} />
    </div>
  </div>`;
}
