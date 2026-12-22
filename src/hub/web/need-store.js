// What the user does on the cards of 待辦, kept apart from how they are drawn: for each card what is
// half written, which box is open, what waits for a second press, what is being sent, and why the
// office did not take it. The list is read again every few seconds and whenever something changes:
// nothing kept here is lost by that. An answer goes to POST /api/needs/answer { id, text }, putting a
// card aside to POST /api/needs/dismiss { id }: nothing else is asked of the office for a card that is
// the user's to decide. A card is never sent twice: while one press is on its way no other is taken.
// Nothing is drawn here; a test gives it a window of its own.
import { decides } from "./need-model.js";

/** How long the office is waited for (ms), and the most that is sent as an answer (characters). */
export const ANSWER_WAIT = 20_000, ANSWER_MAX = 20_000;
/** Said on a card that somebody (another tab, the front desk, the one who asked) dealt with before the press arrived. */
export const GONE = "這張卡已經在別處處理掉了";
export const NO_REASON = "要寫原因", NO_WORDS = "還沒有寫字";
/**
 * A card nothing was done on. `open`: the box that is open, { kind: "reason" | "own", label } (the button it belongs to).
 * `note`: what to do before it can be sent. `ask`: what waits for a second press, "skip" or a button's label.
 * `sending`: the label of the button on its way. `sent`: the label of what the office took; `locked` until the list is read again.
 * `why`: why it was not taken. `gone`: dealt with elsewhere.
 */
export const UNTOUCHED = Object.freeze({ open: null, note: null, ask: null, sending: null, sent: null, locked: false, why: null, gone: false });

/** Whether the office's answer says the card no longer waits (answerNeed of src/hub/needs.ts: 400, "that no longer waits for an answer"). */
export const isGone = (status, error) => status === 400 && /no longer waits for an answer/.test(String(error ?? ""));
/** Why the office did not take it, in the user's words: by what it answered. Its own words, when it gave any, are quoted and cut. */
export function whyNotTaken(status, error) {
  const said = String(error ?? "").slice(0, 300);
  if (status === 401) return "這個瀏覽器還沒有登入，所以沒有送出。到舊畫面登入後再按一次。";
  if (status === 413 || /request body exceeds/.test(said)) return "太長了，辦公室沒有收下。寫短一點再送。";
  return `辦公室沒有收下（${said || `回了 ${status}`}）。可以再按一次。`;
}

