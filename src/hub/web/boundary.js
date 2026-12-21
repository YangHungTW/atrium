// A part of the page that broke while it was drawn does not take the page with it: that part alone says
// so, with the way back to the old page; the bar, the tabs and every other part go on as they were.
import { Component, html } from "./lib.js";
import { oldPage } from "./place.js";

/** What stands in a part's place once it broke. `again`: draw the part once more. */
export function Broke({ what, error, at, again }) {
  return html`<div class="broke" role="alert" aria-label=${`${what}出錯`}>
    <b>這一塊出錯</b>
    <span>「${what}」畫不出來，其他部分不受影響。舊畫面的功能都還在。</span>
    ${error ? html`<code>${String(error?.message ?? error).slice(0, 200)}</code>` : null}
    <div class="acts">
      <a class="btn primary" href=${oldPage(at)}>回舊畫面</a>
      ${again ? html`<button type="button" class="btn" onClick=${again}>再試一次</button>` : null}
    </div>
  </div>`;
}

/**
 * Wraps one part (`what`: its name; `at`: its place in the old page). What it catches is told to the hub's log, as the old page tells its own.
 * `instead(error, again)`: what a part that has words of its own for being broken shows in its place.
 */
export class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) {
    try {
      fetch("/api/page-error", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ where: `app2: ${this.props.what}`, message: String(error?.message ?? error), stack: String(error?.stack ?? "") }) }).catch(() => {});
    } catch {}
  }
  render() {
    if (!this.state.error) return this.props.children;
    const again = () => this.setState({ error: null });
    return this.props.instead ? this.props.instead(this.state.error, again) : html`<${Broke} what=${this.props.what} error=${this.state.error} at=${this.props.at} again=${again} />`;
  }
}
