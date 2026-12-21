// The ways around the page: the bar at the side (wide and narrower) and the tabs at the bottom (a phone).
// Both are on the page at every width, one of them hidden; their names are the old page's (主選單, 分頁),
// and the tab that is shown says so (aria-current), so that one browser test finds its way on either page.
import { html } from "./lib.js";
import { Icon } from "./icon.js";
import { TABS, TITLES, sideTabs, countOf } from "./place.js";

/** One tab: its icon, its name, and how many wait there. */
function Tab({ tab, on, office, go }) {
  const n = countOf(tab, office);
  return html`<button type="button" class=${on ? "on" : ""} data-tab=${tab} aria-current=${on ? "page" : null} onClick=${() => go(tab)}>
    <${Icon} name=${tab} />${TITLES[tab]}${n ? html`<span class="badge">${n}</span>` : null}
  </button>`;
}

/** The bar at the side. Wide, it names only what is not on the screen already. */
export function SideBar({ tab, wide, office, go, reload }) {
  return html`<aside class="nav" role="navigation" aria-label="主選單">
    <img class="mark" src="/icon.svg" alt="Atrium" />
    ${sideTabs(wide).map((k) => html`<${Tab} key=${k} tab=${k} on=${tab === k} office=${office} go=${go} />`)}
    <div class="spacer"></div>
    <button type="button" title="重新整理" onClick=${reload}><${Icon} name="reload" />重整</button>
    <${Tab} tab="set" on=${tab === "set"} office=${office} go=${go} />
  </aside>`;
}

/** The tabs at the bottom of a phone. */
export function TabBar({ tab, office, go }) {
  return html`<nav class="tabbar" aria-label="分頁">
    ${[...TABS.map(([k]) => k), "set"].map((k) => html`<${Tab} key=${k} tab=${k} on=${tab === k} office=${office} go=${go} />`)}
  </nav>`;
}