export class NeedStore {
  #win; #now = Object.freeze({}); #heard = new Set(); #drafts = new Map();
  /** Called once the office took something (or said the card is gone): the list is to be read again. Set by whoever draws the list. */
  reread = null;
  /** `win`: fetch and open (the browser's window, or a test's). */
  constructor(win) { this.#win = win; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  /** One card's state. */
  of(id) { return this.#now[id] ?? UNTOUCHED; }
  #set(id, patch) {
    this.#now = Object.freeze({ ...this.#now, [id]: Object.freeze({ ...this.of(id), ...patch }) });
    for (const fn of this.#heard) fn();
  }

  /** What is half written on a card. */
  draft(id) { return this.#drafts.get(id) ?? ""; }
  /** Keeps it. Nothing is drawn again for a letter typed, except that a note asking for words goes once there are some. */
  keepDraft(id, text) {
    if (text) this.#drafts.set(id, String(text)); else this.#drafts.delete(id);
    const s = this.of(id);
    if ((s.note || s.why) && String(text ?? "").trim()) this.#set(id, { note: null, why: null });
  }
  /** The open box is closed and what waited for a second press waits no longer. What was written is kept. */
  cancel(id) { if (this.#now[id]) this.#set(id, { open: null, note: null, ask: null }); }

  /**
   * A button of a card was pressed. `need`: the card; `a`: one of actionsOf()'s. What is sent, when anything is, is returned as a
   * promise that ends once the office has answered; undefined when the press only opened a box, asked to be pressed again, or was not taken.
   */
  press(need, a) {
    const id = need.id, s = this.of(id);
    if (s.sending || s.locked || s.gone) return undefined;
    if (a.dismiss) {
      // Putting aside what is the user's to decide is asked once more: nothing is decided by it, and the card does not come back.
      if (decides(need) && s.ask !== "skip") return void this.#set(id, { ask: "skip", open: null, note: null, why: null });
      return this.#post(id, a.label, "/api/needs/dismiss", { id });
    }
    if (a.twice && s.ask !== a.label) return void this.#set(id, { ask: a.label, open: null, note: null, why: null });
    if (!a.reason && !a.own) return this.#post(id, a.label, "/api/needs/answer", { id, text: a.send });
    const text = this.draft(id).trim();
    // The first press opens the box (with what was written before, if anything); only a press with the box open sends.
    if (s.open?.label !== a.label) return void this.#set(id, { open: { kind: a.reason ? "reason" : "own", label: a.label }, note: a.reason && !text ? NO_REASON : null, ask: null, why: null });
    if (!text) return void this.#set(id, { note: a.reason ? NO_REASON : NO_WORDS });
    if (text.length > ANSWER_MAX) return void this.#set(id, { note: `太長了：最多 ${ANSWER_MAX.toLocaleString("en-US")} 字，現在有 ${text.length.toLocaleString("en-US")} 字。` });
    return this.#post(id, a.label, "/api/needs/answer", { id, text: a.reason ? `${a.send}${text}` : text });
  }

  async #post(id, label, path, body) {
    this.#set(id, { sending: label, why: null, note: null, ask: null });
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(ANSWER_WAIT);
      r = await this.#win.fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (e) {
      // No answer in time: the office may have taken it all the same, so the list is read again and nothing is sent again by itself.
      if (e?.name === "TimeoutError") { this.#set(id, { sending: null, why: `Atrium ${ANSWER_WAIT / 1000} 秒沒有回應，不確定有沒有收下。等清單更新：這張卡還在的話再按一次。` }); return void this.reread?.(); }
      return void this.#set(id, { sending: null, why: "連不到 Atrium，沒有送出。連上後再按一次。" });
    }
    if (r.ok) {
      this.#drafts.delete(id);
      this.#set(id, { sending: null, sent: label, locked: true, open: null });
      return void this.reread?.();
    }
    const j = await r.json().catch(() => ({}));
    if (isGone(r.status, j?.error)) { this.#set(id, { sending: null, gone: true, open: null }); return void this.reread?.(); }
    this.#set(id, { sending: null, why: whyNotTaken(r.status, j?.error) });
  }

  /**
   * Opens a document the user is asked to look at, in a tab of its own: the office gives its address (GET /api/docs/open), which
   * also counts as having looked. The tab is opened at the press itself (a browser lets a page open one only then) and sent there after.
   */
  async openDoc(need) {
    const id = need.id, s = this.of(id), doc = need.doc ?? {};
    if (s.sending || s.locked || s.gone) return;
    const tab = this.#win.open?.("about:blank", "_blank") ?? null;
    if (!tab) return void this.#set(id, { why: "瀏覽器沒有讓這一頁開新分頁。允許這個網站開新視窗後再按一次。" });
    this.#set(id, { sending: "打開文件", why: null, note: null, ask: null });
    const fail = (why) => { try { tab.close(); } catch {} this.#set(id, { sending: null, why }); };
    let r;
    try { r = await this.#win.fetch(`/api/docs/open?root=${encodeURIComponent(doc.root ?? "")}&path=${encodeURIComponent(doc.path ?? "")}`); } catch { return fail("連不到 Atrium，文件沒有打開。連上後再按一次。"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j?.url !== "string" || !j.url.startsWith("/doc/")) return fail(r.status === 404 ? "辦公室找不到這份文件：可能被搬走或刪掉了。" : whyNotTaken(r.status, j?.error));
    tab.location = j.url;
    this.#set(id, { sending: null });
    this.reread?.();
  }

  /**
   * The list was read again; `ids`: the cards it has now. A card the office took something on can be pressed again if it is still
   * there (a stuck plan stays after its gate is run again). What was kept of a card that is gone is dropped, unless it is on its way.
   */
  seen(ids) {
    const has = new Set(ids), next = {};
    let changed = false;
    for (const [id, s] of Object.entries(this.#now)) {
      if (!has.has(id) && !s.sending) { this.#drafts.delete(id); changed = true; continue; }
      if (s.locked) { next[id] = Object.freeze({ ...s, locked: false }); changed = true; } else next[id] = s;
    }
    for (const id of [...this.#drafts.keys()]) if (!has.has(id) && !this.#now[id]?.sending) this.#drafts.delete(id);
    if (!changed) return;
    this.#now = Object.freeze(next);
    for (const fn of this.#heard) fn();
  }
}

const STORES = new WeakMap();
/** The page's one store: the list is drawn in more than one place (the right column, a phone's tab) and they share what was done. */
export function storeOf(win) {
  if (!STORES.has(win)) STORES.set(win, new NeedStore(win));
  return STORES.get(win);
}
