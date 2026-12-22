// The cards that let something through, where their buttons are on this page (need-model.js HERE):
// what a press would open, said in sight without unfolding the office's words, and the buttons
// themselves. A refused command's: allowed as the office proposes, by rules of the user's own, or
// left refused. A finished plan's: landed in the user's project folder, sent out as a pull request,
// its gate run again, or its conflicts given to its team; and where its proof and changes are read.
// A branch of its own, outside a plan: landed (also when it did not pass, asked plainly), sent back
// to whoever did it, verified again, given to its team to judge or to resolve, or deleted.
// A plan out as a pull request: merged on GitHub, or, when it does not get there by itself, only
// the ways to GitHub and to its review.
//
// What is allowed holds for every later holder of the post, and what is landed is in the user's
// project folder, so neither is sent at one press: the first asks, and the one that sends stands
// beside 先不要, not where the first was (a double press sends nothing). What a press does is
// need-store.js's, as for every card.
import { html } from "./lib.js";
import { actionsOf, prUrlOf, reviewOf, rulesOf, shapeOf } from "./need-model.js";
import { GONE } from "./need-store.js";
import { Write, useAsked } from "./need-card.js";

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
/** Said on a plan whose gate passed on an older state of its branch: why there is no 合併 to press. */
export const GATE_FIRST = "關卡是在分支比較舊的樣子上通過的，現在還不能合併。按「重跑關卡」，通過後這張卡會換成可以合併。";
export const REVIEW = "看證明和改動", GITHUB = "開 GitHub";
/** Said on a pull request that does not get there by itself: there is nothing to answer here, and where it is dealt with. */
export const PR_STUCK = "到 GitHub 上看，或從審查頁把項目退回。";
/** Said beside the question before a branch is deleted: what the office keeps of it (src/hub/hub.ts deleteBranch; its card says the same). */
export const KEPT = "刪掉之後，辦公室會記著這個分支指到哪裡，要的話還救得回來。";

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

/** A refused command's note: one, whatever it holds, so that a reader of the page is told all of it at once. A rule is text, however it is written. */
function Rules({ need }) {
  const says = refusedSays(need);
  if (says.blocked) return html`<div class="need-rule no" role="note"><b>${CANNOT}</b>${says.why ? html`<span>${says.why}</span>` : null}<span>${INSTEAD}</span></div>`;
  return html`<div class="need-rule" role="note">
    ${says.folders.length ? html`<span>放行只開放它的指令讀取${says.folders.length > 1 ? "這幾個" : "這個"}資料夾（不能寫入）：</span>${says.folders.map((d, i) => html`<code key=${`f${i}`}>${d}</code>`)}` : null}
    ${says.others.length ? html`<span>放行後這個崗位不用問就能用：</span>${says.others.map((r, i) => html`<code key=${`r${i}`}>${r}</code>`)}` : null}
    ${says.short ? html`<span class="bad">${NOT_ENOUGH}${says.why}</span>` : null}
  </div>`;
}
/** What the card says in sight, by its kind; nothing where its words and buttons say it all. */
function Says({ need }) {
  if (need.kind === "refused") return html`<${Rules} need=${need} />`;
  const shape = shapeOf(need);
  return shape === "land-outdated" ? html`<p class="need-rule" role="note">${GATE_FIRST}</p>` : shape === "pr-stuck" ? html`<p class="need-rule" role="note">${PR_STUCK}</p>` : null;
}

/**
 * What waits for a second press: said as a question beside the way out of it, which comes first. `name`: what is being confirmed, for a reader of the page.
 * The question may stand where the button that asked it stood (the fourth of a row, say): the second press of a double press
 * (a click the browser counts as more than the first, `detail` above 1) is therefore not taken for the answer. From the keyboard `detail` is 0.
 */
