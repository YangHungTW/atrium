// The front desk's conversation on /app2: what the user asked the front desk and the leads, every
// answer to it, and who is still at work on it, a row each (front-item.js) in the order front-model.js
// puts them. Drawn from what it is given and nothing else: a test draws it in node.
//
// Over it, 現況 (FrontNow): where every office stands, a line each; a line pressed shows that office's
// conversation alone, and then a line over the conversation says so (OnlyOne), with the way back.
//
// Front is the part itself (the tab 前台; wide, the middle while no one's panel is open): it reads the
// office it is given, keeps what the reader chose (one office alone, 現況 folded, what is unfolded) for
// as long as the page is open, and has under the conversation the box the front desk is asked with
// (front-box.js, front-store.js), in a boundary of its own.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "./lib.js";
import { FrontRow, AskRow, SaidRows, ThingTag } from "./front-item.js";
import { thingsOf, thingTabs, underWay, inThing, thingText, waitingOf, unchosenOf, ALL_THINGS, MORE_THINGS, waitsText, WAITING_SHOWN } from "./things.js";
import { waiterOf, decides } from "./need-model.js";
import { talkOf, nowLines, landing, fromEnd, newsOf, inSight, keptNews, newsText, REST, NEWS_MOST, SHOWN, SHOWN_STEP } from "./front-model.js";
import { FrontStore, notSent, TAKEN_WAIT, freshHolds } from "./front-store.js";
import { storeOf as reportsOf } from "./report-store.js";
import { FrontBox, ASK } from "./front-box.js";
import { Files } from "./front-files.js";
import { storeOf } from "./need-store.js";
import { Boundary } from "./boundary.js";
import { oldPage, MOVED } from "./place.js";

/** The old page's names, which the tests of both pages find these by. */
export const TALK = "和前台的對話", EARLIER = "更早的對話";
export const EMPTY = ["還沒有對話", "在下面的框說一件要做的事，前台和各負責人的回答會出現在這裡"];
/** The kinds of row drawn here. */
const DRAWN = new Set(["asked", "passed", "answer", "relayed", "going", "earlier", "question"]);
export const NOW = "現況", ALL = "看全部";
export const nowTitle = (n) => (n ? `${NOW} · ${n} 個地方有事` : `${NOW} · 沒有進行中的工作`);
export const onlyText = (name) => `只看 ${name} 的對話，其他的沒有顯示`;
/** One office alone and one matter alone, and that office has no row of the matter: said where the conversation is. */
export const noneText = (office, thing) => `${office} 沒有「${thing}」的對話`;

/**
 * 現況. `lines`: nowLines()'s (front-model.js). `office`: the id of the one whose conversation alone is shown (null: all).
 * `open`: whether it is unfolded, kept by whoever draws it (`on.now(open)`), so that it stays as it was left when drawn again.
 * `on.office(id | null)`: a line pressed shows that office alone; the one shown, pressed again, shows all.
 */
export function FrontNow({ lines = [], office = null, open = true, on = {} }) {
  return html`<details class="front-now" open=${open} onToggle=${(e) => on.now?.(e.currentTarget.open)}>
    <summary>${nowTitle(lines.length)}</summary>
    ${lines.map((l) => html`<button key=${l.id} type="button" class=${`nowline${l.waits ? " waits" : ""}${office === l.id ? " on" : ""}`} aria-pressed=${String(office === l.id)} title=${office === l.id ? "看全部的對話" : `只看 ${l.name} 的對話`} onClick=${() => on.office?.(office === l.id ? null : l.id)}><b>${l.name}</b><span>${l.text}</span></button>`)}
  </details>`;
}
/** Over the conversation while one office's alone is shown: said in a line of its own, not only by a line of 現況 being marked. */
export const OnlyOne = ({ name, on = {} }) => html`<div class="front-only" role="status"><span>${onlyText(name)}</span><button type="button" class="btn sm" onClick=${() => on.office?.(null)}>${ALL}</button></div>`;

/**
 * The row over the conversation that shows one matter alone (things.js): 全部, 等你 N while any waits on the user, and every
 * matter under way (更多 for those past eight). `things`: thingsOf()'s; `chosen`: null (all), "waits", or a matter's id;
 * `all`: 更多 was pressed. `on.thing(chosen)`, `on.moreThings()`. Nothing while fewer than two matters are under way and none is
 * chosen: there is nothing to tell apart then. It stands at the top of the conversation and goes up with it: the room the
 * conversation has, and where it rests, are as they are without it. While a matter is chosen it stays at the top instead
 * (shell.css .front-things.chosen), but not on a phone whose keyboard is open.
 */
