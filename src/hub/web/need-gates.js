// The cards that let something through, where their buttons are on this page (need-model.js HERE):
// what a press would open, said in sight without unfolding the office's words, and the buttons
// themselves. So far a refused command's: allowed as the office proposes, by rules of the user's own,
// or left refused.
//
// What is allowed holds for every later holder of the post, so nothing here is sent at one press: the
// first asks, and the one that sends stands beside 先不要, not where the first was (a double press
// sends nothing). What a press does is need-store.js's, as for every card.
import { html } from "./lib.js";
import { actionsOf, rulesOf } from "./need-model.js";
import { GONE } from "./need-store.js";
import { Write } from "./need-card.js";

/** Why the rules the office proposes are not enough, or why it proposes none: by the hub's code (`noRule`; needs.ts says the same in the card's words). */
export const NO_RULE_WHY = {
  wide: "它讀的資料夾範圍太大（根目錄、家目錄或更上層，或這個崗位資料夾的上層），辦公室不建議開放這麼大的範圍。",
  pattern: "它的路徑裡有規則會當成萬用字元的符號（* ? [ ] 等），辦公室寫不出只開放那個資料夾的規則。",
  unresolved: "它的路徑沒有寫完整（用了 ~、變數或 ..），辦公室看不出它讀的是哪個資料夾。",
};
export const NOTHING_NARROWER = "沒有比「所有 shell 指令」更窄的規則能讓它通過。";
export const CANNOT = "這張不能直接放行", NOT_ENOUGH = "只放行上面的還不夠：";
export const INSTEAD = "要讓它通過：在下面寫一條規則（例如 Read(//Users/你/資料夾/**)，只開放它需要的那個資料夾），或到這個崗位的設定，加進「不用問就能用」。不需要的話按「略過」，它會維持被擋。";
export const RULE_BOX = "寫一條規則，例如 Read(//資料夾/**)", RULE_BOX_NAME = "自己寫規則，一行一條";

/**
 * What a refused command's card says in sight: the folders "allow" opens for reading (a Read rule, without what is written around the folder),
 * the other rules as they are written, and why that is not enough (`short`) or cannot be done at all (`blocked`).
 */
export function refusedSays(n) {
  const rules = rulesOf(n), read = (r) => r.startsWith("Read(") && r.endsWith(")");
  const folders = rules.filter(read).map((r) => r.slice(5, -1).replace(/^\/\//, "/").replace(/\/\*\*$/, "")), others = rules.filter((r) => !read(r));
  const code = typeof n?.noRule === "string" ? n.noRule : "", why = code ? NO_RULE_WHY[code] ?? "" : rules.length ? "" : NOTHING_NARROWER;
  return { folders, others, blocked: !rules.length, short: Boolean(rules.length && code), why };
}

/** The note: one, whatever it holds, so that a reader of the page is told all of it at once. A rule is text, however it is written. */
function Says({ need }) {
  const says = refusedSays(need);
  if (says.blocked) return html`<div class="need-rule no" role="note"><b>${CANNOT}</b>${says.why ? html`<span>${says.why}</span>` : null}<span>${INSTEAD}</span></div>`;
  return html`<div class="need-rule" role="note">
    ${says.folders.length ? html`<span>放行只開放它的指令讀取${says.folders.length > 1 ? "這幾個" : "這個"}資料夾（不能寫入）：</span>${says.folders.map((d, i) => html`<code key=${`f${i}`}>${d}</code>`)}` : null}
    ${says.others.length ? html`<span>放行後這個崗位不用問就能用：</span>${says.others.map((r, i) => html`<code key=${`r${i}`}>${r}</code>`)}` : null}
    ${says.short ? html`<span class="bad">${NOT_ENOUGH}${says.why}</span>` : null}
  </div>`;
}

/**
 * A refused command's card from its words down. `s`: the card's state in the store; without a store the card is only read (its note, no button).
 */
export function Gate({ need: n, s, store = null }) {
  if (s.gone) return html`<${Says} need=${n} /><div class="need-say bad" role="alert">${GONE}</div>`;
  if (!store) return html`<${Says} need=${n} />`;
  const acts = actionsOf(n), allow = acts.find((a) => a.send === "allow"), own = acts.find((a) => a.own), skip = acts.find((a) => a.dismiss);
  const busy = !!s.sending || s.locked, press = (a) => () => store.press(n, a), cancel = () => store.cancel(n.id);
  const writing = own && (own.always || s.open?.label === own.label), asked = acts.find((a) => a.twice && s.ask === a.label);
  const said = s.note ?? s.why;
  return html`
    <${Says} need=${n} />
    ${writing ? html`<${Write} key=${own.label} need=${n} open=${s.open ?? { kind: "own", label: own.label, back: true }} store=${store} busy=${busy} label=${RULE_BOX_NAME} placeholder=${RULE_BOX} />` : null}
    ${said ? html`<div class="need-say bad" role="alert">${said}</div>` : null}
    ${s.ask === "skip" ? html`<div class="need-acts" role="group" aria-label="確認略過">
      <button type="button" class="btn" disabled=${busy} onClick=${cancel}>取消</button><button type="button" class="btn primary" disabled=${busy} onClick=${press(skip)}>${skip.sure}</button>
    </div>` : asked ? html`<div class="need-acts" role="group" aria-label="確認放行">
      <button type="button" class="btn" disabled=${busy} onClick=${cancel}>先不要</button><button type="button" class="btn primary" disabled=${busy} onClick=${press(asked)}>${asked.sure}</button>
    </div>` : html`<div class="need-acts" role="group" aria-label="這張卡可以做的事">
      ${allow ? html`<button type="button" class="btn" disabled=${busy} aria-busy=${s.sending === allow.label ? "true" : null} onClick=${press(allow)}>${allow.label}</button>` : null}
      <button type="button" class=${`btn${writing ? " primary" : ""}`} disabled=${busy} aria-busy=${s.sending === own.label ? "true" : null} aria-expanded=${own.always ? null : String(!!writing)} onClick=${press(own)}>${writing ? "送出" : own.label}</button>
      ${writing && !own.always ? html`<button type="button" class="btn" disabled=${busy} onClick=${cancel}>取消</button>` : null}
      <button type="button" class="btn" disabled=${busy} onClick=${press(skip)}>${skip.label}</button>
    </div>`}
    ${s.sending ? html`<div class="need-say" role="status">送出中…</div>` : null}
    ${s.sent && !s.sending ? html`<div class="need-say" role="status">${s.locked ? `已送出「${s.sent}」` : `已送出「${s.sent}」，辦公室收下了。`}</div>` : null}`;
}
