// The page's frame, drawn from what it is given and nothing else (a test draws it in node): the row
// above, the bar at the side, the three columns (wide) or the one column with tabs (a phone), each part
// in a boundary of its own. A part written again is named in `views`; every other says it is not yet.
import { html } from "./lib.js";
import { TITLES, MOVED, shownTab, liveText } from "./place.js";
import { Icon } from "./icon.js";
import { SideBar, TabBar } from "./nav.js";
import { TwoBar } from "./two-bar.js";
import { NotYet } from "./not-yet.js";
import { Boundary } from "./boundary.js";

/** The mark of the line to the hub: a light, and LIVE, 連線中…, how long ago, or 離線. */
function Live({ office, now }) {
  const off = office.error || office.signIn;
  return html`<span class="live"><span class=${`led k-${off ? "wait" : "work"}${off ? "" : " blink"}`} aria-hidden="true"></span><span class="livetext">${liveText(office, now)}</span></span>`;
}
const Waiting = ({ office }) => (office.needs.length ? html`<span class="chip c-wait">${office.needs.length} 等你</span>` : null);

/** One part of the page: the component that draws it once it is written again, else that it is not yet. */
function Part({ name, at, views, office }) {
  const View = MOVED.includes(name) ? views[name] : null;
  return html`<${Boundary} what=${TITLES[name]} at=${at}>${View ? html`<${View} office=${office} />` : html`<${NotYet} what=${TITLES[name]} at=${at} />`}<//>`;
}

/**
 * `at`: what follows # in the address. `wide`, `phone`: the width's two steps (1280 and up; 760 and down).
 * `office`: the office as read (office.js). `two`, `on`: the row above (two-bar.js), and `on.go(tab)`, `on.reload()`.
 * `views`: the components of the parts written again, by tab.
 */
export function Shell({ tab, at, wide, phone, office, now, two, on, views = {} }) {
  const shown = shownTab(tab, wide), place = shown === tab && at ? at : shown;
  return html`<div class="page">
    <${TwoBar} two=${two} on=${on} at=${place} />
    <div class="app" data-tab=${shown}>
      <div class="scrim"></div>
      <header class="phead">
        <img class="mark" src="/icon.svg" alt="" width="28" height="28" /><h1>Atrium</h1>
        <${Live} office=${office} now=${now} /><span class="pcounts"><${Waiting} office=${office} /></span>
        <span class="pacts"><button type="button" class="btn" aria-label="重新整理" onClick=${on.reload}><${Icon} name="reload" /></button></span>
      </header>
      <${SideBar} tab=${shown} wide=${wide} office=${office} go=${on.go} reload=${on.reload} />
      <section class="col floor" aria-label="主欄">
        <div class="col-head"><h2>${TITLES[shown]}</h2><${Live} office=${office} now=${now} /><${Waiting} office=${office} /></div>
        ${office.signIn ? html`<div class="banner" style=${{ margin: "12px" }}>這個瀏覽器還沒有登入，讀不到辦公室。<a href="/login?next=%2Fapp2">去登入</a></div>` : null}
        ${office.error && !office.signIn ? html`<div class="banner" style=${{ margin: "12px" }}>${office.error}：連上後會自己更新。</div>` : null}
        <div class="col-body"><${Part} key=${shown} name=${shown} at=${place} views=${views} office=${office} /></div>
      </section>
      <section class="col focus" aria-label="詳情">
        ${wide ? html`<div class="who-head plain"><div class="nm"><span>前台</span></div><div class="meta">你和前台、各 lead</div></div>
          <div class="col-body"><${Part} name="chat" at="chat" views=${views} office=${office} /></div>` : null}
      </section>
      <aside class="col right" aria-label="等你的事">
        <div class="col-head"><div class="sec">等你的事</div></div>
        ${phone ? null : html`<div class="col-body" style=${{ gap: "10px" }}>
          <div class="sec">待辦 ${office.needs.length ? html`<b>${office.needs.length}</b>` : null}</div>
          <${Part} name="needs" at="needs" views=${views} office=${office} />
          <div class="sec">回報</div>
          <${Part} name="reports" at="reports" views=${views} office=${office} />
        </div>`}
      </aside>
      <${TabBar} tab=${shown} office=${office} go=${on.go} />
    </div>
  </div>`;
}