export function FrontThings({ things = [], chosen = null, all = false, on = {}, under = false }) {
  if (underWay(things).length < 2 && !chosen) return null;
  const { shown, more } = thingTabs(things, { chosen, all }), waits = things.reduce((n, x) => n + (x.waits ? 1 : 0), 0);
  const tab = (key, text, is, cls = "") => html`<button key=${key} type="button" role="tab" class=${`thing-tab${cls}${is ? " on" : ""}`} aria-selected=${String(is)} onClick=${() => on.thing?.(key === "all" ? null : key)}>${text}</button>`;
  // `under`: 較早的要求有新回答 lies over the top of the conversation: the row stands under it, not behind it.
  // `chosen`: one matter alone is shown, and the row stays at the top of the conversation while it is read (the way back is always there).
  return html`<div class=${`front-things${chosen ? " chosen" : ""}${under ? " under-news" : ""}`} role="tablist" aria-label="只看一件事">
    ${tab("all", ALL_THINGS, !chosen)}
    ${waits || chosen === "waits" ? tab("waits", waitsText(waits), chosen === "waits", " waits") : null}
    ${shown.map((x) => tab(x.id, thingText(x), chosen === x.id, ` c${x.colour}`))}
    ${more ? html`<button key="more" type="button" class="thing-tab more" onClick=${() => on.moreThings?.()}>${MORE_THINGS} ${more}</button>` : null}
  </div>`;
}

/**
 * The choices people's terminals wait on (cards of 待辦 of kind waiting that have answers), as rows of the conversation: they
 * stand after it, as on the old page. `only`: the name of the office whose conversation alone is shown.
 */
export function terminalRows(needs, { people, only = null } = {}) {
  return (Array.isArray(needs) ? needs : []).filter((n) => n?.kind === "waiting" && Array.isArray(n.options) && n.options.length && (!only || n.office === only)).map((n) => {
    const who = waiterOf(n);
    return { key: n.id, kind: "question", terminal: true, need: n.id, q: { id: n.id, text: n.text ?? "", options: n.options }, t: { id: n.id, assigneeId: who.id }, at: n.since, name: people?.get(who.id)?.name ?? (who.name || "有人") };
  });
}


/**
 * What a row is given besides itself: the face of whoever it is of, and whether they are on the floor.
 * `people`: the board's members by id (a Map); `faces`: the faces the office kept of who left (state.faces).
 */
export function rowProps(p, { people, faces, on, leads } = {}) {
  const id = p.t?.assigneeId, m = people?.get(id);
  const faced = p.kind === "answer" || p.kind === "going" || p.kind === "question";
  // The desk passing on a team's answer: a reply to it goes to the lead who gave it (the office sends it there), and the button says so.
  const lead = p.kind === "answer" && p.t?.report?.relayOf ? leads?.get(p.t.report.relayOf) ?? null : null;
  return { p, on, here: !!m, face: faced ? { seed: m?.seed ?? faces?.[id] ?? id, state: m?.state ?? "idle" } : null, ...(lead ? { lead } : {}) };
}
/** The matter a row is of: a row that folds has only the request it stands under. `sorted`: thingsOf()'s. */
export const thingOfRow = (p, sorted) => sorted?.by.get(p.key) ?? (p.kind === "earlier" ? sorted?.group(p.of) : null) ?? null;
/**
 * The marks over the rows: for the first of the rows of one matter that stand together, that matter (a Map by the row's key).
 * A row of no matter (a choice a terminal waits on) has none, and ends the run before it. None while there are fewer than two matters.
 * The words a matter began with have none over them while they are its name: they say it themselves. So a mark stands where a
 * matter is taken up again after another (a reply, and what follows it), and over one named by its plan.
 */
