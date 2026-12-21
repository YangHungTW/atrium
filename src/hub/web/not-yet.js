// A part of the page that is not written again yet: it says so, and leads to the same place in the
// page as it was. A link, so it works whatever else of the page does not.
import { html } from "./lib.js";
import { oldPage } from "./place.js";

/** `what`: the part's name (計畫); `at`: its place, what follows # in the address (plan, or plan/<id>). */
export function NotYet({ what, at }) {
  return html`<div class="notyet" role="group" aria-label=${`${what}還沒搬到新畫面`}>
    <b>這一頁還沒搬到新畫面</b>
    <span>「${what}」還在舊畫面裡，功能都和原來一樣。</span>
    <a class="btn" href=${oldPage(at)}>開舊畫面的這一頁</a>
  </div>`;
}
