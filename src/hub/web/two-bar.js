// The row above the page while two pages stand: this is the new one, which of them /app is, the way back
// to the old one, and changing /app over to this one. Changing over is asked again in the page itself
// (never the browser's dialog), and what could not be done is said beside the buttons, with what to do.
import { html } from "./lib.js";
import { MOVED, PARTS, TITLES, oldPage } from "./place.js";

/** What changing over means today, said before it is done. */
export function askText() {
  const moved = MOVED.map((t) => `「${TITLES[t] ?? PARTS[t]}」`).join("、");
  return `${moved ? `現在只搬了${moved}` : "現在還沒有分頁搬完，「工作中」正在搬"}，其他分頁會請你開舊畫面的那一頁。換了以後，/app 開的就是這個新畫面；隨時可以按「回舊畫面」換回來。`;
}

/**
 * `two`: { page: "old" | "new" | null (not known yet), why: "signin" | "error" | null (why it is not known), asking, busy, cannot (why, in the user's words) }.
 * `on`: { ask, cancel, toNew, toOld }. `at`: the place shown, for the same place in the old page.
 */
export function TwoBar({ two, on, at }) {
  const is = two.page === "new" ? "新畫面" : two.page === "old" ? "舊畫面" : "讀取中…";
  return html`<header class="twobar" role="region" aria-label="新舊畫面">
    <span class="what">這是新畫面（改寫中）</span>
    ${two.page === null && two.why === "signin" ? html`<span class="is">還沒登入，所以讀不到 /app 開的是哪個畫面。<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁。</span>`
    : two.page === null && two.why === "error" ? html`<span class="is">Atrium 沒有回答，所以讀不到 /app 開的是哪個畫面。</span>`
    : html`<span class="is">/app 現在開的是：<b>${is}</b></span>`}
    <div class="acts">
      ${two.page === "new" ? null : html`<button type="button" class="btn sm" disabled=${!!two.busy || two.asking || two.page === null} onClick=${on.ask}>把 /app 換成新畫面</button>`}
      <a class="btn sm" href=${oldPage(at)} aria-disabled=${two.busy ? "true" : null} onClick=${on.toOld}>回舊畫面</a>
    </div>
    ${two.asking ? html`<div class="ask" role="group" aria-label="確認換成新畫面">
      <span>${askText()}</span>
      <button type="button" class="btn sm primary" disabled=${!!two.busy} onClick=${on.toNew}>${two.busy === "new" ? "更換中…" : "確定換成新畫面"}</button>
      <button type="button" class="btn sm" disabled=${!!two.busy} onClick=${on.cancel}>先不要</button>
    </div>` : null}
    ${two.cannot ? html`<div class="cannot" role="alert">${two.cannot}${" "}<a href=${oldPage(at)}>只開舊畫面（不改 /app）</a></div>` : null}
  </header>`;
}
