// The page's frame, drawn from what it is given and nothing else (a test draws it in node): the row
// above, the bar at the side, the three columns (wide) or the one column with tabs (a phone), each part
// in a boundary of its own. A part written again is named in `views`; every other says it is not yet.
import { html } from "./lib.js";
import { TITLES, MOVED, PARTS, shownTab, liveText, countOf } from "./place.js";
import { Icon } from "./icon.js";
import { SideBar, TabBar } from "./nav.js";
import { TwoBar } from "./two-bar.js";
import { NotYet } from "./not-yet.js";
import { Boundary } from "./boundary.js";
import { PLATFORMS } from "../ui/people.js";
import { Report } from "./report.js";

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
  return html`<${Boundary} what=${TITLES[name]} at=${at}>${View ? html`<${View} ...${given} />` : html`<${NotYet} what=${TITLES[name]} at=${at} />`}<//>`;
}
/** A person's panel: their conversation once that is written again (in a boundary of its own: broken, it alone says so), else that it is not yet. */
function Panel({ person, views, jump, mark, office, now, toNeed }) {
  const View = MOVED.includes("talk") ? views.talk : null, what = `${person.name} 的${View ? PARTS.talk : "面板"}`;
  return html`<${Boundary} key=${person.id} what=${what} at="board">${View ? html`<${View} person=${person} at="board" jump=${jump} mark=${mark} office=${office} now=${now} toNeed=${toNeed} />` : html`<div class="col-body"><${NotYet} what=${what} at="board" /></div>`}<//>`;
}
/** A report that is opened (report.js), in a boundary of its own: broken, it alone says so, with the way to close it. */
function Opened({ id, office, board, on, now }) {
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
 */
export function Shell({ tab, at, wide, phone, office, board = null, person = null, report = null, mark = null, now, two, on, views = {} }) {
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
        ${person ? html`<div class="who-head plain"><div class="nm"><span>${person.name}</span></div><button type="button" class="btn sm" onClick=${on.closePerson}>關閉</button></div>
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