const Asked = ({ name, no, sure, busy, yes, cancel, asking, danger = false }) => html`<div class="need-acts" role="group" aria-label=${name} onKeyDown=${asking.keys}>
  <button ref=${asking.out} type="button" class="btn" disabled=${busy} onClick=${cancel}>${no}</button><button type="button" class=${`btn primary${danger ? " danger" : ""}`} disabled=${busy} onClick=${(e) => { if (!(e?.detail > 1)) yes(); }}>${sure}</button>
</div>`;
/** What came of a press. */
const Came = ({ s }) => html`
  ${s.sending ? html`<div class="need-say" role="status">送出中…</div>` : null}
  ${s.sent && !s.sending ? html`<div class="need-say" role="status">${s.locked ? `已送出「${s.sent}」` : `已送出「${s.sent}」，辦公室收下了。`}</div>` : null}`;

/**
 * A card that lets something through, from its words down. `s`: the card's state in the store; without a store the card is only read (its note, no button).
 */
export function Gate({ need: n, s, store = null }) {
  const cancel = () => store?.cancel(n.id), asking = useAsked(store && !s.gone ? s.ask : null, cancel);
  if (s.gone) return html`<${Says} need=${n} /><div class="need-say bad" role="alert">${GONE}</div>`;
  if (!store) return html`<${Says} need=${n} />`;
  const acts = actionsOf(n), own = acts.find((a) => a.own), skip = acts.find((a) => a.dismiss), review = n.kind === "land" || n.kind === "pr" ? reviewOf(n) : null, github = n.kind === "pr" ? prUrlOf(n) : null;
  const busy = !!s.sending || s.locked, press = (a) => () => store.press(n, a);
  const writing = own && (own.always || s.open?.label === own.label), asked = acts.find((a) => a.twice && s.ask === a.label);
  const said = s.note ?? s.why;
  const button = (a) => (a === own
    ? html`<button key=${a.label} ref=${asking.at(a.label)} type="button" class=${`btn${writing ? " primary" : ""}`} disabled=${busy} aria-busy=${s.sending === a.label ? "true" : null} aria-expanded=${a.always ? null : String(!!writing)} onClick=${press(a)}>${writing ? "送出" : a.label}</button>
      ${writing && !a.always ? html`<button type="button" class="btn" disabled=${busy} onClick=${cancel}>取消</button>` : null}`
    : html`<button key=${a.label} ref=${a.twice ? asking.at(a.label) : null} type="button" class=${`btn${a.danger ? " danger" : ""}`} disabled=${busy} aria-busy=${s.sending === a.label ? "true" : null} onClick=${press(a)}>${a.label}</button>`);
  return html`
    <${Says} need=${n} />
    ${writing ? html`<${Write} key=${own.label} need=${n} open=${s.open ?? { kind: "own", label: own.label, back: true }} store=${store} busy=${busy} label=${RULE_BOX_NAME} placeholder=${RULE_BOX} />` : null}
    ${said ? html`<div class="need-say bad" role="alert">${said}</div>` : null}
    ${s.ask === "skip" ? html`<${Asked} name="確認略過" no="取消" sure=${skip.sure} busy=${busy} yes=${press(skip)} cancel=${cancel} asking=${asking} />`
    : asked ? html`<${Asked} name=${n.kind === "refused" ? "確認放行" : `確認${asked.label}`} no="先不要" sure=${asked.sure} busy=${busy} yes=${press(asked)} cancel=${cancel} asking=${asking} danger=${asked.danger} />${asked.send === "delete branch" ? html`<p class="need-rule" role="note">${KEPT}</p>` : null}`
    : html`<div class="need-acts" role="group" aria-label="這張卡可以做的事">
      ${acts.filter((a) => !a.dismiss).map(button)}
      ${github ? html`<a class="btn" href=${github} target="_blank" rel="noopener noreferrer">${GITHUB}</a>` : null}
      ${review ? html`<a class="btn" href=${review} target="_blank" rel="noopener">${REVIEW}</a>` : null}
      <button ref=${asking.at("skip")} type="button" class="btn" disabled=${busy} aria-busy=${s.sending === skip.label ? "true" : null} onClick=${press(skip)}>${skip.label}</button>
    </div>`}
    <${Came} s=${s} />`;
}