export function tagsOf(rows, sorted) {
  const tags = new Map(), by = new Map((sorted?.things ?? []).map((x) => [x.id, x]));
  if (by.size < 2) return tags;
  let was = null;
  for (const p of rows) {
    const id = thingOfRow(p, sorted), x = id ? by.get(id) : null;
    if (x && id !== was && !(p.kind === "asked" && p.t?.id === id && !x.planned)) tags.set(p.key, x);
    was = id;
  }
  return tags;
}
/** Who holds each request, by its id: the name the office kept with it (state.tasks). */
export const leadsOf = (tasks) => new Map((Array.isArray(tasks) ? tasks : []).filter((t) => t?.assigneeName).map((t) => [t.id, t.assigneeName]));

/**
 * `rows`, `more`: talkOf()'s (front-model.js). `on`: { person(id), fold(of, open), earlier() }, the same object from one
 * drawing to the next (a row is drawn again when it is another). `people`, `faces`: see rowProps.
 * `store`: need-store.js's, which a question is answered through (without one it is only read).
 * `tail`: what stands after the rows (what was asked and is not in the conversation yet); `waits`: there is some, so the conversation is not empty.
 * `leads`: leadsOf(state.tasks), by which an answer the desk passed on names the lead a reply to it goes to.
 * `tags`: for a row's key, the matter whose mark stands over it (tagsOf below); a row with none has no mark.
 * `none`: why no row is shown though there is a conversation (noneText): said instead of 還沒有對話.
 */
export function FrontView({ rows = [], more = false, on = {}, people = null, faces = null, store = null, tail = null, waits = false, leads = null, tags = null, none = null }) {
  const drawn = rows.filter((p) => DRAWN.has(p.kind)), tag = (p) => (tags?.has(p.key) ? html`<${ThingTag} key=${`tag:${p.key}`} x=${tags.get(p.key)} mine=${p.kind === "asked"} />` : null);
  return html`<div class="front" role="group" aria-label=${TALK}>
    ${more ? html`<button type="button" class="btn sm front-earlier" onClick=${on.earlier}>${EARLIER}</button>` : null}
    ${drawn.length ? drawn.map((p) => [tag(p), p.kind === "question"
      ? html`<${AskRow} key=${p.key} p=${p} face=${rowProps(p, { people, faces }).face} store=${store} />`
      : html`<${FrontRow} key=${p.key} ...${rowProps(p, { people, faces, on, leads })} />`]) : none ? html`<div class="front-none" role="status">${none}</div>` : waits ? null : html`<div class="front-empty"><b>${EMPTY[0]}</b><span>${EMPTY[1]}</span></div>`}
    ${tail}
  </div>`;
}

// ---- the part on the page ----

/** What is said over the box while things asked were not sent, and the way to them. */
export const notSentText = (n) => `有 ${n} 則沒送出，在對話最下面`, GO_SEE = "去看";
export const LATEST = "↓ 最新", READING = "讀取對話中…", BOX_BROKE = "輸入框出錯了，上面的對話不受影響。", OLD_ASK = "開舊畫面交辦";
/** How near the end of the conversation counts as at it (px), for a reader who went there: they are kept there when more comes. */
const NEAR = 40;
/** How the conversation stands before it is put anywhere: the reader has not gone up, and what they said last is what they look at. */
const NO_NEWS = Object.freeze([]);
export const UNMOVED = Object.freeze({ scrolledUp: false, wasAtEnd: false, sawLast: true, fromEnd: 0 });
/**
 * Where the conversation rests (front-model.js's landing, measured on the page). `el`: what scrolls; `spot`: { scrolledUp, wasAtEnd,
 * sawLast } as the reader left it. Answers the scrollTop to give it, or null to leave it. What the user said last is the last row
 * of theirs, in the conversation or still on its way after it. `noteHeight`: how far down the view 較早的要求有新回答 reaches (0: not there).
 */
