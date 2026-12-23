// A person's panel: their whole conversation, read only. The list (talk-item.js) is added to as the hub
// tells more (talk-store.js): the nodes that were there stay, the reader's place stays when they have
// scrolled up, and only at the very bottom does it follow. Where there is no record to read it says
// why and shows what the hub itself kept. Under it, the box that speaks to them (say.js), in a boundary
// of its own: broken, the conversation above goes on. What was said and is not in the conversation yet
// is at its end, with what became of it (say-store.js). Without "say" in MOVED (place.js) there is no
// box: one line says where to answer, the old page.
import { html, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "./lib.js";
import { MOVED, PARTS, oldPage } from "./place.js";
import { needsOf, titleOf, linkOf } from "./need-model.js";
import { Boundary } from "./boundary.js";
import { TalkItem, count, timeOf } from "./talk-item.js";
import { TalkEntry, TalkLinked } from "./talk-card.js";
import { whyNoLink, whyNotGone } from "./card.js";
import { partKey, useTalk, LINK } from "./talk-store.js";
import { SayStore, NOTHING_SAID, ofTurns } from "./say-store.js";
import { SayBox, SayBroke, SaidRows, whyNoSay } from "./say.js";
import { PLATFORMS } from "../ui/people.js";
import { useScreen } from "./screen-store.js";
import { nowOf } from "./term-model.js";
import { plain } from "./term-read.js";

/** Why there is no whole conversation to read, in the user's words. */
export function whyNone(why, person) {
  const name = person.name;
  if (why === "platform") return `${name} 用的是 ${PLATFORMS[person.platform]?.name ?? person.platform ?? "別的程式"}，完整對話目前只讀得到 Claude Code 的。`;
  if (why === "no-session") return `辦公室還不知道 ${name} 這場對話的編號，所以找不到紀錄。${name} 下一次用辦公室工具之後就會有。`;
  if (why === "no-file") return `找不到 ${name} 這場對話的紀錄檔：還沒開始講話，或紀錄已經被清掉。`;
  return `${name} 這場對話的紀錄檔讀不出來。`;
}
const ASKED = { user: "你交辦的", routine: "例行工作", office: "辦公室交辦的" };
/** What the hub itself kept of the conversation (GET /api/person/<id>): work given, what was said, the answers. */
function Summary({ summary, name }) {
  if (!summary) return html`<div class="talk-note" role="status">讀取摘要中…</div>`;
  if (!summary.turns?.length) return html`<div class="talk-note">辦公室這邊也還沒有和 ${name} 的對話。</div>`;
  return html`${summary.more ? html`<div class="talk-note">更早的沒有顯示。</div>` : null}
    ${summary.turns.map((t, i) => html`<article key=${`${t.at} ${i}`} class=${`ti ${t.kind === "you" ? "you" : t.kind === "asked" ? "office" : "said"}`} aria-label=${t.kind === "you" ? "你說的" : t.kind === "asked" ? "交辦" : `${name} 說的`}>
      <div class="who">${t.kind === "asked" ? html`<span class="chip">${ASKED[t.from] ?? "交辦"}</span>` : html`<b>${t.kind === "you" ? "你" : name}</b>`}${t.kind === "answer" ? html`<span class="chip">${t.failed ? "沒做完" : "回報"}</span>` : null}<time dateTime=${new Date(t.at).toISOString()}>${timeOf(t.at)}</time></div>
      <div class="tx">${t.text}</div>
    </article>`)}`;
}

/**
 * The panel, drawn from what it is given (a test draws it in node). `person`: a member of the board.
 * `talk`: the store's snapshot. `on`: { part(id, what), retry(), older(), fill(gap) }. `at`: the place in the old page.
 * `box`, `scrolled`: the list's own scrolling (Talk's): what is below it, the box that speaks to them, stays in sight.
 * `say`: { rows, on, give }: what was said and is not in the conversation yet (the store's rows), and what the box and those rows do (say.js).
 * With "links" in MOVED: `on.jump(id, ref, name)` a card's way to its message where it arrived; `mark`: { item } the item come to
 * from another's card (item undefined: the hub knows whose conversation, not which item), which is set apart and said to be it.
 * `doing`: { waiting, lines }, what they are at now as their terminal shows it (its last lines, as text), the last thing of the
 * conversation; waiting for the user, with `on.terminal()` the button that goes to their terminal to answer there.
 * `screen`: what stands where the conversation is while their terminal is looked at instead (shell.js gives it); the conversation
 * is then out of sight and stays as it is, and the box that speaks to them stays where it is.
 */
export function TalkView({ person, talk, on = {}, at = "board", box, scrolled, say = {}, mark = null, waits = [], screen = null, doing = null }) {
  const name = person.name, old = html`<a class="btn" href=${oldPage(at)}>開舊畫面的這一頁</a>`;
  const rows = say.rows ?? NOTHING_SAID.rows, speaks = MOVED.includes("say"), Each = MOVED.includes("cards") ? TalkEntry : TalkItem;
  const links = MOVED.includes("cards") && MOVED.includes("links"), Linked = TalkLinked;
  const come = links && talk.source === "claude" ? mark : null, there = come?.item != null && talk.items.some((i) => i.id === come.item);
  const each = (item) => (links
    ? html`<${Linked} key=${item.id} item=${item} name=${name} parts=${partsOf(item.id)} open=${on.part} jump=${on.jump} link=${talk.parts[partKey(item.id, LINK)]} />`
    : html`<${Each} key=${item.id} item=${item} name=${name} parts=${partsOf(item.id)} open=${on.part} />`);
  // Where some of the conversation is not held (talk-store.js joined): a line says so before the item after it, with the button
  // that reads what is missing (fill), a page at each press. Without a place to read from (an office not restarted): how to see it.
  const gaps = talk.gaps ?? [];
  const gapLine = (id) => {
    const f = talk.fills?.[id];
    if (!f?.place) return html`<div key=${`gap ${id}`} class="talk-note" role="note">這中間有一段對話沒有顯示。重新整理這一頁就看得到。</div>`;
    return html`<div key=${`gap ${f.key}`} class="talk-gap" role="note">
      <span>${f.got ? "這中間還有一段對話沒有顯示。" : "這中間有一段對話沒有顯示。"}</span>
      <button type="button" class="btn sm" disabled=${!!f.loading} aria-busy=${f.loading ? "true" : null} onClick=${() => on.fill?.(id)}>${f.loading ? "補上中…" : "補上這一段"}</button>
      ${f.got ? html`<span role="status">已經補上 ${count(f.got)} 則，還沒補完。再按一次接著補。</span>` : null}
      ${f.error ? html`<span role="alert">${f.error}</span>` : null}
    </div>`;
  };
  const partsOf = (id) => ({ text: talk.parts[partKey(id, "text")], note: talk.parts[partKey(id, "note")], result: talk.parts[partKey(id, "result")] });
  return html`${waits.length ? html`<nav class="talk-needs" aria-label=${`${name} 有 ${waits.length} 件事等你`}>
    <b>${name} 有 ${waits.length} 件事等你</b>${waits.map((w) => html`<a key=${w.id} href=${w.href} onClick=${on.toNeed}>${w.title}</a>`)}
  </nav>` : null}
  ${screen}
  <div class="talk-box" hidden=${screen ? true : null} ref=${box} onScroll=${scrolled}><div class="talk" role="log" aria-label=${`${name} 的對話`}>
    ${talk.signIn ? html`<div class="banner" role="alert">這個瀏覽器還沒有登入，讀不到對話。<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁按<button type="button" class="btn sm" onClick=${on.retry}>再試一次</button></div>` : null}
    ${talk.error && !talk.signIn ? html`<div class="banner" role="status">${talk.error}：連上後會自己更新。</div>` : null}
    ${talk.gone ? html`<div class="talk-none" role="group" aria-label="讀不到對話"><b>讀不到對話</b><span>Atrium 回答讀不到 ${name} 的對話：${name} 已經不在辦公室，或 Atrium 更新後還沒有重開。</span>${old}</div>` : null}
    ${talk.source === null && !talk.signIn && !talk.error && !talk.gone ? html`<div class="talk-note" role="status">讀取對話中…</div>` : null}
    ${talk.source === "none" ? html`<div class="talk-none" role="group" aria-label="讀不到完整對話">
      <b>讀不到完整對話</b><span>${whyNone(talk.why, person)}</span><span>下面是辦公室自己記下的摘要。</span>${old}
    </div><${Summary} summary=${talk.summary} name=${name} />` : null}
    ${talk.source === "claude" && talk.more ? html`<div class="talk-note">更早的對話沒有顯示，只有最近的 ${talk.items.length} 則。</div>` : null}
    ${talk.source === "claude" && talk.more && talk.before ? html`<div class="talk-older">
      <button type="button" class="btn sm" disabled=${!!talk.older?.loading} aria-busy=${talk.older?.loading ? "true" : null} onClick=${on.older}>${talk.older?.loading ? "讀取更早的對話中…" : "看更早的對話"}</button>
      ${talk.older?.error ? html`<span role="alert">${talk.older.error}</span>` : null}
    </div>` : null}
    ${talk.source === "claude" && talk.whole ? html`<div class="talk-note">已經是最早的對話了。</div>` : null}
    ${talk.source === "claude" && talk.skipped ? html`<div class="talk-note">有 ${talk.skipped} 行看不懂，已經略過。</div>` : null}
    ${talk.source === "claude" && !talk.items.length ? html`<div class="talk-note">這場對話還沒有內容。</div>` : null}
    ${come && !there ? html`<div class="talk-note" role="status">要看的那一則在 ${name} 的對話裡，但不在目前讀到的範圍（太舊，或還沒寫進紀錄）。</div>` : null}
    ${talk.source === "claude" ? talk.items.flatMap((item) => [...(gaps.includes(item.id) ? [gapLine(item.id)] : []), come && there && item.id === come.item
      ? html`<div key=${item.id} class="marked" role="group" aria-label="從訊息卡跳過來看的這一則" tabIndex="-1"><div class="marked-note">從訊息卡跳過來看的是這一則</div>${each(item)}</div>`
      : each(item)]) : null}
    ${speaks ? html`<${SaidRows} rows=${rows} person=${person} on=${say.on} at=${at} />` : null}
    ${doing ? html`<${Doing} name=${name} doing=${doing} go=${on.terminal} />` : null}
  </div></div>
  ${speaks ? html`<${Boundary} what=${`${name} 的${PARTS.say}`} at=${at} instead=${(_, again) => html`<${SayBroke} name=${name} at=${at} again=${again} />`}>
    <${SayBox} person=${person} cannot=${whyNoSay(person, talk, !!say.on?.terminal)} failed=${rows.filter((r) => r.state === "failed").length} on=${say.on} give=${say.give} />
  <//>` : html`<div class="talk-foot" role="note"><span>新畫面還不能回話。要對 ${name} 說話，請到舊畫面。</span>${old}</div>`}`;
}

/** What heads the last thing of the conversation while they are at something, the button under it while they wait, and how many lines of their terminal it holds. */
export const DOING = "正在做", WAITS = "等你", ANSWER = "到終端機回答", DOING_LINES = 3;
/**
 * What they are at, for the end of their conversation: the last lines of what their terminal shows since they were last spoken to
 * (term-model.js nowOf, the old page's own; without the screen's colour codes, as the terminal that is read has it), and whether they wait for the user. Null when there is nothing to say: nothing read
 * yet, or nothing done, of someone who does not wait.
 */
export function doingOf(person, text) {
  const waiting = person?.state === "waiting", lines = text == null ? [] : nowOf(plain(text), person?.platform ?? "", DOING_LINES);
  return lines.length || waiting ? { waiting, lines } : null;
}
export const sameDoing = (a, b) => a.name === b.name && a.doing.waiting === b.doing.waiting && a.doing.lines.join("\n") === b.doing.lines.join("\n") && !a.go === !b.go;
/** Drawn again only when its words changed: the lines are text and only text, each in its place. */
export const Doing = memo(({ name, doing, go }) => html`<div class="talk-doing" role="status" aria-label=${`${name} ${doing.waiting ? WAITS : DOING}`}>
  <b>${doing.waiting ? WAITS : DOING}</b>
  ${doing.lines.map((l, i) => html`<div key=${i} class="talk-doing-line">${l}</div>`)}
  ${doing.waiting && go ? html`<button type="button" class="btn sm" onClick=${go}>${ANSWER}</button>` : null}
</div>`, sameDoing);

/** How near the bottom counts as at the bottom (px): there, what is new is followed. */
const NEAR = 48;
/** What the conversation as read has in it, as say-store.js looks through it: its items, or the turns of what the hub kept. */
const listOf = (talk) => (talk.source === "claude" ? talk.items : talk.source === "none" ? ofTurns(talk.summary?.turns) : null);
/** The panel of the person with the hub behind it: read while it is open, scrolled as said above, and spoken to from the box under it. */
/** The cards of 待辦 that are this person's, each as its title and its address: the row above their conversation leads to them (the cards are not drawn again here). */
export const waitsOf = (person, office, now) => needsOf(person?.id, office?.needs, office?.state?.questions).map((n) => ({ id: n.id, title: titleOf(n, now) || "待辦", href: linkOf(n.id) })).filter((w) => w.href);

export function Talk({ person, at, jump, mark = null, office = null, now = 0, toNeed, screen = null, toTerminal = null }) {
  const [talk, store] = useTalk(person.id);
  // What they are at now, from their terminal: read only while the conversation is the view and they are neither free nor offline.
  const terms = MOVED.includes("person") && !!toTerminal, watched = terms && !screen && person.state !== "idle" && person.state !== "offline";
  const [seen] = useScreen(person.id, watched), doing = watched ? doingOf(person, seen.text) : null, doingKey = doing ? doing.lines.join("\n") : "";
  const toTerm = useRef(toTerminal);
  toTerm.current = toTerminal;
  const sayStore = useMemo(() => new SayStore(globalThis, person.id, { name: person.name }), [person.id]);
  const said = useSyncExternalStore(sayStore.subscribe, sayStore.snapshot, sayStore.snapshot);
  const box = useRef(null), stuck = useRef(true), give = useRef(null), read = useRef(talk), far = useRef(0), top = useRef(null), pos = useRef(0), filled = useRef(talk.filled), away = useRef(false);
  read.current = talk;
  const scrolled = useCallback((e) => { const el = e.currentTarget; if (el.hidden) return; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR; pos.current = el.scrollTop; }, []);
  const part = useCallback((id, what) => void store.part(id, what), [store]), retry = useCallback(() => void store.retry(), [store]), older = useCallback(() => void store.older(), [store]), fill = useCallback((gap) => void store.fill(gap), [store]);
  // A card's way to its message: the hub is asked where it arrived, and the page goes there; when it cannot, the card says why.
  const go = useCallback(async (id, ref, name) => {
    const found = await store.find(id, ref, name, whyNoLink);
    // Found in this very conversation, or with someone not on the board: nothing would move, so the card says why.
    const why = found ? whyNotGone(found, person, name, jump) : null;
    if (why) store.noLink(id, why);
  }, [store, jump, person.id, person.name]);
  const shown = useRef(null);
  const toEnd = useCallback(() => { const el = box.current; stuck.current = true; if (el) el.scrollTop = el.scrollHeight; }, []);
  const sayOn = useMemo(() => ({
    /** Only what comes into the conversation after this counts as it arriving; once the hub has taken it, the conversation is read at once. */
    send: (text) => {
      const list = listOf(read.current);
      if (!list) return String(text ?? "").trim() ? { ok: false, why: "對話還沒讀到，所以還不能送。等上面出現對話後再按一次，字會留著。" } : { ok: false, why: "" };
      const sent = sayStore.send(text, list.map((x) => x.id));
      if (sent.ok) void sent.done.then(() => store.load());
      return sent;
    },
    resend: (key) => void sayStore.resend(key)?.then(() => store.load()),
    takeBack: (key) => { const text = sayStore.takeBack(key); if (text != null) give.current?.put(text); },
    forget: (key) => sayStore.forget(key),
    draft: () => sayStore.draft(),
    keepDraft: (text) => sayStore.keepDraft(text),
    toEnd,
    ...(terms ? { terminal: () => toTerm.current?.() } : {}),
  }), [sayStore, store, toEnd, terms]);
  // Each time the conversation is read: what was said and is in it now leaves the rows below it.
  useEffect(() => { const list = listOf(talk); if (list) sayStore.settle(list); }, [talk, sayStore]);
  // Back from their terminal: the conversation is where it was left (at its end, for a reader who was there). Out of sight it has no
  // place to measure, so nothing below is measured or moved meanwhile.
  const hid = !!screen;
  useLayoutEffect(() => { const el = box.current; if (el && away.current && !hid) el.scrollTop = stuck.current ? el.scrollHeight : pos.current; away.current = hid; }, [hid]);
  // More was said: followed only by a reader who was at the bottom. One who scrolled up stays where they read, whoever spoke.
  useLayoutEffect(() => { const el = box.current; if (el && stuck.current && !hid) el.scrollTop = el.scrollHeight; }, [talk.items, talk.summary, said.rows, doingKey]);
  // An earlier page put before the first item: what was read stays where it was on the screen (as far from the list's end as before).
  // How far that is, is measured at each drawing, after the above: so it is known as it was before the next one.
  // What was missing put in at a gap (fill): the list stays as far down as it was, so the gap's line, or what came in its place, is
  // where the button was pressed (a browser would else hold on to what stood under it).
  useLayoutEffect(() => {
    const el = box.current, first = talk.items[0]?.id ?? null;
    if (hid) return;
    if (el) {
      if (talk.filled !== filled.current && !stuck.current) el.scrollTop = pos.current;
      else if (top.current && first !== top.current && !stuck.current) el.scrollTop = el.scrollHeight - far.current;
      far.current = el.scrollHeight - el.scrollTop;
      pos.current = el.scrollTop;
    }
    top.current = first;
    filled.current = talk.filled;
  });
  // Come here from another's card: once that item is on the page it is brought into sight, once; the reader's place is theirs again after.
  useLayoutEffect(() => {
    if (!mark || shown.current === mark) return;
    const el = box.current?.querySelector(".marked");
    if (!el) return;
    shown.current = mark;
    stuck.current = false;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, [mark, talk.items]);
  // A keyboard that opens makes the list shorter: at its end it stays at its end, so the newest is never under the box.
  useEffect(() => {
    const vv = globalThis.visualViewport;
    if (!vv) return undefined;
    const keep = () => { const el = box.current; if (el && stuck.current) el.scrollTop = el.scrollHeight; };
    vv.addEventListener("resize", keep);
    return () => vv.removeEventListener("resize", keep);
  }, []);
  return html`<${TalkView} person=${person} talk=${talk} on=${{ part, retry, older, fill, jump: go, toNeed, terminal: sayOn.terminal }} doing=${doing} waits=${MOVED.includes("needs") ? waitsOf(person, office, now) : []} at=${at} box=${box} scrolled=${scrolled} say=${{ rows: said.rows, on: sayOn, give }} mark=${mark} screen=${screen} />`;
}
