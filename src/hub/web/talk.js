// A person's panel: their whole conversation, read only. The list (talk-item.js) is added to as the hub
// tells more (talk-store.js): the nodes that were there stay, the reader's place stays when they have
// scrolled up, and only at the very bottom does it follow. Where there is no record to read it says
// why and shows what the hub itself kept. Nothing is said from here yet: that is the old page's.
import { html, useCallback, useLayoutEffect, useRef } from "./lib.js";
import { oldPage } from "./place.js";
import { TalkItem, timeOf } from "./talk-item.js";
import { partKey, useTalk } from "./talk-store.js";
import { PLATFORMS } from "../ui/people.js";

/** Why there is no whole conversation to read, in the user's words. */
export function whyNone(why, person) {
  const name = person.name;
  if (why === "platform") return `${name} 用的是 ${PLATFORMS[person.platform]?.name ?? person.platform ?? "別的程式"}，完整對話目前只讀得到 Claude Code 的。`;
  if (why === "no-session") return `hub 還不知道 ${name} 這場對話的編號，所以找不到紀錄。${name} 下一次用辦公室工具之後就會有。`;
  if (why === "no-file") return `找不到 ${name} 這場對話的紀錄檔：還沒開始講話，或紀錄已經被清掉。`;
  return `${name} 這場對話的紀錄檔讀不出來。`;
}
const ASKED = { user: "你交辦的", routine: "例行工作", office: "辦公室交辦的" };
/** What the hub itself kept of the conversation (GET /api/person/<id>): work given, what was said, the answers. */
function Summary({ summary, name }) {
  if (!summary) return html`<div class="talk-note" role="status">讀取摘要中…</div>`;
  if (!summary.turns?.length) return html`<div class="talk-note">hub 這邊也還沒有和 ${name} 的對話。</div>`;
  return html`${summary.more ? html`<div class="talk-note">更早的沒有顯示。</div>` : null}
    ${summary.turns.map((t, i) => html`<article key=${`${t.at} ${i}`} class=${`ti ${t.kind === "you" ? "you" : t.kind === "asked" ? "office" : "said"}`} aria-label=${t.kind === "you" ? "你說的" : t.kind === "asked" ? "交辦" : `${name} 說的`}>
      <div class="who">${t.kind === "asked" ? html`<span class="chip">${ASKED[t.from] ?? "交辦"}</span>` : html`<b>${t.kind === "you" ? "你" : name}</b>`}${t.kind === "answer" ? html`<span class="chip">${t.failed ? "沒做完" : "回報"}</span>` : null}<time dateTime=${new Date(t.at).toISOString()}>${timeOf(t.at)}</time></div>
      <div class="tx">${t.text}</div>
    </article>`)}`;
}

/**
 * The panel, drawn from what it is given (a test draws it in node). `person`: a member of the board.
 * `talk`: the store's snapshot. `on`: { part(id, what), retry() }. `at`: the place in the old page.
 * `box`, `scrolled`: the list's own scrolling (Talk's): what is below it, the line that says where to answer, stays in sight.
 */
export function TalkView({ person, talk, on = {}, at = "board", box, scrolled }) {
  const name = person.name, old = html`<a class="btn" href=${oldPage(at)}>開舊畫面的這一頁</a>`;
  const partsOf = (id) => ({ text: talk.parts[partKey(id, "text")], note: talk.parts[partKey(id, "note")], result: talk.parts[partKey(id, "result")] });
  return html`<div class="talk-box" ref=${box} onScroll=${scrolled}><div class="talk" role="log" aria-label=${`${name} 的對話`}>
    ${talk.signIn ? html`<div class="banner" role="alert">這個瀏覽器還沒有登入，讀不到對話。<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁按<button type="button" class="btn sm" onClick=${on.retry}>再試一次</button></div>` : null}
    ${talk.error && !talk.signIn ? html`<div class="banner" role="status">${talk.error}：連上後會自己更新。</div>` : null}
    ${talk.gone ? html`<div class="talk-none" role="group" aria-label="讀不到對話"><b>讀不到對話</b><span>hub 回答讀不到 ${name} 的對話：${name} 已經不在辦公室，或 hub 更新後還沒有重開。</span>${old}</div>` : null}
    ${talk.source === null && !talk.signIn && !talk.error && !talk.gone ? html`<div class="talk-note" role="status">讀取對話中…</div>` : null}
    ${talk.source === "none" ? html`<div class="talk-none" role="group" aria-label="讀不到完整對話">
      <b>讀不到完整對話</b><span>${whyNone(talk.why, person)}</span><span>下面是 hub 自己記下的摘要。</span>${old}
    </div><${Summary} summary=${talk.summary} name=${name} />` : null}
    ${talk.source === "claude" && talk.more ? html`<div class="talk-note">更早的對話沒有顯示，只有最近的 ${talk.items.length} 則。</div>` : null}
    ${talk.source === "claude" && talk.skipped ? html`<div class="talk-note">有 ${talk.skipped} 行看不懂，已經略過。</div>` : null}
    ${talk.source === "claude" && !talk.items.length ? html`<div class="talk-note">這場對話還沒有內容。</div>` : null}
    ${talk.source === "claude" ? talk.items.map((item) => html`<${TalkItem} key=${item.id} item=${item} name=${name} parts=${partsOf(item.id)} open=${on.part} />`) : null}
  </div></div>
  <div class="talk-foot" role="note"><span>新畫面還不能回話。要對 ${name} 說話，請到舊畫面。</span>${old}</div>`;
}

/** How near the bottom counts as at the bottom (px): there, what is new is followed. */
const NEAR = 48;
/** The panel of the person with the hub behind it: read while it is open, and scrolled as said above. */
export function Talk({ person, at }) {
  const [talk, store] = useTalk(person.id);
  const box = useRef(null), stuck = useRef(true);
  const scrolled = useCallback((e) => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR; }, []);
  const part = useCallback((id, what) => void store.part(id, what), [store]), retry = useCallback(() => void store.retry(), [store]);
  // More was said: followed only by a reader who was at the bottom. One who scrolled up stays where they read.
  useLayoutEffect(() => { const el = box.current; if (el && stuck.current) el.scrollTop = el.scrollHeight; }, [talk.items, talk.summary]);
  return html`<${TalkView} person=${person} talk=${talk} on=${{ part, retry }} at=${at} box=${box} scrolled=${scrolled} />`;
}