export function restOf(el, spot, noteHeight = 0) {
  const last = lastSaid(el);
  return landing({ lastTop: last ? topIn(el, last) : null, lastHeight: last?.offsetHeight ?? 0, listHeight: el.scrollHeight, viewHeight: el.clientHeight, noteHeight, scrolledUp: spot.scrolledUp, wasAtEnd: spot.wasAtEnd, sawLast: spot.sawLast });
}
const lastSaid = (el) => { const all = el.querySelectorAll(".fi.me"); return all.length ? all[all.length - 1] : null; };
/** How far down the list's content a row begins. */
const topIn = (el, row) => row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
/** Whether any of a row is in the view. */
/** Where the tab keeps the answers to earlier requests that have not been in sight: a list of their keys. */
export const FRONT_NEWS = "atrium.front.news";
/** What the tab kept, and keeping it: a browser that keeps nothing, or kept something else, has none. */
const readNews = (win) => { try { return keptNews(win.sessionStorage.getItem(FRONT_NEWS)); } catch { return []; } };
const keepNews = (win, keys) => { try { if (keys.length) win.sessionStorage.setItem(FRONT_NEWS, JSON.stringify(keys.slice(-NEWS_MOST))); else win.sessionStorage.removeItem(FRONT_NEWS); } catch {} };
const rowOf = (el, key) => { for (const row of el.querySelectorAll("[data-piece]")) if (row.dataset.piece === key) return row; return null; };
const shows = (el, row) => { if (!row) return true; const a = row.getBoundingClientRect(), b = el.getBoundingClientRect(); return a.bottom > b.top && a.top < b.bottom; };
/** What the page keeps for as long as it is open, a window: the store of what was asked, and what the reader chose. It outlives the part (a person's panel takes its place and gives it back). */
const KEPT = new WeakMap();
/** Where the tab keeps how many requests are shown, and the most it keeps (the old page's rule: 30 unless it is a whole number from 30 to 3000). */
export const FRONT_SHOWN = "atrium.front.shown", SHOWN_MOST = 3000;
export function keptShown(win) {
  try { const n = Number(win.sessionStorage.getItem(FRONT_SHOWN) || SHOWN); return Number.isInteger(n) && n >= SHOWN && n <= SHOWN_MOST ? n : SHOWN; } catch { return SHOWN; }
}
function keptOf(win) {
  if (!KEPT.has(win)) {
    const store = new FrontStore(win);
    // The files of the box: those that are up are kept with what is being written, and are there again on a page loaded again.
    KEPT.set(win, { store, files: new Files(win, { keep: (list) => store.keepFiles(list), kept: store.draftFiles() }), view: Object.freeze({ office: null, nowOpen: true, shown: keptShown(win), open: new Set() }) });
  }
  return KEPT.get(win);
}
/** Why nothing can be asked now, and what to do: null when it can. `office`: the office as read (office.js). */
export function whyNoAsk(office) {
  if (office?.signIn) return { text: "這個瀏覽器還沒有登入，所以不能交辦。", link: ["/login?next=%2Fapp2", "去登入"], then: "登入後回到這一頁就可以交辦，寫到一半的字會留著。" };
  if (office?.error) return { text: "連不到 Atrium，現在送不出去。連上後這裡會自己恢復，寫到一半的字會留著。" };
  return null;
}
/** What stands in the box's place when it broke: the conversation above goes on; asked from the old page meanwhile. */
export const BoxBroke = ({ again }) => html`<div class="fbox fbox-broke" role="alert" aria-label="交辦框出錯">
  <span>${BOX_BROKE}</span><a class="btn" href=${oldPage("chat")}>${OLD_ASK}</a>
  ${again ? html`<button type="button" class="btn" onClick=${again}>再試一次</button>` : null}
</div>`;
const everyone = (board) => (board ? [...(board.desk ?? []), ...(board.offices ?? []).flatMap((c) => c.members ?? []), ...(board.quiet ?? []).flatMap((c) => c.members ?? [])] : []);

/**
 * `office`: the office as read (office.js). `board`: buildBoard()'s answer (null: not read). `on.person({ id })` opens a person's panel.
 * `kept`: what outlives the part (a test's own; the page's is one a window).
 */
export function Front({ office, board = null, on = {}, kept: given = null }) {
  const kept = useMemo(() => given ?? keptOf(globalThis), [given]), store = kept.store, needStore = useMemo(() => storeOf(globalThis), []);
  const asked = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const [view, setView] = useState(kept.view), state = office?.state ?? null;
  const change = (patch) => setView((v) => (kept.view = Object.freeze({ ...v, ...(typeof patch === "function" ? patch(v) : patch) })));
  // One office alone, while the office still has it: one that is gone shows all again.
  const only = view.office ? (state?.offices ?? []).find((o) => o.id === view.office) ?? null : null;
  // What is being written replies to (front-store.js's replyOf), kept with the draft: there again on a page loaded again. Without "reply" in MOVED, nothing.
  const can = MOVED.includes("reply"), [reply, setReply] = useState(() => (can ? store.draftReply() : null)), replying = useRef(null);
  replying.current = reply;
  const answer = (r) => { store.keepReply(r); setReply(r ? store.draftReply() : null); if (r) setSaid(null); };
  // That what is written is a new matter (front-store.js's freshOf), kept with the draft too.
  const [said, setSaid] = useState(() => (can ? store.draftFresh() : null)), setFresh = (f) => { store.keepFresh(f); setSaid(store.draftFresh()); };
  // The answer being replied to is never folded into 更早的 N 則進度.
  const talk = useMemo(() => (state ? talkOf(state, { office: only?.id ?? null, shown: view.shown, open: view.open, keep: (p) => !!reply?.task && p.kind === "answer" && p.t?.id === reply.task }) : null), [state, only?.id, view.shown, view.open, reply?.task]);
  const leads = useMemo(() => leadsOf(state?.tasks), [state?.tasks]);
  // Which matter each row is of (things.js), and the one shown alone (view.thing: null, "waits", or its id) while it is still there.
  const sorted = useMemo(() => (can && talk ? thingsOf(talk.pieces, state, office?.needs) : null), [can, talk, state, office?.needs]);
  const chosen = !sorted || !view.thing ? null : view.thing === "waits" || sorted.things.some((x) => x.id === view.thing) ? view.thing : null;
  const one = chosen && chosen !== "waits" ? sorted.things.find((x) => x.id === chosen) : null;
  // One office alone, and the matter shown alone has no row in it (it is of the others): no row is shown and a line says so,
  // with both ways back still there. The matters are then those of every office, the one that was chosen among them.
  const whole = useMemo(() => (can && only && sorted && view.thing && !chosen ? thingsOf(talkOf(state, { shown: view.shown }).pieces, state, office?.needs) : null), [can, only, sorted, view.thing, chosen, state, view.shown, office?.needs]);
  const absent = whole?.things.find((x) => x.id === view.thing) ?? null;
  // One matter alone: what is written replies to it (its newest answer, else what it began with) unless × said otherwise, or an answer was chosen by its own 回覆.
  const [not, setNot] = useState(null), ofOne = one?.last && not !== one.id ? { task: one.last.task, line: one.name, name: one.last.name } : null;
  // With none of those: what waits on the user (things.js). Just one thing, which can be replied to: taken for the one meant, until × says it is a new
  // matter (`fresh`). Two or more: asked which when it is sent (`ask`, the answers as they were when asked), unless 新的一件事 was pressed first.
  // The reports are the page's own list where it has one (report-store.js: one marked answered here is so at once), the office's until then.
  const told = useMemo(() => reportsOf(globalThis), []), reported = useSyncExternalStore(told.subscribe, told.snapshot, told.snapshot), reports = reported.ready ? reported.list : office?.reports;
  const waiting = useMemo(() => (can && sorted ? waitingOf({ needs: (office?.needs ?? []).filter(decides), reports: reports ?? [], sorted, state }) : null), [can, sorted, office?.needs, reports, state]);
  // × holds while what it turned down still waits and nothing else has come to wait (freshHolds); 新的一件事 itself, until it is sent.
  const fresh = freshHolds(said, waiting), [ask, setAsk] = useState(null), picked = useRef(null), unsure = waiting ? unchosenOf(waiting) : null;
  const mine = reply ?? ofOne ?? (unsure?.is === "one" && !fresh ? { ...unsure.item.reply, only: true } : null);
  const unchosen = !unsure || mine ? undefined : fresh || unsure.is === "new" ? { is: "new" } : unsure;
  replying.current = mine;
  const asking = useRef(null);
  asking.current = ask;
  const people = useMemo(() => new Map(everyone(board).map((m) => [m.id, m])), [board]);
  const lines = useMemo(() => nowLines(board, office?.needs ?? []), [board, office?.needs]);
  const rows = useMemo(() => {
    if (!talk) return [];
    const all = [...talk.rows, ...terminalRows(office?.needs, { people, only: only?.name ?? null })];
    return absent ? [] : chosen ? all.filter((p) => inThing(thingOfRow(p, sorted), chosen, sorted.things)) : all;
  }, [talk, office?.needs, people, only?.name, sorted, chosen, absent]);
  const tags = useMemo(() => (sorted ? tagsOf(rows, sorted) : null), [rows, sorted]);
  // The rows are given the same ways to be told of a press at every drawing: a row is drawn again only when it is another.
  const live = useRef(null), give = useRef(null), box = useRef(null);
  // Where the reader is: kept for as long as the page is open (kept.place), so that the part come back to is where it was left.
  const spot = useRef(null), put = useRef(-1), placed = useRef(false), away = useRef(false), had = useRef(0), [below, setBelow] = useState(false);
  if (!spot.current) spot.current = { ...UNMOVED, ...(kept.place ?? {}) };
  // The answers to earlier requests that have not been in sight (their keys), and the row over the conversation that says so.
  // kept.news: which rows were there when the page first had the office's state, which have been in sight since, and which
  // wait to be (`wait`): one of those that is not among the rows shown now (one office alone is shown) waits on, and is said again once it is.
  const [news, setNews] = useState(NO_NEWS), note = useRef(null), chose = useRef(null);
  if (!kept.news) kept.news = { known: null, seen: new Set(), wait: new Set() };
  live.current = {
    on, change, answer, unsaid: () => setNot(null),
    // ×: what is written replies to nothing, and is a new matter whatever waits now (not what comes to wait after it).
    no: () => { if (ofOne && !reply) setNot(one.id); else if (reply) answer(null); setFresh({ no: (waiting?.items ?? []).map((i) => i.key) }); },
    fresh: () => { setFresh({ said: true }); setAsk(null); },
    send: (text, to, more = {}) => {
      const chose = picked.current, at = chose ? chose.reply ?? null : replying.current, isNew = chose ? !!chose.fresh : fresh;
      picked.current = null;
      // Two or more wait that this could reply to, and none was chosen: nothing is sent, the user is asked which (once: the answer sends it).
      if (!chose && !at && !isNew && !to && unsure?.is === "pick" && (String(text ?? "").trim() || more.files?.length)) {
        setAsk({ items: waiting.items, shown: WAITING_SHOWN, rest: waiting.rest });
        return { ok: false, asked: true };
      }
      const r = store.send(text, { office: at ? "" : to, ...(at ? { reply: at } : {}), ...(!at && isNew && waiting?.items.length ? { fresh: true } : {}), ...more });
      if (r.ok) { if (reply) answer(null); setFresh(null); setAsk(null); }
      return r;
    },
    pick: (how) => { picked.current = how; setAsk(null); give.current?.send(); },
    noPick: () => { setAsk(null); give.current?.focus(); },
  };
  const rowOn = useMemo(() => ({
    ...(can ? { reply: (what) => { live.current.answer(what); give.current?.focus(); } } : {}),
    person: (id) => live.current.on.person?.({ id }),
    fold: (of, open) => live.current.change((v) => { const next = new Set(v.open); if (open) next.add(of); else next.delete(of); return { open: next }; }),
    earlier: () => live.current.change((v) => { const shown = Math.min(SHOWN_MOST, v.shown + SHOWN_STEP); try { globalThis.sessionStorage?.setItem(FRONT_SHOWN, String(shown)); } catch {} return { shown }; }),
    office: (id) => live.current.change({ office: id }),
    thing: (id) => { live.current.unsaid(); live.current.change({ thing: id }); },
    moreThings: () => live.current.change({ allThings: true }),
    now: (open) => live.current.change({ nowOpen: open }),
  }), []);
  const boxOn = useMemo(() => ({
    // A reply goes with what it replies to, and to no office by name: the office works out who gets it. Once on its way, the next thing written replies to nothing.
    send: (text, to, more) => live.current.send(text, to, more),
    unreply: () => live.current.no(),
    fresh: () => live.current.fresh(),
    pick: (key) => { const item = asking.current?.items.find((x) => x.key === key); if (item) live.current.pick({ reply: item.reply }); },
    pickNew: () => live.current.pick({ fresh: true }),
    noPick: () => live.current.noPick(),
    morePicks: () => setAsk((a) => (a ? { ...a, shown: a.items.length } : a)),
    draft: () => store.draft(),
    keepDraft: (text, to) => store.keepDraft(text, to),
    resend: (key) => void store.resend(key),
    takeBack: (key) => { const was = store.takeBack(key); if (!was) return; if (can) setReply(store.draftReply()); give.current?.put(was.text, was.office, was.files); },
    reload: () => globalThis.location?.reload?.(),
  }), [store]);
  // While the office has taken something that is not in the conversation yet, the time is looked at again: a minute on, that is said.
  const [clock, setClock] = useState(() => Date.now()), waits = asked.rows.some((r) => r.state === "taken");
  useEffect(() => {
    if (!waits) return undefined;
    const t = setInterval(() => setClock(Date.now()), TAKEN_WAIT / 12);
    return () => clearInterval(t);
  }, [waits]);
  const failed = notSent(asked.rows);
  // Each time the office is read: what was asked and is in the conversation now leaves the rows after it.
  useEffect(() => { if (state?.tasks) store.settle(state.tasks.map((t) => t.id)); }, [state, store]);
  // Where the conversation is, taken down: how far from its end (what a place in it is measured by), whether that is the end, and
  // whether what the user said last is in sight there. `ours`: it was put there, not gone to.
  const noteReach = () => { const el = box.current, bar = note.current; return el && bar ? Math.max(0, bar.getBoundingClientRect().bottom - el.getBoundingClientRect().top) : 0; };
  // Which answers to earlier requests have not been in sight: one that is in sight now (under the row that says so, if it is there)
  // has been, for good. An answer that is in sight as it comes is never said to be news.
  const sight = () => {
    const el = box.current, n = kept.news;
    if (!el || !el.clientHeight || !talk) return;
    const keys = talk.rows.map((p) => p.key), was = chose.current, now = `${only?.id ?? ""}\n${view.shown}\n${view.open.size}`;
    // The first time: all that is there is known, but what the tab kept as not seen. What the reader then asks to see more of (earlier talk, a fold, one office) is no news either.
    if (!n.known) { n.wait = new Set(readNews(globalThis)); n.known = new Set(keys.filter((k) => !n.wait.has(k))); } else if (was !== null && was !== now) { for (const k of keys) if (!n.wait.has(k)) n.known.add(k); }
    chose.current = now;
    const frame = el.getBoundingClientRect(), reach = noteReach(), fresh = newsOf(talk.rows, n.known, n.seen), is = new Set(fresh);
    // What is there and is no news as it comes (the last request's own answer, what the user says) never becomes news: only an answer that comes to a request that is not the last is.
    for (const k of keys) if (!is.has(k)) { n.known.add(k); n.wait.delete(k); }
    for (const k of fresh) n.wait.add(k);
    const left = fresh.filter((k) => { const row = rowOf(el, k); if (row && inSight(row.getBoundingClientRect(), frame, reach)) { n.seen.add(k); n.wait.delete(k); return false; } return true; });
    // What the tab keeps: all that waits, the rows not shown now among them. What is said over the conversation: those of the rows shown.
    keepNews(globalThis, [...n.wait]);
    // (An answer whose row is not drawn now, one matter alone being shown, waits on as it is: it is said once its row is there.)
    const said = left.filter((k) => rowOf(el, k));
    setNews((had) => (had.length === said.length && had.every((k, i) => k === said[i]) ? had : said));
  };
  const took = (el, ours) => {
    const s = spot.current, far = fromEnd(el);
    if (ours) { put.current = el.scrollTop; s.wasAtEnd = far <= 1; } else { s.wasAtEnd = far < NEAR; s.scrolledUp = !s.wasAtEnd; }
    if (!s.scrolledUp) s.sawLast = shows(el, lastSaid(el));
    s.fromEnd = far;
    kept.place = { ...s };
    setBelow(far > 1);
  };
  // Puts the conversation where it rests: a reader who went up is left there; else what they said last no more than a view from
  // the end, at the end, and further, at those words. `own`: the user has just said something, which is brought into view wherever they were.
  const place = (own = false) => {
    const el = box.current;
    if (!el || !el.clientHeight) return;
    if (own) Object.assign(spot.current, UNMOVED);
    const to = restOf(el, spot.current, noteReach());
    if (to == null) return void setBelow(fromEnd(el) > 1);
    if (Math.abs(el.scrollTop - to) >= 1) el.scrollTop = to;
    took(el, true);
  };
  // The part is on the page again (another tab was shown, or a person's panel): a reader who had gone up is as far from the end as they were; else it rests anew.
  const back = () => {
    const el = box.current, s = spot.current;
    if (!el || !el.clientHeight) return;
    if (s.scrolledUp) { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - s.fromEnd); put.current = el.scrollTop; setBelow(fromEnd(el) > 1); } else place();
  };
  const ways = useRef(null);
  ways.current = { place, back, sight };
  // To the first answer not seen: right under the row that says so. The reader went there, and stays.
  const toNews = () => {
    const el = box.current, row = el && news.length ? rowOf(el, news[0]) : null;
    if (!row) return;
    el.scrollTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, topIn(el, row) - noteReach() - REST));
    took(el, false);
    sight();
  };
  // The office was read, or something was asked: put where it rests. The first time there is a conversation, as one come back to.
  useLayoutEffect(() => {
    if (!state) return;
    const own = asked.rows.length > had.current;
    had.current = asked.rows.length;
    if (!placed.current) { placed.current = true; back(); } else place(own);
    sight();
  }, [rows, asked.rows, !!state]);
  // The row over the conversation came, or went: only if it stands over what the user said last is the conversation moved, to show those words whole under it.
  useLayoutEffect(() => { if (placed.current) { place(); sight(); } }, [news.length > 0]);
  // The room for the conversation changed (a phone's keyboard came or went, a picture was read, the part was hidden and is shown
  // again): one at the end stays at the end, one at what they said stays at it, and one who went up to read is not moved.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== "function") return undefined;
    const seen = new ResizeObserver(() => {
      if (!el.clientHeight) return void (away.current = true);
      if (away.current) { away.current = false; ways.current.back(); return ways.current.sight(); }
      if (placed.current) { ways.current.place(); ways.current.sight(); }
    });
    seen.observe(el);
    // (The conversation itself: the row that shows one matter alone may stand before it.)
    const list = el.querySelector(".front");
    if (list) seen.observe(list);
    return () => seen.disconnect();
  }, [!!state]);
  const toEnd = () => { const el = box.current; if (!el) return; el.scrollTop = el.scrollHeight; Object.assign(spot.current, { scrolledUp: false }); took(el, true); };
  const cannot = whyNoAsk(office);
  return html`<div class="front-part">
    ${state ? html`<${FrontNow} lines=${lines} office=${only?.id ?? null} open=${view.nowOpen} on=${rowOn} />` : null}
    ${only ? html`<${OnlyOne} name=${only.name} on=${rowOn} />` : null}
    ${news.length ? html`<div class="front-news-at"><button ref=${note} type="button" class="btn front-news" onClick=${toNews}>${newsText(news.length)}</button></div>` : null}
    <div class="front-scroll" ref=${box} onScroll=${(e) => { const el = e.currentTarget; if (!el.clientHeight) return; if (Math.abs(el.scrollTop - put.current) < 1) setBelow(fromEnd(el) > 1); else took(el, false); sight(); }}>
      ${sorted ? html`<${FrontThings} things=${absent ? whole.things : sorted.things} chosen=${absent ? absent.id : chosen} all=${!!view.allThings} on=${rowOn} under=${news.length > 0} />` : null}
      ${state ? html`<${FrontView} rows=${rows} more=${!absent && talk.more} on=${rowOn} people=${people} faces=${state.faces} leads=${leads} tags=${tags} store=${needStore} waits=${asked.rows.length > 0} none=${absent ? noneText(only.name, absent.name) : null}
          tail=${html`<${SaidRows} rows=${asked.rows} on=${boxOn} now=${clock} />`} />`
      : html`<div class="front" role="group" aria-label=${TALK}><div class="talk-note" role="status">${READING}</div></div>`}
    </div>
    ${below ? html`<div class="front-latest-at"><button type="button" class="btn front-latest" onClick=${toEnd}>${LATEST}</button></div>` : null}
    <${Boundary} what=${`${ASK}框`} at="chat" instead=${(error, again) => html`<${BoxBroke} again=${again} />`}>
      ${cannot ? html`<div class="fbox-why" role="note">${cannot.text}${cannot.link ? html`<a href=${cannot.link[0]}>${cannot.link[1]}</a>` : null}${cannot.then ?? null}</div>` : null}
      ${failed ? html`<div class="fbox-why" role="status">${notSentText(failed)}<button type="button" class="btn sm" onClick=${toEnd}>${GO_SEE}</button></div>` : null}
      <fieldset class="fbox-set" disabled=${!!cannot}><${FrontBox} offices=${state?.offices ?? []} on=${boxOn} give=${give} files=${kept.files ?? null} rules=${state?.hub?.uploads ?? null} reply=${mine} unchosen=${unchosen} ask=${ask} /></fieldset>
    <//>
  </div>`;
}
